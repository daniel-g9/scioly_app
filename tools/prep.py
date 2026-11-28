"""Prepare raw test files for conversion.

For each file in content/<event>/raw/ (and raw/uploads/<id>/), writes content/<event>/prep/<slug>/:
  text.txt    page-by-page text. PDFs: "=== PAGE n ===" headers and image markers
              "[IMG p<n>i<k> box=x0,y0,x1,y1]" (fractions of the page; same ids build.py crops by).
              Word: paragraphs and tables in reading order, with "[MEDIA imageN.png]" where pictures sit.
  pages/      PNG render of every PDF page (for reading figures and scanned pages)
  media/      pictures pulled out of a .docx (build.py finds figures {"media": name} here)
  info.json   {file, kind, pages, chars, images}

Usage: python tools/prep.py <event> [--force]
"""
import json, os, re, sys, warnings, zipfile
from xml.etree import ElementTree as ET

warnings.filterwarnings("ignore")
import pymupdf

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

def slugify(name):
    s = re.sub(r"\.[^.]+$", "", name)
    return re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-")[:60] or "file"

def prep_pdf(path, out):
    d = pymupdf.open(path)
    os.makedirs(os.path.join(out, "pages"), exist_ok=True)
    lines, chars, nimg = [], 0, 0
    for i, page in enumerate(d, 1):
        W, H = page.rect.width, page.rect.height
        txt = page.get_text()
        chars += len(txt.strip())
        lines.append(f"=== PAGE {i} ===")
        lines.append(txt.rstrip())
        k = 0
        for info in page.get_image_info(xrefs=True):
            x0, y0, x1, y1 = info["bbox"]
            if (x1 - x0) < 25 or (y1 - y0) < 25:
                continue
            k += 1; nimg += 1
            lines.append(f"[IMG p{i}i{k} box={x0/W:.3f},{y0/H:.3f},{x1/W:.3f},{y1/H:.3f}]")
        png = os.path.join(out, "pages", f"p{i}.png")
        if not os.path.exists(png):
            page.get_pixmap(matrix=pymupdf.Matrix(1.35, 1.35), alpha=False).save(png)
    return {"kind": "pdf", "pages": len(d), "chars": chars, "images": nimg, "text": "\n".join(lines)}

W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
R = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}"

def prep_docx(path, out):
    z = zipfile.ZipFile(path)
    rels = {}
    try:
        for r in ET.fromstring(z.read("word/_rels/document.xml.rels")):
            rels[r.get("Id")] = r.get("Target")
    except KeyError:
        pass
    os.makedirs(os.path.join(out, "media"), exist_ok=True)
    for n in z.namelist():
        if n.startswith("word/media/"):
            open(os.path.join(out, "media", os.path.basename(n)), "wb").write(z.read(n))
    body = ET.fromstring(z.read("word/document.xml")).find(W + "body")

    def para_text(p):
        parts = []
        for el in p.iter():
            if el.tag == W + "t" and el.text:
                parts.append(el.text)
            elif el.tag == W + "tab":
                parts.append("\t")
            elif el.tag in (W + "br", W + "cr"):
                parts.append("\n")
            elif el.get(R + "embed") or el.get(R + "id") and el.tag.endswith("imagedata"):
                rid = el.get(R + "embed") or el.get(R + "id")
                if rid in rels:
                    parts.append(f" [MEDIA {os.path.basename(rels[rid])}] ")
        return "".join(parts)

    lines = []
    for el in body:
        if el.tag == W + "p":
            lines.append(para_text(el))
        elif el.tag == W + "tbl":
            for tr in el.iter(W + "tr"):
                cells = [" ".join(para_text(p) for p in tc.iter(W + "p")).strip() for tc in tr.iter(W + "tc")]
                lines.append(" | ".join(cells))
            lines.append("")
    text = "\n".join(lines)
    text = re.sub(r"\n{3,}", "\n\n", text)
    media = os.listdir(os.path.join(out, "media"))
    return {"kind": "docx", "pages": None, "chars": len(text), "images": len(media), "text": text}

def main():
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    ev, force = sys.argv[1], "--force" in sys.argv
    raw = os.path.join(ROOT, "content", ev, "raw")
    files = []
    for dirpath, _, names in os.walk(raw):
        for n in sorted(names):
            if n.lower().endswith((".pdf", ".docx")):
                files.append(os.path.join(dirpath, n))
    for path in files:
        rel = os.path.relpath(path, raw).replace(os.sep, "/")
        slug = slugify(rel.replace("/", "-"))
        out = os.path.join(ROOT, "content", ev, "prep", slug)
        if os.path.exists(os.path.join(out, "info.json")) and not force:
            print(f"have  {slug}"); continue
        os.makedirs(out, exist_ok=True)
        r = prep_pdf(path, out) if path.lower().endswith(".pdf") else prep_docx(path, out)
        open(os.path.join(out, "text.txt"), "w", encoding="utf8").write(r.pop("text"))
        r["file"] = rel
        json.dump(r, open(os.path.join(out, "info.json"), "w"), indent=1)
        flag = "  (no text layer: read the page images)" if r["kind"] == "pdf" and r["chars"] < 200 else ""
        print(f"prep  {slug:<55} {r['kind']} pages={r['pages']} images={r['images']}{flag}")

if __name__ == "__main__":
    main()
