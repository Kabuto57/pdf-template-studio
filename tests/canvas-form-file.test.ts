// The studio's exported form file, loaded by lc-form's own Python, gives back exactly the form it came from.
// Needs the lc-form project next to this one (with its .venv); skipped without it (e.g. on GitHub's CI).
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SMART_FORMS } from "../src/canvas/forms";
import { formFile } from "../src/canvas/form-file";
import { LC_FORM, PY } from "./lc-form";
import PARITY from "./fixtures/layout-parity.json";
import type { Template, Values } from "../src/pdf";

// the smart forms, plus the example form with the options none of them uses yet (section buttons, paragraph height)
const OPTIONS = (PARITY as unknown as { options: { form: Template; defaults: Values } }).options;
const MIN_HEIGHT = ["min-height-tall", "min-height-pair", "min-height-break", "box-width"].map(name => ({ file: `${name.replace(/-/g, "_")}_form.py`, ...(PARITY as unknown as Record<string, { form: Template; defaults: Values }>)[name], pdfName: null }));
const FORMS = [...SMART_FORMS, { file: "options_form.py", form: OPTIONS.form, defaults: OPTIONS.defaults, pdfName: null }, ...MIN_HEIGHT];

const LOAD = `
import importlib.util, json, sys
sys.path[:0] = [sys.argv[1], sys.argv[2] + "/forms", sys.argv[1]]
from build import check_form
from layout import FORMATS
out = {}
for path in sys.argv[3:]:
    spec = importlib.util.spec_from_file_location("f", path); m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
    check_form(m.FORM, m.DEFAULTS, FORMATS)
    out[path.split("/")[-1]] = {"form": m.FORM, "defaults": m.DEFAULTS, "pdfName": getattr(m, "PDF_NAME", None)}
print(json.dumps(out))
`;

describe.skipIf(!PY)("exported form files", () => {
  it("load in lc-form and give back the same forms", () => {
    const dir = mkdtempSync(join(tmpdir(), "forms-"));
    const paths = FORMS.map(f => {
      const path = join(dir, f.file);
      writeFileSync(path, formFile(f.form, f.defaults, f.pdfName ?? undefined, f.file));
      return path;
    });
    const back = JSON.parse(execFileSync(PY!, ["-c", LOAD, dir, LC_FORM, ...paths], { encoding: "utf8", cwd: LC_FORM }));
    for (const f of FORMS) expect(back[f.file], f.file).toEqual({ form: f.form, defaults: f.defaults, pdfName: f.pdfName });
  }, 30000);
});

describe("the studio's code editor reads form files", () => {
  it("reads back every exported form exactly", async () => {
    const { readFormFile } = await import("../src/canvas/read-form-file");
    for (const f of FORMS) {
      const back = readFormFile(formFile(f.form, f.defaults, f.pdfName ?? undefined, f.file));
      expect(back.template, f.file).toEqual(f.form);
      expect(back.defaults, f.file).toEqual(f.defaults);
    }
  });
  it("says which line it can't read", async () => {
    const { readFormFile } = await import("../src/canvas/read-form-file");
    expect(() => readFormFile('FORM = {"title": "x", "sections": [section("A", fields=[text("a", "A", max=)])]}')).toThrow(/Line 1/);
    expect(() => readFormFile("x = 1\nfor q in y:\n  pass")).toThrow(/Line 2: "for" is not supported/);
    expect(() => readFormFile('FORM = {"title": "x", "sections": [section("A", fields=[radio("a", "A")])]}')).toThrow(/radio\(\): takes 3/);
  });
  it.skipIf(!PY)("reads lc-form's own form files that have no loops", async () => {
    const { readFormFile } = await import("../src/canvas/read-form-file");
    const { readFileSync } = await import("node:fs");
    const read: string[] = [];
    for (const f of SMART_FORMS) {
      const src = readFileSync(join(LC_FORM, "forms", f.file), "utf8");
      if (/^\s*(def|for) /m.test(src) || /^from (?!build|lc_form)/m.test(src)) continue; // loops, or helpers from another form file
      expect(readFormFile(src).template, f.file).toEqual(f.form);
      read.push(f.file);
    }
    expect(read.length).toBeGreaterThan(5);
  });
});

describe("an assert guard in a form file (lc_form.py checks its ISO_COUNTRIES list)", () => {
  it("is skipped by the code editor; the lines after it are still read", async () => {
    const { readFormFile } = await import("../src/canvas/read-form-file");
    const src = 'L = ["A", "B"]\nassert len(L) == 2 and \\\n    all(len(c) == 1 for c in L), \\\n    "L must be 2 letters"\nFORM = {"title": "x", "sections": [section("S", fields=[select("a", "A", options=L)])]}';
    expect(readFormFile(src).template.sections[0].fields[0].options).toEqual(["A", "B"]);
  });
  const FORM = 'FORM = {"title": "x", "sections": [section("S", fields=[text("a", "A")])]}';
  it("skips only that one statement: a loop after it is still refused", async () => {
    const { readFormFile } = await import("../src/canvas/read-form-file");
    expect(() => readFormFile(`assert True\nfor q in y:\n  pass\n${FORM}`)).toThrow(/Line 2: "for" is not supported/);
  });
  it("skips only that one statement: an if after it is still refused, its DEFAULTS not applied", async () => {
    const { readFormFile } = await import("../src/canvas/read-form-file");
    expect(() => readFormFile(`assert True\nif x:\n  DEFAULTS = {"a": 1}\n${FORM}`)).toThrow(/Line 2: "if" is not supported/);
  });
  it("reads an assert with named arguments, brackets over several lines and a message", async () => {
    const { readFormFile } = await import("../src/canvas/read-form-file");
    const t = readFormFile(`L = ["a"]\nassert sorted(L, key=len) == L\nassert (len(L) == 1 and\n  L)\n${FORM}`).template;
    expect(t.title).toBe("x");
  });
  it("reads a comparison with != (and < >) inside an assert", async () => {
    const { readFormFile } = await import("../src/canvas/read-form-file");
    const t = readFormFile(`L = ["a", "b"]\nassert L[0] != L[1]\nassert len(L) < 3 and len(L) > 1\n${FORM}`).template;
    expect(t.title).toBe("x");
  });
  it("ends an assert whose last line ends in a backslash when a blank line follows (Python does)", async () => {
    const { readFormFile } = await import("../src/canvas/read-form-file");
    // the statement ends at the blank line, so the name on the next line is read as a statement of its own (and refused), not swallowed by the assert
    expect(() => readFormFile(`assert True and \\\n\nfor q in y:\n  pass\n${FORM}`)).toThrow(/Line 3: "for" is not supported/);
  });
});
