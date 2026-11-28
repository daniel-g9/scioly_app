# SciOly Practice

Practice tests for Science Olympiad Division C events, built from past tournament tests.
Pick your events, switch between them, take tests in practice or timed exam mode, and track scores by topic.

## Run it locally

The site is plain HTML/JS with no build step, but it loads JSON, so it has to be served (opening
`index.html` from disk won't work):

```
python -m http.server 8000 -d site
```

Then open http://localhost:8000.

## Layout

| Path | What it is |
|---|---|
| `site/` | The website. This folder is what gets deployed. |
| `site/data/events.json` | Event catalog with test and question counts (generated) |
| `site/data/<event>.json` | Every test for one event (generated) |
| `site/img/<event>/` | Figures cropped from the tests, as WebP (generated) |
| `content/events.json` | Event list for the season: names, icons, colors, topic letters |
| `content/<event>/source/*.json` | One converted test per file |
| `content/<event>/tests.json` | Which original file(s) each test came from |
| `content/<event>/raw/` | Original PDFs (git-ignored, only needed to crop figures) |
| `tools/build.py` | Turns `content/` into `site/data` and `site/img` |

## Rebuilding after adding or editing tests

```
pip install pymupdf pillow
python tools/build.py                 # all events
python tools/build.py water-quality   # one event
python tools/build.py --clean         # re-crop every figure
```

## Question format

Each test JSON has `sections[].questions[]`. Each question has `id`, `num`, `type`, `points`, `topic`
(a letter from that event's topics in `content/events.json`), `prompt`, an optional `context`, and
`answerSource` (`key`, `corrected` or `claude`), plus fields that depend on the type:

- `mc`: `choices`, `answer` (index)
- `multi`: `choices`, `answers` (indexes)
- `short`: `accept` (list of accepted answers, fuzzy-matched)
- `numeric`: `value`, `tol`, optional `unit`
- `free`: `rubric` (`[{text, pts}]`), `modelAnswer`

Figures are given as `figures: [{page, box: [x0,y0,x1,y1]}]` (fractions of the page) or
`{page, imgs: ["p3i1"]}` (embedded images), or `{media: "image3.png"}` for images pulled from a .docx.

## Accounts and sync (Supabase)

Accounts are optional: with `site/js/config.js` empty, the site runs with progress saved only in the browser.
To turn them on:

1. Create a free project at supabase.com.
2. Authentication → Sign In / Providers → Email: turn **off** "Confirm email".
3. SQL Editor → paste `supabase/schema.sql` → Run.
4. Project Settings → API: put the Project URL and the anon public key in `site/js/config.js`.

How sync works (`site/js/sync.js`): the browser's copy is used while you work and pushed to the cloud
shortly after each change. Signing in merges this browser's progress with the account's. Every piece of
progress carries a timestamp, so two devices merge cleanly (the newest change wins; attempts are kept
from both). Free Supabase projects pause after a week with no activity; un-pause from the dashboard.

## Deploying (Cloudflare)

Hosted on Cloudflare Workers, connected to this GitHub repo. `wrangler.jsonc` tells it to serve
`site/` as static files. Build command: empty. Deploy command: `npx wrangler deploy`.
Every push to `main` redeploys.

## Test uploads

Signed-in teammates can upload tests from any event page ("＋ Add a test"). Files go to a private
Supabase storage bucket and show up for admins under the account menu → 📥 Uploaded tests.
Uploaders see their own uploads and whether each one has been added.

- Make someone an admin (Supabase SQL Editor):
  `insert into public.admins (user_id) select id from auth.users where email = '...';`
- Converting: put `SUPABASE_URL` and `SUPABASE_SECRET_KEY` in `.env` (git-ignored), then
  `python tools/uploads.py fetch` downloads waiting uploads to `content/<event>/raw/uploads/<id>/`.
  After converting, `python tools/uploads.py mark <id> converted` (or `rejected`).
