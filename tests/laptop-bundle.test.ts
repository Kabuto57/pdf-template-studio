// laptop/ holds the Studio as text parts a person can copy from github.com by hand, and unpack.py that rebuilds it.
// These tests: the committed parts are up to date (`npm run laptop` rewrites them), they unpack to exactly the repo's files,
// and damage (a changed character, a missing part, an unsafe path, a folder that is not the Studio's) stops unpack.py with a
// plain message and CHANGES NOTHING.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, cpSync, existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, describe, expect, it } from "vitest";

const LAPTOP = resolve(__dirname, "../laptop");
const REPO = resolve(__dirname, "..");
const gen = await import(pathToFileURL(resolve(REPO, "scripts/make-laptop-bundle.mjs")).href);
const PY = ["python3", "python", "py"].find(c => spawnSync(c, ["-c", "import sys; assert sys.version_info >= (3, 8)"]).status === 0);
const made: string[] = [];
const tmp = () => { const d = mkdtempSync(join(tmpdir(), "laptop-")); made.push(d); return d; };
afterAll(() => made.forEach(d => rmSync(d, { recursive: true, force: true })));

const NL = String.fromCharCode(10);
const CR = String.fromCharCode(13);
type Part = { name: string; text: string };
type RepoFile = { path: string; data: Buffer };
type Run = { out: string; code: number | null; err: string; stdout: string };

/** A folder with unpack.py and the given parts, as the user would have it. */
function folder(parts: Part[]) {
  const d = tmp();
  cpSync(join(LAPTOP, "unpack.py"), join(d, "unpack.py"));
  for (const p of parts) writeFileSync(join(d, p.name), p.text);
  return d;
}
const committed = (): Part[] => readdirSync(LAPTOP).filter(f => /^studio-part-\d+\.txt$/.test(f)).sort()
  .map(name => ({ name, text: readFileSync(join(LAPTOP, name), "utf8") }));
const unpack = (d: string, ...args: string[]): Run => {
  const out = join(d, "out");
  const r = spawnSync(PY!, ["-I", join(d, "unpack.py"), "--out", out, ...args], { encoding: "utf8" });
  return { out, code: r.status, err: r.stderr, stdout: r.stdout };
};
/** Same, but inside one Python process where `setup` (Python statements) runs first: override a limit, wrap zlib, stub npm. Prints what `setup` leaves in `seen`. */
const unpackWith = (d: string, setup: string, ...args: string[]): Run => {
  const out = join(d, "out");
  const code = ["import sys", "sys.dont_write_bytecode = True", `sys.path.insert(0, ${JSON.stringify(d)})`, "import unpack", "seen = []", setup, `rc = unpack.main(${JSON.stringify(["--out", out, ...args])})`, "print('SEEN', seen)", "sys.exit(rc)"].join(NL);
  const r = spawnSync(PY!, ["-I", "-c", code], { encoding: "utf8" });
  return { out, code: r.status, err: r.stderr, stdout: r.stdout };
};
/** Run Python statements with unpack imported; returns what they print. */
const py = (d: string, code: string) =>
  spawnSync(PY!, ["-I", "-c", ["import sys", "sys.dont_write_bytecode = True", `sys.path.insert(0, ${JSON.stringify(d)})`, "import unpack", code].join(NL)], { encoding: "utf8" });
/** Everything under dir, without following links, with sizes and times: two equal snapshots mean nothing was created, changed or removed. */
const snap = (dir: string): string[] => {
  const all: string[] = [];
  const walk = (rel: string) => {
    for (const n of readdirSync(join(dir, rel)).sort()) {
      const r = join(rel, n), st = lstatSync(join(dir, r));
      all.push(`${r}|${st.isSymbolicLink() ? "L:" + readlinkSync(join(dir, r)) : st.isDirectory() ? "D" : `F${st.size}:${st.mtimeMs}`}`);
      if (st.isDirectory()) walk(r);
    }
  };
  if (existsSync(dir)) walk("");
  return all;
};
/** A one-part bundle with a correct part checksum around the given body lines (to forge damage the part checksum cannot see). */
const forge = (body: string[], num = 1, total = 1): Part => {
  const b = body.join(NL) + NL;
  return { name: `studio-part-${num}.txt`, text: `PTS-BUNDLE 1 part ${num} of ${total} sha256 ${createHash("sha256").update(b).digest("hex")}${NL}${b}` };
};
/** The body lines (without the part line) of a one-part bundle of these files. */
const bodyOf = (files: RepoFile[]) => (gen.buildParts(files) as Part[])[0].text.split(NL).slice(1, -1);
const hello = (path = "src/a.txt", text = "hello"): RepoFile => ({ path, data: Buffer.from(text) });
const HELLO_SUM: string = gen.overallSha(gen.buildParts([hello()])); // what --checksum must say for a bundle of just hello()
const PKG: RepoFile = { path: "package.json", data: Buffer.from(JSON.stringify({ name: "pdf-template-studio" })) };
const setParts = (d: string, files: RepoFile[]) => {
  for (const f of readdirSync(d)) if (/^studio-part-/.test(f)) rmSync(join(d, f));
  for (const p of gen.buildParts(files) as Part[]) writeFileSync(join(d, p.name), p.text);
};
/** A folder where `files` (plus package.json) were already unpacked once into d/out, so d/out is a Studio folder with its marker. */
function studio(files: RepoFile[]) {
  const d = folder(gen.buildParts([PKG, ...files]));
  expect(unpack(d).code).toBe(0);
  return d;
}
const fails = (name: string, r: { code: number | null; err: string }, msg: string) => {
  expect(r.code, name).toBe(1);
  expect(r.err, name).toMatch(new RegExp(msg));
};
/** A refusal must leave the whole tree (and the given outside folders) exactly as it was. */
const changesNothing = (d: string, run: () => Run, msg: string, ...outside: string[]) => {
  const before = [snap(d), ...outside.map(snap)];
  const r = run();
  fails(msg, r, msg);
  expect([snap(d), ...outside.map(snap)], msg).toEqual(before);
  return r;
};
const caseInsensitiveFs = (() => { const d = tmp(); writeFileSync(join(d, "aB"), ""); return existsSync(join(d, "Ab")); })();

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

  it("the README lists the committed parts and the checksum unpack.py prints, and the generator rewrites that block", () => {
    const readme = readFileSync(join(LAPTOP, "README.md"), "utf8");
    const parts = committed();
    for (const p of parts) expect(readme).toContain("`" + p.name + "` (about");
    expect([...readme.matchAll(/studio-part-(\d+)\.txt/g)].map(m => Number(m[1])).filter(n => n > parts.length)).toEqual([]); // no part that does not exist
    expect(readme).toContain("You should see exactly: `" + gen.overallSha(parts) + "`");
    const again = gen.readmeWith(readme, parts);
    expect(again).toBe(readme); // up to date, and rewriting is idempotent
    expect(() => gen.readmeWith("no markers", parts)).toThrow(/markers/);
  });

  it.skipIf(!PY)("committed parts are up to date: they unpack to the repo's files, byte for byte (run `npm run laptop`)", () => {
    const parts = committed();
    const { out, code, err, stdout } = unpack(folder(parts));
    expect(err).toBe("");
    expect(code).toBe(0);
    expect(stdout).toContain("Checksum of all parts: " + gen.overallSha(parts));
    const want = gen.repoFiles() as RepoFile[];
    const got: string[] = [];
    const walk = (rel: string) => { for (const e of readdirSync(join(out, rel), { withFileTypes: true })) e.isDirectory() ? walk(join(rel, e.name)) : got.push(join(rel, e.name).split("\\").join("/")); };
    walk("");
    expect(got.sort()).toEqual([".pts-studio", ...want.map(f => f.path)].sort());
    expect(readFileSync(join(out, ".pts-studio"), "utf8")).toMatch(/^pdf-template-studio laptop bundle 1\nunpacked \d{4}-\d\d-\d\d\nchecksum [0-9a-f]{64}\n$/);
    for (const f of want) expect(readFileSync(join(out, f.path)).equals(f.data), f.path).toBe(true);
  });

  it.skipIf(!PY)("a fresh generation unpacks to the same files (round trip, files cut across many small parts)", () => {
    const want = gen.repoFiles() as RepoFile[];
    const { out, code } = unpack(folder(gen.buildParts(want, 50_000)));
    expect(code).toBe(0);
    for (const f of want) expect(readFileSync(join(out, f.path)).equals(f.data), f.path).toBe(true);
  });

  it.skipIf(!PY)("prints the printed steps with -I, bound to 127.0.0.1", () => {
    const r = unpack(folder(gen.buildParts([hello()])));
    expect(r.stdout).toMatch(/(py|python3) -I -m http\.server 8080 --bind 127\.0\.0\.1 -d dist/);
  });

  it.skipIf(!PY)("one changed character stops it and names the part; nothing is written", () => {
    const parts = committed();
    const t = parts[1].text;
    const i = t.indexOf(NL, 400) + 5; // inside a data line of part 2
    parts[1] = { ...parts[1], text: t.slice(0, i) + (t[i] === "A" ? "B" : "A") + t.slice(i + 1) };
    const d = folder(parts);
    const r = changesNothing(d, () => unpack(d), "studio-part-2.txt is damaged");
    expect(existsSync(r.out)).toBe(false);
  });

  it.skipIf(!PY)("damage the part checksum cannot see is caught by the file checksum", () => {
    const [p] = gen.buildParts([hello()]) as Part[];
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

  it.skipIf(!PY)("refuses paths that leave the folder or that the generator never makes, and writes nothing", () => {
    const bad = ["../evil.txt", "/abs.txt", "C:/win.txt", "a\\b.txt", "src/../../b.txt", "src/./b.txt", "x y.txt", "src//b.txt",
      // not in the generator's allow-list: these would shadow Python's modules, change npm's behaviour, or plant built files
      "http.py", ".npmrc", ".git/config", "node_modules/x/index.js", "dist/studio.html", "scripts/x.js", "tests/x.ts", "evil.txt", "src",
      // Windows device names and names Windows cannot keep
      "src/nul", "src/NUL.txt", "src/com1", "src/Lpt9.x.y", "src/a.", "src/con"];
    for (const path of bad) {
      const d = folder(gen.buildParts([hello(), { path, data: Buffer.from("evil") }]));
      changesNothing(d, () => unpack(d), "not a safe relative path|damaged line");
      expect(existsSync(join(d, "out")), path).toBe(false);
      expect(existsSync(join(d, "evil.txt"))).toBe(false);
    }
    // the allowed shapes still work
    const ok = unpack(folder(gen.buildParts([hello("src/a/b.ts"), hello("public/x.json"), hello("studio.html"), hello("fill/index.html"), hello("trade-ops/index.html"),
      hello("pdfbuild/js/qr.js"), hello("countries/BASE.json"), hello("forms/x.json"), hello("tsconfig.json"), hello("vite.config.ts")])));
    expect(ok.code).toBe(0);
  });

  it.skipIf(!PY)("a refusal after the checks changes nothing: a linked folder, a folder where a file goes, a file where a folder goes", () => {
    const f = (): RepoFile[] => [hello("aaa.html"), hello("src/deep/er/x.ts"), hello("public/p.json")];
    // a symlinked managed folder (and an earlier file that would have been written before the refusal)
    let d = studio([hello("src/keep.ts")]);
    const outside = tmp();
    rmSync(join(d, "out/src"), { recursive: true });
    symlinkSync(outside, join(d, "out/src"));
    setParts(d, [PKG, ...f()]);
    changesNothing(d, () => unpack(d, "--update"), "is a link", outside);
    expect(existsSync(join(d, "out/aaa.html"))).toBe(false);
    // a folder where a file must go
    d = studio([hello("src/keep.ts")]);
    mkdirSync(join(d, "out/src/a.txt"));
    setParts(d, [PKG, hello("aaa.html"), hello("src/a.txt")]);
    changesNothing(d, () => unpack(d, "--update"), "there is a folder with that name");
    // a file where a folder must go
    d = studio([hello("src/keep.ts")]);
    rmSync(join(d, "out/public"), { recursive: true, force: true });
    writeFileSync(join(d, "out/public"), "i am a file");
    setParts(d, [PKG, hello("aaa.html"), hello("public/p.json")]);
    changesNothing(d, () => unpack(d, "--update"), "is a file where a folder is needed");
    // a symlinked destination FILE
    d = studio([hello("src/keep.ts")]);
    const secret = join(tmp(), "secret.txt");
    writeFileSync(secret, "keep");
    symlinkSync(secret, join(d, "out/src/a.txt"));
    setParts(d, [PKG, hello("aaa.html"), hello("src/a.txt")]);
    changesNothing(d, () => unpack(d, "--update"), "is a link");
    expect(readFileSync(secret, "utf8")).toBe("keep");
    // the target itself is a link to a folder
    d = folder(gen.buildParts([PKG, hello()]));
    const real = tmp();
    symlinkSync(real, join(d, "out"));
    changesNothing(d, () => unpack(d), "not a folder \\(or it is a link\\)", real);
    // a Windows junction (stubbed: reparse-point attribute on a folder)
    d = studio([hello("src/keep.ts")]);
    setParts(d, [PKG, hello("aaa.html"), hello("src/x.ts")]);
    const before = snap(d);
    const r = unpackWith(d, "_l = unpack.is_link\nunpack.is_link = lambda p: p.endswith('/src') or _l(p)", "--update");
    expect(r.code).toBe(1);
    expect(r.err).toContain("is a link");
    expect(snap(d)).toEqual(before);
  });

  it.skipIf(!PY)("--update only touches a folder this script made", () => {
    const mine = (d: string) => {
      for (const [p, t] of [["forms/tax-2025.pdf", "precious"], ["fill/client.docx", "precious"], ["src/thesis.txt", "precious"], ["index.html", "precious"], ["package.json", "precious"]]) {
        mkdirSync(join(d, "out", p.split("/").slice(0, -1).join("/") || "."), { recursive: true });
        writeFileSync(join(d, "out", p), t);
      }
    };
    // no marker: someone's own folder
    let d = folder(gen.buildParts([PKG, hello()]));
    mine(d);
    const r = changesNothing(d, () => unpack(d, "--update"), "was not made by this unpack\\.py");
    expect(r.err).toContain(".pts-studio");
    // marker, but the package.json is not the Studio's
    d = folder(gen.buildParts([PKG, hello()]));
    mine(d);
    writeFileSync(join(d, "out/.pts-studio"), "");
    changesNothing(d, () => unpack(d, "--update"), "is not the Studio's");
    writeFileSync(join(d, "out/package.json"), "{ not json");
    fails("bad package.json", unpack(d, "--update"), "is not the Studio's");
    // the marker is a link
    d = folder(gen.buildParts([PKG, hello()]));
    mine(d);
    symlinkSync(join(d, "out/index.html"), join(d, "out/.pts-studio"));
    fails("marker is a link", unpack(d, "--update"), "was not made by this unpack");
    // an empty existing folder is fine, with or without --update
    d = folder(gen.buildParts([PKG, hello()]));
    mkdirSync(join(d, "out"));
    expect(unpack(d, "--update").code).toBe(0);
    // a Studio folder: works, and the marker is rewritten
    d = studio([hello()]);
    expect(unpack(d, "--update").code).toBe(0);
    expect(existsSync(join(d, "out/.pts-studio"))).toBe(true);
  });

  it.skipIf(!PY)("refuses a non-empty folder without --update; tolerates Windows line ends and a BOM", () => {
    const crlf = committed().map(p => ({ ...p, text: "\ufeff" + p.text.split(NL).join(CR + NL) }));
    const d = folder(crlf);
    expect(unpack(d).code).toBe(0);
    const again = changesNothing(d, () => unpack(d), "not empty");
    expect(again.err).toContain("--update");
    expect(unpack(d, "--update").code).toBe(0);
  });

  it.skipIf(!PY)("--update removes project files the new parts no longer have, and only those; links are left alone and reported", () => {
    const d = studio([hello("src/keep.ts"), hello("studio.html", "x")]);
    const out = join(d, "out");
    for (const [p, t] of [["src/stale.ts", "old"], ["src/deep/er/stale.ts", "old"], ["public/old.json", "old"], ["old.html", "old"], ["vite.config.ts", "old"],
      ["public/standard_fonts/Font.pfb", "built"], ["node_modules/pkg/index.js", "mine"], ["dist/index.html", "mine"], ["notes.txt", "mine"], ["mydir/file.txt", "mine"]]) {
      mkdirSync(join(out, p.split("/").slice(0, -1).join("/") || "."), { recursive: true });
      writeFileSync(join(out, p), t);
    }
    const outside = tmp(); writeFileSync(join(outside, "x.txt"), "outside");
    const outsideFile = join(outside, "y.txt"); writeFileSync(outsideFile, "outside file");
    symlinkSync(outside, join(out, "src", "linkdir")); // links in managed places: not followed, not removed
    symlinkSync(outside, join(out, "fill")); // a whole managed folder that is a link
    symlinkSync(outsideFile, join(out, "tsconfig.json")); // a root config file that is a link
    const r = unpack(d, "--update");
    expect(r.code).toBe(0);
    expect(r.err).toBe("");
    expect(r.stdout).toContain("Removed (no longer part of the Studio): src/stale.ts");
    expect(r.stdout).not.toMatch(/Removed .*(src\/keep\.ts|package\.json|studio\.html)/); // what the new version has is not "removed"
    for (const l of ["src/linkdir", "fill", "tsconfig.json"]) expect(r.stdout).toContain("Left alone (a link or shortcut, not followed): " + l);
    const left = (rel: string) => existsSync(join(out, rel));
    for (const gone of ["src/stale.ts", "src/deep", "public/old.json", "old.html", "vite.config.ts"]) expect(left(gone), gone).toBe(false);
    for (const kept of ["src/keep.ts", "package.json", "studio.html", "node_modules/pkg/index.js", "dist/index.html", "notes.txt", "mydir/file.txt", ".pts-studio", "public/standard_fonts/Font.pfb"]) expect(left(kept), kept).toBe(true);
    for (const l of ["src/linkdir", "fill", "tsconfig.json"]) expect(lstatSync(join(out, l)).isSymbolicLink(), l).toBe(true);
    expect(readdirSync(outside).sort()).toEqual(["x.txt", "y.txt"]);
    expect(readFileSync(outsideFile, "utf8")).toBe("outside file");
  });

  it.skipIf(!PY)("--update does not follow a junction/reparse point inside a managed folder (stubbed)", () => {
    const d = studio([hello("src/keep.ts")]);
    mkdirSync(join(d, "out/src/sub"), { recursive: true });
    writeFileSync(join(d, "out/src/sub/stale.ts"), "old");
    const r = unpackWith(d, "_l = unpack.is_link\nunpack.is_link = lambda p: p.endswith('/sub') or _l(p)", "--update");
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("Left alone (a link or shortcut, not followed): src/sub");
    expect(readFileSync(join(d, "out/src/sub/stale.ts"), "utf8")).toBe("old");
  });

  it.skipIf(!PY)("a failure while writing says the folder may be incomplete (and does not claim nothing was written)", () => {
    const d = folder(gen.buildParts([hello()]));
    const r = unpackWith(d, "def boom(*a, **k): raise OSError('disk full')\nunpack.os.makedirs = boom");
    expect(r.code).toBe(1);
    expect(r.err).toContain("may be incomplete");
    expect(r.err).not.toContain("Nothing was");
  });

  it.skipIf(!PY)("a destination whose real location is outside the folder is refused even if no link is seen (resolved paths)", () => {
    const d = studio([hello("src/keep.ts")]);
    setParts(d, [PKG, hello("src/new.ts")]);
    const before = snap(d);
    const r = unpackWith(d, "_r = unpack.os.path.realpath\nunpack.os.path.realpath = lambda p, **k: '/elsewhere' if str(p).endswith('/src') else _r(p)", "--update");
    expect(r.code).toBe(1);
    expect(r.err).toContain("would leave the folder");
    expect(snap(d)).toEqual(before);
  });

  it.skipIf(!PY)("is_link sees a Windows reparse point (junction) by its attribute, a plain folder not", () => {
    const d = folder([]);
    const code = ["import stat", "class S:", "  st_mode = stat.S_IFDIR | 0o755", "  st_file_attributes = ATTR", "unpack.os.lstat = lambda p: S()", "print(unpack.is_link('x'))"].join(NL);
    expect(py(d, code.replace("ATTR", "0x400")).stdout.trim()).toBe("True");
    expect(py(d, code.replace("ATTR", "0x10")).stdout.trim()).toBe("False");
    expect(py(d, code.replace("ATTR", "0")).stdout.trim()).toBe("False");
  });

  it.skipIf(!PY || !caseInsensitiveFs)("--update on a case-insensitive disk replaces src/app.ts with the bundle's src/App.ts instead of deleting it", () => {
    const d = studio([hello("src/app.ts", "old")]);
    setParts(d, [PKG, hello("src/App.ts", "new")]);
    expect(unpack(d, "--update").code).toBe(0);
    expect(readdirSync(join(d, "out/src"))).toEqual(["App.ts"]);
    expect(readFileSync(join(d, "out/src/App.ts"), "utf8")).toBe("new");
  });

  it.skipIf(!PY)("guards against forged bundles (each has a test that goes red when it is deleted)", () => {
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
    fails("case-insensitive duplicate", unpack(folder(gen.buildParts([hello("src/A.ts"), hello("src/a.ts")]))), "not a safe relative path");
    fails("case-insensitive duplicate, other order", unpack(folder([forge([...bodyOf([hello("src/a.ts")]).slice(0, -1), ...bodyOf([hello("src/A.ts")])])])), "not a safe relative path");
    fails("totals disagree", unpack(folder([forge(body1.slice(0, 1), 1, 2), forge(body1.slice(1), 2, 3)])), "different copies");
    fails("no parts", unpack(folder([])), "No studio-part-1.txt");
    const d = folder([]); writeFileSync(join(d, "studio-part-1.txt"), Buffer.from([0x80, 0x81]));
    fails("not text", unpack(d), "not plain text");
    fails("part too big", unpackWith(folder(committed()), "unpack.MAX_PART_BYTES = 1000"), "far too big");
    // limits (lowered for the test)
    fails("MAX_FILES", unpackWith(folder(gen.buildParts([hello("src/a.txt"), hello("src/b.txt")])), "unpack.MAX_FILES = 1"), "not a safe relative path");
    fails("MAX_FILE_BYTES", unpackWith(folder(gen.buildParts([hello()])), "unpack.MAX_FILE_BYTES = 2"), "not a safe relative path");
    fails("MAX_TOTAL_BYTES", unpackWith(folder(gen.buildParts([hello()])), "unpack.MAX_TOTAL_BYTES = 2"), "far more data");
    const f = folder(gen.buildParts([hello()])); writeFileSync(join(f, "out"), "x"); // the target is a file, not a folder
    fails("out is a file", unpack(f), "not a folder");
  });

  it.skipIf(!PY)("reads parts saved as UTF-16 (Notepad's 'Unicode'), little and big endian", () => {
    for (const be of [false, true]) {
      const [p] = gen.buildParts([hello()]) as Part[];
      const le = Buffer.from("\ufeff" + p.text, "utf16le");
      const d = folder([]);
      writeFileSync(join(d, p.name), be ? Buffer.from(le).swap16() : le);
      const r = unpack(d);
      expect(r.code, String(be)).toBe(0);
      expect(readFileSync(join(r.out, "src/a.txt"), "utf8")).toBe("hello");
    }
  });

  it.skipIf(!PY)("a small input cannot unpack to more than it says (decompression bomb): inflation is capped at the declared size + 1", () => {
    const body = bodyOf([{ path: "src/big.bin", data: Buffer.alloc(5_000_000) }]); // 5 MB of zeros deflates to a few KB
    body[0] = body[0].replace(" 5000000 ", " 10 ");
    const setup = ["real = unpack.zlib.decompressobj", "class Spy:", "  def __init__(s): s.o = real()", "  def __getattr__(s, n): return getattr(s.o, n)",
      "  def decompress(s, data, max_length=0): seen.append(max_length); return s.o.decompress(data, max_length)", "unpack.zlib.decompressobj = Spy"].join(NL);
    const r = unpackWith(folder([forge(body)]), setup);
    expect(r.code).toBe(1);
    expect(r.err).toContain("big.bin");
    expect(r.stdout).toContain("SEEN [11]"); // never asked zlib for more than size + 1 bytes
  });

  it.skipIf(!PY)("a part whose first line was lost is named, not a crash", () => {
    const [p] = gen.buildParts([hello()]) as Part[];
    const r = unpack(folder([{ name: p.name, text: p.text.split(NL).slice(1).join(NL) }]));
    expect(r.code).toBe(1);
    expect(r.err).toContain("studio-part-1.txt is damaged: its first line");
    expect(r.err).not.toContain("Traceback");
  });

  it.skipIf(!PY)("--run installs, builds, then serves on 127.0.0.1 only, with -I (npm and the server are stubbed)", () => {
    const setup = ["unpack.shutil.which = lambda n: '/stub/bin/npm'", "unpack.subprocess.call = lambda cmd, cwd=None: seen.append(cmd[1:]) or 0"].join(NL);
    const r = unpackWith(folder(gen.buildParts([hello()])), setup, "--checksum", HELLO_SUM, "--run");
    expect(r.code).toBe(0);
    const calls = r.stdout.match(/SEEN (.*)/)![1];
    expect(calls).toContain("['ci']");
    expect(r.stdout.match(/Checksum of all parts: [0-9a-f]{64}/g)).toHaveLength(2); // again before the server starts: npm's output scrolled the first away
    expect(calls).toContain("['run', 'build']");
    expect(calls).toContain("'-I', '-m', 'http.server', '8080', '--bind', '127.0.0.1'");
  });

  it.skipIf(!PY)("--run refuses an npm that sits in the unpack folder, the current folder or the project folder", () => {
    for (const where of ["d", "d + '/out'", "d + '/out/bin'", "other + '/bin'", "other"]) {
      const d = folder(gen.buildParts([hello()]));
      const other = tmp(); // a project folder somewhere else (--out), so only the project-folder check can catch an npm there
      const setup = [`d = ${JSON.stringify(d)}`, `other = ${JSON.stringify(other)}`, `unpack.shutil.which = lambda n: ${where} + '/npm.cmd'`, "unpack.subprocess.call = lambda cmd, cwd=None: seen.append(cmd) or 0"].join(NL);
      const r = unpackWith(d, setup, ...(where.startsWith("other") ? ["--out", other] : []), "--checksum", HELLO_SUM, "--run");
      expect(r.code, where).toBe(1);
      expect(r.err, where).toContain("Refusing to run it");
      expect(r.stdout, where).toContain("SEEN []");
    }
  });

  it.skipIf(!PY)("--run refuses an npm that is in the current folder, when nothing else (unpack folder, project folder) explains it", () => {
    const d = folder(gen.buildParts([hello()]));
    const elsewhere = tmp(); // where npm.cmd sits, and where the command is started from
    const setup = ["import os", `os.chdir(${JSON.stringify(elsewhere)})`, `unpack.shutil.which = lambda n: ${JSON.stringify(join(elsewhere, "npm.cmd"))}`,
      "unpack.subprocess.call = lambda cmd, cwd=None: seen.append(cmd) or 0"].join(NL);
    const r = unpackWith(d, setup, "--checksum", HELLO_SUM, "--run");
    expect(r.code).toBe(1);
    expect(r.err).toContain("Refusing to run it");
    expect(r.stdout).toContain("SEEN []");
  });

  it.skipIf(!PY)("--run shows the checksum and asks before anything is unpacked or run; only 'yes' continues", () => {
    const stubs = ["unpack.shutil.which = lambda n: '/stub/bin/npm'", "unpack.subprocess.call = lambda cmd, cwd=None: seen.append(cmd[1:]) or 0"];
    const parts = gen.buildParts([hello()]);
    for (const answer of [null, "no", "", "y", "yes please"]) { // null: no input at all (end of input)
      const d = folder(parts);
      const ask = answer === null ? "" : `import builtins\nbuiltins.input = lambda p='': ${JSON.stringify(answer)}`;
      const r = unpackWith(d, [...stubs, ask].join(NL), "--run");
      expect(r.code, String(answer)).toBe(1);
      expect(r.err, String(answer)).toContain("did not confirm");
      expect(r.stdout, String(answer)).toContain("Checksum of all parts: " + HELLO_SUM);
      expect(r.stdout, String(answer)).toContain("SEEN []"); // npm was not run
      expect(existsSync(join(d, "out")), String(answer)).toBe(false); // nothing unpacked either
    }
    const d = folder(parts);
    const r = unpackWith(d, [...stubs, "import builtins\nbuiltins.input = lambda p='': ' Yes '"].join(NL), "--run");
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("['ci']");
  });

  it.skipIf(!PY)("--checksum: the right value skips the question, a wrong one refuses before anything is written", () => {
    const stubs = ["unpack.shutil.which = lambda n: '/stub/bin/npm'", "unpack.subprocess.call = lambda cmd, cwd=None: seen.append(cmd[1:]) or 0"].join(NL);
    const d = folder(gen.buildParts([hello()]));
    const bad = unpackWith(d, stubs, "--checksum", "0".repeat(64), "--run");
    expect(bad.code).toBe(1);
    expect(bad.err).toContain("not the ");
    expect(bad.stdout).toContain("SEEN []");
    expect(existsSync(join(d, "out"))).toBe(false);
    const plain = unpack(d, "--checksum", "f".repeat(64)); // also without --run
    expect(plain.code).toBe(1);
    expect(existsSync(join(d, "out"))).toBe(false);
    expect(unpackWith(d, stubs, "--checksum", HELLO_SUM.toUpperCase(), "--run").code).toBe(0);
  });

  it.skipIf(!PY)("--run runs the npm it checked: a relative PATH entry is made absolute first", () => {
    const base = tmp();
    mkdirSync(join(base, "bin")); mkdirSync(join(base, "work"));
    writeFileSync(join(base, "bin/npm"), "#!/bin/sh\n"); chmodSync(join(base, "bin/npm"), 0o755);
    const d = folder(gen.buildParts([hello()]));
    const setup = ["import os", `os.chdir(${JSON.stringify(join(base, "work"))})`, "os.environ['PATH'] = '../bin'",
      "unpack.subprocess.call = lambda cmd, cwd=None: seen.append(cmd[0]) or 0"].join(NL);
    const r = unpackWith(d, setup, "--checksum", HELLO_SUM, "--run");
    expect(r.code).toBe(0);
    const ran: string = r.stdout.match(/SEEN \['([^']+)'/)![1];
    expect(isAbsolute(ran), ran).toBe(true);
    expect(realpathSync(ran)).toBe(realpathSync(join(base, "bin/npm")));
  });

  it.skipIf(!PY)("refuses names and paths that are too long, before changing anything", () => {
    const d0 = folder([]);
    const code = (p: string) => py(d0, `print(unpack.path_ok(${JSON.stringify(p)}))`).stdout.trim();
    expect(code("src/" + "a".repeat(100))).toBe("True");
    expect(code("src/" + "a".repeat(101))).toBe("False");
    expect(code("src/" + "a".repeat(100) + "/" + "b".repeat(75))).toBe("True"); // 180
    expect(code("src/" + "a".repeat(100) + "/" + "b".repeat(76))).toBe("False"); // 181
    // a long name in the bundle, in a Studio folder with a stale file: nothing is removed or written first
    const d = studio([hello("src/keep.ts"), hello("src/stale.ts")]);
    setParts(d, [PKG, hello("src/keep.ts", "new"), hello("src/" + "a".repeat(300))]);
    changesNothing(d, () => unpack(d, "--update"), "not a safe relative path");
    // a short bundle path, but the folder it is unpacked into is too deep
    setParts(d, [PKG, hello("src/keep.ts")]);
    const deep = join(d, "o".repeat(90), "o".repeat(90), "o".repeat(40));
    const before = snap(d);
    const r = unpack(d, "--out", deep);
    fails("too long", r, "too long for Windows");
    expect(r.err).toContain("C:\\studio");
    expect(snap(d)).toEqual(before);
  });

  it.skipIf(!PY)("refuses to write through a hard link (it would change the other name too)", () => {
    const d = studio([hello("src/keep.ts")]);
    const victim = join(tmp(), "victim.txt");
    writeFileSync(victim, "PRECIOUS");
    linkSync(victim, join(d, "out/src/main.ts"));
    setParts(d, [PKG, hello("src/keep.ts", "new"), hello("src/main.ts", "x")]);
    changesNothing(d, () => unpack(d, "--update"), "hard link");
    expect(readFileSync(victim, "utf8")).toBe("PRECIOUS");
  });

  it.skipIf(!PY)("refuses a bundle where one path is also a folder of another, even in an existing empty folder", () => {
    for (const pair of [["src/a", "src/a/b"], ["src/A", "src/a/b"], ["src/a", "src/A/b"], ["src/a/b/c", "src/A/b"]]) {
      const d = folder(gen.buildParts([hello(pair[0]), hello(pair[1])]));
      mkdirSync(join(d, "out"));
      changesNothing(d, () => unpack(d), "is both a file and a folder");
    }
  });

  it.skipIf(!PY || !caseInsensitiveFs)("--update cleans the folder the writes land in even when the disk lists it as Src", () => {
    const d = studio([hello("src/keep.ts")]);
    renameSync(join(d, "out/src"), join(d, "out/tmp-src")); renameSync(join(d, "out/tmp-src"), join(d, "out/Src"));
    expect(readdirSync(join(d, "out")).includes("Src")).toBe(true);
    writeFileSync(join(d, "out/Src/stale.ts"), "old");
    const r = unpack(d, "--update");
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("Removed (no longer part of the Studio): src/stale.ts");
    expect(existsSync(join(d, "out/src/stale.ts"))).toBe(false);
    expect(existsSync(join(d, "out/src/keep.ts"))).toBe(true);
  });

  it.skipIf(!PY || !caseInsensitiveFs)("--update does not clean a folder that only looks like the project's (different folder from the one written to)", () => {
    const d = studio([hello("src/keep.ts")]);
    renameSync(join(d, "out/src"), join(d, "out/tmp-src")); renameSync(join(d, "out/tmp-src"), join(d, "out/Src"));
    writeFileSync(join(d, "out/Src/stale.ts"), "mine");
    // as on a case-sensitive disk: "Src" and "src" are two folders
    const r = unpackWith(d, "unpack.os.path.samefile = lambda a, b: False", "--update");
    expect(r.code).toBe(0);
    expect(r.stdout).not.toContain("Removed (no longer part of the Studio): src/stale.ts");
    expect(readFileSync(join(d, "out/Src/stale.ts"), "utf8")).toBe("mine");
  });

  it.skipIf(!PY)("unpack.py prints the one checksum over all parts that the generator puts in the README", () => {
    const parts = gen.buildParts(gen.repoFiles(), 300_000) as Part[];
    expect(unpack(folder(parts)).stdout).toContain("Checksum of all parts: " + gen.overallSha(parts));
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
