// Country versions of the smart forms: the merge, the recording of edits, the country file, and the PDFs a country exports.
import { PDFDocument, PDFName, PDFRawStream, PDFDict, PDFArray, PDFString, decodePDFRawStream } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { LISTS, SMART_FORMS, type SmartForm } from "../src/canvas/forms";
import { formKey } from "../src/form/acrobat-script";
import { allFields } from "../src/canvas/edit";
import { writePdf } from "../src/canvas/write-pdf";
import { applyChanges, canon, countryCode, mergeVersion, diffForm, keepStale, mergeCountry, nameFor, readCountry, revertQuestion, withChanges, type CountryFile, type FormChanges } from "../src/countries/merge";
import { baseChanges, baseEditedHere, baseText, publishedCountries, saveBase } from "../src/countries/store";
import { buildFormPdf } from "../src/smartform/form-pdf";
import { buildMenuPdf, mainMenu } from "../src/smartform/menu-pdf";
import type { Field, Template } from "../src/pdf";

const q = (id: string, label: string, more: Partial<Field> = {}): Field => ({ id, label, kind: "text", ...more });
const base = (): Template => ({
  title: "T", note: "", formCode: "Form T-01 · v1.0 · Nov 2026",
  sections: [
    { title: "One", fields: [q("a", "A", { max: 10, required: true }), q("b", "B", { kind: "select", options: ["X", "Y"] }), q("c", "C", { requiredIf: [{ field: "b", values: ["X"] }] })] },
    { title: "Two", fields: [q("d", "D")] },
  ],
});
const ids = (t: Template) => allFields(t).map(f => f.id);
const field = (t: Template, id: string) => allFields(t).find(f => f.id === id)!;
const merge = (ch: FormChanges, t = base()) => applyChanges(t, ch);

describe("merging a country's changes into the base form", () => {
  it("hides a question, and the rules that waited on it", () => {
    const { form, stale } = merge({ hide: ["b"] });
    expect(ids(form)).toEqual(["a", "c", "d"]);
    expect(field(form, "c").requiredIf).toBeUndefined();
    expect(stale).toEqual([]);
  });
  it("changes a label, mandatory, max length, and options (a named list or a list)", () => {
    const { form } = merge({ change: { a: { label: "Name", required: false, max: 40 }, c: { required: true, max: null }, b: { options: "CURRENCIES" }, d: { options: ["P", "Q"] } } });
    expect(field(form, "a")).toMatchObject({ label: "Name", max: 40 });
    expect(field(form, "a").required).toBeUndefined();
    expect(field(form, "c").required).toBe(true);
    expect(field(form, "c").requiredIf).toBeUndefined(); // Always replaces a condition, as on the canvas
    expect(field(merge({ change: { c: { required: false } } }).form, "c")).toEqual(q("c", "C")); // No does too
    expect(field(form, "b").options).toEqual(LISTS.CURRENCIES);
    expect(field(form, "d").options).toEqual(["P", "Q"]);
    expect(field(merge({ change: { a: { max: null } } }).form, "a").max).toBeUndefined();
  });
  it("adds a question after a given one (in its section), or at the start", () => {
    const { form } = merge({ add: [{ after: "b", question: q("n1", "N1") }, { after: "n1", question: q("n2", "N2") }, { question: q("n0", "N0") }] });
    expect(ids(form)).toEqual(["n0", "a", "b", "n1", "n2", "c", "d"]);
    expect(form.sections[0].fields.map(f => f.id)).toContain("n2");
  });
  it("never edits the base it was given", () => {
    const b = base(), before = canon(b);
    merge({ hide: ["a"], change: { b: { label: "x" } }, add: [{ after: "c", question: q("n", "N") }] }, b);
    expect(canon(b)).toBe(before);
  });
  it("lets a base edit flow through to a country that did not change that question", () => {
    const country: FormChanges = { change: { a: { label: "Country A" } } };
    const edited = base();
    field(edited, "b").label = "B, reworded in the base";
    field(edited, "d").max = 5;
    const { form } = merge(country, edited);
    expect(field(form, "b").label).toBe("B, reworded in the base");
    expect(field(form, "d").max).toBe(5);
    expect(field(form, "a").label).toBe("Country A");
  });
  it("keeps a country change when the base edits another question, and the country's change wins on the same one", () => {
    const edited = base();
    field(edited, "c").label = "C, new base wording";
    field(edited, "a").label = "A, new base wording";
    const { form } = merge({ change: { a: { label: "Country A" } }, hide: ["d"] }, edited);
    expect(field(form, "a").label).toBe("Country A");
    expect(field(form, "c").label).toBe("C, new base wording");
    expect(ids(form)).not.toContain("d");
  });
  it("reports a change to a question the base no longer has as stale, without failing", () => {
    const { form, stale } = applyChanges(base(), { hide: ["gone"], change: { gone2: { label: "x" }, b: { options: "NOPE" } }, add: [{ after: "gone3", question: q("n", "N") }, { question: q("a", "dup") }] }, "t.py");
    expect(ids(form)).toEqual(["a", "b", "c", "d"]);
    expect(stale).toHaveLength(5);
    for (const say of ['"gone" is hidden', '"gone2" is changed', 'the list "NOPE"', 'after "gone3"', '"a" is already']) expect(stale.join("\n")).toContain(say);
  });
  it("reports unknown forms and menu forms in a whole country as stale, and names the country in the QR version of each form it changes", () => {
    const c: CountryFile = { country: "HK", forms: { "nope.py": { hide: ["x"] } }, menu: { forms: ["lc_form.py", "lc_pipe_form.py"] } };
    const { forms, stale, menu } = mergeCountry(SMART_FORMS, c);
    expect(stale).toEqual(['forms["nope.py"]: there is no such form', "menu: lc_pipe_form.py is not a form the main menu can list"]);
    expect(menu.files).toEqual(["lc_form.py"]);
    expect(forms.find(f => f.file === "lc_form.py")!.form.formCode).toBe("Form LC-01 · v1.0 · Nov 2026"); // no changes to this form: the base version
    const changed = mergeCountry(SMART_FORMS, { country: "HK", forms: { "lc_form.py": { hide: ["applicant_name_4"] } } }).forms;
    expect(changed.find(f => f.file === "lc_form.py")!.form.formCode).toBe("Form LC-01 · v1.0-HK · Nov 2026");
    expect(changed.find(f => f.file === "bg_form.py")!.form.formCode).toBe("Form BG-01 · v1.0 · Nov 2026"); // the country left this form alone
  });
});

describe("recording edits as a country's changes", () => {
  it("the diff of every kind of change merges back to the edited form", () => {
    const edited = base();
    field(edited, "a").label = "Name"; field(edited, "a").max = 40; delete field(edited, "a").required;
    field(edited, "b").options = [...LISTS.COUNTRIES];
    edited.sections[0].fields.splice(1, 1); // hide b (and c's rule)
    delete field(edited, "c").requiredIf;
    edited.sections[0].fields.splice(1, 0, q("n1", "N1", { max: 3 }));
    edited.sections[1].fields.push(q("n2", "N2"));
    const ch = diffForm(base(), edited);
    expect(ch).toEqual({ hide: ["b"], change: { a: { label: "Name", max: 40, required: false } }, add: [{ after: "a", question: q("n1", "N1", { max: 3 }) }, { after: "d", question: q("n2", "N2") }] });
    expect(canon(merge(ch).form)).toBe(canon(edited));
  });
  it("records Mandatory: Always / No, but not a new condition (a country file cannot hold one)", () => {
    const edited = base();
    delete field(edited, "c").requiredIf; field(edited, "c").required = true;
    delete field(edited, "a").required;
    field(edited, "d").requiredIf = [{ field: "a", values: ["x"] }];
    expect(diffForm(base(), edited).change).toEqual({ c: { required: true }, a: { required: false } });
  });
  it("names a shared list instead of writing it out, and records nothing for an unchanged form", () => {
    const edited = base();
    field(edited, "b").options = [...LISTS.ISO_COUNTRIES];
    expect(diffForm(base(), edited).change!.b.options).toBe("ISO_COUNTRIES");
    expect(diffForm(base(), base())).toEqual({});
  });
  it("Back to base drops one question's changes, its hiding, or its adding", () => {
    const ch: FormChanges = { hide: ["b", "d"], change: { a: { label: "x" }, c: { max: 3 } }, add: [{ after: "a", question: q("n", "N") }] };
    expect(revertQuestion(ch, "b")).toEqual({ hide: ["d"], change: { a: { label: "x" }, c: { max: 3 } }, add: ch.add });
    expect(revertQuestion(ch, "a")).toEqual({ hide: ["b", "d"], change: { c: { max: 3 } }, add: ch.add });
    expect(revertQuestion(ch, "n")).toEqual({ hide: ["b", "d"], change: ch.change });
    expect(revertQuestion({ change: { a: { label: "x" } } }, "a")).toEqual({});
  });
});

describe("the form code and version a QR code carries (formKey)", () => {
  it("is the base version for a base form and 'version-CC' for a country version", () => {
    expect(formKey({ title: "T", formCode: "Form LC-01 · v1.0 · Nov 2026" })).toEqual({ form: "LC-01", version: "1.0" });
    expect(formKey({ title: "T", formCode: "Form LC-01 · v1.0-HK · Nov 2026" })).toEqual({ form: "LC-01", version: "1.0-HK" });
    expect(formKey({ title: "T", formCode: "Form LC-01 · v2.1-ID" })).toEqual({ form: "LC-01", version: "2.1-ID" });
  });
});

describe("the country in a form code", () => {
  it("is added after the version, and replaced (not garbled) when the code already has one", () => {
    expect(countryCode("Form LC-01 · v1.0 · Nov 2026", "HK")).toBe("Form LC-01 · v1.0-HK · Nov 2026");
    expect(countryCode("Form LC-01 · v1.0-HK · Nov 2026", "HK")).toBe("Form LC-01 · v1.0-HK · Nov 2026");
    expect(countryCode("Form LC-01 · v1.0-HK · Nov 2026", "SG")).toBe("Form LC-01 · v1.0-SG · Nov 2026");
    expect(countryCode("Form T-01 · v12", "ID")).toBe("Form T-01 · v12-ID");
    expect(countryCode("Form T-01", "ID")).toBe("Form T-01");
    expect(countryCode(undefined, "ID")).toBeUndefined();
  });
});

describe("Base changes (countries/BASE.json) under the countries: lc-form, then Base, then the country", () => {
  const lc = (forms: SmartForm[]) => forms.find(f => f.file === "lc_form.py")!.form;
  const label = (forms: SmartForm[], id: string) => allFields(lc(forms)).find(f => f.id === id)!.label;
  const BASE: CountryFile = { country: "", forms: { "lc_form.py": { change: { applicant_name: { label: "Base wording" }, applicant_address_1: { label: "Base address" } }, hide: ["applicant_name_4"] } } };
  const HK: CountryFile = { country: "HK", forms: { "lc_form.py": { change: { applicant_name: { label: "HK wording" } } } } };
  it("Base changes show in Base, with the base QR version", () => {
    const { forms, stale } = mergeVersion(SMART_FORMS, BASE);
    expect(stale).toEqual([]);
    expect(label(forms, "applicant_name")).toBe("Base wording");
    expect(ids(lc(forms))).not.toContain("applicant_name_4");
    expect(lc(forms).formCode).toBe("Form LC-01 · v1.0 · Nov 2026");
    expect(label(SMART_FORMS, "applicant_name")).not.toBe("Base wording"); // lc-form's own forms are never edited
  });
  it("a Base change to a question the country left alone flows into the country; the country's change to the same question wins", () => {
    const { forms } = mergeVersion(SMART_FORMS, BASE, HK);
    expect(label(forms, "applicant_address_1")).toBe("Base address");      // flow-through
    expect(label(forms, "applicant_name")).toBe("HK wording");              // conflict: the country wins
    expect(ids(lc(forms))).not.toContain("applicant_name_4");               // Base's hiding reaches the country too
    expect(lc(forms).formCode).toBe("Form LC-01 · v1.0-HK · Nov 2026");
    const none = mergeVersion(SMART_FORMS, BASE, { country: "HK" });        // a country with no changes of its own: Base's, with the base version
    expect(label(none.forms, "applicant_name")).toBe("Base wording");
    expect(lc(none.forms).formCode).toBe("Form LC-01 · v1.0 · Nov 2026");
  });
  it("lists a Base change to a question lc-form no longer has as stale, naming BASE.json, and still merges", () => {
    const { forms, stale } = mergeVersion(SMART_FORMS, { country: "", forms: { "lc_form.py": { hide: ["gone"] }, "x.py": { hide: ["a"] } } });
    expect(stale).toEqual(['BASE.json: forms["x.py"]: there is no such form', 'BASE.json: forms["lc_form.py"]: "gone" is hidden, but the form has no such question']);
    expect(forms).toHaveLength(SMART_FORMS.length);
  });
  it("the menu: Base's, unless the country gives its own title or forms", () => {
    const b: CountryFile = { country: "", menu: { title: "Base title", forms: ["lc_form.py"] } };
    expect(mergeVersion(SMART_FORMS, b, { country: "HK" }).menu).toEqual({ title: "Base title", files: ["lc_form.py"] });
    expect(mergeVersion(SMART_FORMS, b, { country: "HK", menu: { title: "HK title" } }).menu).toEqual({ title: "HK title", files: ["lc_form.py"] });
  });
  it("ships empty: today's Base is lc-form's forms exactly", () => {
    expect(baseChanges()).toEqual({ country: "" });
    expect(publishedCountries().BASE).toBeUndefined(); // BASE.json is not a country
    const { forms, menu } = mergeVersion(SMART_FORMS, baseChanges());
    expect(forms.map(f => canon(f))).toEqual(SMART_FORMS.map(f => canon(f)));
    expect(menu).toEqual({ title: undefined, files: undefined });
  });
  it("is read without a country or a name, and the file to commit has neither", () => {
    expect(readCountry({ forms: { "lc_form.py": { hide: ["a"] } } }, true)).toEqual({ country: "", forms: { "lc_form.py": { hide: ["a"] } } });
    expect(() => readCountry({ country: "HK" }, true)).toThrow(/"country" is not a setting/);
    expect(() => readCountry({ forms: null }, true)).toThrow(/"forms" must be an object/);
    expect(JSON.parse(baseText(BASE))).toEqual({ forms: BASE.forms });
  });
  it("the browser's copy is kept and read back, and wins over the repo's file", () => {
    const mem = new Map<string, string>();
    globalThis.localStorage = { getItem: k => mem.get(k) ?? null, setItem: (k, v) => void mem.set(k, v), removeItem: k => void mem.delete(k) } as Storage;
    expect(baseEditedHere()).toBe(false);
    saveBase(BASE);
    expect(baseEditedHere()).toBe(true);
    expect(baseChanges()).toEqual(BASE);
    mem.clear();
    expect(baseChanges()).toEqual({ country: "" });
  });
});

describe("storing what was recorded", () => {
  it("keeps stale changes through a new diff, so they stay listed until removed from the file", () => {
    const edited = base();
    field(edited, "a").label = "Name";
    const prev: FormChanges = { hide: ["gone"], change: { gone2: { label: "x" }, a: { label: "old" } } };
    expect(keepStale(prev, base(), diffForm(base(), edited))).toEqual({ hide: ["gone"], change: { gone2: { label: "x" }, a: { label: "Name" } } });
  });
  it("writes a form's changes into the country file, and leaves an empty form (and an empty 'forms') out", () => {
    const c = withChanges({ country: "HK" }, "lc_form.py", { hide: ["a"] });
    expect(c).toEqual({ country: "HK", forms: { "lc_form.py": { hide: ["a"] } } });
    expect(withChanges(c, "bg_form.py", { change: { b: { max: 3 } } }).forms).toEqual({ "lc_form.py": { hide: ["a"] }, "bg_form.py": { change: { b: { max: 3 } } } });
    expect(withChanges(c, "lc_form.py", {})).toEqual({ country: "HK" });
  });
});

describe("a country file", () => {
  it("is read when it is as documented, and the first thing wrong is said in words", () => {
    const ok = { country: "HK", name: "Hong Kong", menu: { title: "T", forms: ["lc_form.py"] }, forms: { "lc_form.py": { hide: ["a"], change: { b: { label: "x", required: true, max: null, options: "COUNTRIES" } }, add: [{ after: "a", question: { id: "n", label: "N", kind: "text" } }] } } };
    expect(readCountry(ok)).toEqual(ok);
    expect(() => readCountry({ country: "hk" })).toThrow(/two capital letters/);
    expect(() => readCountry({ country: "HK", hidden: [] })).toThrow(/"hidden" is not a setting/);
    expect(() => readCountry({ country: "HK", forms: { "x.py": { change: { a: { lable: "x" } } } } })).toThrow(/forms\["x.py"\].change\["a"\]: "lable" is not a setting/);
    expect(() => readCountry({ country: "HK", forms: { "x.py": { change: { a: { max: 0 } } } } })).toThrow(/max must be a whole number/);
    expect(() => readCountry({ country: "HK", forms: { "x.py": { add: [{ question: { id: "n", label: "N", kind: "blob" } }] } } })).toThrow(/needs "id", "label" and a "kind"/);
    expect(() => readCountry([])).toThrow(/not a JSON object/);
  });
  it("checks an added question in full, and refuses forms that are not objects", () => {
    const add = (question: unknown) => ({ country: "HK", forms: { "x.py": { add: [{ question }] } } });
    const good = { id: "n", label: "N", kind: "select", options: ["A"], max: 5, half: true, required: true };
    expect(readCountry(add(good))).toEqual(add(good));
    expect(() => readCountry(add({ ...good, max: 0 }))).toThrow(/forms\["x.py"\].add\[0\].question.max must be a whole number/);
    expect(() => readCountry(add({ ...good, max: 2.5 }))).toThrow(/max must be a whole number/);
    expect(() => readCountry(add({ ...good, half: "yes" }))).toThrow(/half must be true or false/);
    expect(() => readCountry(add({ ...good, options: "CURRENCIES" }))).toThrow(/options must be a list of choices/);
    expect(() => readCountry(add({ ...good, options: [] }))).toThrow(/needs "options"/);
    expect(() => readCountry(add({ id: "n", label: "N", kind: "radio" }))).toThrow(/a "radio" question needs "options"/);
    expect(() => readCountry(add({ id: "", label: "N", kind: "text" }))).toThrow(/needs "id", "label" and a "kind"/);
    for (const forms of [null, [], "x", 3]) expect(() => readCountry({ country: "HK", forms })).toThrow(/"forms" must be an object/);
    expect(() => readCountry({ country: "HK", forms: { "x.py": { change: "abc" } } })).toThrow(/change must be an object/);
    expect(() => readCountry({ country: "HK", forms: { "x.py": null } })).toThrow(/forms\["x.py"\] must be/);
  });
  it("SG.json, shipped in countries/, is valid and has no changes: its forms are exactly the base forms, with the base QR version", () => {
    const sg = publishedCountries().SG;
    expect(sg).toEqual({ country: "SG", name: "Singapore" });
    const { forms, stale } = mergeCountry(SMART_FORMS, sg);
    expect(stale).toEqual([]);
    expect(forms.map(f => canon(f))).toEqual(SMART_FORMS.map(f => canon(f)));
  });
  it("names its PDFs with the country; Base keeps its names", () => {
    expect(nameFor("LC-Application.pdf", "HK")).toBe("LC-Application-HK.pdf");
    expect(nameFor("Trade-Application-Forms.pdf", "HK")).toBe("Trade-Application-Forms-HK.pdf");
    expect(nameFor("Trade-Application-Forms.pdf", "")).toBe("Trade-Application-Forms.pdf");
  });
});

// ---- What a country exports
const text = (doc: PDFDocument) => [...doc.context.enumerateIndirectObjects()].map(([, o]) => o instanceof PDFRawStream ? Buffer.from(decodePDFRawStream(o).decode()).toString("latin1") : "").join("\n");
const HK: CountryFile = {
  country: "HK", menu: { title: "Trade Forms Hong Kong", forms: ["bg_form.py", "lc_form.py"] },
  forms: { "lc_form.py": { hide: ["applicant_name_4"], change: { applicant_name: { label: "Applicant company name (HK)" } } } },
};
const lcBase = SMART_FORMS.find(f => f.file === "lc_form.py")!;

describe("a country with a hidden and a relabelled question exports", () => {
  const { forms, menu } = mergeCountry(SMART_FORMS, HK);
  const lc = forms.find(f => f.file === "lc_form.py")!;
  it("a per-form PDF without the hidden question and with the new wording (the canvas PDF and the one with Acrobat scripts)", async () => {
    for (const bytes of [await writePdf(lc.form, lc.defaults), await buildFormPdf(lc.form, lc.defaults)]) {
      const doc = await PDFDocument.load(bytes), names = doc.getForm().getFields().map(f => f.getName());
      expect(names).toContain("applicant_name_3");
      expect(names).not.toContain("applicant_name_4");
      expect(text(doc)).toContain("Applicant company name (HK)");
    }
    // the QR code's "version" comes from the form code, so it says which country version made it (no change to lc-form's Acrobat JS)
    expect(text(await PDFDocument.load(await buildFormPdf(lc.form, lc.defaults)))).toContain('"version": "1.0-HK"');
    expect(text(await PDFDocument.load(await buildFormPdf(lcBase.form, lcBase.defaults)))).toMatch(/"version": "1.0"[^-]/);
    const same = await PDFDocument.load(await writePdf(lcBase.form, lcBase.defaults)); // the same form for Base: nothing of the country
    expect(same.getForm().getFields().map(f => f.getName())).toContain("applicant_name_4");
    expect(text(same)).not.toContain("(HK)");
  }, 60000);
  it("a menu lists the country's forms in the order its file gives, inside each group, and drops a group left empty", () => {
    const codes = (o: Parameters<typeof mainMenu>[1]) => mainMenu(SMART_FORMS, o).groups.map(g => `${g.group}: ${g.forms.map(f => f.code).join(" ")}`);
    expect(codes({ files: ["lc_amendment_form.py", "lc_form.py", "bg_form.py"] })).toEqual(["Import: LCA LC", "Guarantees: BG"]);
    expect(codes({})).toHaveLength(4);
    expect(mainMenu(SMART_FORMS, { title: "X" }).title).toBe("X");
  });
  it("a main-menu PDF with only the country's forms, in its order, its title, and the same hiding and wording", async () => {
    const doc = await PDFDocument.load(await buildMenuPdf(mainMenu(forms, menu)));
    const names = doc.catalog.lookup(PDFName.of("Names"), PDFDict);
    const scripts = names.lookup(PDFName.of("JavaScript"), PDFDict).lookup(PDFName.of("Names"), PDFArray).asArray().filter((_, i) => i % 2 === 0).map(x => (x as PDFString).decodeText());
    expect(scripts.map(s => s.slice(3)).filter(s => s !== "menu")).toEqual(["LC", "BG"]) // the groups keep lc-form's order (Import, then Guarantees);
    const fields = doc.getForm().getFields().map(f => f.getName());
    expect(fields).toContain("LC.applicant_name_3");
    expect(fields).not.toContain("LC.applicant_name_4");
    expect(fields.some(f => f.startsWith("LCA."))).toBe(false);
    expect(text(doc)).toContain("Trade Forms Hong Kong");
    expect(text(doc)).toContain("Applicant company name (HK)");
    expect(doc.getTitle()).toBe("Trade Forms Hong Kong");
  }, 120000);
});
