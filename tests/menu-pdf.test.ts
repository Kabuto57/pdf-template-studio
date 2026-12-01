// The main-menu PDF built in the browser (no Python needed; tests/smartform-parity.test.ts compares it with lc-form's own).
import { describe, expect, it } from "vitest";
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFString } from "pdf-lib";
import { SMART_FORMS } from "../src/canvas/forms";
import { buildMenuPdf, mainMenu, scoped } from "../src/smartform/menu-pdf";

describe("the main-menu PDF", () => {
  it("opens with only the menu page; every form page and extra QR page is a hidden template; the menu links and scripts are there", async () => {
    const doc = await PDFDocument.load(await buildMenuPdf(mainMenu(SMART_FORMS)));
    expect(doc.getPageCount()).toBe(1);
    const names = doc.catalog.lookup(PDFName.of("Names"), PDFDict);
    const templates = names.lookup(PDFName.of("Templates"), PDFDict).lookup(PDFName.of("Names"), PDFArray);
    const tnames = templates.asArray().filter((_, i) => i % 2 === 0).map(x => (x as PDFString).decodeText());
    expect(tnames).toContain("LC_0");
    expect(tnames).toContain("LC_qrx");
    expect(tnames.length).toBeGreaterThan(40);
    const scripts = names.lookup(PDFName.of("JavaScript"), PDFDict).lookup(PDFName.of("Names"), PDFArray);
    expect(scripts.size() / 2).toBe(14); // 13 forms + the menu's own
    const links = doc.getPage(0).node.lookup(PDFName.of("Annots"), PDFArray).size();
    expect(links).toBe(13 + 1); // a link per form, and the terms tick box
  }, 60000);
  it("needs the forms it lists", () => {
    expect(() => mainMenu(SMART_FORMS.filter(f => f.file !== "bg_form.py"))).toThrow(/bg_form.py/);
  });
  it("scoped() renames fields and functions to one form, and clears only that form", () => {
    const out = scoped('var f = this.getField("x"); lcRules(this); this.resetForm();', "LC", 5);
    expect(out).toBe('var f = this.getField("LC." + "x"); lcRules_LC(this); this.resetForm(["LC"]);');
    expect(scoped("this.print(true, 0, 1);", "BG", 3)).toContain('lcPageOf(this.getField("BG.__qr")) - 3');
  });
});
