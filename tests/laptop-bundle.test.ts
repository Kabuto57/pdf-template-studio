// laptop/ holds the Studio as text parts a person can copy from github.com by hand, and unpack.py that rebuilds it.
// These tests: the committed parts are up to date (`npm run laptop` rewrites them), they unpack to exactly the repo's files,
// and damage (one changed character, a missing part, a cut-short part, an unsafe path) stops unpack.py with a plain message.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, describe, expect, it } from "vitest";

const LAPTOP = resolve(__dirname, "../laptop");
const REPO = resolve(__dirname, "..");
const gen = await import(pathToFileURL(resolve(REPO, "scripts/make-laptop-bundle.mjs")).href);
const PY = ["python3", "python", "py"].find(c => spawnSync(c, ["-c", "import sys; assert sys.version_info >= (3, 8)"]).status === 0);
const made: string[] = [];
const tmp = () => { const d = mkdtempSync(join(tmpdir(), "laptop-")); made.push(d); return d; };
afterAll(() => made.forEach(d => rmSync(d, { recursive: true, force: true })));

type Part = { name: string; text: string };
type RepoFile = { path: string; data: Buffer };
/** A folder with unpack.py and the given parts, as the user would have it. */
function folder(parts: Part[]) {
  const d = tmp();
  cpSync(join(LAPTOP, "unpack.py"), join(d, "unpack.py"));
  for (const p of parts) writeFileSync(join(d, p.name), p.text);
  return d;
}
const committed = (): Part[] => readdirSync(LAPTOP).filter(f => /^studio-part-\d+\.txt$/.test(f)).sort()
  .map(name => ({ name, text: readFileSync(join(LAPTOP, name), "utf8") }));
const unpack = (d: string, ...args: string[]) => {
  const out = join(d, "out");
  const r = spawnSync(PY!, ["-I", join(d, "unpack.py"), "--out", out, ...args], { encoding: "utf8" });
  return { out, code: r.status, err: r.stderr };
};
/** Same, but inside one Python process where `setup` (Python statements) runs first: override a limit, wrap zlib. Prints what `setup` leaves in `seen`. */
const unpackWith = (d: string, setup: string, ...args: string[]) => {
  const out = join(d, "out");
  const code = ["import sys", `sys.path.insert(0, ${JSON.stringify(d)})`, "import unpack", "seen = []", setup, `rc = unpack.main(${JSON.stringify(["--out", out, ...args])})`, "print('SEEN', seen)", "sys.exit(rc)"].join(NL);
  const r = spawnSync(PY!, ["-I", "-c", code], { encoding: "utf8" });
  return { out, code: r.status, err: r.stderr, stdout: r.stdout };
};
const hasFiles = (d: string) => existsSync(d) && readdirSync(d).length > 0;
const NL = String.fromCharCode(10);
const CR = String.fromCharCode(13);
/** A one-part bundle with a correct part checksum around the given body lines (to forge damage the part checksum cannot see). */
const forge = (body: string[], num = 1, total = 1): Part => {
  const b = body.join(NL) + NL;
  return { name: `studio-part-${num}.txt`, text: `PTS-BUNDLE 1 part ${num} of ${total} sha256 ${createHash("sha256").update(b).digest("hex")}${NL}${b}` };
};
/** The body lines (without the part line) of a one-part bundle of these files. */
const bodyOf = (files: RepoFile[]) => (gen.buildParts(files) as Part[])[0].text.split(NL).slice(1, -1);
const hello = (path = "a.txt", text = "hello"): RepoFile => ({ path, data: Buffer.from(text) });

describe("laptop bundle", () => {
  it("has parts, each small enough to copy in one go", () => {
    const parts = committed();
    expect(parts.length).toBeGreaterThan(0);
    parts.forEach((p, i) => { expect(p.name).toBe(`studio-part-${i + 1}.txt`); expect(p.text.length).toBeLessThan(900_000); });
  });

  it("holds only what the build needs", () => {
    const paths: string[] = gen.repoFiles().map((f: RepoFile) => f.path);
    expect(paths).toContain("package-lock.json");
    expect(paths).toContain("studio.html");
    for (const p of paths) expect(p, p).not.toMatch(/^(tests|scripts|\.github|laptop)\/|README/);
    const pkg = JSON.parse((gen.repoFiles() as RepoFile[]).find(f => f.path === "package.json")!.data.toString());
    expect(pkg.scripts.build).toBeDefined();
    expect(pkg.scripts.laptop).toBeUndefined(); // the laptop has no scripts/ folder to run it
  });

  it.skipIf(!PY)("committed parts are up to date: they unpack to the repo's files, byte for byte (run `npm run laptop`)", () => {
    const { out, code, err } = unpack(folder(committed()));
    expect(err).toBe("");
    expect(code).toBe(0);
    const want = gen.repoFiles() as RepoFile[];
    const got: string[] = [];
    const walk = (rel: string) => { for (const e of readdirSync(join(out, rel), { withFileTypes: true })) e.isDirectory() ? walk(join(rel, e.name)) : got.push(join(rel, e.name).split("\\").join("/")); };
    walk("");
    expect(got.sort()).toEqual(want.map(f => f.path));
    for (const f of want) expect(readFileSync(join(out, f.path)).equals(f.data), f.path).toBe(true);
  });

  it.skipIf(!PY)("a fresh generation unpacks to the same files (round trip, files cut across many small parts)", () => {
    const want = gen.repoFiles() as RepoFile[];
    const { out, code } = unpack(folder(gen.buildParts(want, 50_000)));
    expect(code).toBe(0);
    for (const f of want) expect(readFileSync(join(out, f.path)).equals(f.data), f.path).toBe(true);
  });

  it.skipIf(!PY)("one changed character stops it and names the part; nothing is written", () => {
    const parts = committed();
    const t = parts[1].text;
    const i = t.indexOf(NL, 400) + 5; // inside a data line of part 2
    parts[1] = { ...parts[1], text: t.slice(0, i) + (t[i] === "A" ? "B" : "A") + t.slice(i + 1) };
    const r = unpack(folder(parts));
    expect(r.code).toBe(1);
    expect(r.err).toContain("studio-part-2.txt is damaged");
    expect(hasFiles(r.out)).toBe(false);
  });

  it.skipIf(!PY)("damage the part checksum cannot see is caught by the file checksum", () => {
    const [p] = gen.buildParts([{ path: "a.txt", data: Buffer.from("hello") }]) as Part[];
    const body = p.text.split(NL).slice(1, -1);
    body[0] = body[0].replace(/^@@ [0-9a-f]{64}/, "@@ " + "0".repeat(64));
    const r = unpack(folder([forge(body)]));
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/a\.txt \(in studio-part-1\.txt\) is damaged/);
  });

  it.skipIf(!PY)("a missing part, a cut-short part and a misnamed part are named", () => {
    const parts = gen.buildParts(gen.repoFiles(), 300_000) as Part[]; // however many parts the real bundle has, test with several
    expect(parts.length).toBeGreaterThan(2);
    let r = unpack(folder([parts[0], parts[2]]));
    expect(r.err).toContain("studio-part-2.txt is missing");
    const cut = parts[parts.length - 1];
    r = unpack(folder([...parts.slice(0, -1), { ...cut, text: cut.text.slice(0, cut.text.length >> 1) }]));
    expect(r.code).toBe(1);
    expect(r.err).toContain(cut.name);
    r = unpack(folder([parts[0], { name: "studio-part-2.txt", text: parts[2].text }, parts[2]]));
    expect(r.err).toContain("studio-part-2.txt holds part 3");
  });

  it.skipIf(!PY)("refuses paths that leave the folder, and writes nothing", () => {
    for (const path of ["../evil.txt", "/abs.txt", "C:/win.txt", "a\\b.txt", "a/../../b.txt", "a/./b.txt", "x y.txt", "a//b.txt"]) {
      const d = folder(gen.buildParts([{ path: "ok.txt", data: Buffer.from("x") }, { path, data: Buffer.from("evil") }]));
      const r = unpack(d);
      expect(r.code, path).toBe(1);
      expect(r.err, path).toMatch(/not a safe relative path|damaged line/);
      expect(hasFiles(r.out), path).toBe(false);
      expect(existsSync(join(d, "evil.txt"))).toBe(false);
    }
  });

  it.skipIf(!PY)("refuses to write through a symlink inside an existing folder (--update)", () => {
    const d = folder(gen.buildParts([{ path: "sub/f.txt", data: Buffer.from("x") }]));
    const outside = tmp();
    mkdirSync(join(d, "out"));
    symlinkSync(outside, join(d, "out", "sub"));
    const r = unpack(d, "--update");
    expect(r.code).toBe(1);
    expect(r.err).toContain("would leave the folder");
    expect(readdirSync(outside)).toEqual([]);
    expect(lstatSync(join(d, "out", "sub")).isSymbolicLink()).toBe(true);
  });

  it.skipIf(!PY)("refuses a non-empty folder unless --update; tolerates Windows line ends and a BOM", () => {
    const crlf = committed().map(p => ({ ...p, text: "\ufeff" + p.text.split(NL).join(CR + NL) }));
    const d = folder(crlf);
    expect(unpack(d).code).toBe(0);
    const again = unpack(d);
    expect(again.code).toBe(1);
    expect(again.err).toContain("not empty");
    expect(unpack(d, "--update").code).toBe(0);
  });

  it.skipIf(!PY)("a small input cannot unpack to more than it says (decompression bomb): inflation is capped at the declared size + 1", () => {
    const body = bodyOf([{ path: "big.bin", data: Buffer.alloc(5_000_000) }]); // 5 MB of zeros deflates to a few KB
    body[0] = body[0].replace(" 5000000 ", " 10 ");
    const setup = ["real = unpack.zlib.decompressobj", "class Spy:", "  def __init__(s): s.o = real()", "  def __getattr__(s, n): return getattr(s.o, n)",
      "  def decompress(s, data, max_length=0): seen.append(max_length); return s.o.decompress(data, max_length)", "unpack.zlib.decompressobj = Spy"].join(NL);
    const r = unpackWith(folder([forge(body)]), setup);
    expect(r.code).toBe(1);
    expect(r.err).toContain("big.bin");
    expect(r.stdout).toContain("SEEN [11]"); // never asked zlib for more than size + 1 bytes
  });

  it.skipIf(!PY)("guards against forged bundles (each has a test that goes red when it is deleted)", () => {
    const fails = (name: string, r: { code: number | null; err: string }, msg: string) => {
      expect(r.code, name).toBe(1);
      expect(r.err, name).toMatch(new RegExp(msg));
    };
    const body1 = bodyOf([hello()]); // [@@ header, data..., @@ END 1]
    const end = body1.length - 1;
    fails("text after END", unpack(folder([forge([...body1, "AAAA"])])), "text after the end");
    fails("END count", unpack(folder([forge([...body1.slice(0, end), "@@ END 2"])])), "wrong number of files");
    fails("no END", unpack(folder([forge(body1.slice(0, end))])), "no end marker");
    fails("data outside file", unpack(folder([forge(["AAAA", ...body1])])), "outside any file");
    fails("damaged @@ line", unpack(folder([forge(["@@ nonsense", ...body1])])), "damaged line");
    // base64 with a character outside the alphabet: Python would silently skip it without validate=True
    const bad = [...body1]; bad[1] = bad[1].slice(0, 3) + "!" + bad[1].slice(3);
    fails("base64 validate", unpack(folder([forge(bad)])), "a.txt .* is damaged");
    // paths that differ only by case clash on Windows
    fails("case-insensitive duplicate", unpack(folder(gen.buildParts([hello("A.txt"), hello("a.txt")]))), "not a safe relative path");
    fails("totals disagree", unpack(folder([forge(body1.slice(0, 1), 1, 2), forge(body1.slice(1), 2, 3)])), "different copies");
    fails("no parts", unpack(folder([])), "No studio-part-1.txt");
    const d = folder([]); writeFileSync(join(d, "studio-part-1.txt"), Buffer.from([0x80, 0x81]));
    fails("not text", unpack(d), "not plain text");
    fails("part too big", unpackWith(folder(committed()), "unpack.MAX_PART_BYTES = 1000"), "far too big");
    // limits (lowered for the test)
    fails("MAX_FILES", unpackWith(folder(gen.buildParts([hello("a.txt"), hello("b.txt")])), "unpack.MAX_FILES = 1"), "not a safe relative path");
    fails("MAX_FILE_BYTES", unpackWith(folder(gen.buildParts([hello()])), "unpack.MAX_FILE_BYTES = 2"), "not a safe relative path");
    fails("MAX_TOTAL_BYTES", unpackWith(folder(gen.buildParts([hello()])), "unpack.MAX_TOTAL_BYTES = 2"), "far more data");
    const f = folder(gen.buildParts([hello()])); writeFileSync(join(f, "out"), "x"); // the target is a file, not a folder
    fails("out is a file", unpack(f), "not a folder");
  });

  it.skipIf(!PY)("reads parts saved as UTF-16 (Notepad's 'Unicode'), little and big endian", () => {
    for (const be of [false, true]) {
      const [p] = gen.buildParts([hello()]) as Part[];
      const le = Buffer.from("﻿" + p.text, "utf16le");
      const d = folder([]);
      writeFileSync(join(d, p.name), be ? Buffer.from(le).swap16() : le);
      const r = unpack(d);
      expect(r.code, String(be)).toBe(0);
      expect(readFileSync(join(r.out, "a.txt"), "utf8")).toBe("hello");
    }
  });

  it.skipIf(!PY)("refuses to write over a symlinked file, and nothing outside the folder changes", () => {
    const d = folder(gen.buildParts([hello()]));
    const outside = join(tmp(), "secret.txt");
    writeFileSync(outside, "keep");
    mkdirSync(join(d, "out"));
    symlinkSync(outside, join(d, "out", "a.txt"));
    const r = unpack(d, "--update");
    expect(r.code).toBe(1);
    expect(r.err).toContain("would leave the folder");
    expect(readFileSync(outside, "utf8")).toBe("keep");
  });

  it.skipIf(!PY)("--update removes project files the new parts no longer have, and only those", () => {
    const d = folder(gen.buildParts([hello("src/keep.ts"), hello("package.json", "{}"), hello("studio.html", "x")]));
    const out = join(d, "out");
    for (const [p, t] of [["src/stale.ts", "old"], ["src/deep/er/stale.ts", "old"], ["public/old.json", "old"], ["old.html", "old"], ["vite.config.ts", "old"],
      ["node_modules/pkg/index.js", "mine"], ["dist/index.html", "mine"], ["notes.txt", "mine"], ["mydir/file.txt", "mine"]]) {
      mkdirSync(join(out, p.split("/").slice(0, -1).join("/") || "."), { recursive: true });
      writeFileSync(join(out, p), t);
    }
    const outside = tmp(); writeFileSync(join(outside, "x.txt"), "outside");
    symlinkSync(outside, join(out, "src", "linkdir")); // a symlink in a managed folder is removed as a link; its target is never touched
    const r = unpack(d, "--update");
    expect(r.code).toBe(0);
    expect(r.err).toBe("");
    const left = (rel: string) => existsSync(join(out, rel));
    for (const gone of ["src/stale.ts", "src/deep", "public", "old.html", "vite.config.ts", "src/linkdir"]) expect(left(gone), gone).toBe(false);
    for (const kept of ["src/keep.ts", "package.json", "studio.html", "node_modules/pkg/index.js", "dist/index.html", "notes.txt", "mydir/file.txt"]) expect(left(kept), kept).toBe(true);
    expect(readFileSync(join(outside, "x.txt"), "utf8")).toBe("outside");
  });

  it.skipIf(!PY)("--update says what it removed; a plain unpack removes nothing", () => {
    const d = folder(gen.buildParts([hello("src/keep.ts")]));
    mkdirSync(join(d, "out/src"), { recursive: true });
    writeFileSync(join(d, "out/src/stale.ts"), "old");
    expect(unpack(d).code).toBe(1); // not empty, no --update
    expect(existsSync(join(d, "out/src/stale.ts"))).toBe(true);
    const r = spawnSync(PY!, ["-I", join(d, "unpack.py"), "--out", join(d, "out"), "--update"], { encoding: "utf8" });
    expect(r.stdout).toContain("Removed (no longer part of the Studio): src/stale.ts");
  });

  it.skipIf(!PY)("a part whose first line was lost is named, not a crash", () => {
    const [p] = gen.buildParts([hello()]) as Part[];
    const r = unpack(folder([{ name: p.name, text: p.text.split(NL).slice(1).join(NL) }]));
    expect(r.code).toBe(1);
    expect(r.err).toContain("studio-part-1.txt is damaged: its first line");
    expect(r.err).not.toContain("Traceback");
  });

  it.skipIf(!PY)("--run installs, builds, then serves on 127.0.0.1 only (npm and the server are stubbed)", () => {
    const setup = ["unpack.shutil.which = lambda n: '/stub/npm'", "unpack.subprocess.call = lambda cmd, cwd=None: seen.append(cmd[1:]) or 0"].join(NL);
    const r = unpackWith(folder(gen.buildParts([hello()])), setup, "--run");
    expect(r.code).toBe(0);
    const calls = r.stdout.match(/SEEN (.*)/)![1];
    expect(calls).toContain("['ci']");
    expect(calls).toContain("['run', 'build']");
    expect(calls).toContain("'--bind', '127.0.0.1'");
  });

  // Slow (links node_modules, then tsc + vite build): `LAPTOP_BUILD=1 npx vitest run tests/laptop-bundle.test.ts`
  it.skipIf(!PY || !process.env.LAPTOP_BUILD)("the unpacked copy builds", () => {
    const { out, code } = unpack(folder(committed()));
    expect(code).toBe(0);
    symlinkSync(join(REPO, "node_modules"), join(out, "node_modules"));
    const r = spawnSync("npm", ["run", "build"], { cwd: out, encoding: "utf8" });
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(existsSync(join(out, "dist/studio.html"))).toBe(true);
  }, 240_000);
});
