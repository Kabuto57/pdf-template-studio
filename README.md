# PDF Template Studio

Design a trade form, fill it in, and download it as a PDF. Everything runs in your browser; nothing is sent anywhere.

## What is in here

| Page | What it does |
|---|---|
| **Template Studio** (`studio.html`) | Pick a form, edit it, preview it, and download PDFs: the blank form, a filled form, the **Main-menu PDF** (all 13 trade forms in one file). |
| **Fill online** (`fill/`) | Fill in a trade form in the browser, check it, and print it with its QR code. |
| **Trade Ops workbench** (`trade-ops/`) | Drop in filled PDFs (or scans); it reads the QR code and checks the answers. |

Other folders: `src/` the code, `countries/` per-country form settings, `forms/` form descriptions for the workbench, `public/` static files (the LC form's JSON schema), `tests/` the checks, `scripts/` the two update scripts below.

## Work laptop (copy-paste only)

If your laptop cannot download files or use git but can open github.com (and has Node.js and Python), follow [laptop/README.md](laptop/README.md): you copy a few text files from GitHub, run `py unpack.py --run`, and the Studio then runs on your laptop at http://localhost:8080/studio.html with no internet. Maintainers: `npm run laptop` regenerates `laptop/studio-part-*.txt`.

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

- **The toolbar.** The dark bar under the top bar always shows the selection's numbers in plain words ("Width: half the row (6 of 12 columns)", "Answer box: 3 of 6 columns", "Up to 35 characters", "Minimum height 150 points") and its controls. It is docked there so it never covers a question.
- **Question width.** Drag the left or right edge of a selected question. It snaps to the 12-column grid and a label shows the new width. Or use **Width** in the toolbar, or the Left / Right arrow keys.
- **Answer box length.** The round handle on the answer box shortens the box ("Answer box: 3 of 6 columns"); the question keeps its width. Or use **Answer box** in the toolbar (Shift + Left / Right). **Most characters** is in the toolbar too, beside the width.
- **Paragraph height.** Drag the bottom edge of a paragraph box.
- **Sections (the outer box).** Drag the right or left edge to make a section half or whole page; drag the bottom edge to give it more height (blank space at the bottom). The toolbar has Width, Minimum height and Title.
- **Guides.** While you drag, pink lines show when an edge lines up with another box or with the section's edge or centre, and an edge near one snaps to it.
- **Rename in place.** Double-click a question's wording or a section's title, type, press Enter to save or Esc to cancel. Undo (Ctrl/Cmd + Z) brings it back.
- **Outline (left).** Pages, then sections, then questions. Click one to select it on the page; drag a row to move it. **Lock** keeps one from being moved or resized in the Studio: no handles, a drag does nothing, and the toolbar, the Properties panel and the arrow keys leave its width, height and place alone (wording, Mandatory, Duplicate and Delete still work). A locked section is remembered by its title ("Title #2" for the second one with that title); the lock is not saved in the form.
- **Zoom and pan.** 50% to 200%: Ctrl/Cmd + mouse wheel, or Ctrl/Cmd + `+` / `-`; Ctrl/Cmd + `0` fits the width. Hold Space and drag (or drag with the middle button) to move around the page.
- **Other keys.** Delete removes, Esc deselects, Up / Down arrows (or Alt + Up / Down) move earlier or later, Ctrl/Cmd + D duplicates.

**The top bar and the Design screen.** Left: **Form** (what you are editing) and **Version** (Base, or a country). Right: one **Download** menu (this form as a PDF, the whole smart form as the main-menu PDF, the form file for lc-form, and the Base or country changes file), each with a one-line description. **Save filled PDF** appears only on the Fill step. The line under the bar says what you are editing and where the changes go, and whether they have been downloaded.

### How the Design screen follows structure, transparency, clarity, support
- **Structure.** One bar, left to right: what you edit (Form, Version), then what you take away (Download). The three steps stay 1 Design, 2 Fill, 3 Extract. Fill's own button lives on Fill. The sample filled PDFs are gone; the Studio only makes the forms.
- **Transparency.** A line under the bar always says "Editing Base - changes reach every country" or "Editing HK only - Base changes still flow in", that it is saved in this browser, and whether the changes file has been downloaded. It is honest about a limit: browser storage is not the repo, so nothing is kept until the changes file is committed.
- **Clarity.** A refused change gives one short sentence and a **Why?** that opens the full list; messages wrap and never run off the screen. Buttons say what they give you ("Form file for lc-form", "Base changes file"). The selection's numbers use plain words ("Width: 5 of 12 columns").
- **Support.** In Base and in a country, what the changes file cannot hold is switched off with a tooltip that says why (section titles, notes, kinds, buttons, order and deleting; answer type, key, format, conditions; new sections and buttons; form-level settings), instead of being offered and then undone. The refusal message is only a safety net, reached for example by editing the form file text directly.
- **Selection.** A selected section stays underneath its questions, so you can select a section and then click a question inside it.
- **Not done yet.** The PDF forms' own design (the printed layout) is a separate item; the lists of what is switched off were checked by hand, not generated from the record code, so a new kind of change in `src/countries/merge.ts` needs its control switched off here too.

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
