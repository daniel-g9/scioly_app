"""Fetch tests teammates uploaded on the site, so they can be converted.

Needs a .env file in the repo root (git-ignored) with:
  SUPABASE_URL=https://<project>.supabase.co
  SUPABASE_SECRET_KEY=sb_secret_...     (Supabase -> Project Settings -> API Keys -> Secret keys)

Usage:
  python tools/uploads.py list [--all]          show waiting uploads (or every upload)
  python tools/uploads.py fetch                 download waiting uploads into content/<event>/raw/uploads/<id>/
  python tools/uploads.py mark <id> converted   (or rejected / pending); <id> can be the first 8 characters
"""
import json, os, sys, urllib.error, urllib.parse, urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

def env():
    vals = {}
    path = os.path.join(ROOT, ".env")
    if os.path.exists(path):
        for line in open(path, encoding="utf8"):
            if "=" in line and not line.lstrip().startswith("#"):
                k, v = line.split("=", 1)
                vals[k.strip()] = v.strip().strip('"').strip("'")
    vals.update({k: v for k, v in os.environ.items() if k.startswith("SUPABASE_")})
    url, key = vals.get("SUPABASE_URL", "").rstrip("/"), vals.get("SUPABASE_SECRET_KEY", "")
    if not url or not key:
        sys.exit("Missing SUPABASE_URL / SUPABASE_SECRET_KEY. Put them in .env in the repo root (see the top of this file).")
    if url.endswith("/rest/v1"):
        url = url[: -len("/rest/v1")]
    return url, key

URL, KEY = env()

def call(method, path, body=None, raw=False):
    headers = {"apikey": KEY, "Authorization": f"Bearer {KEY}"}
    data = None
    if body is not None:
        data = json.dumps(body).encode()
        headers["Content-Type"] = "application/json"
        headers["Prefer"] = "return=representation"
    req = urllib.request.Request(URL + path, data=data, method=method, headers=headers)
    try:
        with urllib.request.urlopen(req) as r:
            out = r.read()
    except urllib.error.HTTPError as e:
        sys.exit(f"{method} {path} failed: {e.code} {e.read().decode(errors='replace')[:300]}")
    return out if raw else json.loads(out or b"null")

def uploads(status=None):
    q = "select=*&order=created_at.asc"
    if status:
        q += f"&status=eq.{status}"
    return call("GET", f"/rest/v1/uploads?{q}")

def label(u):
    t = (u.get("tournament") or "Untitled") + (f" {u['year']}" if u.get("year") else "")
    return f"{u['id'][:8]}  {u['event']:<20} {t:<34} from {u.get('uploader') or '?'}  ({u['created_at'][:10]}, {u['status']})"

def cmd_list(args):
    rows = uploads(None if "--all" in args else "pending")
    if not rows:
        print("No waiting uploads." if "--all" not in args else "No uploads yet."); return
    for u in rows:
        print(label(u))
        if u.get("notes"):
            print(f"          notes: {u['notes']}")
        for f in u["files"]:
            print(f"          - {f['name']} ({f['size'] // 1024} KB)")

def cmd_fetch(args):
    rows = uploads("pending")
    if not rows:
        print("No waiting uploads."); return
    for u in rows:
        dest = os.path.join(ROOT, "content", u["event"], "raw", "uploads", u["id"][:8])
        os.makedirs(dest, exist_ok=True)
        print(label(u))
        for f in u["files"]:
            out = os.path.join(dest, os.path.basename(f["path"]))
            if os.path.exists(out) and os.path.getsize(out) == f["size"]:
                print(f"   have {os.path.relpath(out, ROOT)}"); continue
            data = call("GET", "/storage/v1/object/uploads/" + urllib.parse.quote(f["path"]), raw=True)
            open(out, "wb").write(data)
            print(f"   got  {os.path.relpath(out, ROOT)}")
        json.dump(u, open(os.path.join(dest, "upload.json"), "w", encoding="utf8"), indent=1, ensure_ascii=False)
    print(f"\n{len(rows)} upload(s) ready. After converting one, run: python tools/uploads.py mark <id> converted")

def cmd_mark(args):
    if len(args) < 2 or args[1] not in ("converted", "rejected", "pending"):
        sys.exit("Usage: python tools/uploads.py mark <id> converted|rejected|pending")
    prefix, status = args[0], args[1]
    match = [u for u in uploads() if u["id"].startswith(prefix)]
    if len(match) != 1:
        sys.exit(f"{len(match)} uploads match '{prefix}'. Use more of the id.")
    call("PATCH", f"/rest/v1/uploads?id=eq.{match[0]['id']}", {"status": status})
    print(f"Marked {match[0]['id'][:8]} {status}.")

if __name__ == "__main__":
    a = sys.argv[1:]
    {"list": cmd_list, "fetch": cmd_fetch, "mark": cmd_mark}.get(a[0] if a else "", lambda _: print(__doc__))(a[1:])
