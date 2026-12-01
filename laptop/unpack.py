"""Rebuild PDF Template Studio from the copied text parts (studio-part-1.txt, studio-part-2.txt, ...).

Standard library only, Python 3.8+.  Usage (Windows):   py unpack.py            then follow the printed steps
    py unpack.py --out some-folder      choose the folder (default: pdf-template-studio next to this file)
    py unpack.py --update               overwrite the files in an existing folder (newer parts) and remove project
                                        files the new parts no longer have (never node_modules, dist or anything else)
    py unpack.py --run                  unpack, then npm ci, npm run build, and start the Studio on port 8080

Everything is checked BEFORE anything is written: every part's checksum, every file's checksum, every path.
If one character was damaged while copying, it stops and names the part (or file).
"""
import argparse
import base64
import binascii
import hashlib
import os
import re
import shutil
import subprocess
import sys
import zlib
from pathlib import Path

MAX_PART_BYTES = 4_000_000  # parts are ~800 KB; a bigger file is not one of ours
MAX_FILES = 2000
MAX_FILE_BYTES = 30_000_000
MAX_TOTAL_BYTES = 150_000_000
HEAD = re.compile(r"^PTS-BUNDLE 1 part (\d+) of (\d+) sha256 ([0-9a-f]{64})$")
FILE_HEAD = re.compile(r"^@@ ([0-9a-f]{64}) (\d+) (\S+)$")
PATH_OK = re.compile(r"^[A-Za-z0-9._@+-]+(/[A-Za-z0-9._@+-]+)*$")  # no drive, backslash, leading slash, spaces
# --update removes files the bundle no longer has, but only inside these (never node_modules/, dist/ or anything else)
MANAGED_DIRS = ("src", "public", "countries", "forms", "fill", "trade-ops", "pdfbuild")
MANAGED_ROOT = re.compile(r"^(package\.json|package-lock\.json|vite\.config\.ts|tsconfig\.json|[^/]+\.html)$")
UTF16_BOMS = (bytes([255, 254]), bytes([254, 255]))  # Notepad's "Unicode" save


class Stop(Exception):
    pass


def read_part(path):
    """-> (number, total, body lines). Tolerates CRLF, BOM, UTF-16 (Notepad), blank lines, trailing spaces."""
    name = path.name
    with open(str(path), "rb") as f:
        raw = f.read(MAX_PART_BYTES + 1)
    if len(raw) > MAX_PART_BYTES:
        raise Stop("%s is far too big to be one of the parts. Copy it again." % name)
    try:
        text = raw.decode("utf-16" if raw[:2] in UTF16_BOMS else "utf-8-sig")
    except UnicodeDecodeError:
        raise Stop("%s is not plain text. Save it in Notepad as UTF-8 and try again." % name)
    lines = [l.strip() for l in text.splitlines() if l.strip()]
    m = HEAD.match(lines[0]) if lines else None
    if not m:
        raise Stop("%s is damaged: its first line (PTS-BUNDLE ...) is missing or changed. Copy that page again, from the very top." % name)
    num, total, want = int(m.group(1)), int(m.group(2)), m.group(3)
    body = lines[1:]
    if hashlib.sha256(("\n".join(body) + "\n").encode()).hexdigest() != want:
        raise Stop("%s is damaged: part %d was not copied exactly (checksum mismatch). Delete it and copy that page again." % (name, num))
    if name != "studio-part-%d.txt" % num:
        raise Stop("%s holds part %d. Rename it to studio-part-%d.txt (or copy the right page into it)." % (name, num, num))
    return num, total, body


def load_parts(folder):
    found = sorted(folder.glob("studio-part-*.txt"))
    if not found:
        raise Stop("No studio-part-1.txt, studio-part-2.txt ... found next to unpack.py (%s)." % folder)
    parsed = {}
    for p in found:
        num, total, body = read_part(p)
        parsed[num] = (total, body)
    totals = {t for t, _ in parsed.values()}
    if len(totals) != 1:
        raise Stop("The parts come from different copies (they disagree on how many parts there are). Copy them all again.")
    total = totals.pop()
    for k in range(1, total + 1):
        if k not in parsed:
            raise Stop("studio-part-%d.txt is missing (there should be %d parts)." % (k, total))
    return [(k, parsed[k][1]) for k in range(1, total + 1)]


def unpack_files(parts):
    """-> [(path, bytes)], fully verified; raises Stop."""
    files, seen, total_bytes = [], set(), 0
    cur = None  # [sha, size, path, part, b64 chunks]
    ended = False

    def finish():
        nonlocal total_bytes
        sha, size, path, part, chunks = cur
        where = "%s (in studio-part-%d.txt)" % (path, part)
        try:
            packed = base64.b64decode("".join(chunks), validate=True)
            d = zlib.decompressobj()
            data = d.decompress(packed, size + 1)  # capped: a small input cannot balloon
            if not d.eof or d.unused_data or len(data) != size:
                raise ValueError
        except (binascii.Error, zlib.error, ValueError):
            raise Stop("The file %s is damaged (it does not unpack). Copy that part again." % where)
        if hashlib.sha256(data).hexdigest() != sha:
            raise Stop("The file %s is damaged (checksum mismatch). Copy that part again." % where)
        total_bytes += size
        if total_bytes > MAX_TOTAL_BYTES:
            raise Stop("The bundle unpacks to far more data than expected. Refusing.")
        files.append((path, data))

    for part, body in parts:
        for line in body:
            if ended:
                raise Stop("studio-part-%d.txt has text after the end of the bundle." % part)
            if line.startswith("@@ END"):
                if cur:
                    finish()
                    cur = None
                if line != "@@ END %d" % len(files):
                    raise Stop("studio-part-%d.txt: the bundle ends with the wrong number of files." % part)
                ended = True
            elif line.startswith("@@"):
                m = FILE_HEAD.match(line)
                if not m:
                    raise Stop("studio-part-%d.txt has a damaged line starting with @@." % part)
                if cur:
                    finish()
                sha, size, path = m.group(1), int(m.group(2)), m.group(3)
                if (not PATH_OK.match(path) or any(s in (".", "..") for s in path.split("/"))
                        or path.lower() in seen or len(files) >= MAX_FILES or size > MAX_FILE_BYTES):
                    raise Stop("Refusing the file path %r in studio-part-%d.txt (not a safe relative path)." % (path, part))
                seen.add(path.lower())
                cur = [sha, size, path, part, []]
            elif cur is None:
                raise Stop("studio-part-%d.txt has data outside any file." % part)
            else:
                cur[4].append(line)
    if not ended:
        raise Stop("The bundle has no end marker: the last part is cut short. Copy the last part again.")
    return files


def write_files(files, out, update):
    if out.is_symlink() or (out.exists() and not out.is_dir()):
        raise Stop("%s exists and is not a folder." % out)
    if out.exists() and any(out.iterdir()) and not update:
        raise Stop("The folder %s is not empty. Use --update to overwrite its files, or --out other-folder." % out)
    out.mkdir(parents=True, exist_ok=True)
    root = out.resolve()
    for path, data in files:
        dest = root.joinpath(*path.split("/"))
        dest.parent.mkdir(parents=True, exist_ok=True)
        parent = dest.parent.resolve()  # follows symlinks: must still be inside root
        if dest.is_symlink() or (parent != root and root not in parent.parents):
            raise Stop("Refusing to write %s: it would leave the folder." % path)
        with open(str(dest), "wb") as f:
            f.write(data)
    return remove_stale(root, {p for p, _ in files}) if update else []


def remove_stale(root, keep):
    """Remove project files (inside MANAGED_DIRS and the root config files) that the bundle does not have."""
    gone = []
    for name in sorted(p.name for p in root.iterdir()):
        p = root / name
        if p.is_symlink() or not p.is_dir():
            if MANAGED_ROOT.match(name) and name not in keep:
                p.unlink()
                gone.append(name)
        elif name in MANAGED_DIRS:
            for here, dirs, names in os.walk(str(p), topdown=False, followlinks=False):
                for n in names + [d for d in dirs if os.path.islink(os.path.join(here, d))]:
                    f = os.path.join(here, n)
                    rel = os.path.relpath(f, str(root)).replace(os.sep, "/")
                    if rel not in keep:
                        os.unlink(f)
                        gone.append(rel)
                if not os.listdir(here):
                    os.rmdir(here)
    return gone


def main(argv=None):
    ap = argparse.ArgumentParser(description="Rebuild PDF Template Studio from the copied parts.")
    ap.add_argument("--out", help="target folder (default: pdf-template-studio next to this file)")
    ap.add_argument("--update", action="store_true", help="overwrite files in an existing folder")
    ap.add_argument("--run", action="store_true", help="then run npm ci, npm run build and start the Studio")
    ap.add_argument("--parts", help="folder holding the parts (default: next to this file)")
    a = ap.parse_args(argv)
    here = Path(__file__).resolve().parent
    out = Path(a.out) if a.out else here / "pdf-template-studio"
    try:
        files = unpack_files(load_parts(Path(a.parts) if a.parts else here))
        removed = write_files(files, out, a.update)
    except Stop as e:
        print("\nSTOP: %s\nNothing was %s.\n" % (e, "changed" if a.update else "written"), file=sys.stderr)
        return 1
    print("OK: %d files unpacked into %s" % (len(files), out))
    for r in removed:
        print("Removed (no longer part of the Studio): %s" % r)
    if not a.run:
        print("\nNext, in a command prompt:\n  cd /d %s\n  npm ci\n  npm run build\n  py -m http.server 8080 --bind 127.0.0.1 -d dist\n"
              "Then open http://localhost:8080/studio.html" % out)
        return 0
    npm = shutil.which("npm")
    if not npm:
        print("STOP: npm was not found. Install Node.js, then run again.", file=sys.stderr)
        return 1
    for s in (["ci"], ["run", "build"]):
        if subprocess.call([npm] + s, cwd=str(out)) != 0:
            print("STOP: 'npm %s' failed (see above)." % " ".join(s), file=sys.stderr)
            return 1
    print("\nOpen http://localhost:8080/studio.html  (press Ctrl+C to stop)")
    return subprocess.call([sys.executable, "-m", "http.server", "8080", "--bind", "127.0.0.1", "-d", "dist"], cwd=str(out))


if __name__ == "__main__":
    sys.exit(main())
