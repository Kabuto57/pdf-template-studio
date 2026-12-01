# Run PDF Template Studio on a laptop where you can only copy text

For a laptop that cannot download files or use git, but can open github.com, has **Node.js** (the `npm` command) and **Python** (the `py` command).
You copy a few text pages from GitHub into files, run one command, and from then on the Studio runs on your own laptop, with no internet.
PDFs you download from it are made on your laptop, so the download works.

## One-time setup (about 10 minutes)

1. Make a folder, for example `C:\studio-setup`. Everything below goes into it.
2. Copy **unpack.py**:
   1. On GitHub open `laptop/unpack.py`, then click the **Raw** button (top right of the file).
   2. Click in the page, press **Ctrl+A** (select all), then **Ctrl+C** (copy).
   3. Open **Notepad**, press **Ctrl+V**, then **File > Save As**. Folder: `C:\studio-setup`. File name: `unpack.py`. Save as type: **All files**. Encoding: **UTF-8**.
3. Copy the parts, one by one, the same way: `studio-part-1.txt`, `studio-part-2.txt`, `studio-part-3.txt` (the same folder `laptop/`; use **Raw**, **Ctrl+A**, **Ctrl+C**, paste in Notepad, save with exactly that name, type **All files**). Check the number of parts on GitHub: the folder holds `studio-part-1.txt` up to the last one.
   - Careful: the name must end in `.txt`, not `.txt.txt`. Keep "Save as type" on **All files** and type the full name.
   - Each part is long (about 800 KB). That is normal. Wait until the page has fully loaded before Ctrl+A.
4. Open a **Command Prompt** (Start menu, type `cmd`, Enter) and run:

   ```
   cd /d C:\studio-setup
   py unpack.py --run
   ```

   It checks every part, writes the project into `C:\studio-setup\pdf-template-studio`, installs what it needs (`npm ci`), builds it (`npm run build`), and starts the Studio. This takes a few minutes the first time.
5. Open **http://localhost:8080/studio.html** in your browser. Leave the Command Prompt window open while you use it (Ctrl+C in it stops the Studio).

If `py unpack.py` stops with a message starting **STOP**, nothing was written. The message names the part that was damaged while copying (for example `studio-part-2.txt is damaged`). Copy just that part again and re-run the same command.

If a part looks cut off when you copy it from GitHub's raw view (the end is missing, or `unpack.py` says the last part is cut short), tell the maintainer: they lower `PART_BUDGET` in `scripts/make-laptop-bundle.mjs` and regenerate smaller parts.

## Next times

```
cd /d C:\studio-setup\pdf-template-studio
py -m http.server 8080 --bind 127.0.0.1 -d dist
```

then open http://localhost:8080/studio.html. Other pages: `/fill/` and `/trade-ops/` on the same address.

## When the Studio is updated

Copy the new `studio-part-*.txt` files over the old ones (and `unpack.py` if it changed), then:

```
cd /d C:\studio-setup
py unpack.py --update --run
```

`--update` replaces the project files in the existing folder and **removes project files that the new version no longer has** (it lists each one it removed). It only touches the project's own folders (`src`, `public`, `countries`, `forms`, `fill`, `trade-ops`, `pdfbuild`) and its top-level config and page files; `node_modules`, `dist` and anything else you put there are left alone. Your downloaded PDFs are elsewhere and are not touched.

## Without `--run`

`py unpack.py` alone only unpacks and prints the three commands to run by hand (`npm ci`, `npm run build`, `py -m http.server 8080 --bind 127.0.0.1 -d dist`).
`py unpack.py --out D:\somewhere` puts the project in another folder.

## For the maintainer

The parts are generated, never edited by hand: `npm run laptop` rewrites `laptop/studio-part-*.txt` from the repo, and `tests/laptop-bundle.test.ts` fails if they are out of date. Run `npm run laptop` and commit the parts after any change under `src/`, `public/`, `countries/`, `forms/`, `fill/`, `trade-ops/`, `pdfbuild/`, the `.html` pages or the package files.
The parts hold only what is needed to build and run (not `tests/`, `scripts/`, `.github/`).
