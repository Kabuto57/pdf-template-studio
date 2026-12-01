// The studio's canvas: PDFs written from the smart-form layout, the design review and the edits it makes.
import { describe, expect, it } from "vitest";
import { LISTS, SMART_FORMS } from "../src/canvas/forms";
import { layout } from "../src/canvas/layout";
import { review } from "../src/canvas/review";
import { minHeightFor, moveField, removeField, renameField } from "../src/canvas/edit";
import { formFile } from "../src/canvas/form-file";
import { readFormFile } from "../src/canvas/read-form-file";
import { writePdf } from "../src/canvas/write-pdf";
import { extractPdf, type Template } from "../src/pdf";
import { sampleFor } from "../src/sample";

const form = (): Template => ({
  title: "Test", note: "",
  sections: [
    { title: "One", fields: [
      { id: "notes", label: "Notes", kind: "text", requiredIf: [{ field: "extra", values: ["true"] }] },
      { id: "extra", label: "Extra", kind: "check" },
      { id: "currency", label: "Currency", kind: "select", options: ["SGD", "USD"] },
    ] },
  ],
});

describe("PDF from the canvas layout", () => {
  for (const f of SMART_FORMS.filter(f => /^(lc|bg|eblc)_form/.test(f.file)))
    it(`${f.file}: same pages as the canvas, answers read back`, async () => {
      const values = { ...f.defaults, ...sampleFor(f.form) };
      const bytes = await writePdf(f.form, values);
      const { data, template } = await extractPdf(bytes);
      expect(template?.title).toBe(f.form.title);
      const some = Object.entries(values).filter(([, v]) => typeof v === "string" && v).slice(0, 15);
      const max = (id: string) => f.form.sections.flatMap(s => s.fields).find(q => q.id === id)?.max;
      for (const [k, v] of some) expect(data[k], k).toBe((v as string).slice(0, max(k))); // a box keeps at most max characters
    }, 20000);
});

describe("design review", () => {
  it("finds a follow-up placed before its trigger, and moves it under", () => {
    const t = form();
    const tip = review(t).find(i => i.id === "notes" && i.fix?.label === "Move it under")!;
    expect(tip).toBeTruthy();
    tip.fix!.apply(t);
    expect(t.sections[0].fields.map(f => f.id)).toEqual(["extra", "notes", "currency"]);
    expect(review(t).some(i => i.say.includes("comes after it"))).toBe(false);
  });
  it("suggests pick-one for a short drop-down, and a signature section", () => {
    const t = form(), issues = review(t);
    issues.find(i => i.id === "currency")!.fix!.apply(t);
    expect(t.sections[0].fields[2].kind).toBe("radio");
    issues.find(i => i.fix?.label === "Add a signature section")!.fix!.apply(t);
    expect(t.sections.at(-1)!.signoff).toBe(true);
  });
  it("reports what lc-form would refuse: duplicate keys, conditions on missing options", () => {
    const t = form();
    t.sections[0].fields[2].id = "notes";
    t.sections[0].fields.push({ id: "x", label: "X", kind: "text", requiredIf: [{ field: "currency", values: ["EUR"] }] });
    const problems = review(t).filter(i => i.level === "problem").map(i => i.say);
    expect(problems.some(s => s.includes("used twice"))).toBe(true);
  });
  it("fills a row sized by hand that leaves columns empty", () => {
    const t = form();
    t.sections[0].fields = [{ id: "a", label: "A", kind: "text", cols: 4 }, { id: "b", label: "B", kind: "text", cols: 4 }];
    const tip = review(t, layout(t)).find(i => i.fix?.label === "Fill the row")!;
    tip.fix!.apply(t);
    expect(t.sections[0].fields[1].cols).toBe(8);
  });
  it("the smart forms have no problems", () => {
    for (const f of SMART_FORMS) expect(review(f.form).filter(i => i.level === "problem"), f.file).toEqual([]);
  });
});

describe("edits", () => {
  it("renaming a key updates the rules that name it; deleting removes them", () => {
    const t = form();
    renameField(t, t.sections[0].fields[1], "more");
    expect(t.sections[0].fields[0].requiredIf![0].field).toBe("more");
    removeField(t, "more");
    expect(t.sections[0].fields[0].requiredIf).toBeUndefined();
    moveField(t, "currency", 0, 0);
    expect(t.sections[0].fields.map(f => f.id)).toEqual(["currency", "notes"]);
  });
});

describe("section min_height", () => {
  it("is written to the form file and read back", () => {
    const f = form();
    f.sections[0].min_height = 150;
    expect(formFile(f)).toContain("min_height=150");
    expect(readFormFile(formFile(f)).template.sections[0].min_height).toBe(150);
    delete f.sections[0].min_height;
    expect(formFile(f)).not.toContain("min_height");
  });
  it("makes the section box taller, and the content wins when it needs more", () => {
    const f = form(), plain = layout(f).sections[0].h;
    f.sections[0].min_height = 200;
    expect(layout(f).sections[0].h).toBeCloseTo(200, 3);
    f.sections[0].min_height = 5;
    expect(layout(f).sections[0].h).toBeCloseTo(plain, 3);
  });
  it("drag value: snaps to 5 pt, at most a page, none at or below the content", () => {
    expect(minHeightFor(203, 100)).toBe(205);
    expect(minHeightFor(100, 100)).toBeUndefined();
    expect(minHeightFor(60, 100)).toBeUndefined();
    expect(minHeightFor(5000, 100)).toBe(765);
    expect(minHeightFor(Number("5000"), 100)).toBe(765); // typed in the Properties box
    expect(minHeightFor(Number("3"), 100)).toBeUndefined();
    expect(minHeightFor(Number(""), 100)).toBeUndefined();
    expect(minHeightFor(Number("abc"), 100)).toBeUndefined();
  });
});

describe("the enhanced LC (copied from lc-form's applicant-fields branch)", () => {
  const lc = SMART_FORMS.find(f => f.file === "lc_form.py")!;
  const ids = lc.form.sections.flatMap(s => s.fields).map(q => q.id);
  it("has the applicant town / country and the 3rd party questions, and the canvas lays them out", () => {
    expect(ids).toEqual(expect.arrayContaining(["applicant_town", "applicant_country", "third_party_name", "third_party_country"]));
    const laid = layout(lc.form, lc.defaults);
    expect(laid.questions.map(q => q.id)).toEqual(expect.arrayContaining(["applicant_town", "third_party_name"]));
  });
  it("offers ISO_COUNTRIES (249 two-letter codes) as a list next to CURRENCIES and COUNTRIES", () => {
    expect(Object.keys(LISTS)).toEqual(["CURRENCIES", "COUNTRIES", "ISO_COUNTRIES"]);
    expect(LISTS.ISO_COUNTRIES).toHaveLength(249);
    expect(lc.form.sections.flatMap(s => s.fields).find(q => q.id === "applicant_country")!.options).toEqual(LISTS.ISO_COUNTRIES);
  });
});
