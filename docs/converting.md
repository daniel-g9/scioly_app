# Converting a test

How to turn a tournament test (PDF or Word file) into an interactive practice test.
Each test becomes one JSON file: `content/<event>/source/<test-id>.json`.

## Workflow

1. Put the file in `content/<event>/raw/` (uploads land in `raw/uploads/<id>/` via `python tools/uploads.py fetch`).
2. Add it to `content/<event>/tests.json`: `{"id": "mit25", "title": "MIT Invitational 2025", "files": ["the file.pdf"]}`.
   Ids are short, lowercase, unique within the event (tournament + 2-digit year).
3. `python tools/prep.py <event>` makes `content/<event>/prep/<slug>/` for every file (slug = file name lowercased, non-letters → `-`):
   - `text.txt`: the text, page by page (`=== PAGE n ===`), with image markers `[IMG p3i1 box=x0,y0,x1,y1]`
     for PDFs or `[MEDIA image4.png]` for Word and PowerPoint files.
   - `pages/p<n>.png`: a picture of every PDF page. **Look at these** whenever the text is unclear:
     tables, figures, answer markings, garbled symbols, or scanned pages with no text at all.
   - `media/`: the pictures inside a Word or PowerPoint file.
4. Write `content/<event>/source/<id>.json` (format below).
5. `python tools/validate.py <event> <id>` and fix every ERROR. Warnings are worth reading too.
6. `python tools/build.py <event>`, then check it in the browser (`python -m http.server 8000 -d site`).

## Test format

```json
{
  "id": "mit25",
  "title": "MIT Invitational 2025",
  "tournament": "MIT Invitational",
  "year": 2025,
  "division": "C",
  "timeLimit": 50,
  "officialKey": true,
  "notes": "One or two plain sentences: where the answers came from and anything a student should know (skipped questions, a missing figure, a key that was corrected).",
  "skipped": [{"num": "14", "reason": "needs a photo that isn't in the file"}],
  "sections": [
    {"title": "Part I: Marine and Estuary Ecology", "context": "optional text shared by the whole section",
     "questions": [ ... ]}
  ]
}
```

- `officialKey`: `true` if the file has an answer key for (nearly) everything, `"partial"` if some answers are missing,
  `false` if there's no key at all.
- `year`: the season's tournament year (a January 2021 tournament is 2021). `null` if unknown.
- `title`: "Tournament Year", as students would recognize it.

## Questions

Every question has:

| field | |
|---|---|
| `id` | unique within the test: `q1`, `q12b`, `s2q3` |
| `num` | the number as printed on the test: `"12"`, `"12b"`, `"II-3"` |
| `type` | `mc`, `multi`, `short`, `numeric` or `free` |
| `prompt` | the question text |
| `points` | from the test; 1 if not given |
| `topic` | one letter from the event's topic list in `content/events.json` |
| `answerSource` | `key` (from the official key), `corrected` (key was wrong, fixed), `claude` (no key; worked out) |
| `confidence` | for `claude` answers: `high`, `medium` or `low` |
| `explanation` | 1-3 sentences on *why* the answer is right. Always include one; it's what students learn from. |
| `context` | optional: a passage, data table or scenario the question depends on |
| `figures` | optional: pictures the question needs (see below) |

By type:

- `mc`: `choices` (list of strings, without the "A." letters), `answer` (0-based index).
- `multi` (select all that apply): `choices`, `answers` (list of indexes). Use when more than one choice is correct.
- `short`: `accept`: every reasonable correct answer, best one first. Include synonyms, abbreviations,
  singular/plural and common alternate spellings (`["dissolved oxygen", "DO", "O2", "oxygen"]`). Matching is forgiving
  about case, articles and small typos, but it can't know synonyms.
- `numeric`: `value`, `tol` (how far off still counts; follow the key's rounding or about 2%), optional `unit`.
- `cipher` (Codebusters decoding): `ciphertext` (the encrypted text, shown in a fixed-width block; keep its
  original spacing/grouping), `answer` (the decoded plaintext, or the keyword/key phrase when that's what's asked).
  Grading counts letter errors only (spaces, punctuation, case and accents ignored) and follows the rules:
  2 free errors for plaintext, then `penalty` (default 100) test points off per error; for keyword/key-phrase
  and cryptarithm answers set `"freeErrors": 0`. Use the test's point values (e.g. 250, 400). Put hints, cribs and
  keys in `prompt`. Questions that ask for something other than a decoding (e.g. "what is the shift?") use the
  normal types. Ciphertext normally wraps on narrow screens; lines that start with spaces (cryptarithm layouts) never
  wrap. If rows must stay lined up for another reason (e.g. a line of marks under a line of letters), add `"noWrap": true`.
- `free` (explain / describe / show work): `rubric` (list of `{"text", "pts"}` that adds up to `points`),
  `modelAnswer` (a complete answer a student could compare against). Students grade themselves against the rubric,
  so each rubric line should be one checkable idea.

## Turning test formats into questions

- **Matching**: one `mc` question per item, with the shared list as `choices`.
- **Fill in the blank** with one word or term: `short`.
- **Lists** ("name three abiotic factors"): `free`, one rubric point per item, the accepted items spelled out in the rubric text.
- **Multi-part questions** (12a, 12b, …): separate questions; put the shared stem/data in `context` (repeated on each part) or in the section `context`.
- **Tables and data**: write them as pipe-separated lines in the text: `"Site | pH | DO (mg/L)\nA | 7.2 | 8.1\nB | 6.4 | 3.0"`.
  The first row shows as a header.
- **Formatting**: plain text only (no HTML or markdown), `\n` for line breaks. Use Unicode for chemistry:
  H₂O, NO₃⁻, PO₄³⁻, CO₂, °C, μg/L.
- **Identification with a photo**: `short` with the figure, accepting the common name (and scientific name if the key gives it).

## Figures

Add `figures` whenever a question shows a picture, diagram, graph or table-as-image:

- PDF, embedded image: `{"page": 7, "imgs": ["p7i2"]}`. Ids come from the `[IMG …]` markers on that page in `text.txt`.
  Several ids in one list are combined into one picture. Check the page PNG to make sure it's the right image.
- PDF, drawn figure or anything without a marker (vector graphs, tables, a scanned page):
  `{"page": 7, "box": [x0, y0, x1, y1]}` with fractions of the page width/height (0 to 1). Measure from the page PNG,
  leave a little margin, and include the figure's labels.
- Test split across files (e.g. a question packet plus a separate image sheet): list every file in `tests.json`;
  for a figure from the second file add `"src": 1` (third file `"src": 2`), e.g. `{"src": 1, "page": 3, "imgs": ["p3i4"]}`.
  `page` and image ids then refer to that file's own prep folder.
- Word file: `{"media": "image4.png"}`, from the `[MEDIA …]` marker next to the question. If the test has several
  Word files (e.g. a test plus an image sheet), pictures are numbered separately in each, so add `"src"` for any
  picture that isn't from the first file: `{"src": 2, "media": "image5.png"}`. `.emf`/`.wmf` images
  convert when the build runs on Windows (they come out small); use them normally.
- PowerPoint file (e.g. specimen or station slides): works like Word. Its `text.txt` goes slide by slide
  (`=== SLIDE n ===`) with `[MEDIA imageN.png]` markers, and figures are `{"src": n, "media": "image7.png"}`.
  Look at the pictures in its `media/` folder to check which slide/specimen each one is.

## What to skip

Put skipped items in `skipped` with a reason, and don't make questions for them:
- honor statements, name/team fields, tiebreaker labels with no question
- questions that depend on a picture or file that isn't in the document
- hands-on parts (the salinometer device test, lab stations)
- exact duplicates within the same test

## Answers

- When there's a key, use it (`key`). Scilympiad printouts mark the correct choice; check the page PNG if the text doesn't show which.
- If the key is clearly wrong, fix it, use `corrected`, and say what changed in the `explanation`.
- With no key, work the answer out carefully (`claude`) and be honest in `confidence`. Low confidence is fine; a wrong answer marked high isn't.
- Keep the test's own point values, so scores match what the test was worth.
