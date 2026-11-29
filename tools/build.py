"""Build the site's data bundles from content/.

Layout it expects:
  content/events.json                    catalog of Div C events (names, topics, colors)
  content/<event>/tests.json             [{id, title, files: [paths relative to content/<event>/raw/]}]
  content/<event>/source/<test>.json     one converted test per file
  content/<event>/source/<test>_media/   images pulled from .docx tests (optional)
  content/<event>/raw/                   original PDFs (git-ignored; only needed to crop figures)

It writes:
  site/data/events.json                  catalog + per-event test/question counts
  site/data/<event>.json                 every test for that event
  site/img/<event>/<test>/<q>-<n>.webp   figures

Figures are cached: an image that already exists is not re-cropped. Pass --clean to redo them all.
Usage:  python tools/build.py [event-id ...] [--clean]
Requires PyMuPDF and Pillow (pip install pymupdf pillow).
"""
import io, json, os, re, shutil, sys, warnings

warnings.filterwarnings("ignore")
import pymupdf
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CONTENT = os.path.join(ROOT, "content")
SITE = os.path.join(ROOT, "site")
WEBP_Q = 80

_docs = {}
def doc(path):
    if path not in _docs:
        _docs[path] = pymupdf.open(path)
    return _docs[path]

def manifest_rects(page):
    """Image ordering/filtering that matches what the conversion step saw (p<page>i<k> ids)."""
    out, k = {}, 0
    for info in page.get_image_info(xrefs=True):
        x0, y0, x1, y1 = info["bbox"]
        if (x1 - x0) < 25 or (y1 - y0) < 25:
            continue
        k += 1
        out[k] = pymupdf.Rect(info["bbox"])
    return out

MAX_W = 1400  # figures wider than this are scaled down (photos from .docx files can be huge)

def save_webp(img, out_path):
    if img.width > MAX_W:
        img = img.resize((MAX_W, round(img.height * MAX_W / img.width)), Image.LANCZOS)
    if img.mode not in ("RGB", "RGBA"):
        img = img.convert("RGBA" if "transparency" in img.info or img.mode in ("LA", "P") else "RGB")
    if img.mode == "RGBA":  # figures sit on white cards; flatten so dark mode doesn't show black holes
        bg = Image.new("RGB", img.size, "white"); bg.paste(img, mask=img.split()[3]); img = bg
    img.save(out_path, "WEBP", quality=WEBP_Q, method=5)

def crop(raw_dir, files, fig, out_path):
    path = files[fig.get("src", 0)]
    path = path if os.path.isabs(path) else os.path.join(raw_dir, path)
    if not os.path.exists(path):
        raise FileNotFoundError(path)
    d = doc(path)
    pno = int(fig["page"]) - 1
    if not 0 <= pno < len(d):
        return False
    page = d[pno]
    W, H = page.rect.width, page.rect.height
    if "imgs" in fig:
        rects = manifest_rects(page)
        sel = [rects[int(m.group(2))] for iid in fig["imgs"]
               if (m := re.match(r"p(\d+)i(\d+)$", str(iid))) and int(m.group(2)) in rects]
        if not sel:
            return False
        r = sel[0]
        for x in sel[1:]:
            r |= x
        pad = 0.008 * W
        r = pymupdf.Rect(r.x0 - pad, r.y0 - pad, r.x1 + pad, r.y1 + pad)
    else:
        x0, y0, x1, y1 = fig["box"]
        r = pymupdf.Rect(x0 * W, y0 * H, x1 * W, y1 * H)
    r &= page.rect
    if r.is_empty or r.width < 5 or r.height < 5:
        return False
    zoom = min(2.4, max(1.4, 1100 / r.width))
    pix = page.get_pixmap(matrix=pymupdf.Matrix(zoom, zoom), clip=r, alpha=False)
    save_webp(Image.open(io.BytesIO(pix.tobytes("png"))), out_path)
    return True

def prep_slug(file_rel):
    """Same folder name tools/prep.py uses for a raw file."""
    s = re.sub(r"\.[^.]+$", "", file_rel.replace("/", "-"))
    return re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-")[:60] or "file"

def build_event(ev, clean):
    edir = os.path.join(CONTENT, ev)
    src_dir, raw_dir = os.path.join(edir, "source"), os.path.join(edir, "raw")
    manifest = {}
    if os.path.exists(os.path.join(edir, "tests.json")):
        manifest = {t["id"]: t for t in json.load(open(os.path.join(edir, "tests.json"), encoding="utf8"))}
    img_root = os.path.join(SITE, "img", ev)
    if clean and os.path.isdir(img_root):
        shutil.rmtree(img_root)
    tests, problems, made = [], [], 0
    for fn in sorted(os.listdir(src_dir)) if os.path.isdir(src_dir) else []:
        if not fn.endswith(".json"):
            continue
        t = json.load(open(os.path.join(src_dir, fn), encoding="utf8"))
        tid = t["id"]
        files = manifest.get(tid, {}).get("files", [])
        out_dir = os.path.join(img_root, tid)
        for sec in t["sections"]:
            for q in sec["questions"]:
                imgs = []
                for n, fig in enumerate(q.pop("figures", None) or []):
                    name = f"{q['id']}-{n}.webp"
                    out = os.path.join(out_dir, name)
                    rel = f"img/{ev}/{tid}/{name}"
                    if os.path.exists(out):
                        imgs.append(rel); continue
                    os.makedirs(out_dir, exist_ok=True)
                    try:
                        if "media" in fig:
                            # pictures from a .docx: source/<test>_media/, else the file's prep folder (tools/prep.py)
                            if "src" in fig and fig["src"] < len(files):   # picture from a specific file of the test
                                cands = [os.path.join(edir, "prep", prep_slug(files[fig["src"]]), "media", fig["media"])]
                            else:
                                cands = [os.path.join(src_dir, f"{tid}_media", fig["media"])] +                                         [os.path.join(edir, "prep", prep_slug(f), "media", fig["media"]) for f in files]
                            mp = next((c for c in cands if os.path.exists(c)), cands[0])
                            if not os.path.exists(mp):
                                problems.append(f"{tid} {q['id']}: missing media {fig['media']}"); continue
                            save_webp(Image.open(mp), out); ok = True
                        else:
                            ok = crop(raw_dir, files, fig, out)
                    except Exception as e:
                        ok = False; problems.append(f"{tid} {q['id']}: {e}")
                    if ok:
                        imgs.append(rel); made += 1
                    elif not any(p.startswith(f"{tid} {q['id']}:") for p in problems):
                        problems.append(f"{tid} {q['id']}: could not crop {fig}")
                if imgs:
                    q["img"] = imgs
        tests.append(t)
    tests.sort(key=lambda t: (-(t.get("year") or 0), t["title"]))
    out = {"event": ev, "tests": tests}
    os.makedirs(os.path.join(SITE, "data"), exist_ok=True)
    js = json.dumps(out, ensure_ascii=False, separators=(",", ":"))
    open(os.path.join(SITE, "data", f"{ev}.json"), "w", encoding="utf8").write(js)
    nq = sum(len(s["questions"]) for t in tests for s in t["sections"])
    print(f"{ev}: {len(tests)} tests, {nq} questions, {len(js)//1024} KB, {made} new images")
    for p in problems:
        print("  WARN", p)
    return len(tests), nq

def main():
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    clean = "--clean" in sys.argv
    catalog = json.load(open(os.path.join(CONTENT, "events.json"), encoding="utf8"))
    counts_path = os.path.join(SITE, "data", "events.json")
    prev = {}
    if os.path.exists(counts_path):  # keep counts for events not rebuilt this run
        prev = {e["id"]: e for e in json.load(open(counts_path, encoding="utf8"))["events"]}
    for e in catalog["events"]:
        has_src = os.path.isdir(os.path.join(CONTENT, e["id"], "source"))
        if e.get("kind") != "written":   # lab/hands-on/build events aren't published, even if converted
            for stale in (os.path.join(SITE, "data", f"{e['id']}.json"), os.path.join(SITE, "img", e["id"])):
                if os.path.isfile(stale): os.remove(stale)
                elif os.path.isdir(stale): shutil.rmtree(stale)
            e["tests"], e["questions"] = 0, 0
        elif has_src and (not args or e["id"] in args):
            e["tests"], e["questions"] = build_event(e["id"], clean)
        else:
            p = prev.get(e["id"], {})
            e["tests"], e["questions"] = p.get("tests", 0), p.get("questions", 0)
    json.dump(catalog, open(counts_path, "w", encoding="utf8"), ensure_ascii=False, indent=1)
    print("wrote site/data/events.json")

if __name__ == "__main__":
    main()
