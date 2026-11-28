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
