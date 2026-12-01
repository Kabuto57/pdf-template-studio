// The Studio builds the smart forms' PDFs itself (src/smartform/), the way lc-form's Python does (pdf_writer.py, build_all.py).
// This builds every form, and the one-PDF main menu, both ways and compares what matters, by reading both with the same code
// (tests/support/pdf-dump.py, pikepdf): pages, page templates and what they draw (every operation: lines, fills, colours, fonts, text and where it sits), links, fields (name, type, flags, MaxLen, value,
// options, tooltip), their boxes (page, rect to 0.15 pt, flags, look, scripts), the document scripts, the warnings before save / print,
// the bookmarks and the stored description of the form. Byte-for-byte equal is not asked; the same structure is.
// Needs lc-form and a Python with pikepdf (see tests/lc-form.ts); skipped without them, e.g. on GitHub's CI.
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { SMART_FORMS } from "../src/canvas/forms";
import { buildFormPdf } from "../src/smartform/form-pdf";
import { buildMenuPdf, mainMenu } from "../src/smartform/menu-pdf";
import { LC_FORM, PY } from "./lc-form";

type Dump = Record<string, any>;

/** Both sides are compared as plain data. Numbers to 0.15 pt (the layout's floating-point noise); the dependency index of the document
 *  script has its keys sorted (Python orders them by its hash seed; a script reads them by key). */
export function normalize(d: Dump): Dump {
  const sorted = (text: string | null) => text?.replace(/var (lcDeps\w*) = (\{.*\}|null);/, (_, name: string, json: string) => {
    const o = JSON.parse(json) as Record<string, string[]> | null;
    return `var ${name} = ${JSON.stringify(o && Object.fromEntries(Object.keys(o).sort().map(k => [k, o[k]])))};`;
  });
  const out = JSON.parse(JSON.stringify(d)) as Dump;
  out.scripts = Object.fromEntries(Object.entries(out.scripts as Record<string, string>).map(([k, v]) => [k, sorted(v)]));
  out.info = { "/Title": out.info["/Title"], "/Creator": out.info["/Creator"] };
  return out;
}
/** The first few differences between two plain values, as "path: a != b" (empty when they are the same). */
export function differences(a: unknown, b: unknown, path = "", out: string[] = []): string[] {
  if (out.length >= 6) return out;
  if (typeof a === "number" && typeof b === "number") { if (Math.abs(a - b) > 0.15) out.push(`${path}: ${a} != ${b}`); }
  else if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) out.push(`${path}: ${a.length} items != ${b.length} items`);
    else a.forEach((x, i) => differences(x, b[i], `${path}[${i}]`, out));
  } else if (a && b && typeof a === "object" && typeof b === "object") {
    const ka = Object.keys(a).sort(), kb = Object.keys(b).sort();
    if (ka.join("\n") !== kb.join("\n")) out.push(`${path}: keys ${ka.filter(k => !kb.includes(k)).slice(0, 4)} only in lc-form, ${kb.filter(k => !ka.includes(k)).slice(0, 4)} only in the Studio`);
    for (const k of ka) if (k in (b as object)) differences((a as Dump)[k], (b as Dump)[k], `${path}.${k}`, out);
  } else if (a !== b) out.push(`${path}: ${JSON.stringify(a)?.slice(0, 160)} != ${JSON.stringify(b)?.slice(0, 160)}`);
  return out;
}

const here = (f: string) => new URL(`./support/${f}`, import.meta.url).pathname;
let python: Dump = {}, studio: Dump = {};

describe.skipIf(!PY)("the Studio's smart-form PDFs match lc-form's own", () => {
  beforeAll(async () => {
    const dir = mkdtempSync(join(tmpdir(), "parity-"));
    execFileSync(PY!, ["-I", here("lc-build.py"), LC_FORM, join(dir, "py")], { encoding: "utf8", cwd: LC_FORM });
    const mine: string[] = [], theirs: string[] = [];
    for (const f of SMART_FORMS) {
      const name = f.file.replace(/\.py$/, ".pdf");
      writeFileSync(join(dir, name), await buildFormPdf(f.form, f.defaults));
      mine.push(join(dir, name));
      theirs.push(join(dir, "py", name));
    }
    const run = (files: string[]) => JSON.parse(execFileSync(PY!, ["-I", here("pdf-dump.py"), ...files], { encoding: "utf8", maxBuffer: 1 << 30 })) as Dump;
    const menu = join(dir, "main-menu.pdf");
    writeFileSync(menu, await buildMenuPdf(mainMenu(SMART_FORMS)));
    mine.push(menu);
    theirs.push(join(dir, "py", "main-menu.pdf"));
    studio = run(mine);
    python = run(theirs);
    const names = [...SMART_FORMS.map(f => f.file), "main-menu"];
    studio = Object.fromEntries(mine.map((p, i) => [names[i], normalize(studio[p])]));
    python = Object.fromEntries(theirs.map((p, i) => [names[i], normalize(python[p])]));
  }, 300000);

  for (const f of SMART_FORMS)
    describe(f.file, () => {
      it("is a valid PDF with the same pages and templates", () => {
        expect(studio[f.file].problems).toEqual([]);
        expect(differences(python[f.file].pages, studio[f.file].pages, "pages")).toEqual([]);
        expect(differences(python[f.file].templates, studio[f.file].templates, "templates")).toEqual([]);
      });
      it("has the same fields: names, types, flags, MaxLen, options, boxes, scripts", () => {
        const a = python[f.file].fields as Dump, b = studio[f.file].fields as Dump;
        expect(Object.keys(b)).toEqual(Object.keys(a)); // the same names in the same order
        expect(Object.keys(b).length).toBeGreaterThan(700);
        const bad = Object.keys(a).flatMap(n => differences(a[n], b[n], n)).slice(0, 8);
        expect(bad).toEqual([]);
      });
      it("has the same document script, warnings, outline and stored form", () => {
        for (const key of ["scripts", "before", "acroform", "outline", "info", "stored", "pageMode"])
          expect(differences(python[f.file][key], studio[f.file][key], key)).toEqual([]);
      });
    });

  describe("the one-PDF main menu", () => {
    const m = "main-menu";
    it("opens with only the menu page, every form page is a template, in order", () => {
      expect(studio[m].problems).toEqual([]);
      expect(studio[m].pages).toHaveLength(1);
      expect(Object.keys(studio[m].templates).length).toBe(Object.keys(python[m].templates).length);
      expect(Object.keys(studio[m].templates).length).toBeGreaterThan(40);
      expect(differences(python[m].pages, studio[m].pages, "pages")).toEqual([]);
      expect(differences(python[m].templates, studio[m].templates, "templates")).toEqual([]);
    });
    it("has the same fields (13 forms under their codes, ACCEPT), boxes and scripts", () => {
      const a = python[m].fields as Dump, b = studio[m].fields as Dump;
      expect(Object.keys(b)).toEqual(Object.keys(a));
      expect(b["ACCEPT"]).toBeDefined();
      expect(Object.keys(b).some(n => n.startsWith("LC.applicant_name"))).toBe(true);
      expect(Object.keys(a).flatMap(n => differences(a[n], b[n], n)).slice(0, 8)).toEqual([]);
    });
    it("has the same document scripts (menu, and every form's renamed), bookmarks, page mode and tick box", () => {
      for (const key of ["scripts", "acroform", "outline", "pageMode"]) expect(differences(python[m][key], studio[m][key], key)).toEqual([]);
      expect(Object.keys(studio[m].scripts)).toContain("00 menu");
      expect(studio[m].outline.map((o: Dump) => o.action)[0]).toBe("menuBookmark(this);");
      expect(studio[m].info["/Title"]).toBe("Trade Application Forms");
    });
  });

  it("negative: the comparison does bite (a moved box, a changed script, a missing field)", () => {
    const a = python["bg_form.py"], b = JSON.parse(JSON.stringify(a)) as Dump;
    expect(differences(a, b)).toEqual([]);
    b.fields.applicant_name.widgets[0].rect[1] += 1;
    expect(differences(a.fields, b.fields, "fields").join()).toMatch(/applicant_name.widgets\[0\].rect\[1\]/);
    b.scripts.lcRules = b.scripts.lcRules.replace("function lcRules", "function lcRulez");
    expect(differences(a.scripts, b.scripts, "scripts")).not.toEqual([]);
    delete b.fields.__qr;
    expect(differences(a.fields, b.fields, "fields").join()).toMatch(/__qr/);
  });
});
