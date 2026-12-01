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

## Editing a form on the page (for the business team)

Open the Studio, pick a form, and work on the page itself. Click a question or a section heading to select it. Everything is in plain words; nothing here can break the form's style.

- **The toolbar.** The dark bar under the top bar always shows the selection's numbers in plain words ("Width: half the row (6 of 12)", "Answer box: 3 of 6 columns", "Up to 35 characters", "Minimum height 150 points") and its controls. It is docked there so it never covers a question.
- **Question width.** Drag the left or right edge of a selected question. It snaps to the 12-column grid and a label shows the new width. Or use **Width** in the toolbar, or the Left / Right arrow keys.
- **Answer box length.** The round handle on the answer box shortens the box ("Answer box: 3 of 6 columns"); the question keeps its width. Or use **Answer box** in the toolbar (Shift + Left / Right). **Most characters** is in the toolbar too, beside the width.
- **Paragraph height.** Drag the bottom edge of a paragraph box.
- **Sections (the outer box).** Drag the right or left edge to make a section half or whole page; drag the bottom edge to give it more height (blank space at the bottom). The toolbar has Width, Minimum height and Title.
- **Guides.** While you drag, pink lines show when an edge lines up with another box or with the section's edge or centre, and an edge near one snaps to it.
- **Rename in place.** Double-click a question's wording or a section's title, type, press Enter to save or Esc to cancel. Undo (Ctrl/Cmd + Z) brings it back.
- **Outline (left).** Pages, then sections, then questions. Click one to select it on the page; drag a row to move it. **Lock** keeps one from being moved or resized in the Studio: no handles, a drag does nothing, and the toolbar, the Properties panel and the arrow keys leave its width, height and place alone (wording, Mandatory, Duplicate and Delete still work). A locked section is remembered by its title ("Title #2" for the second one with that title); the lock is not saved in the form.
- **Zoom and pan.** 50% to 200%: Ctrl/Cmd + mouse wheel, or Ctrl/Cmd + `+` / `-`; Ctrl/Cmd + `0` fits the width. Hold Space and drag (or drag with the middle button) to move around the page.
- **Other keys.** Delete removes, Esc deselects, Up / Down arrows (or Alt + Up / Down) move earlier or later, Ctrl/Cmd + D duplicates.

**What is saved on the lc-form forms.** In Base and in a country version these edits are saved and flow into the form (country over Base over lc-form): a question's wording, mandatory, most characters, options, width, answer box length and paragraph height; hiding, adding and moving questions; a section's width and minimum height. Left out (refused with a message, "That change cannot be saved in Base"): a section's title, note or kind, adding, removing or reordering sections, new-page and buttons, an answer type, and new conditions. On other forms every edit is kept, and the form file it writes carries `cols`, `box`, `height`, `min_height` and `width`.

**Country files.** `countries/BASE.json` and `countries/<CC>.json` list only what differs. Besides `hide`, `change` (`label`, `required`, `max`, `options`) and `add`, a form can hold: `change.<question>.cols | box | height` (a number, or `null` to go back to automatic); `sections` keyed by section title (the second section with a title is `"Title #2"`): `{ "width": "auto" | "half" | "full", "min_height": 150 | null }`; and `move`: `[{ "id": "q", "after": "other" }]` (just after that question, in any section) or `[{ "id": "q", "section": "Title" }]` (at the start of that section). Order of merging: change, sections, move, add, hide. A name that no longer matches the form is reported as stale and ignored. Any of these makes the form a country version (the QR version reads `v1.0-HK`).

**Known gaps in this first version.**
- Dragging a left edge sets the same width as the right edge; the dashed preview keeps the left edge in place instead of growing leftwards, because the layout decides where a question sits.
- Guides show when resizing and when dragging a question; moving a whole section shows only its drop line.
- Arrow keys: Left / Right change width one column (a section: half or whole page), Up / Down reorder; they do not move a box freely, because the form lays itself out.
- Sections are half or whole page only (no other fractions), and the grid stays at 12 columns.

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
