"""Check converted tests for mistakes before building.

Usage: python tools/validate.py <event> [test-id ...]
Checks every content/<event>/source/<id>.json (or just the ids given) and prints problems.
Exit code 1 if any test has errors.
"""
import json, os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TYPES = {"mc", "multi", "short", "numeric", "free", "cipher"}

def prep_dir_for(ev, file_rel):
    slug = re.sub(r"\.[^.]+$", "", file_rel.replace("/", "-"))
    slug = re.sub(r"[^a-z0-9]+", "-", slug.lower()).strip("-")[:60]
    return os.path.join(ROOT, "content", ev, "prep", slug)

def check(ev, path, topics, manifest):
    errs, warns = [], []
    try:
        t = json.load(open(path, encoding="utf8"))
    except Exception as e:
        return [f"not valid JSON: {e}"], []
    tid = t.get("id")
    if tid != os.path.basename(path)[:-5]:
        errs.append(f"id '{tid}' doesn't match file name")
    for k in ("title", "sections"):
        if not t.get(k):
            errs.append(f"missing test field '{k}'")
    if not t.get("year"):
        warns.append("no year (fine if it's unknown)")
    if t.get("officialKey") not in (True, False, "partial"):
        errs.append("officialKey must be true, false or \"partial\"")
    files = manifest.get(tid, {}).get("files", [])
    if not files:
        warns.append("no entry in tests.json (figures can't be cropped)")
    # image ids available per page, from prep text
    imgs, media, have_prep = {}, set(), set()   # imgs: (file index, page) -> image ids
    media_by_file = {}                          # file index -> picture names in its .docx
    for fi, f in enumerate(files):
        pd = prep_dir_for(ev, f)
        tp = os.path.join(pd, "text.txt")
        if os.path.exists(tp):
            have_prep.add(fi)
            for m in re.finditer(r"\[IMG (p(\d+)i\d+) ", open(tp, encoding="utf8").read()):
                imgs.setdefault((fi, int(m.group(2))), set()).add(m.group(1))
        if os.path.isdir(os.path.join(pd, "media")):
            media_by_file[fi] = set(os.listdir(os.path.join(pd, "media")))
            media |= media_by_file[fi]
    src_media = os.path.join(ROOT, "content", ev, "source", f"{tid}_media")
    if os.path.isdir(src_media):
        media |= set(os.listdir(src_media))
    seen, nq, pts = set(), 0, 0
    for si, s in enumerate(t.get("sections") or []):
        if not s.get("questions"):
            errs.append(f"section {si + 1} has no questions")
        for q in s.get("questions") or []:
            nq += 1
            qid = q.get("id", "?")
            where = f"{qid} (#{q.get('num', '?')})"
            if qid in seen:
                errs.append(f"{where}: duplicate id")
            seen.add(qid)
            ty = q.get("type")
            if ty not in TYPES:
                errs.append(f"{where}: bad type {ty!r}"); continue
            for k in ("num", "prompt", "answerSource"):
                if not q.get(k):
                    errs.append(f"{where}: missing '{k}'")
            if q.get("answerSource") not in ("key", "corrected", "claude"):
                errs.append(f"{where}: answerSource must be key/corrected/claude")
            if q.get("answerSource") == "claude" and q.get("confidence") not in ("high", "medium", "low"):
                warns.append(f"{where}: Claude answer without confidence high/medium/low")
            if topics and q.get("topic") not in topics:
                errs.append(f"{where}: topic {q.get('topic')!r} isn't one of {''.join(sorted(topics))}")
            p = q.get("points", 1)
            if not isinstance(p, (int, float)) or p <= 0:
                errs.append(f"{where}: points must be a positive number")
                p = 1
            pts += p
            ch = q.get("choices")
            if ty in ("mc", "multi"):
                if not isinstance(ch, list) or len(ch) < 2:
                    errs.append(f"{where}: needs 2+ choices")
                    ch = []
                if ty == "mc" and not (isinstance(q.get("answer"), int) and 0 <= q["answer"] < len(ch)):
                    errs.append(f"{where}: answer index out of range")
                if ty == "multi":
                    a = q.get("answers")
                    if not (isinstance(a, list) and a and all(isinstance(i, int) and 0 <= i < len(ch) for i in a)):
                        errs.append(f"{where}: answers must be valid choice indexes")
                if any(not str(c).strip() for c in ch):
                    errs.append(f"{where}: empty choice text")
            if ty == "short":
                a = q.get("accept")
                if not (isinstance(a, list) and a and all(str(x).strip() for x in a)):
                    errs.append(f"{where}: short answer needs a non-empty accept list")
            if ty == "cipher":
                if not str(q.get("answer") or "").strip():
                    errs.append(f"{where}: cipher needs the decoded plaintext (or keyword) in 'answer'")
                if q.get("freeErrors") not in (None, 0, 2) or not isinstance(q.get("penalty", 100), (int, float)):
                    warns.append(f"{where}: unusual freeErrors/penalty (rules: 2 free for plaintext, 0 for keywords; 100 per error)")
            if ty == "numeric":
                if not isinstance(q.get("value"), (int, float)):
                    errs.append(f"{where}: numeric value missing")
                if not isinstance(q.get("tol"), (int, float)) or q.get("tol") < 0:
                    errs.append(f"{where}: numeric tol missing")
            if ty == "free":
                rub = q.get("rubric")
                if not (isinstance(rub, list) and rub):
                    errs.append(f"{where}: free response needs a rubric")
                else:
                    tot = sum(r.get("pts", 0) for r in rub)
                    if abs(tot - p) > 1e-6:
                        errs.append(f"{where}: rubric adds to {tot}, question is worth {p}")
                if not q.get("modelAnswer"):
                    warns.append(f"{where}: free response without modelAnswer")
            if not q.get("explanation"):
                warns.append(f"{where}: no explanation")
            for fg in q.get("figures") or []:
                if "media" in fg:
                    pool = media_by_file.get(fg["src"], set()) if "src" in fg else media
                    if fg["media"] not in pool:
                        errs.append(f"{where}: media {fg['media']} not found" + (f" in file {fg['src']}" if "src" in fg else ""))
                    elif fg["media"].lower().endswith((".emf", ".wmf")):
                        warns.append(f"{where}: {fg['media']} is EMF/WMF: converts only when building on Windows")
                elif "imgs" in fg:
                    pg, fi = fg.get("page"), fg.get("src", 0)
                    if files and fi >= len(files):
                        errs.append(f"{where}: src {fi} but the test only has {len(files)} file(s)")
                    for iid in fg["imgs"]:
                        if fi in have_prep and iid not in imgs.get((fi, pg), set()):
                            errs.append(f"{where}: image {iid} isn't on page {pg} of file {fi}")
                elif "box" in fg:
                    b = fg["box"]
                    if not (len(b) == 4 and all(0 <= v <= 1 for v in b) and b[0] < b[2] and b[1] < b[3]):
                        errs.append(f"{where}: box must be [x0,y0,x1,y1] fractions with x0<x1, y0<y1")
                    if not fg.get("page"):
                        errs.append(f"{where}: box figure needs a page")
                else:
                    errs.append(f"{where}: figure needs media, imgs or box")
    return errs, warns, nq, pts

def main():
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    ev, ids = sys.argv[1], sys.argv[2:]
    cat = json.load(open(os.path.join(ROOT, "content", "events.json"), encoding="utf8"))
    topics = set(next((e["topics"] for e in cat["events"] if e["id"] == ev), {}) or {})
    mpath = os.path.join(ROOT, "content", ev, "tests.json")
    manifest = {t["id"]: t for t in json.load(open(mpath, encoding="utf8"))} if os.path.exists(mpath) else {}
    src = os.path.join(ROOT, "content", ev, "source")
    paths = [os.path.join(src, f"{i}.json") for i in ids] if ids else \
            [os.path.join(src, f) for f in sorted(os.listdir(src)) if f.endswith(".json")]
    bad = 0
    for p in paths:
        if not os.path.exists(p):
            print(f"{os.path.basename(p)}: MISSING"); bad += 1; continue
        r = check(ev, p, topics, manifest)
        errs, warns = r[0], r[1]
        info = f"{r[2]} questions, {r[3]:g} pts" if len(r) > 2 else ""
        status = "OK" if not errs else f"{len(errs)} ERRORS"
        print(f"{os.path.basename(p)[:-5]}: {status}  {info}  ({len(warns)} warnings)")
        for e in errs[:40]:
            print("   ERROR", e)
        for w in warns[:15]:
            print("   warn ", w)
        if len(warns) > 15:
            print(f"   ... {len(warns) - 15} more warnings")
        bad += bool(errs)
    sys.exit(1 if bad else 0)

if __name__ == "__main__":
    main()
