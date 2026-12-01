// The Studio's country versions in a real browser (Chromium through Playwright): pick a country, hide and relabel a question, see the
// marker, Back to base, download the country file, and download the main-menu PDF and a form's PDF with the country in their names.
// Skipped cleanly when Playwright (or its browser) is not installed, like fill.e2e.test.ts (see there for PLAYWRIGHT_DIR).
import { createRequire } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { PDFDocument } from "pdf-lib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type ViteDevServer } from "vite";

/* eslint-disable @typescript-eslint/no-explicit-any */
function load(): any {
  for (const dir of [process.env.PLAYWRIGHT_DIR, join(homedir(), "Documents/template-studio")]) {
    if (!dir || !existsSync(join(dir, "node_modules/playwright"))) continue;
    try { return createRequire(join(dir, "package.json"))("playwright"); } catch { /* try the next */ }
  }
  try { return createRequire(import.meta.url)("playwright"); } catch { return undefined; }
}
const pw = load();
let browser: any;
if (pw) browser = await pw.chromium.launch().catch(() => undefined);

/** Opens the Download menu and picks one item (the menu closes by itself afterwards). */
const download = async (page: any, id: string) => { await page.click("#dlMenu summary"); await page.click(id); };
describe.skipIf(!browser)("the Studio's country versions in Chromium", () => {
  let server: ViteDevServer, url: string;
  beforeAll(async () => {
    server = await createServer({ server: { port: 0, host: "127.0.0.1" }, logLevel: "silent" });
    await server.listen();
    url = `http://127.0.0.1:${(server.httpServer!.address() as { port: number }).port}/studio.html`;
  });
  afterAll(async () => { await browser?.close(); await server?.close(); });

  it("pick a country, relabel and hide a question, marker, Back to base, country file, menu PDF and form PDF named for the country", async () => {
    const page = await (await browser.newContext({ viewport: { width: 1400, height: 1000 }, acceptDownloads: true })).newPage();
    const errors: string[] = [];
    page.on("pageerror", (e: Error) => errors.push(String(e)));
    const answers = ["HK", "Hong Kong"];
    page.on("dialog", (d: any) => d.accept(d.type() === "prompt" ? answers.shift() : undefined));
    await page.goto(url);
    await page.waitForSelector(".cv-q");

    // a new country, picked
    await page.selectOption("#countrySel", "+");
    expect(await page.inputValue("#countrySel")).toBe("HK");
    expect(await page.textContent("#statusText")).toContain("Editing HK only - Base changes still flow in.");
    const mark = (id: string) => page.locator(`.cv-q[data-id="${id}"] .cv-mark`);
    expect(await mark("applicant_name").count()).toBe(0);

    // relabel a question: it gets the marker
    const pick = async (id: string) => { await page.locator(`.cv-q[data-id="${id}"]`).click(); };
    await pick("applicant_name");
    await page.fill("#cvLabel", "Applicant company name (HK)");
    expect(await mark("applicant_name").textContent()).toBe("HK");

    // the form code (and so the QR code's version) follows the changes: v1.0-HK once the country changes the form, v1.0 again at Back to base
    const formCode = async () => { await page.evaluate("document.activeElement?.blur()"); await page.keyboard.press("Escape"); return page.inputValue('label:has-text("Form code") input'); };
    // the version says HK, and it is not reported as an edit that could not be recorded
    expect({ code: await formCode(), noticeHidden: await page.locator("#notice").isHidden() }).toEqual({ code: expect.stringContaining("v1.0-HK"), noticeHidden: true });

    // Back to base: the marker and the wording go
    await pick("applicant_name");
    await page.click("button:text('Back to base')");
    expect(await mark("applicant_name").count()).toBe(0);
    expect(await formCode()).toMatch(/v1\.0 /);
    await pick("applicant_name");
    await pick("applicant_name");
    expect(await page.inputValue("#cvLabel")).toBe("Applicant name");

    // relabel again and hide another question (Delete)
    await page.fill("#cvLabel", "Applicant company name (HK)");
    await pick("applicant_name_4");
    await page.keyboard.press("Delete");
    expect(await page.locator('.cv-q[data-id="applicant_name_4"]').count()).toBe(0);

    // the form panel lists the hidden question, and Show again brings it back
    await page.keyboard.press("Escape");
    await page.click("button:text('Show again')");
    await page.waitForSelector('.cv-q[data-id="applicant_name_4"]');
    await pick("applicant_name_4");
    await page.keyboard.press("Delete");

    // the country file
    const [fileDl] = await Promise.all([page.waitForEvent("download"), download(page, "#countryBtn")]);
    expect(fileDl.suggestedFilename()).toBe("HK.json");
    expect(JSON.parse(readFileSync(await fileDl.path(), "utf8"))).toEqual({
      country: "HK", name: "Hong Kong",
      forms: { "lc_form.py": { hide: ["applicant_name_4"], change: { applicant_name: { label: "Applicant company name (HK)" } } } },
    });

    // the exports
    const [menuDl] = await Promise.all([page.waitForEvent("download"), download(page, "#menuBtn")]);
    expect(menuDl.suggestedFilename()).toBe("Trade-Application-Forms-HK.pdf");
    const menu = await PDFDocument.load(readFileSync(await menuDl.path()));
    const fields = menu.getForm().getFields().map(f => f.getName());
    expect(fields).toContain("LC.applicant_name_3");
    expect(fields).not.toContain("LC.applicant_name_4");
    const [formDl] = await Promise.all([page.waitForEvent("download"), download(page, "#blankBtn")]);
    expect(formDl.suggestedFilename()).toBe("LC-Application-HK.pdf");
    expect(errors).toEqual([]);

    // Base is as it was: the question is back, no marker
    await page.selectOption("#countrySel", "");
    await page.waitForSelector('.cv-q[data-id="applicant_name_4"]');
    expect(await page.locator(".cv-mark").count()).toBe(0);
    const [baseMenu] = await Promise.all([page.waitForEvent("download"), download(page, "#menuBtn")]);
    expect(baseMenu.suggestedFilename()).toBe("Trade-Application-Forms.pdf");
  }, 120000);

  it("lists a change to a question the form no longer has as stale in the Review panel, and still opens", async () => {
    const context = await browser.newContext({ viewport: { width: 1400, height: 1000 } });
    await context.addInitScript(`if (!localStorage.getItem("studio-countries")) localStorage.setItem("studio-countries", JSON.stringify({ ZZ: { country: "ZZ", forms: { "lc_form.py": { hide: ["no_such_question"] } } } }));`);
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (e: Error) => errors.push(String(e)));
    await page.goto(url);
    await page.waitForSelector(".cv-q");
    await page.selectOption("#countrySel", "ZZ");
    await page.click("#cvTabReview");
    expect(await page.textContent("#cvPanel")).toContain("Stale country changes (1)");
    expect(await page.textContent("#cvPanel")).toContain('"no_such_question" is hidden, but the form has no such question');
    expect(errors).toEqual([]);
  }, 60000);

  it("Base edits are saved and reach every country; a country's change to the same question wins; Back to lc-form undoes a Base change", async () => {
    const page = await (await browser.newContext({ viewport: { width: 1400, height: 1000 }, acceptDownloads: true })).newPage();
    const errors: string[] = [];
    page.on("pageerror", (e: Error) => errors.push(String(e)));
    const answers = ["HK", "Hong Kong"];
    page.on("dialog", (d: any) => d.accept(d.type() === "prompt" ? answers.shift() : undefined));
    await page.goto(url);
    await page.waitForSelector(".cv-q");
    const pick = async (id: string) => { await page.locator(`.cv-q[data-id="${id}"]`).click(); };
    const mark = (id: string) => page.locator(`.cv-q[data-id="${id}"] .cv-mark`);
    const wording = async () => { await pick("applicant_name"); return page.inputValue("#cvLabel"); };
    expect(await wording()).toBe("Applicant name");

    // Base: relabel -> marker, saved in Base's file
    await page.fill("#cvLabel", "Applicant (Base wording)");
    expect(await mark("applicant_name").textContent()).toBe("Base");
    expect(await page.inputValue("#countrySel")).toBe("");
    expect(await page.locator("#countrySel option").first().textContent()).toBe("Base (edited here)");
    const [baseDl] = await Promise.all([page.waitForEvent("download"), download(page, "#countryBtn")]);
    expect(baseDl.suggestedFilename()).toBe("BASE.json");
    expect(JSON.parse(readFileSync(await baseDl.path(), "utf8"))).toEqual({ forms: { "lc_form.py": { change: { applicant_name: { label: "Applicant (Base wording)" } } } } });

    // a new country gets Base's wording (and no marker: the country itself changed nothing)
    await page.selectOption("#countrySel", "+");
    expect(await wording()).toBe("Applicant (Base wording)");
    expect(await mark("applicant_name").count()).toBe(0);

    // the country's own change to the same question wins, and is marked
    await page.fill("#cvLabel", "Applicant (HK wording)");
    expect(await mark("applicant_name").textContent()).toBe("HK");

    // Base is not touched by it; Back to lc-form undoes the Base change, and the country keeps its own
    await page.selectOption("#countrySel", "");
    expect(await wording()).toBe("Applicant (Base wording)");
    await page.click("button:text('Back to lc-form')");
    expect(await mark("applicant_name").count()).toBe(0);
    expect(await wording()).toBe("Applicant name");
    await page.selectOption("#countrySel", "HK");
    expect(await wording()).toBe("Applicant (HK wording)");

    // Base kept across a reload
    await page.selectOption("#countrySel", "");
    await pick("applicant_name");
    await page.fill("#cvLabel", "Applicant (Base again)");
    await page.reload();
    await page.waitForSelector(".cv-q");
    expect(await wording()).toBe("Applicant (Base again)");
    expect(errors).toEqual([]);
  }, 120000);
});
