// COUNTRY VERSIONS OF THE SMART FORMS
// A country file (countries/<CC>.json) lists only what differs from the base forms. Merging it into the base gives that
// country's forms, so a change to the base reaches every country that did not change the same thing, and a country's
// change stays with that country. Changes are named by form file + question key, never by position.
//
//   { "country": "HK", "name": "Hong Kong",
//     "menu": { "title": "Trade Application Forms - Hong Kong", "forms": ["lc_form.py", "bg_form.py"] },
//     "forms": { "lc_form.py": {
//         "hide":   ["applicant_name_4"],
//         "change": { "applicant_name": { "label": "Applicant (company) name", "required": true, "max": 40,
//                                          "options": "ISO_COUNTRIES" } },
//         "add":    [ { "after": "applicant_name", "question": { "id": "tax_id", "label": "Tax ID", "kind": "text", "max": 20 } } ] } } }
//
// Everything except "country" is optional. Merge order inside a form: change, add, hide.
import { allFields, locate, removeField } from "../canvas/edit";
import { LISTS, type SmartForm } from "../canvas/forms";
import { KINDS, hasOptions, type Field, type Kind, type Template } from "../pdf";
import { MENU } from "../smartform/acrobat-js";
import type { MenuOptions } from "../smartform/menu-pdf";

export interface QuestionChange {
  label?: string;
  required?: boolean;
  max?: number | null;            // null: no limit
  options?: string | string[];    // a named list (CURRENCIES, COUNTRIES, ISO_COUNTRIES) or the choices themselves
}
export interface AddedQuestion { after?: string; question: Field }  // no "after": at the start of the form
export interface FormChanges { hide?: string[]; change?: Record<string, QuestionChange>; add?: AddedQuestion[] }
export interface CountryFile {
  country: string;                // ISO 3166-1 alpha-2, e.g. "HK"
  name?: string;
  menu?: { title?: string; forms?: string[] };
  forms?: Record<string, FormChanges>;
}

const obj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
const whole = (x: unknown) => Number.isInteger(x) && (x as number) > 0;
const strings = (x: unknown): x is string[] => Array.isArray(x) && x.every(s => typeof s === "string");

// ---- Reading a file (checked on load; a plain sentence for the first thing wrong)
function only(where: string, o: Record<string, unknown>, allowed: string[]) {
  for (const k of Object.keys(o)) if (!allowed.includes(k)) throw new Error(`${where}: "${k}" is not a setting (use ${allowed.map(a => `"${a}"`).join(", ")})`);
}
/** `base`: the Base file (countries/BASE.json): the same changes, but no "country" and no "name"; read with country "". */
export function readCountry(raw: unknown, base = false): CountryFile {
  if (!obj(raw)) throw new Error("the file is not a JSON object");
  if (base) { only("the file", raw, ["menu", "forms"]); return { ...readCountry({ country: "XX", ...raw }), country: "" }; }
  only("the file", raw, ["country", "name", "menu", "forms"]);
  if (typeof raw.country !== "string" || !/^[A-Z]{2}$/.test(raw.country)) throw new Error('"country" must be two capital letters, e.g. "HK"');
  if (raw.name !== undefined && typeof raw.name !== "string") throw new Error('"name" must be text');
  if (raw.menu !== undefined) {
    if (!obj(raw.menu)) throw new Error('"menu" must be { "title": ..., "forms": [...] }');
    only('"menu"', raw.menu, ["title", "forms"]);
    if (raw.menu.title !== undefined && typeof raw.menu.title !== "string") throw new Error('menu "title" must be text');
    if (raw.menu.forms !== undefined && !strings(raw.menu.forms)) throw new Error('menu "forms" must be a list of form file names');
  }
  if (raw.forms !== undefined && !obj(raw.forms)) throw new Error('"forms" must be an object keyed by form file, e.g. { "lc_form.py": {...} }');
  for (const [file, ch] of Object.entries(raw.forms ?? {})) {
    const at = `forms[${JSON.stringify(file)}]`;
    if (!obj(ch)) throw new Error(`${at} must be { "hide": ..., "change": ..., "add": ... }`);
    only(at, ch, ["hide", "change", "add"]);
    if (ch.hide !== undefined && !strings(ch.hide)) throw new Error(`${at}.hide must be a list of question keys`);
    if (ch.change !== undefined && !obj(ch.change)) throw new Error(`${at}.change must be an object keyed by question`);
    for (const [id, c] of Object.entries(ch.change ?? {})) {
      const w = `${at}.change[${JSON.stringify(id)}]`;
      if (!obj(c)) throw new Error(`${w} must be an object`);
      only(w, c, ["label", "required", "max", "options"]);
      if (c.label !== undefined && typeof c.label !== "string") throw new Error(`${w}.label must be text`);
      if (c.required !== undefined && typeof c.required !== "boolean") throw new Error(`${w}.required must be true or false`);
      if (c.max !== undefined && c.max !== null && !whole(c.max)) throw new Error(`${w}.max must be a whole number above 0, or null`);
      if (c.options !== undefined && typeof c.options !== "string" && !strings(c.options)) throw new Error(`${w}.options must be a list name or a list of choices`);
    }
    if (ch.add !== undefined && !Array.isArray(ch.add)) throw new Error(`${at}.add must be a list`);
    ((ch.add ?? []) as unknown[]).forEach((a, n) => {
      const w = `${at}.add[${n}]`;
      if (!obj(a)) throw new Error(`${w} must be { "after": ..., "question": {...} }`);
      only(w, a, ["after", "question"]);
      if (a.after !== undefined && typeof a.after !== "string") throw new Error(`${w}.after must be a question key`);
      const q = a.question;
      if (!obj(q) || typeof q.id !== "string" || !q.id || typeof q.label !== "string" || !(typeof q.kind === "string" && q.kind in KINDS))
        throw new Error(`${w}.question needs "id", "label" and a "kind" (${Object.keys(KINDS).join(", ")})`);
      if (q.max !== undefined && !whole(q.max)) throw new Error(`${w}.question.max must be a whole number above 0`);
      if (q.half !== undefined && typeof q.half !== "boolean") throw new Error(`${w}.question.half must be true or false`);
      if (q.required !== undefined && typeof q.required !== "boolean") throw new Error(`${w}.question.required must be true or false`);
      if (q.options !== undefined && !strings(q.options)) throw new Error(`${w}.question.options must be a list of choices`);
      if (hasOptions(q.kind as Kind) && !(strings(q.options) && q.options.length)) throw new Error(`${w}.question: a "${q.kind}" question needs "options", a list of choices`);
    });
  }
  return raw as unknown as CountryFile;
}

// ---- Merging
const listNamed = (name: string) => (LISTS as Record<string, string[] | undefined>)[name];
/** The list's name when the options are exactly one of the shared lists. */
const listNameOf = (o: string[]) => Object.entries(LISTS).find(([, l]) => l.length === o.length && l.every((x, i) => x === o[i]))?.[0];

/** The base form with one country's changes for it, and what could not be applied ("stale": the base no longer has that question). */
export function applyChanges(base: Template, ch: FormChanges, where = "the form"): { form: Template; stale: string[] } {
  const form = structuredClone(base), stale: string[] = [];
  for (const [id, c] of Object.entries(ch.change ?? {})) {
    const f = locate(form, id)?.field;
    if (!f) { stale.push(`${where}: "${id}" is changed, but the form has no such question`); continue; }
    if (c.label !== undefined) f.label = c.label;
    if (c.required !== undefined) { delete f.required; delete f.requiredIf; if (c.required) f.required = true; } // as the canvas's Mandatory: No / Always replaces any condition
    if (c.max !== undefined) { if (c.max === null) delete f.max; else f.max = c.max; }
    if (c.options !== undefined) {
      const o = typeof c.options === "string" ? listNamed(c.options) : c.options;
      if (o) f.options = [...o]; else stale.push(`${where}: "${id}" uses the list "${c.options as string}", which does not exist`);
    }
  }
  for (const a of ch.add ?? []) {
    const id = a.question.id;
    if (locate(form, id)) { stale.push(`${where}: the added question "${id}" is already on the form`); continue; }
    const after = a.after === undefined ? undefined : locate(form, a.after);
    if (a.after !== undefined && !after) { stale.push(`${where}: "${id}" is added after "${a.after}", but the form has no such question`); continue; }
    form.sections[after?.si ?? 0].fields.splice(after ? after.qi + 1 : 0, 0, structuredClone(a.question));
  }
  for (const id of ch.hide ?? []) {
    if (locate(form, id)) removeField(form, id);
    else stale.push(`${where}: "${id}" is hidden, but the form has no such question`);
  }
  return { form, stale };
}

/** "Form LC-01 · v1.0 · Nov 2026" -> "Form LC-01 · v1.0-HK · Nov 2026": the QR code's "version" says which country version made it. */
export const countryCode = (code: string | undefined, cc: string) => code?.replace(/(v\d+(?:\.\d+)*)(?:-[A-Z]{2})?(?![\d.])/, `$1-${cc}`);

/** One form as a country has it: the changes applied, and, when there are any, its form code saying which country version it is
 *  (a form the country leaves as it is keeps the base version: it is the same form). */
export function forCountry(base: Template, ch: FormChanges, cc: string, where?: string): { form: Template; stale: string[] } {
  const { form, stale } = applyChanges(base, ch, where);
  if (!cc || !Object.keys(tidy(ch)).length) return { form, stale }; // no country (Base's own changes) or no changes: the version stays the base's
  const formCode = countryCode(form.formCode, cc);
  if (form.formCode && !/v\d/.test(form.formCode)) stale.push(`${where ?? "the form"}: its form code has no version, so its QR code cannot say "${cc}"`);
  return { form: { ...form, formCode }, stale };
}

/** Every smart form as one country has it (country "": the Base file's changes on lc-form's forms, with no country in the version).
 *  `who` names the file in the stale messages. */
export function mergeCountry(base: SmartForm[], c: CountryFile, who = ""): { forms: SmartForm[]; stale: string[]; menu: MenuOptions } {
  const stale: string[] = [], say = (m: string) => (who ? `${who}: ${m}` : m);
  for (const file of Object.keys(c.forms ?? {})) if (!base.some(f => f.file === file)) stale.push(say(`forms[${JSON.stringify(file)}]: there is no such form`));
  const forms = base.map(f => {
    const { form, stale: s } = forCountry(f.form, c.forms?.[f.file] ?? {}, c.country, `forms[${JSON.stringify(f.file)}]`);
    stale.push(...s.map(say));
    const ids = new Set(allFields(form).map(q => q.id));
    return { ...f, form, defaults: Object.fromEntries(Object.entries(f.defaults).filter(([k]) => ids.has(k))) };
  });
  const m = menuOf(c, []);
  return { forms, stale: [...stale, ...m.stale.map(say)], menu: m.menu };
}

/** What the Studio shows: lc-form's forms, then the Base file's changes, then (for a country) that country's: a country's change to a
 *  question wins over Base's, and a Base change to a question the country left alone shows in the country. */
export function mergeVersion(lc: SmartForm[], base: CountryFile, country?: CountryFile): { forms: SmartForm[]; stale: string[]; menu: MenuOptions } {
  const b = mergeCountry(lc, base, "BASE.json");
  if (!country) return b;
  const c = mergeCountry(b.forms, country);
  return { forms: c.forms, stale: [...b.stale, ...c.stale], menu: { title: c.menu.title ?? b.menu.title, files: c.menu.files ?? b.menu.files } };
}

/** The country's menu: its title and form files (in order); the menu groups stay as in the base menu. */
function menuOf(c: CountryFile, stale: string[]): { stale: string[]; menu: MenuOptions } {
  const listed = MENU.flatMap(([, l]) => l.map(([file]) => file));
  for (const file of c.menu?.forms ?? []) if (!listed.includes(file)) stale.push(`menu: ${file} is not a form the main menu can list`);
  return { stale, menu: { title: c.menu?.title, files: c.menu?.forms?.filter(f => listed.includes(f)) } };
}

// ---- Recording edits: the difference between the base form and the form as edited
const mandatory = (f: Field) => (f.required ? "always" : f.requiredIf?.length ? "when" : "no");
/** What the country changes, as the edited form shows it. Only the kinds of change a country file can hold; the rest of the edit is not recorded. */
export function diffForm(base: Template, edited: Template): FormChanges {
  const is = new Map(allFields(edited).map(f => [f.id, f]));
  const out: FormChanges = {};
  const hide = allFields(base).map(f => f.id).filter(id => !is.has(id));
  if (hide.length) out.hide = hide;
  const was = new Map(allFields(applyChanges(base, { hide }).form).map(f => [f.id, f])); // the base once those are hidden (their rules go with them)
  for (const [id, f] of is) {
    const b = was.get(id);
    if (!b) continue;
    const c: QuestionChange = {};
    if (f.label !== b.label) c.label = f.label;
    if (mandatory(f) !== mandatory(b) && mandatory(f) !== "when") c.required = mandatory(f) === "always"; // a new condition cannot be recorded
    if (f.max !== b.max) c.max = f.max ?? null;
    if (JSON.stringify(f.options) !== JSON.stringify(b.options) && f.options) c.options = listNameOf(f.options) ?? [...f.options];
    if (Object.keys(c).length) (out.change ??= {})[id] = c;
  }
  edited.sections.forEach((s, si) => s.fields.forEach((q, qi) => {
    if (was.has(q.id)) return;
    const before = qi ? s.fields[qi - 1] : edited.sections[si - 1]?.fields.at(-1); // first in its section: after the section before's last
    (out.add ??= []).push({ ...(before && { after: before.id }), question: structuredClone(q) });
  }));
  return out;
}

/** What a new diff would lose: changes to questions the base does not have (stale) are kept, so they stay listed until someone removes them from the file. */
export function keepStale(prev: FormChanges, base: Template, next: FormChanges): FormChanges {
  const has = new Set(allFields(base).map(f => f.id));
  const hide = [...(next.hide ?? []), ...(prev.hide ?? []).filter(id => !has.has(id))];
  const change = { ...Object.fromEntries(Object.entries(prev.change ?? {}).filter(([id]) => !has.has(id))), ...next.change };
  return tidy({ ...next, hide, change });
}

/** The country file with one form's changes replaced (a form with none is left out, and a file with no forms has no "forms"). */
export function withChanges(c: CountryFile, file: string, ch: FormChanges): CountryFile {
  const { forms: _old, ...rest } = c;
  const forms = Object.fromEntries(Object.entries({ ...c.forms, [file]: tidy(ch) }).filter(([, v]) => Object.keys(v).length));
  return Object.keys(forms).length ? { ...rest, forms } : rest;
}

/** Back to base for one question: its changes, its hiding, or its adding are dropped. */
export function revertQuestion(ch: FormChanges, id: string): FormChanges {
  const out: FormChanges = { ...ch, hide: ch.hide?.filter(x => x !== id), add: ch.add?.filter(a => a.question.id !== id) };
  if (ch.change) out.change = Object.fromEntries(Object.entries(ch.change).filter(([k]) => k !== id));
  return tidy(out);
}
/** The same changes without empty parts, so a file holds only what differs. */
export function tidy(ch: FormChanges): FormChanges {
  const out: FormChanges = {};
  if (ch.hide?.length) out.hide = ch.hide;
  if (ch.change && Object.keys(ch.change).length) out.change = ch.change;
  if (ch.add?.length) out.add = ch.add;
  return out;
}

/** Same JSON whatever the order of keys. */
export const canon = (x: unknown): string => JSON.stringify(x, (_, v) => (obj(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v));

/** The questions a country changed or added in one form (they get a marker), and those it hid. */
export const changedIds = (ch: FormChanges = {}) => new Set([...Object.keys(ch.change ?? {}), ...(ch.add ?? []).map(a => a.question.id)]);

/** The PDF's file name for a country: LC-Application.pdf -> LC-Application-HK.pdf. */
export const nameFor = (name: string, cc: string) => (cc ? name.replace(/(\.pdf)?$/i, `-${cc}.pdf`) : name);
