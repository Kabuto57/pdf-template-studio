// STEP 2's TEXT: the rules table and the document script, filled in for one form (lc-form pdf_writer.py: rules_table,
// dependency_index, document_script, script). The script texts themselves are acrobat-js.ts, generated from acrobat_js.py.
import { activeRules } from "../form/rules";
import type { Check, Field, Rule, Template } from "../form/types";
import { safe } from "../canvas/layout";
import { BUTTON_JS, DOCUMENT_JS, FORMATS, PIPE_JS } from "./acrobat-js";
import { jsJson, replaceAll } from "./text";

// Acrobat stops reading the whole form script at the first character it does not expect, so scripts must be plain ASCII (pdf_writer.py).
for (const [name, text] of [["DOCUMENT_JS", DOCUMENT_JS], ["PIPE_JS", PIPE_JS], ...Object.entries(BUTTON_JS)])
  if (/[^\n\t\x20-\x7e]/.test(text)) throw new Error(`The script ${name} has characters that break Acrobat: regenerate src/smartform/acrobat-js.ts with scripts/fill-engine.py`);

/** A script ("document", or a button's name such as "check-form") with its __PLACEHOLDERS__ filled in. */
export function script(name: string, values: Record<string, string> = {}): string {
  let text = name === "document" ? DOCUMENT_JS : BUTTON_JS[name];
  if (text === undefined) throw new Error(`no script called ${name}`);
  for (const [key, value] of Object.entries(values)) text = replaceAll(text, `__${key}__`, value);
  return text;
}

type Item = Record<string, unknown> & { kind: string; label: string; options?: string[] };
export type RulesTable = Record<string, Item>;

/** What the rules engine needs to know about each question, in form order (so Check form lists problems top to bottom). */
export function rulesTable(form: Template): RulesTable {
  const questions = form.sections.flatMap(s => s.fields), byId = new Map(questions.map(q => [q.id, q]));
  const asList = (rules: Rule[]) => rules.map(r => [r.field, r.values.map(safe), r.not ? 1 : 0]);
  const table: RulesTable = {};
  const entry = (q: Field) => {
    if (!table[q.id]) {
      table[q.id] = { kind: q.kind, label: safe(q.label) };
      if (q.kind === "checks") table[q.id].options = (q.options ?? []).map(safe);
    }
    return table[q.id];
  };
  const look = (rules: Rule[]) => { for (const r of rules) { const other = byId.get(r.field); if (other) entry(other); } };

  for (const q of questions.filter(q => q.required || q.requiredIf?.length)) { // mandatory questions
    const item = entry(q);
    item.hasRule = 1;
    if (q.required) item.always = 1;
    if (q.requiredIf?.length) item.requiredIf = asList(q.requiredIf);
    look(q.requiredIf ?? []); // ... and the questions their rules look at
  }
  for (const q of questions.filter(q => activeRules(q).length)) { // questions that are locked until switched on
    entry(q).activeIf = asList(activeRules(q));
    look(activeRules(q));
  }
  for (const q of questions.filter(q => q.words?.length)) { // amounts in words, and the answers they are made from
    entry(q).words = q.words;
    for (const other of q.words!) { const o = byId.get(other); if (o) entry(o); }
  }
  for (const c of form.checks ?? []) // questions the checks across answers read
    for (const key of ["a", "b"] as const) { const o = byId.get((c as { a: string; b?: string })[key] ?? ""); if (o) entry(o); }
  for (const q of questions.filter(q => ["text", "long", "date"].includes(q.kind))) // typed answers are checked
    entry(q).check = q.format ? [FORMATS[q.format][1], FORMATS[q.format][2]] : 1;
  return Object.fromEntries(questions.filter(q => q.id in table).map(q => [q.id, table[q.id]]));
}

// What the checks across answers (rules 1-9 in DOCUMENT_JS, function across) read: question -> the questions it reads.
// Keep in step with pdf_writer.py's ACROSS_READS.
const ACROSS_READS: Record<string, string[]> = { expiry_date: ["latest_shipment_date", "application_date"], latest_shipment_date: ["application_date"], insurance_arrangement: ["price_basis"] };

/** For each box: the questions to re-check when it changes (itself, everything that reads it, and everything that reads those).
 *  null when a check kind of the form file is unknown here (then the rules engine checks everything every time).
 *  The order of the keys is not lc-form's (Python's follows its hash seed); a script reads it by key, so it does not matter. */
export function dependencyIndex(table: RulesTable, checks: Check[]): Record<string, string[]> | null {
  const reads = new Map<string, Set<string | null>>(Object.keys(table).map(q => [q, new Set([q])]));
  for (const [q, item] of Object.entries(table)) {
    for (const rule of [...((item.requiredIf as unknown[][]) ?? []), ...((item.activeIf as unknown[][]) ?? [])]) reads.get(q)!.add(rule[0] as string);
    for (const w of (item.words as string[]) ?? []) reads.get(q)!.add(w);
    for (const w of ACROSS_READS[q] ?? []) reads.get(q)!.add(w);
  }
  for (const c of checks) {
    if (!["order", "range", "lengths"].includes(c.t)) return null;
    const own = reads.get(c.a);
    // lc-form's c.get("b", c["a"]): a check whose b is None (a null) adds that None, which becomes the key "null" of the index. Kept, so the script is the same.
    if (own) { own.add(c.a); own.add(c.t !== "range" ? ("b" in c ? (c.b as string | null) : (c as { a: string }).a) : c.a); }
  }
  const affects = new Map<string | null, Set<string>>();
  for (const [q, sources] of reads) for (const x of sources) { if (!affects.has(x)) affects.set(x, new Set()); affects.get(x)!.add(q); }
  const index: Record<string, string[]> = {};
  for (const x of affects.keys()) {
    const todo = [x], seen = new Set<string>();
    while (todo.length) for (const q of affects.get(todo.pop()!) ?? []) if (!seen.has(q)) { seen.add(q); todo.push(q); }
    index[String(x)] = Object.keys(table).filter(q => seen.has(q));
  }
  return index;
}

/** The one document-level script (DOCUMENT_JS), filled in for this form. */
export function documentScript(form: Template, table: RulesTable): string {
  const questions = form.sections.flatMap(s => s.fields);
  const tickAny = questions.filter(q => q.kind === "checks").map(q => `${JSON.stringify(q.id)}: ${jsJson(q.options ?? [])}`).join(", ");
  const code = /[A-Z]+-\d+/.exec(form.formCode ?? ""), version = /v([\d.]+(?:-[A-Z]{2})?)/.exec(form.formCode ?? "");
  let text = script("document", {
    MODEL: jsJson(table), DEPS: jsJson(dependencyIndex(table, form.checks ?? [])), DATES: jsJson(questions.filter(q => q.kind === "date").map(q => q.id)),
    GROUPS: tickAny, LONG: jsJson(questions.filter(q => q.kind === "long").map(q => q.id)),
    FORM: JSON.stringify(code ? code[0] : safe(form.title)), VERSION: JSON.stringify(version ? version[1] : "1"),
    CHECKS: jsJson((form.checks ?? []).map(c => Object.fromEntries(Object.entries(c).map(([k, v]) => [k, k === "m" ? safe(v as string) : v])))),
  });
  if (form.qrFormat === "pipe") text += "\n" + replaceAll(replaceAll(PIPE_JS, "__PIPE__", jsJson(form.pipe)), "__GROUPS__", tickAny);
  return text;
}
