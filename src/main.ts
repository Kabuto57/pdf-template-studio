// PDF TEMPLATE STUDIO (studio.html)
// Three steps: 1. Design a form on the canvas (src/canvas/), 2. Fill it in on screen, 3. Extract the answers from a
// filled PDF. Forms are drawn in the smart forms' layout (lc-form's layout.py, copied in src/canvas/layout.ts), so
// the canvas, the PDFs and the exported form file all match. An uploaded PDF keeps its own layout instead.
import "./styles.css";
import "./canvas/canvas.css";
import { download, h } from "./dom";
import { FORMATS, KINDS, buildPdf, extractPdf, hasOptions, importPdf, isActive, isRequired, slug } from "./pdf";
import type { Extracted, Field, Template, Value, Values } from "./pdf";
import { GUARANTEE, sampleFor } from "./sample";
import { panes } from "./panes";
import { mountCanvas, render as renderCanvas, resetCanvas } from "./canvas/canvas";
import { SMART_FORMS, groupSmartForms, smartFormLabel } from "./canvas/forms";
import { formFile, formFileName } from "./canvas/form-file";
import { allCountries, saveCountry, editedHere, problems, baseChanges, baseEditedHere, baseText, saveBase } from "./countries/store";
import { canon, changedIds, diffForm, forCountry, keepStale, mergeCountry, mergeVersion, nameFor, revertQuestion, revertSection, sectionKeys, withChanges, type CountryFile } from "./countries/merge";
import { writePdf } from "./canvas/write-pdf";
import type { Line, Xfa } from "./text";
import { addQr, codeSvg, generateQr, usable, type Qr } from "./studio-qr";

/** The form as a PDF: an uploaded PDF filled in its own layout, anything else written from the canvas layout. */
const pdfOf = (t: Template, v: Values = {}) => (t.base ? buildPdf(t, v) : writePdf(t, v));
/** The codes Generate QR Code made for the answers now in the form: any change of an answer drops them (like Print Form's "answers have changed"). */
let qr: Qr | undefined;
/** The codes, only while the form and answers are the ones they were made from (replacing the form or editing it on the canvas drops them). */
const live = () => (qr = usable(qr, t, values));
const withQr = async (pdf: Promise<Uint8Array>, q = live()) => (q ? addQr(await pdf, q) : pdf);

const text = () => import("./text"); // pdf.js is big: load it only when a PDF without fields needs reading

type View = "design" | "fill" | "extract";
const STORE = "pdf-template-studio";
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));
const $ = <T extends HTMLElement>(s: string) => document.querySelector(s) as T;

const smartForm = (file: string) => SMART_FORMS.find(f => f.file === file)!;
const SHOWCASE = smartForm("lc_form.py");
// ---- Base and country versions (src/countries/): the smart forms are lc-form's forms, plus the Base file's changes (countries/BASE.json), plus,
// with a country selected ("" is Base), that country's. Every edit on the canvas is recorded in the selected file (browser storage).
let country = "";
try { country = localStorage.getItem("studio-country") ?? ""; } catch { /* not remembered */ }
if (!allCountries()[country]) country = "";
const countryFile = () => allCountries()[country];
/** The file edits are recorded in: the country's, or Base's. */
const currentFile = (): CountryFile => (country ? countryFile() : baseChanges());
let merged: ReturnType<typeof mergeVersion> | undefined, baseMerged: ReturnType<typeof mergeCountry> | undefined; // until a file changes
/** lc-form's forms with the Base file's changes: what a country starts from. */
const baseVersions = () => (baseMerged ??= mergeCountry(SMART_FORMS, baseChanges(), "BASE.json"));
/** The smart forms as the selected version has them (Base: lc-form + Base file; a country: + its own changes). */
const versions = () => (merged ??= country ? mergeVersion(SMART_FORMS, baseChanges(), countryFile()) : baseVersions());
/** A smart form as the studio holds it: the form, plus its file names for the export. */
const opened = (f: typeof SHOWCASE): Template => ({ ...clone(f.form), file: f.file, pdfName: f.pdfName ?? undefined });
const inCountry = (file: string) => versions().forms.find(f => f.file === file)!;
/** The form the recorded changes are on top of: lc-form's own form in Base, Base's in a country. */
const below = (file: string): Template => opened(country ? baseVersions().forms.find(f => f.file === file)! : smartForm(file));
const first = inCountry(SHOWCASE.file);
let t: Template = opened(first);
let values: Values = clone(first.defaults);
let view: View = "design";
let filled: Uint8Array | undefined; // the last "Save filled PDF", so Extract can use it straight away
let pristine = ""; // the form as opened, to tell whether switching forms would lose edits
try {
  const s = localStorage.getItem(STORE);
  if (s) t = JSON.parse(s);
} catch {
  /* storage blocked: start from the sample */
}
pristine = JSON.stringify(t);

// ---- Preview ----
let timer = 0,
  drawn = 0;
/** Remembers the form for next time. */
function save() {
  try {
    localStorage.setItem(STORE, JSON.stringify(t));
  } catch {
    /* fine: just not remembered */
  }
}
function refresh(now = false) {
  save();
  clearTimeout(timer);
  if (onCanvas()) return renderCanvas();
  timer = window.setTimeout(async () => showPdf(await (view === "fill" ? withQr(pdfOf(t, values)) : pdfOf(t))), now ? 0 : 450);
}

// ---- 1. Design ----
/** Forms are designed on the canvas. An uploaded PDF keeps its own layout: its questions can only be renamed here. */
const onCanvas = () => view === "design" && !t.base;

function renderDesign() {
  const rename = (target: { label?: string; title?: string }, key: "label" | "title", aria: string, className = "") =>
    h("input", { className, value: target[key] ?? "", "aria-label": aria, oninput: (e: Event) => { target[key] = (e.target as HTMLInputElement).value; refresh(); } });
  $("#panel").replaceChildren(
    h("p", { className: "lead" }, "Fields come from your PDF. Rename the questions so the answers are easy to read; the keys come from the PDF."),
    h("label", { className: "lbl" }, "Form title", rename(t, "title", "Form title")),
    ...t.sections.map(s =>
      h("section", { className: "sec" },
        h("div", { className: "sec-head" }, rename(s, "title", "Section title")),
        ...s.fields.map(f =>
          h("div", { className: "card" },
            rename(f, "label", "Question", "label wide"),
            h("div", { className: "row small" }, h("span", {}, KINDS[f.kind], f.options ? `: ${f.options.join(", ")}` : ""), h("code", { className: "key-ro" }, f.id)),
          ),
        ),
      ),
    ),
  );
}

// ---- 2. Fill ----
const toIso = (d: string) => {
  const m = /^(\d\d)\/(\d\d)\/(\d{4})$/.exec(d);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : "";
};
const fromIso = (d: string) => (d ? d.split("-").reverse().join("/") : "");

function input(f: Field): HTMLElement {
  const v = values[f.id];
  const set = (x: Value) => {
    values[f.id] = x;
    dropQr();
    paint();
    refresh();
  };
  const val = (e: Event) => (e.target as HTMLInputElement).value;
  switch (f.kind) {
    case "long":
      return h("textarea", {
        id: f.id,
        rows: 3,
        value: (v as string) ?? "",
        ...(f.max ? { maxLength: f.max } : {}),
        oninput: (e: Event) => set(val(e)),
      });
    case "date":
      return h("input", {
        id: f.id,
        type: "date",
        value: toIso((v as string) ?? ""),
        oninput: (e: Event) => set(fromIso(val(e))),
      });
    case "check":
      return h("input", {
        id: f.id,
        type: "checkbox",
        checked: v === true,
        onchange: (e: Event) => set((e.target as HTMLInputElement).checked),
      });
    case "select":
      return h(
        "select",
        { id: f.id, onchange: (e: Event) => set((e.target as HTMLSelectElement).value) },
        h("option", { value: "" }, "Choose…"),
        ...(f.options ?? []).map(o => h("option", { value: o, selected: v === o }, o)),
      );
    case "radio":
    case "checks":
      return h(
        "div",
        { className: "choices", role: f.kind === "radio" ? "radiogroup" : "group", "aria-label": f.label },
        ...(f.options ?? []).map(o =>
          h(
            "label",
            {},
            h("input", {
              type: f.kind === "radio" ? "radio" : "checkbox",
              name: f.id,
              value: o,
              checked: Array.isArray(v) ? v.includes(o) : v === o,
              onchange: () =>
                set(
                  f.kind === "radio"
                    ? o
                    : (f.options ?? []).filter(
                        (_, i) => document.querySelectorAll<HTMLInputElement>(`input[name="${f.id}"]`)[i].checked,
                      ),
                ),
            }),
            " ",
            o,
          ),
        ),
      );
    default:
      return h("input", {
        id: f.id,
        type: f.id.includes("email") ? "email" : "text",
        value: (v as string) ?? "",
        ...(f.max ? { maxLength: f.max } : {}),
        ...(f.format
          ? { inputMode: f.format === "amount" ? "decimal" : f.format === "phone" ? "tel" : "numeric" }
          : {}),
        oninput: (e: Event) => {
          const el = e.target as HTMLInputElement;
          if (f.format) el.value = el.value.replace(new RegExp(FORMATS[f.format].bad, "g"), ""); // same keys the bank's form accepts
          set(el.value);
        },
        // and a whole answer in the right shape (no "1..5" amounts), said when leaving the box
        onblur: (e: Event) => {
          const el = e.target as HTMLInputElement,
            wrong = !!f.format && el.value !== "" && !FORMATS[f.format].ok.test(el.value);
          el.setCustomValidity(wrong ? `${f.label} ${FORMATS[f.format!].say}.` : "");
          el.closest("[data-q]")?.classList.toggle("missing", wrong);
          if (wrong) el.reportValidity();
        },
      });
  }
}

/** Generate QR Code: the form's own checks (the message lists what is missing or wrong), then the codes are shown and go into Save filled PDF. */
async function makeQr() {
  const r = await generateQr(t, values);
  qr = "qr" in r ? r.qr : undefined;
  showQr("message" in r ? r.message : undefined);
  if (qr) refresh(true);
}
function dropQr() {
  if (!qr) return;
  qr = undefined;
  showQr("The answers have changed: press Generate QR Code again.");
  refresh();
}
function showQr(message?: string) {
  const box = document.getElementById("qrBox");
  if (!box) return;
  live();
  box.replaceChildren(
    ...(message ? [h("p", { className: qr ? "note" : "error", role: "alert", style: "white-space: pre-wrap" }, message)] : []),
    ...(qr ? [h("p", { className: "note", role: "status" }, `${qr.codes.length === 1 ? "QR code" : `${qr.codes.length} QR codes`} made from these answers. Save filled PDF puts ${qr.codes.length === 1 ? "it" : "them"} on the QR page.`)] : []),
    ...(qr?.codes ?? []).map((c, k) => {
      const d = h("figure", { className: "qr-code" }, h("figcaption", {}, c.label || `QR code ${k + 1}`));
      d.insertAdjacentHTML("afterbegin", codeSvg(c.rows, k + 1));
      return d;
    }),
  );
}

function renderFill() {
  $("#panel").replaceChildren(
    h(
      "p",
      { className: "lead" },
      "Fill in the form as an applicant would. The preview is the real PDF. You can also download the blank PDF and fill it in Acrobat or Preview.",
    ),
    h(
      "div",
      { className: "btns" },
      h(
        "button",
        {
          type: "button",
          onclick: () => {
            values = sampleFor(t);
            qr = undefined;
            renderFill();
            refresh(true);
          },
        },
        "Fill with sample",
      ),
      h(
        "button",
        {
          type: "button",
          onclick: () => {
            values = {};
            qr = undefined;
            renderFill();
            refresh(true);
          },
        },
        "Clear",
      ),
      h("button", { type: "button", id: "qrBtn", onclick: makeQr }, "Generate QR Code"),
    ),
    h("div", { id: "qrBox" }),
    ...t.sections.map((s, si) =>
      h(
        "fieldset",
        { className: "sec" },
        h("legend", {}, h("span", { className: "num" }, String(si + 1)), s.title),
        h(
          "div",
          { className: "grid" },
          ...s.fields.map(f =>
            f.kind === "check"
              ? h("label", { className: "full tick", "data-q": f.id }, input(f), " ", f.label, star(f))
              : h(
                  hasOptions(f.kind) ? "div" : "label",
                  { className: f.half ? "q" : "q full", "data-q": f.id, ...(hasOptions(f.kind) ? {} : { for: f.id }) },
                  h("span", { className: "q-label" }, f.label, star(f)),
                  input(f),
                ),
          ),
        ),
      ),
    ),
  );
  $("#panel .btns").after(h("p", { id: "left", role: "status" }));
  paint();
  showQr();
}

const star = (f: Field) => h("span", { className: "req", "aria-label": "mandatory", hidden: !f.required }, " *");
const blank = (f: Field) => (f.kind === "check" ? values[f.id] !== true : !show(values[f.id] ?? ""));
const missing = () => t.sections.flatMap(s => s.fields).filter(f => isRequired(f, values) && blank(f));
const rule = (f: Field) =>
  f.requiredIf
    ?.map(r => {
      const by = t.sections.flatMap(s => s.fields).find(q => q.id === r.field);
      const vs = r.values.map(v => (v === "true" ? "ticked" : v === "false" ? "not ticked" : `"${v}"`)).join(" or ");
      return `${by?.label ?? r.field} is ${r.not ? "not " : ""}${vs}`;
    })
    .join("; ");

/** Mandatory questions follow the answers: picking an option can make others mandatory. Blank ones are outlined in red. */
function paint() {
  if (view !== "fill") return;
  for (const f of t.sections.flatMap(s => s.fields)) {
    const el = document.querySelector(`[data-q="${CSS.escape(f.id)}"]`),
      req = isRequired(f, values);
    if (!el) continue;
    el.classList.toggle("missing", req && blank(f));
    const on = isActive(f, values); // only answerable once what it depends on is ticked or picked
    el.classList.toggle("inactive", !on);
    el.querySelectorAll<HTMLInputElement>("input, select, textarea").forEach(i => (i.disabled = !on));
    (el.querySelector(".req") as HTMLElement).hidden = !req;
    if (f.requiredIf) el.setAttribute("title", req ? `Mandatory because ${rule(f)}` : `Mandatory when ${rule(f)}`);
  }
  const n = missing().length,
    left = document.getElementById("left");
  if (left) {
    left.className = n ? "error" : "note";
    left.textContent = n
      ? `${n} mandatory ${n === 1 ? "question is" : "questions are"} still blank (outlined in red).`
      : "All mandatory questions are answered.";
  }
}

// ---- 3. Extract ----
const show = (v: Value) => (v === true ? "Yes" : v === false ? "No" : Array.isArray(v) ? v.join(", ") : v);

function renderExtract(result?: Extracted, name?: string, lines?: Line[], note?: string) {
  const open = h("input", {
    type: "file",
    accept: "application/pdf,.pdf",
    id: "pdfIn",
    className: "sr",
    onchange: async (e: Event) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (file) read(new Uint8Array(await file.arrayBuffer()), file.name);
    },
  });
  const panel = $("#panel");
  panel.replaceChildren(
    h(
      "p",
      { className: "lead" },
      "Open any filled PDF, including your old ones, to pull every answer out, matched to its question.",
    ),
    h(
      "div",
      { className: "btns" },
      h("label", { className: "btn primary", for: "pdfIn" }, "Open filled PDF…"),
      open,
      filled &&
        h(
          "button",
          { type: "button", onclick: () => read(filled!, "the form you just saved") },
          "Use the form I just saved",
        ),
    ),
    h("div", { className: "drop", id: "drop" }, "or drop a PDF here"),
  );
  if (!result) return;
  if (lines && !lines.length) {
    panel.append(
      h(
        "p",
        { className: "error", role: "alert" },
        `${name} has no form fields and no text. It looks like a scan, which would need OCR to read.`,
      ),
    );
    return;
  }
  const json = JSON.stringify(result.data, null, 2);
  const bySection = new Map<string, Extracted["rows"]>();
  for (const r of result.rows) bySection.set(r.section, [...(bySection.get(r.section) ?? []), r]);
  panel.append(
    h(
      "p",
      { className: "note" },
      `${result.rows.filter(r => show(r.value)).length} of ${result.rows.length} questions answered in ${name}. `,
      note
        ? note
        : lines
          ? "This PDF has no form fields, so answers were read from its text (\u201cLabel: value\u201d and ticked boxes). Check them against the PDF."
          : result.template
            ? "Questions matched using the template inside the PDF."
            : "Read from the PDF's form fields; their names or tooltips are used as questions.",
    ),
    ...[...bySection].map(([sec, rows]) =>
      h(
        "table",
        { className: "result" },
        sec && h("caption", {}, sec),
        h(
          "tbody",
          {},
          ...rows.map(r =>
            h(
              "tr",
              {},
              h("th", { scope: "row" }, r.label, r.required ? h("span", { className: "req" }, " *") : ""),
              h(
                "td",
                { className: show(r.value) ? "" : r.required ? "empty req" : "empty" },
                show(r.value) || (r.required ? "(blank: required)" : "(blank)"),
              ),
            ),
          ),
        ),
      ),
    ),
    h(
      "div",
      { className: "btns" },
      h(
        "button",
        {
          type: "button",
          className: "primary",
          onclick: () => download(json, `${slug(result.template?.title ?? "form")}-answers.json`, "application/json"),
        },
        "Download JSON",
      ),
      h(
        "button",
        {
          type: "button",
          onclick: (e: Event) => {
            navigator.clipboard.writeText(json);
            (e.target as HTMLElement).textContent = "Copied";
          },
        },
        "Copy JSON",
      ),
    ),
    h("pre", { className: "json" }, json),
    lines
      ? h(
          "details",
          {},
          h("summary", {}, "All text in the PDF"),
          h("pre", { className: "json" }, lines.map(l => l.segs.map(g => g.text).join("    ")).join("\n")),
        )
      : "",
  );
}

async function read(bytes: Uint8Array, name: string) {
  try {
    let r = await extractPdf(bytes).catch(() => undefined),
      lines: Line[] | undefined;
    const xfa = r?.rows.length ? undefined : await (await text()).readXfa(bytes);
    if (xfa) return showXfa(xfa, name, bytes);
    if (!r?.rows.length) {
      const { readText, pairs } = await text();
      lines = await readText(bytes);
      const seen = new Map<string, number>();
      r = {
        rows: pairs(lines).map(p => {
          const base = slug(p.label),
            n = (seen.get(base) ?? 0) + 1;
          seen.set(base, n);
          return { section: `Page ${p.page}`, id: n > 1 ? `${base}_${n}` : base, label: p.label, value: p.value };
        }),
        data: {},
      };
      for (const row of r.rows) r.data[row.id] = row.value;
    }
    renderExtract(r!, name, lines);
    showPdf(bytes);
  } catch (err) {
    renderExtract();
    $("#panel").append(
      h("p", { className: "error", role: "alert" }, `Could not read ${name}: ${(err as Error).message}`),
    );
  }
}

// The PDF pane: drawn to fit its width ("Fit"), times the zoom; redrawn when the pane changes size.
let zoom = 1, shown: Uint8Array | undefined;
async function showPdf(bytes: Uint8Array) {
  const box = $("#preview"),
    mine = ++drawn;
  shown = bytes;
  const fit = Math.max(200, box.clientWidth - 32);
  const pages = await (await text()).renderPages(bytes, Math.round(fit * zoom));
  if (mine === drawn) box.replaceChildren(...pages); // a newer edit may have drawn already
  $("#zoomPct").textContent = `${Math.round(zoom * 100)}%`;
}
const setZoom = (z: number) => { zoom = Math.min(4, Math.max(0.25, Math.round(z * 100) / 100)); if (shown) void showPdf(shown); };
$("#zoomIn").onclick = () => setZoom(zoom * 1.25);
$("#zoomOut").onclick = () => setZoom(zoom / 1.25);
$("#zoomFit").onclick = () => setZoom(1);
$("#preview").addEventListener("wheel", e => { if (e.ctrlKey || e.metaKey) { e.preventDefault(); setZoom(zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1)); } }, { passive: false });
let resized = 0, lastWidth = 0;
window.addEventListener("resize", () => {
  clearTimeout(resized);
  resized = window.setTimeout(() => { const w = $("#preview").clientWidth; if (shown && w && w !== lastWidth) { lastWidth = w; void showPdf(shown); } }, 150);
});
new ResizeObserver(() => window.dispatchEvent(new Event("resize"))).observe($("#preview"));
panes($(".main"));

// The canvas (Design step for every form but an uploaded PDF).
const canvas = $("#canvas");
mountCanvas(canvas, {
  form: () => t, values: () => values, setValues: v => { values = v; }, changed: () => { qr = undefined; save(); record(); }, // the canvas redraws itself
  country: () => {
    const file = t.file;
    if (!file || !SMART_FORMS.some(f => f.file === file)) return undefined;
    const ch = currentFile().forms?.[file], was = below(file).sections.flatMap(s => s.fields);
    return { code: country || "Base", base: !country, changed: changedIds(ch), added: new Set((ch?.add ?? []).map(a => a.question.id)), hidden: (ch?.hide ?? []).flatMap(id => was.filter(q => q.id === id).map(q => ({ id, label: q.label }))), stale: versions().stale, changedSections: new Set(Object.keys(ch?.sections ?? {}).flatMap(k => { const i = sectionKeys(t).get(k); return i === undefined ? [] : [i]; })) };
  },
  backSection: si => {
    const file = t.file!, c = currentFile(), key = [...sectionKeys(t)].find(([, i]) => i === si)?.[0];
    if (key === undefined) return;
    store(withChanges(c, file, revertSection(c.forms?.[file] ?? {}, key)));
    replace(opened(inCountry(file)));
  },
  backToBase: id => {
    const file = t.file!, c = currentFile();
    store(withChanges(c, file, revertQuestion(c.forms?.[file] ?? {}, id)));
    replace(opened(inCountry(file)));
  },
});

/** Remembers the selected file (this browser) and drops what was merged from the old one. */
function store(c: CountryFile) { downloaded.delete(country); if (country) saveCountry(c); else saveBase(c); merged = baseMerged = undefined; paintCountries(); }
/** The form on screen becomes `next`, changed in place (the canvas holds this object). */
function replace(next: Template) {
  const form = t as unknown as Record<string, unknown>;
  for (const k of Object.keys(form)) delete form[k];
  Object.assign(form, clone(next));
  qr = undefined;
  save();
}
/** What the canvas just changed becomes the selected file's changes (the country's, or Base's). What a file cannot hold is undone, with a message. */
function record() {
  const file = t.file;
  if (!file || !SMART_FORMS.some(f => f.file === file)) return;
  const base = below(file), c = currentFile();
  const ch = keepStale(c.forms?.[file] ?? {}, base, diffForm(base, t));
  store(withChanges(c, file, ch));
  const expected = forCountry(base, ch, country, file).form;
  t.formCode = expected.formCode; // the version follows the changes (a form with none keeps the base's); not something to undo
  if (canon(expected) === canon(t)) return;
  replace(expected);
  const kinds = "hide, move and add questions, change a question's wording, mandatory, most characters, options, width, answer box length and paragraph height, and a section's width and minimum height";
  infoBox(`This can't be changed ${country ? "in a country version" : "here"} - change it in lc-form's form file.`,
    `${country ? "A country version" : "Base"} can ${kinds}. Everything else is changed in lc-form's form files.`);
}

// ---- Shell ----
function go(v: View) {
  view = v;
  document
    .querySelectorAll<HTMLButtonElement>("[data-view]")
    .forEach(b => b.setAttribute("aria-selected", String(b.dataset.view === v)));
  canvas.hidden = !onCanvas();
  $(".main").hidden = onCanvas();
  $("#codeBtn").hidden = !!t.base;
  $("#saveBtn").hidden = v !== "fill";
  $<HTMLDetailsElement>("#dlMenu").open = false;
  paintCountries();
  ({ design: () => (onCanvas() ? renderCanvas() : renderDesign()), fill: renderFill, extract: () => renderExtract() })[v]();
  $("#panel").scrollTop = 0;
  refresh(true);
}

$("#otherForms").before(
  ...groupSmartForms(SMART_FORMS).map(g =>
    h("optgroup", { label: g.label }, ...g.forms.map(f => h("option", { value: `smart:${f.file}` }, smartFormLabel(f)))),
  ),
);
document
  .querySelectorAll<HTMLButtonElement>("[data-view]")
  .forEach(b => (b.onclick = () => go(b.dataset.view as View)));

// The form file: the form as lc-form's forms/<name>_form.py, shown with Copy and Download.
const fileName = () => t.file ?? formFileName(t);
const fileText = () => formFile(t, values, t.pdfName, fileName());
$("#codeBtn").onclick = () => {
  const dialog = $<HTMLDialogElement>("#fileDialog");
  $("#fileName").textContent = `forms/${fileName()}`;
  $("#fileCode").textContent = fileText();
  dialog.showModal();
};
$("#fileCopy").onclick = async () => { await navigator.clipboard.writeText(fileText()); $("#fileCopy").textContent = "Copied"; setTimeout(() => ($("#fileCopy").textContent = "Copy"), 1500); };
$("#fileSave").onclick = () => download(fileText(), fileName(), "text/x-python");
// The country picker: Base, or a country version of the smart forms (countries/<CC>.json and this browser's copy of it).
const countrySel = $<HTMLSelectElement>("#countrySel");
/** The Form list shows the form that is open (a smart form's own entry, or the open form's title). */
function paintForm() {
  const sel = $<HTMLSelectElement>("#templateSel"), smart = isSmart();
  sel.querySelector("#curForm")?.remove();
  if (!smart) sel.prepend(h("option", { id: "curForm", value: "__current" }, t.title || "Untitled form"));
  sel.value = smart ? `smart:${t.file}` : "__current";
}
function paintCountries() {
  paintForm();
  const smart = isSmart(), cb = $("#countryBtn");
  countrySel.disabled = !smart; // versions are for the smart forms only
  countrySel.title = smart ? "Base, or a country's version of the smart forms: edits are recorded as that version's changes" : "No version: Base and country versions apply to the smart forms only";
  cb.toggleAttribute("disabled", !smart);
  cb.title = smart ? "" : "Only the smart forms have a Base or country changes file.";
  if (!smart) {
    countrySel.replaceChildren(h("option", { value: "-" }, "No version"));
    cb.querySelector("small")!.textContent = "Only for the smart forms: this form has no Base or country version.";
    return paintStatus();
  }
  countrySel.replaceChildren(h("option", { value: "" }, `Base${baseEditedHere() ? " (edited here)" : ""}`),
    ...Object.values(allCountries()).sort((a, b) => (a.country < b.country ? -1 : 1)).map(c =>
      h("option", { value: c.country }, `${c.country}${c.name ? ` - ${c.name}` : ""}${editedHere(c.country) ? " (edited here)" : ""}`)),
    h("option", { value: "+" }, "Add a country…"));
  countrySel.value = country;
  $("#countryBtn").querySelector("b")!.textContent = country ? `${country} changes file` : "Base changes file";
  $("#countryBtn").querySelector("small")!.textContent = `Your edits to ${country ? `${country}` : "Base"}, as a file to commit to the repo's countries folder.`;
  paintStatus();
}
/** The line under the top bar: what is being edited, where the changes go, and whether they have been downloaded. */
const downloaded = new Set<string>(); // the versions whose changes file was downloaded since their last edit ("" is Base)
const isSmart = () => !!t.file && SMART_FORMS.some(f => f.file === t.file);
function paintStatus() {
  const smart = isSmart(), name = smartFormLabel(SMART_FORMS.find(f => f.file === t.file) ?? { form: t } as never);
  $("#statusText").textContent = !smart ? `Editing "${t.title}" - not one of the smart forms, so no version applies. Saved in this browser.`
    : `${country ? `Editing ${name} in ${country} only - Base changes still flow in.` : `Editing ${name} in Base - changes reach every country.`} Saved in this browser; download the changes file to keep them.`;
  const edited = country ? editedHere(country) : baseEditedHere(), todo = smart && edited && !downloaded.has(country);
  $("#saveState").textContent = !smart ? "" : !edited ? "No changes yet" : todo ? "Not downloaded yet" : "Downloaded";
  $("#saveState").classList.toggle("todo", todo);
}
countrySel.onchange = () => {
  let v = countrySel.value;
  if (v === "+") { // a new country: an empty file, its two-letter code and name asked for
    const cc = (window.prompt("Country code, two letters (e.g. HK)") ?? "").trim().toUpperCase();
    if (!cc) return paintCountries();
    if (!/^[A-Z]{2}$/.test(cc)) { paintCountries(); return alertBox(`"${cc}" is not a country code: two capital letters, e.g. HK.`); }
    if (!allCountries()[cc]) { const name = (window.prompt("Country name (optional)") ?? "").trim(); saveCountry({ country: cc, ...(name && { name }) }); }
    v = cc;
  }
  if (v === country) return paintCountries();
  country = v;
  merged = undefined;
  try { localStorage.setItem("studio-country", v); } catch { /* not remembered */ }
  if (t.file && SMART_FORMS.some(f => f.file === t.file)) { // the form on screen, as this version has it
    const f = inCountry(t.file);
    t = opened(f);
    values = clone(f.defaults);
    qr = undefined;
    resetCanvas();
    go("design");
    pristine = JSON.stringify(t);
  }
  paintCountries();
  if (versions().stale.length) infoBox(`${versions().stale.length} change${versions().stale.length === 1 ? "" : "s"} in the ${country ? `${country} and Base files` : "Base file"} no longer fit the forms: see Review.`);
};
$("#countryBtn").onclick = () => { downloaded.add(country); paintStatus(); download(country ? `${JSON.stringify(countryFile(), null, 2)}\n` : baseText(baseChanges()), `${country || "BASE"}.json`, "application/json"); };
paintCountries();

$("#blankBtn").onclick = async () => download((await pdfOf(t)) as BlobPart, nameFor(country && t.file ? (t.pdfName ?? `${slug(t.title)}.pdf`) : `${slug(t.title)}.pdf`, country), "application/pdf");
// The one-PDF main menu (all the trade forms, as lc-form's build_all.py makes it), built here; the form on screen is not part of it.
$("#menuBtn").onclick = async () => {
  const { buildMenuPdf, mainMenu } = await import("./smartform/menu-pdf");
  const { forms, menu } = versions();
  download((await buildMenuPdf(mainMenu(forms, menu))) as BlobPart, nameFor("Trade-Application-Forms.pdf", country), "application/pdf");
};
$("#saveBtn").onclick = async () => {
  const gaps = missing(),
    save = async (suffix: string) => {
      filled = await withQr(pdfOf(t, values));
      download(filled as BlobPart, nameFor(`${slug(t.title)}-${suffix}.pdf`, t.file ? country : ""), "application/pdf");
    };
  if (!gaps.length) return save("filled");
  // Enforced: a form with blank mandatory answers is only saved as a draft, on purpose.
  if (view !== "fill") go("fill");
  $("#panel").querySelector("#gaps")?.remove();
  $("#panel").prepend(
    h(
      "div",
      { className: "error", role: "alert", id: "gaps" },
      `Not saved: ${gaps.length} mandatory ${gaps.length === 1 ? "question is" : "questions are"} blank: ${gaps
        .slice(0, 6)
        .map(f => f.label)
        .join(", ")}${gaps.length > 6 ? "…" : ""}. Fill the ones outlined in red. `,
      h(
        "button",
        {
          type: "button",
          onclick: () => {
            $("#gaps").remove();
            save("draft");
          },
        },
        "Save as draft anyway",
      ),
    ),
  );
  const first = document.querySelector<HTMLElement>(`[data-q="${CSS.escape(gaps[0].id)}"]`);
  first?.scrollIntoView({ block: "center" });
  (first?.querySelector("input, select, textarea") as HTMLElement | null)?.focus();
};
$("#templateSel").onchange = async e => {
  const v = (e.target as HTMLSelectElement).value;
  if (!v || v === "__current") return paintForm(); // the placeholder, or the form that is already open
  if (v === "open") { paintForm(); return $("#templateIn").click(); }
  if (v && JSON.stringify(t) !== pristine && !SMART_FORMS.some(f => f.file === t.file) && !confirmReplace()) return paintForm(); // only ask when there are edits to lose (a smart form keeps its edits in the Base or country file)
  values = {};
  if (v === "guarantee") t = clone(GUARANTEE);
  if (v === "blank") t = { title: "Untitled form", note: "", issuer: "Demo Bank · Trade Services", sections: [{ title: "Details", fields: [{ id: "name", label: "Name", kind: "text", half: true, max: 35, required: true }] }] };
  if (v.startsWith("smart:")) {
    const f = inCountry(v.slice(6));
    t = opened(f);
    values = clone(f.defaults);
  }
  qr = undefined;
  resetCanvas();
  go("design");
  pristine = JSON.stringify(t);
};
$<HTMLInputElement>("#templateIn").onchange = async e => {
  const file = (e.target as HTMLInputElement).files?.[0];
  if (!file) return;
  (e.target as HTMLInputElement).value = "";
  const bytes = new Uint8Array(await file.arrayBuffer());
  try {
    const m = await text(),
      xfa = await m.readXfa(bytes).catch(() => undefined);
    if (xfa) return pickXfaForm(xfa, file.name);
    const r = await importPdf(bytes, file.name, async () => {
      const m = await text();
      return m.blanks(await m.readText(bytes));
    });
    t = r.template;
    values = r.values;
    qr = undefined;
  resetCanvas();
    go("design");
    pristine = JSON.stringify(t);
    const n = t.sections.reduce((a, s) => a + s.fields.length, 0);
    if (r.found === "none")
      alertBox(
        `${file.name} has no form fields and no blanks (____ or ☐) to fill. Use Extract to read its text instead.`,
      );
    else
      infoBox(
        r.found === "blanks"
          ? `${file.name} had no form fields, so ${n} were added over its blanks. Check the questions below, then Fill.`
          : `Read ${n} fields from ${file.name}. Any answers already in it are in Fill.`,
      );
  } catch (err) {
    alertBox(`Could not read ${file.name}: ${(err as Error).message}`);
  }
};
/** Extract from an XFA bundle: one form at a time, the most filled-in first. */
async function showXfa(xfa: Xfa, name: string, bytes: Uint8Array, code?: string) {
  const m = await text(),
    forms = m
      .xfaForms(xfa)
      .filter(f => f.count > 1)
      .sort((a, b) => b.answered - a.answered);
  const pick = forms.find(f => f.code === code) ?? forms[0];
  const { template, values: v } = m.xfaTemplate(xfa, pick.code);
  const rows = template.sections.flatMap(s =>
    s.fields.map(q => ({ section: s.title, id: q.id, label: q.label, value: v[q.id], required: q.required })),
  );
  renderExtract(
    { template, rows, data: v },
    name,
    undefined,
    `Adobe smart form (XFA) with ${forms.length} forms. Showing ${pick.title}. Answers include any defaults built into the form.`,
  );
  $("#panel")
    .querySelector(".note")!
    .after(
      h(
        "label",
        { className: "lbl" },
        "Form in this file",
        h(
          "select",
          { onchange: (e: Event) => showXfa(xfa, name, bytes, (e.target as HTMLSelectElement).value) },
          ...forms.map(f =>
            h("option", { value: f.code, selected: f === pick }, `${f.title} (${f.answered} of ${f.count} filled)`),
          ),
        ),
      ),
    );
  showPdf(bytes);
}

/** An XFA bundle holds many forms: let the person pick which one to rebuild on the canvas. */
async function pickXfaForm(xfa: Xfa, name: string) {
  const m = await text(), forms = m.xfaForms(xfa).filter(f => f.count > 1);
  const dialog = $<HTMLDialogElement>("#pickDialog");
  $("#pickText").textContent = `${name} is an Adobe smart form (XFA) with ${forms.length} forms. Pick one to rebuild in the smart-form layout. Its questions, choices and drop-downs are kept; the layout is redrawn.`;
  $("#pickList").replaceChildren(...forms.map(f =>
    h("button", { type: "button", className: "pick", onclick: () => {
      const { template, values: v } = m.xfaTemplate(xfa, f.code);
      t = template;
      values = v;
      dialog.close();
      qr = undefined;
  resetCanvas();
      go("design");
      pristine = JSON.stringify(t);
      notice(`Rebuilt ${f.title}: ${f.count} questions. The Review tab lists what to tidy.`);
    } }, h("strong", {}, f.title), h("span", {}, `${f.count} questions${f.answered ? `, ${f.answered} answered` : ""}`))));
  dialog.showModal();
}

const confirmReplace = () => window.confirm("Replace the current form? Your changes to it will be lost.");
/** A message under the header, in every step (the canvas has no panel to put it in). */
function notice(msg: string, error = false, why?: string) {
  const el = $("#notice"), more = $("#noticeMore"), btn = $("#noticeWhy");
  el.className = error ? "notice error" : "notice";
  el.setAttribute("role", error ? "alert" : "status");
  $("#noticeText").textContent = msg;
  more.textContent = why ?? "";
  more.hidden = true;
  btn.hidden = !why;
  btn.setAttribute("aria-expanded", "false");
  el.hidden = false;
}
$("#noticeWhy").onclick = () => { const more = $("#noticeMore"); more.hidden = !more.hidden; $("#noticeWhy").setAttribute("aria-expanded", String(!more.hidden)); };
$("#noticeClose").onclick = () => ($("#notice").hidden = true);
const alertBox = (msg: string) => notice(msg, true);
const infoBox = (msg: string, why?: string) => notice(msg, false, why);

// The Download menu closes after a choice, a click elsewhere or Escape.
const dl = $<HTMLDetailsElement>("#dlMenu");
dl.addEventListener("click", e => { if ((e.target as HTMLElement).closest(".menu-list button")) setTimeout(() => (dl.open = false)); });
addEventListener("pointerdown", e => { if (dl.open && !dl.contains(e.target as Node)) dl.open = false; }, true); // capture: the canvas stops pointer events from bubbling
addEventListener("keydown", e => { if (e.key === "Escape" && dl.open) dl.open = false; });

// Drag a PDF anywhere onto Extract.
addEventListener("dragover", e => e.preventDefault());
addEventListener("drop", async e => {
  e.preventDefault();
  const file = e.dataTransfer?.files[0];
  if (file && view === "extract") read(new Uint8Array(await file.arrayBuffer()), file.name);
});

go("design");
const unreadable = problems();
if (unreadable.length) alertBox(`A country file could not be read, and is left out: ${unreadable.join("; ")}`);
