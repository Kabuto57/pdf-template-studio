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
const hasFiles = (d: string) => existsSync(d) && readdirSync(d).length > 0;
const NL = String.fromCharCode(10);
const CR = String.fromCharCode(13);
/** A one-part bundle with a correct part checksum around the given body lines (to forge damage the part checksum cannot see). */
const forge = (body: string[]): Part => {
  const b = body.join(NL) + NL;
  return { name: "studio-part-1.txt", text: `PTS-BUNDLE 1 part 1 of 1 sha256 ${createHash("sha256").update(b).digest("hex")}${NL}${b}` };
};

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

  it.skipIf(!PY)("a small input cannot unpack to more than it says (decompression bomb)", () => {
    const [p] = gen.buildParts([{ path: "big.bin", data: Buffer.alloc(5_000_000) }]) as Part[]; // deflates to a few KB
    const body = p.text.split(NL).slice(1, -1);
    body[0] = body[0].replace(" 5000000 ", " 10 ");
    const r = unpack(folder([forge(body)]));
    expect(r.code).toBe(1);
    expect(r.err).toContain("big.bin");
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
