// canRecord (src/countries/merge.ts) says which edits Base and country files can hold; the Studio switches the rest off. This checks it
// against what record() really does: record the edit (diffForm), merge it back (forCountry), and see whether the form comes out as edited.
import { describe, expect, it } from "vitest";
import { SMART_FORMS } from "../src/canvas/forms";
import { allFields, renameField } from "../src/canvas/edit";
import { applyChanges, canon, canRecord, diffForm, forCountry, type Control, type Target } from "../src/countries/merge";
import type { Field, Template } from "../src/pdf";

const form = (file: string) => structuredClone(SMART_FORMS.find(f => f.file === file)!.form);
const LC = form("lc_form.py"), BG = form("bg_form.py");
const field = (t: Template, id: string) => allFields(t).find(f => f.id === id)!;
const added: Field = { id: "extra_note", label: "Extra", kind: "text", max: 20 };
const withAdded = () => applyChanges(LC, { add: [{ after: "applicant_name", question: structuredClone(added) }] }).form;

/** True when the edit is held: the form, recorded and merged back, is the edited form. */
function held(base: Template, edited: Template) {
  const expected = forCountry(base, diffForm(base, edited), "", "x").form;
  edited.formCode = expected.formCode; // as record(): the version follows the changes
  return canon(expected) === canon(edited);
}

interface Row { control: Control; on: string; target: Target; base: Template; make: () => Template }
const edit = (base: Template, f: (t: Template) => void) => () => { const t = structuredClone(base); f(t); return t; };
const addedEdit = (f: (q: Field, t: Template) => void) => () => { const t = withAdded(); f(field(t, "extra_note"), t); return t; };

const ROWS: Row[] = [
  { control: "section-title", on: "a section", target: {}, base: LC, make: edit(LC, t => { t.sections[0].title = "Renamed"; }) },
  { control: "section-note", on: "a section", target: {}, base: LC, make: edit(LC, t => { t.sections[0].note = "A note"; }) },
  { control: "section-kind", on: "a section", target: {}, base: LC, make: edit(LC, t => { t.sections[0].bankOnly = true; }) },
  { control: "section-page", on: "a section", target: {}, base: LC, make: edit(LC, t => { t.sections[1].new_page = true; }) },
  { control: "section-buttons", on: "a section", target: {}, base: LC, make: edit(LC, t => { t.sections[0].buttons = ["check"] as never; }) },
  { control: "section-order", on: "a section", target: {}, base: LC, make: edit(LC, t => { [t.sections[0], t.sections[1]] = [t.sections[1], t.sections[0]]; }) },
  { control: "section-delete", on: "a section", target: {}, base: LC, make: edit(LC, t => { t.sections.splice(1, 1); }) },
  { control: "section-new", on: "the form", target: {}, base: LC, make: edit(LC, t => { t.sections.push({ title: "New section", fields: [{ id: "n1", label: "N", kind: "text" }] }); }) },
  { control: "section-half", on: "a plain section", target: {}, base: LC, make: edit(LC, t => { t.sections[1].width = "half"; }) },
  { control: "section-half", on: "a signature block", target: { signoff: true }, base: BG, make: edit(BG, t => { t.sections.find(s => s.signoff)!.width = "half"; }) },
  { control: "question-type", on: "a base question", target: {}, base: LC, make: edit(LC, t => { field(t, "applicant_town").kind = "long"; }) },
  { control: "question-type", on: "an added question", target: { added: true }, base: LC, make: addedEdit(q => { q.kind = "long"; }) },
  { control: "question-key", on: "a base question others wait on", target: {}, base: LC, make: edit(LC, t => renameField(t, field(t, "tolerance"), "tolerance_renamed")) },
  { control: "question-key", on: "an added question", target: { added: true }, base: LC, make: addedEdit((q, t) => renameField(t, q, "extra_renamed")) },
  { control: "question-format", on: "a base question", target: {}, base: LC, make: edit(LC, t => { field(t, "applicant_town").format = "amount"; }) },
  { control: "question-format", on: "an added question", target: { added: true }, base: LC, make: addedEdit(q => { q.format = "amount"; }) },
  { control: "question-condition", on: "a base question (new rule)", target: {}, base: LC, make: edit(LC, t => { field(t, "applicant_town").requiredIf = [{ field: "applicant_name", values: ["X"] }]; }) },
  { control: "question-condition", on: "a base question (locked until)", target: {}, base: LC, make: edit(LC, t => { field(t, "applicant_town").activeIf = [{ field: "tolerance", values: ["true"] }]; }) },
  { control: "question-condition", on: "an added question", target: { added: true }, base: LC, make: addedEdit(q => { q.requiredIf = [{ field: "applicant_name", values: ["X"] }]; }) },
  { control: "form-settings", on: "the form", target: {}, base: LC, make: edit(LC, t => { t.title = "Another title"; }) },
  { control: "form-settings", on: "the form", target: {}, base: LC, make: edit(LC, t => { t.issuer = "Another issuer"; }) },
];

describe("canRecord: a control is switched off whenever its edit would be refused (and the rows below are exactly the edits where it also allows what is held)", () => {
  it("the added question on its own is held (so the added rows below test only their own edit)", () => expect(held(LC, withAdded())).toBe(true));
  for (const r of ROWS) it(`${r.control} on ${r.on}`, () => expect(canRecord(r.control, r.target), "canRecord").toBe(held(r.base, r.make())));

  // the edits that are always held stay enabled, including Mandatory No / Always on a question that has a condition
  it("Mandatory No and Always on a question with a condition are held", () => {
    for (const to of [true, false]) {
      const t = structuredClone(LC), f = field(t, "tolerance_plus");
      expect(f.requiredIf?.length).toBeGreaterThan(0);
      delete f.requiredIf; if (to) f.required = true;
      expect(held(LC, t)).toBe(true);
    }
  });
  it("the guard bites: a table that disagreed would fail", () => expect(canRecord("section-title")).not.toBe(true));
});
