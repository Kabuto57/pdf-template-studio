# PDF Template Studio

Design a trade form, fill it in, and download it as a PDF. Everything runs in your browser; nothing is sent anywhere.

## What is in here

| Page | What it does |
|---|---|
| **Template Studio** (`studio.html`) | Pick a form, edit it, preview it, and download PDFs: the blank form, a filled form, the **Main-menu PDF** (all 13 trade forms in one file), and sample filled PDFs. |
| **Fill online** (`fill/`) | Fill in a trade form in the browser, check it, and print it with its QR code. |
| **Trade Ops workbench** (`trade-ops/`) | Drop in filled PDFs (or scans); it reads the QR code and checks the answers. |

Other folders: `src/` the code, `countries/` per-country form settings, `forms/` form descriptions for the workbench, `public/` the sample PDFs, `tests/` the checks, `scripts/` the two update scripts below.

## Run it on your laptop

You need Node.js (with npm). Python is only needed for the update scripts.

**Option A, development mode**

    npm ci
    npm run dev

Open the address it prints (usually http://localhost:5173/studio.html).

**Option B, built site**

    npm ci && npm run build
    python -m http.server 8080 -d dist

(Windows: `py -m http.server 8080 -d dist` or `python -m http.server 8080 -d dist`. Mac: `python3 -m http.server 8080 -d dist`.)

Open http://localhost:8080/studio.html. The start page http://localhost:8080/ links to all three pages.

## Update the forms from lc-form

The forms come from the [lc-form](https://github.com/Kabuto57/lc-form) project. After a change there, run both (use the path to your lc-form folder):

    python3 scripts/smartforms.py ~/Documents/lc-form
    ~/Documents/lc-form/.venv/bin/python scripts/fill-engine.py ~/Documents/lc-form

On Windows use `py` instead of `python3`, and `lc-form\.venv\Scripts\python.exe` instead of `.venv/bin/python`.

The first refreshes the Studio's form list and layout; the second refreshes the Fill page's rules and scripts. Then run the tests.

## Run the tests

    npm test

Some checks are skipped on a machine without lc-form or Playwright; a skip is not a failure.

## Notes

- `public/lc-application.schema.json` and `src/form/lc-validate.generated.js` are fixed files now. The tool that regenerated them was removed; if you change the LC form in `src/lc.ts`, the schema test will fail until you update them by hand. Only the schema has a test; the validator has no staleness test, so update `lc-validate.generated.js` by hand too after changing `src/lc.ts`.
- The site is also deployed to GitHub Pages by `.github/workflows/pages.yml` on every push to `main`.
