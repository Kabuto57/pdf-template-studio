// Direct editing on the canvas in a real browser (Chromium through Playwright): the selection's handles, field length, the toolbar,
// inline editing, guides, the outline tree with locks, zoom and pan. Uses the sample guarantee form (a form with no lc-form file, so
// every kind of edit is kept). Skipped cleanly when Playwright (or its browser) is not installed (see countries.e2e.test.ts).
import { createRequire } from "node:module";
import { existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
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
const SHOTS = process.env.SHOTS_DIR; // set it to save screenshots of a selected question and section there

/** Opens the Download menu and picks one item (the menu closes by itself afterwards). */
const download = async (page: any, id: string) => { await page.click("#dlMenu summary"); await page.click(id); };
describe.skipIf(!browser)("direct editing on the canvas in Chromium", { timeout: 60000 }, () => {
  let server: ViteDevServer, url: string;
  beforeAll(async () => {
    server = await createServer({ server: { port: 0, host: "127.0.0.1" }, logLevel: "silent" });
    await server.listen();
    url = `http://127.0.0.1:${(server.httpServer!.address() as { port: number }).port}/studio.html`;
  });
  afterAll(async () => { await browser?.close(); await server?.close(); });

  async function open() {
    const page = await (await browser.newContext({ viewport: { width: 1500, height: 1000 } })).newPage();
    const errors: string[] = [];
    page.on("pageerror", (e: Error) => errors.push(String(e)));
    await page.goto(url);
    await page.waitForSelector(".cv-q");
    await page.selectOption("#templateSel", "guarantee");
    await page.waitForSelector('.cv-q[data-id="applicant_town"]');
    return { page, errors };
  }
  const centre = async (page: any, sel: string) => { const b = await page.locator(sel).first().boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
  const pick = (page: any, id: string) => page.locator(`.cv-q[data-id="${id}"]`).click({ position: { x: 4, y: 4 } });
  const stat = (page: any) => page.textContent("#cvStat");
  /** Presses on `from`, moves by (dx, dy) pixels in steps; returns a function that releases. */
  async function dragBy(page: any, from: string, dx: number, dy = 0, release = true) {
    await page.locator(from).first().scrollIntoViewIfNeeded();
    const c = await centre(page, from);
    await page.mouse.move(c.x, c.y);
    await page.mouse.down();
    await page.mouse.move(c.x + dx / 2, c.y + dy / 2, { steps: 4 });
    await page.mouse.move(c.x + dx, c.y + dy, { steps: 4 });
    if (release) await page.mouse.up();
  }
  const formFile = async (page: any) => {
    await download(page, "#codeBtn");
    const text = await page.textContent("#fileCode");
    await page.click('#fileDialog button[aria-label="Close"]'); // (Escape would also deselect on the canvas)
    return text as string;
  };

  it("the width handle snaps to the grid and the number follows", async () => {
    const { page, errors } = await open();
    await pick(page, "applicant_town");
    const before = await stat(page);
    await dragBy(page, ".cv-handle.e", 150, 0, false);
    expect(await page.textContent(".cv-tag")).toMatch(/^Width: .*\d+ of 12 columns/); // live, while dragging
    await page.mouse.up();
    const after = await stat(page);
    expect(after).not.toBe(before);
    const n = +/(\d+) of 12 columns/.exec(after)![1];
    expect(n).toBeGreaterThan(+/(\d+) of 12 columns/.exec(before)![1]);
    expect(await formFile(page)).toContain(`"applicant_town", "Town"`);
    expect(await formFile(page)).toContain(`cols=${n}`);
    // the left edge sets the width too
    await dragBy(page, ".cv-handle.w", 60, 0);
    expect(+/(\d+) of 12 columns/.exec(await stat(page))![1]).toBeLessThan(n);
    expect(errors).toEqual([]);
  });

  it("the field-length handle shortens the answer box, not the question, and the form file keeps it", async () => {
    const { page } = await open();
    await pick(page, "applicant_town");
    await dragBy(page, ".cv-handle.e", 150, 0); // a wide question first
    const wide = await stat(page);
    const widget = async () => (await page.locator('.cv-q[data-id="applicant_town"]').boundingBox()).width;
    const cell = await widget();
    await dragBy(page, ".cv-handle.b", -90, 0, false);
    expect(await page.textContent(".cv-tag")).toMatch(/^Answer box: /);
    await page.mouse.up();
    const after = await stat(page);
    expect(after).toMatch(/Answer box: \d+ of \d+ columns/);
    expect(after.split(" · ")[0]).toBe(wide.split(" · ")[0]); // the question's width is unchanged
    expect(await widget()).toBeCloseTo(cell, 0);
    expect(await formFile(page)).toMatch(/box=\d+/);
    // the box length is in the toolbar too, and Fills puts it back
    await page.selectOption('select[aria-label="Answer box length"]', "0");
    expect(await formFile(page)).not.toMatch(/box=\d+/);
  });

  it("max characters is in the toolbar and shown live", async () => {
    const { page } = await open();
    await pick(page, "applicant_town");
    expect(await stat(page)).toContain("No limit on characters");
    await page.fill('input[aria-label="Most characters"]', "50");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.getElementById("cvStat")?.textContent?.includes("Up to 50 characters"));
    expect(await formFile(page)).toContain("max=50");
  });

  it("a section's edges switch it between half and full, its bottom edge sets the minimum height", async () => {
    const { page } = await open();
    await page.locator('.cv-band[data-si="3"]').click(); // Dates: sits beside the next section
    expect(await stat(page)).toContain("Width: automatic");
    await dragBy(page, ".cv-handle.e", 400, 0);
    expect(await stat(page)).toContain("the whole page");
    await dragBy(page, ".cv-handle.w", 400, 0, false);
    expect(await page.textContent(".cv-tag")).toBe("Width: half the page");
    await page.mouse.up();
    expect(await stat(page)).toContain("half the page");
    await dragBy(page, ".cv-handle.s", 0, 90, false);
    expect(await page.textContent(".cv-tag")).toMatch(/^Minimum height \d+ points$/);
    await page.mouse.up();
    expect(await stat(page)).toMatch(/Minimum height \d+ points/);
    expect(await formFile(page)).toMatch(/min_height=\d+/);
  });

  it("double-click a label to edit it in place: Enter saves, Esc cancels, Undo goes back", async () => {
    const { page } = await open();
    const q = page.locator('.cv-q[data-id="applicant_town"]');
    await q.dblclick({ position: { x: 6, y: 4 } });
    const box = page.locator(".cv-inline-edit");
    expect(await box.inputValue()).toBe("Town");
    await box.fill("City");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.querySelector('.cv-q[data-id="applicant_town"]')?.getAttribute("title")?.includes("City"));
    expect(await page.locator(".cv-inline-edit").count()).toBe(0);
    await page.keyboard.press("Control+z");
    await page.waitForFunction(() => document.querySelector('.cv-q[data-id="applicant_town"]')?.getAttribute("title")?.includes("Town"));
    // Esc leaves the wording alone
    await q.dblclick({ position: { x: 6, y: 4 } });
    await page.locator(".cv-inline-edit").fill("Nothing");
    await page.keyboard.press("Escape");
    expect(await q.getAttribute("title")).toContain("Town");
    // a section title the same way
    await page.locator('.cv-band[data-si="1"]').dblclick();
    await page.locator(".cv-inline-edit").fill("Guarantee value");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.querySelector('.cv-sec[data-si="1"]')?.getAttribute("title") === "Guarantee value");
    await page.keyboard.press("Control+z");
    await page.waitForFunction(() => document.querySelector('.cv-sec[data-si="1"]')?.getAttribute("title") !== "Guarantee value");
  });

  it("guides appear while resizing and while dragging, and go when it is let go", async () => {
    const { page } = await open();
    await pick(page, "applicant_town");
    expect(await page.locator(".cv-guide").count()).toBe(0);
    await dragBy(page, ".cv-handle.e", 400, 0, false); // to the section's right edge: lines up with it
    expect(await page.locator(".cv-guide.v").count()).toBeGreaterThan(0);
    await page.mouse.up();
    expect(await page.locator(".cv-guide").count()).toBe(0);
    // a section's bottom edge lines up with the section next to it
    await page.locator('.cv-band[data-si="3"]').click();
    await dragBy(page, ".cv-handle.s", 0, 4, false);
    await page.mouse.up();
    // dragging a question: a guide where it would land lines up with the column edges above
    await page.locator('.cv-band[data-si="0"]').scrollIntoViewIfNeeded();
    const from = await centre(page, '.cv-q[data-id="applicant_email"]'), to = await centre(page, '.cv-q[data-id="applicant_tel"]');
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x - 60, to.y, { steps: 8 });
    await page.mouse.move(to.x - 20, to.y, { steps: 8 });
    const during = await page.locator(".cv-guide").count();
    await page.mouse.up();
    expect(during).toBeGreaterThan(0);
    expect(await page.locator(".cv-guide").count()).toBe(0);
  });

  const order = async (page: any) => {
    const file = await formFile(page);
    return ["applicant_tel", "applicant_email"].map(id => file.indexOf(`"${id}"`));
  };
  const row = (id: string) => `#cvOutline .cv-row.item[data-id="${id}"]`;

  it("the outline is pages > sections > questions: click selects on the page, drag reorders", async () => {
    const { page } = await open();
    expect(await page.locator("#cvOutline .cv-pgname").first().textContent()).toBe("Page 1");
    expect(await page.locator("#cvOutline .cv-row.sec").count()).toBeGreaterThan(3);
    await page.click(`${row("applicant_email")} .cv-rowbtn`);
    expect(await page.locator('.cv-q[data-id="applicant_email"].sel').count()).toBe(1); // selected on the page
    expect(await page.locator(`${row("applicant_email")}.on`).count()).toBe(1);
    await page.click('#cvOutline .cv-row.sec[data-si="1"] .cv-rowbtn');
    expect(await page.locator('.cv-sec[data-si="1"].sel').count()).toBe(1);
    // drag Email above Tel
    const [tel0, email0] = await order(page);
    expect(tel0).toBeLessThan(email0);
    const from = await centre(page, `${row("applicant_email")} .cv-rowbtn`), to = await page.locator(`${row("applicant_tel")}`).boundingBox();
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x + 40, to.y + 3, { steps: 8 }); // top half of the Tel row: before it
    expect(await page.locator(".cv-row.drop-before").count()).toBe(1);
    await page.mouse.up();
    const [tel1, email1] = await order(page);
    expect(email1).toBeLessThan(tel1);
    // and a section row onto another reorders sections
    const titleAt = async (si: number) => page.locator(`.cv-sec[data-si="${si}"]`).first().getAttribute("title");
    const [t0, t1] = [await titleAt(0), await titleAt(1)];
    const s0 = await centre(page, '#cvOutline .cv-row.sec[data-si="0"] .cv-rowbtn'), s1 = await page.locator('#cvOutline .cv-row.sec[data-si="1"]').boundingBox();
    await page.mouse.move(s0.x, s0.y);
    await page.mouse.down();
    await page.mouse.move(s1.x + 40, s1.y + s1.height - 2, { steps: 8 }); // bottom half: after it
    await page.mouse.up();
    expect([await titleAt(0), await titleAt(1)]).toEqual([t1, t0]);
  });

  it("a locked question cannot be dragged or resized; unlocked it can", async () => {
    const { page } = await open();
    await page.hover(row("applicant_email"));
    await page.click(`${row("applicant_email")} .cv-lock`);
    await page.click(`${row("applicant_email")} .cv-rowbtn`);
    expect(await page.locator(".cv-handle").count()).toBe(0); // no handles on a locked box
    const dragEmail = async () => {
      const from = await centre(page, '.cv-q[data-id="applicant_email"]'), to = await centre(page, '.cv-q[data-id="applicant_tel"]');
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(to.x - 60, to.y, { steps: 8 });
      await page.mouse.move(to.x - 20, to.y, { steps: 8 });
      await page.mouse.up();
    };
    await dragEmail();
    const [tel, email] = await order(page);
    expect(tel).toBeLessThan(email); // did not move
    // not in the exported form file: no mention of the lock
    expect(await formFile(page)).not.toMatch(/\block/i);
    await page.hover(row("applicant_email"));
    await page.click(`${row("applicant_email")} .cv-lock`);
    await page.locator('.cv-q[data-id="applicant_email"]').click({ position: { x: 4, y: 4 } });
    expect(await page.locator(".cv-handle.e").count()).toBe(1);
    await dragEmail();
    const [tel2, email2] = await order(page);
    expect(email2).toBeLessThan(tel2);
  });

  it("Ctrl+wheel and the keys zoom from 50% to 200%, space-drag pans", async () => {
    const { page } = await open();
    const zoom = async () => +(await page.textContent("#cvZoom"))!.replace("%", "");
    expect(await zoom()).toBe(100);
    const at = await centre(page, "#cvScroll");
    await page.mouse.move(at.x, at.y);
    await page.keyboard.down("Control");
    for (let i = 0; i < 3; i++) await page.mouse.wheel(0, -100);
    await page.keyboard.up("Control");
    await page.waitForFunction(() => +document.getElementById("cvZoom")!.textContent!.replace("%", "") > 120);
    await page.keyboard.press("Control+0");
    expect(await zoom()).toBe(100);
    for (let i = 0; i < 20; i++) await page.keyboard.press("Control+=");
    expect(await zoom()).toBe(200); // the top
    for (let i = 0; i < 30; i++) await page.keyboard.press("Control+-");
    expect(await zoom()).toBe(50); // the bottom
    // a plain wheel scrolls, it does not zoom
    await page.mouse.wheel(0, 200);
    expect(await zoom()).toBe(50);
    // pan: at 200% the page is wider than the stage; space + drag moves it
    for (let i = 0; i < 30; i++) await page.keyboard.press("Control+=");
    const scrolled = () => page.evaluate(() => { const s = document.getElementById("cvScroll")!; return [s.scrollLeft, s.scrollTop]; });
    await page.evaluate(() => { const s = document.getElementById("cvScroll")!; s.scrollLeft = 200; s.scrollTop = 300; });
    await page.waitForTimeout(300); // the page is still settling after the zoom steps: read the position once it has
    const [l0, t0] = await scrolled();
    await page.keyboard.down("Space");
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    await page.mouse.move(at.x - 60, at.y - 80, { steps: 5 });
    await page.mouse.up();
    await page.keyboard.up("Space");
    const [l1, t1] = await scrolled();
    expect([l1 - l0, t1 - t0]).toEqual([60, 80]);
    expect(await page.locator(".cv-q.sel").count()).toBe(0); // the drag was a pan, not a click on a box
  });

  it("with a section selected, a click on a question inside it selects the question; its empty corner selects the section", async () => {
    const { page } = await open();
    const sel = async () => page.evaluate(() => ({ q: document.querySelector(".cv-q.sel")?.getAttribute("data-id") ?? null, s: document.querySelectorAll(".cv-sec.sel").length }));
    await page.locator('.cv-band[data-si="0"]').click(); // the section is selected
    expect(await sel()).toEqual({ q: null, s: 1 });
    await page.locator('.cv-q[data-id="applicant_town"]').click(); // the middle of the question's box, over the section's
    expect(await sel()).toEqual({ q: "applicant_town", s: 0 });
    // and back: the section's empty strip under its questions selects the section again
    await page.locator('.cv-band[data-si="0"]').click();
    expect(await sel()).toEqual({ q: null, s: 1 });
    await page.locator('.cv-q[data-id="applicant_town"]').click();
    const b = (await page.locator('.cv-sec[data-si="0"]').boundingBox())!;
    await page.mouse.click(b.x + 3, b.y + b.height - 3); // the section's bottom-left corner, clear of its questions
    expect(await sel()).toEqual({ q: null, s: 1 });
    // double-click on the section's title still edits it
    await page.locator('.cv-band[data-si="0"]').dblclick();
    expect(await page.locator(".cv-inline-edit").count()).toBe(1);
  });

  it("arrow keys: Left / Right one column narrower / wider, Up / Down reorder", async () => {
    const { page } = await open();
    await pick(page, "applicant_tel");
    const n = async () => +/(\d+) of 12 columns/.exec(await stat(page))![1];
    const n0 = await n();
    await page.keyboard.press("ArrowLeft");
    expect(await n()).toBe(n0 - 1);
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    expect(await n()).toBe(n0 + 1);
    const [tel0, email0] = await order(page);
    expect(tel0).toBeLessThan(email0);
    await page.keyboard.press("ArrowDown");
    const [tel1, email1] = await order(page);
    expect(email1).toBeLessThan(tel1);
  });

  it("arrow keys on a selected section: Left makes it half the page, Right the whole page", async () => {
    const { page } = await open();
    await page.locator('.cv-band[data-si="3"]').click();
    expect(await stat(page)).toContain("Width: automatic");
    await page.keyboard.press("ArrowLeft");
    expect(await stat(page)).toContain("Width: half the page");
    await page.keyboard.press("ArrowRight");
    expect(await stat(page)).toContain("Width: the whole page");
    await page.keyboard.press("ArrowDown"); // reorders sections
    expect(await page.locator('.cv-sec[data-si="4"]').first().getAttribute("title")).toBe("Dates");
  });

  it("a lock stays on its section when others move, sections with the same title do not share it, and the Properties panel honours it", async () => {
    const { page } = await open();
    // lock section 4 (Dates) in the outline
    await page.hover('#cvOutline .cv-row.sec[data-si="3"]');
    await page.click('#cvOutline .cv-row.sec[data-si="3"] .cv-lock');
    await page.click('#cvOutline .cv-row.sec[data-si="3"] .cv-rowbtn');
    expect(await page.locator(".cv-handle").count()).toBe(0);
    expect(await page.locator('.cv-selbar select[aria-label="Section width"]').isDisabled()).toBe(true);
    expect(await page.locator('.cv-panel button[role="radio"]:text-is("Half")').isDisabled()).toBe(true);
    expect(await page.locator(".cv-panel .cv-locknote").count()).toBe(1);
    // moving the section before it does not lose the lock
    await page.click('#cvOutline .cv-row.sec[data-si="1"] .cv-rowbtn');
    await page.keyboard.press("Alt+ArrowDown");
    await page.keyboard.press("Alt+ArrowDown"); // section 2 now sits after Dates
    await page.click('#cvOutline .cv-row.sec.is-locked .cv-rowbtn');
    expect(await page.locator(".cv-panel .cv-locknote").count()).toBe(1);
    expect(await page.locator("#cvOutline .cv-row.sec.is-locked").count()).toBe(1);
  });

  // ---- the lc-form smart forms (the LC form): layout edits are recorded in Base / the country and survive a reload
  async function openLc() {
    const page = await (await browser.newContext({ viewport: { width: 1500, height: 1000 } })).newPage();
    const errors: string[] = [];
    page.on("pageerror", (e: Error) => errors.push(String(e)));
    page.on("dialog", (d: any) => d.accept(d.type() === "prompt" ? "HK" : undefined));
    await page.goto(url);
    await page.waitForSelector('.cv-q[data-id="applicant_town"]');
    return { page, errors };
  }
  const saved = (page: any, key: string) => page.evaluate((k: string) => localStorage.getItem(k) ?? "", key) as Promise<string>;
  const reload = async (page: any) => { await page.reload(); await page.waitForSelector('.cv-q[data-id="applicant_town"]'); };
  const refused = (page: any) => page.locator("#notice").isVisible();

  it("on the LC form in Base: width, answer box length, section width, minimum height and reorder are saved, and survive a reload", async () => {
    const { page, errors } = await openLc();
    // width
    await pick(page, "applicant_town");
    const before = await stat(page);
    await dragBy(page, ".cv-handle.e", 200, 0);
    const wide = await stat(page);
    expect(wide).not.toBe(before);
    expect(await refused(page)).toBe(false);
    expect(await saved(page, "studio-base")).toContain('"applicant_town":{"cols":');
    await reload(page);
    await pick(page, "applicant_town");
    expect(await stat(page)).toBe(wide);
    // answer box length
    await dragBy(page, ".cv-handle.b", -100, 0);
    const short = await stat(page);
    expect(short.split(" · ")[1]).not.toBe(wide.split(" · ")[1]);
    expect(await refused(page)).toBe(false);
    expect(await saved(page, "studio-base")).toMatch(/"applicant_town":\{"cols":\d+,"box":\d+/);
    await reload(page);
    await pick(page, "applicant_town");
    expect(await stat(page)).toBe(short);
    // a section's width (half or full) and minimum height
    await page.locator('.cv-band[data-si="9"]').scrollIntoViewIfNeeded();
    await page.locator('.cv-band[data-si="9"]').click();
    await dragBy(page, ".cv-handle.e", -500, 0);
    expect(await stat(page)).toContain("half the page");
    expect(await refused(page)).toBe(false);
    expect(await saved(page, "studio-base")).toContain('"sections":{"Shipment":{"width":"half"');
    await dragBy(page, ".cv-handle.s", 0, 80);
    expect(await stat(page)).toMatch(/Minimum height \d+ points/);
    expect(await refused(page)).toBe(false);
    await reload(page);
    await page.locator('.cv-band[data-si="9"]').click();
    expect(await stat(page)).toMatch(/half the page.*Minimum height \d+ points/);
    // reorder (Down arrow on a question)
    await page.locator("#cvOutline").scrollIntoViewIfNeeded();
    await pick(page, "applicant_name_2");
    await page.keyboard.press("ArrowDown");
    expect(await refused(page)).toBe(false);
    const order = () => page.evaluate(() => [...document.querySelectorAll('#cvOutline .cv-row.item[data-id^="applicant_name"]')].map(r => (r as HTMLElement).dataset.id));
    expect(await order()).toEqual(["applicant_name", "applicant_name_3", "applicant_name_2", "applicant_name_4"]);
    expect(await saved(page, "studio-base")).toContain('"move":[{"id":');
    await reload(page);
    expect(await order()).toEqual(["applicant_name", "applicant_name_3", "applicant_name_2", "applicant_name_4"]);
    // a change the file cannot hold, typed into the form file (the controls for it are switched off), is still refused, in plain words
    await page.click("#cvCodeBtn");
    const code = page.locator('textarea[aria-label="Form file (Python)"]');
    await code.fill((await code.inputValue()).replace('section("Applicant"', 'section("Renamed section"'));
    await page.waitForSelector("#notice:not([hidden])");
    expect(await refused(page)).toBe(true);
    expect(await page.textContent("#noticeText")).toBe("This can't be changed here - change it in lc-form's form file.");
    expect(errors).toEqual([]);
  });

  it("in a country version: a width edit is recorded in the country's file (Base untouched) and survives a reload", async () => {
    const { page } = await openLc();
    await page.selectOption("#countrySel", "+");
    expect(await page.inputValue("#countrySel")).toBe("HK");
    await pick(page, "applicant_town");
    await dragBy(page, ".cv-handle.e", 200, 0);
    const wide = await stat(page);
    expect(await refused(page)).toBe(false);
    expect(await saved(page, "studio-countries")).toMatch(/"HK":.*"applicant_town":\{"cols":\d+\}/);
    expect(await saved(page, "studio-base")).not.toContain("cols");
    await reload(page);
    expect(await page.inputValue("#countrySel")).toBe("HK");
    await pick(page, "applicant_town");
    expect(await stat(page)).toBe(wide);
  });

  it("the top bar: Form and Version on the left, one Download menu on the right, Save filled PDF only on Fill", async () => {
    const { page } = await openLc();
    expect(await page.locator("#saveBtn").isVisible()).toBe(false); // the Design step has no Save filled PDF
    expect(await page.locator("#templateSel").isVisible()).toBe(true);
    expect(await page.locator("#countrySel").isVisible()).toBe(true);
    expect(await page.locator(".sample-files").count()).toBe(0);
    expect(await page.locator("#codeBtn").isVisible()).toBe(false); // inside the closed menu
    await page.click("#dlMenu summary");
    expect(await page.locator("#dlMenu .menu-list button").allTextContents()).toEqual([
      expect.stringContaining("This form (PDF)"), expect.stringContaining("Whole smart form (main-menu PDF)"), expect.stringContaining("Form file for lc-form"), expect.stringContaining("Base changes file")]);
    await page.keyboard.press("Escape");
    expect(await page.locator("#dlMenu").evaluate((d: HTMLDetailsElement) => d.open)).toBe(false);
    await page.click('[data-view="fill"]');
    expect(await page.locator("#saveBtn").isVisible()).toBe(true);
    await page.click('[data-view="design"]');
    expect(await page.locator("#saveBtn").isVisible()).toBe(false);
  });

  it("the Form list shows the open form and the status line names it; a form outside the smart forms has no version and no changes file", async () => {
    const { page } = await openLc();
    const shown = () => page.$eval("#templateSel", (el: HTMLSelectElement) => el.selectedOptions[0].textContent) as Promise<string>;
    const lc = await shown();
    expect(lc).not.toBe("Open a form…");
    expect(await page.textContent("#statusText")).toContain(`Editing ${lc} in Base - changes reach every country.`);
    await page.selectOption("#templateSel", "guarantee");
    await page.waitForSelector('.cv-q[data-id="applicant_town"]');
    const g = await shown();
    expect(g).toBe("Banker's Guarantee Application");
    expect(await page.textContent("#statusText")).toContain(`Editing "${g}" - not one of the smart forms`);
    expect(await page.locator("#countrySel").isDisabled()).toBe(true);
    expect(await page.$eval("#countrySel", (el: HTMLSelectElement) => el.selectedOptions[0].textContent)).toBe("No version");
    expect(await page.getAttribute("#countrySel", "title")).toContain("smart forms only");
    await page.click("#dlMenu summary");
    expect(await page.locator("#countryBtn").isDisabled()).toBe(true);
    expect(await page.getAttribute("#countryBtn", "title")).toContain("smart forms");
    expect(await page.locator("#blankBtn").isDisabled()).toBe(false);
    await page.selectOption("#templateSel", "smart:lc_form.py"); // back: the version and the changes file are there again
    await page.waitForSelector('.cv-q[data-id="applicant_town"]');
    expect(await page.locator("#countrySel").isDisabled()).toBe(false);
    await page.click("#dlMenu summary");
    expect(await page.locator("#countryBtn").isDisabled()).toBe(false);
  });

  it("the Download menu closes on a click anywhere else, even on the canvas", async () => {
    const { page } = await openLc();
    const isOpen = () => page.locator("#dlMenu").evaluate((d: HTMLDetailsElement) => d.open);
    await page.click("#dlMenu summary");
    expect(await isOpen()).toBe(true);
    await page.locator('.cv-q[data-id="applicant_town"]').click(); // the canvas stops pointer events from bubbling
    expect(await isOpen()).toBe(false);
  });

  it("each Download item gives the right file", async () => {
    const { page } = await openLc();
    const get = async (id: string) => { const [d] = await Promise.all([page.waitForEvent("download"), download(page, id)]); return d.suggestedFilename() as string; };
    expect(await get("#blankBtn")).toMatch(/\.pdf$/);
    expect(await get("#menuBtn")).toBe("Trade-Application-Forms.pdf");
    expect(await get("#countryBtn")).toBe("BASE.json");
    await download(page, "#codeBtn"); // the form file is shown first, with Copy and Download
    const [d] = await Promise.all([page.waitForEvent("download"), page.click("#fileSave")]);
    expect(d.suggestedFilename()).toBe("lc_form.py");
  });

  it("the status line says what is edited and where the changes go, and whether they are downloaded", async () => {
    const { page } = await openLc();
    const status = () => page.textContent("#statusText") as Promise<string>, state = () => page.textContent("#saveState") as Promise<string>;
    const form = await page.$eval("#templateSel", (el: HTMLSelectElement) => el.selectedOptions[0].textContent);
    expect(await status()).toBe(`Editing ${form} in Base - changes reach every country. Saved in this browser; download the changes file to keep them.`);
    expect(await state()).toBe("No changes yet");
    await pick(page, "applicant_town");
    await dragBy(page, ".cv-handle.e", 200, 0);
    expect(await state()).toBe("Not downloaded yet");
    await Promise.all([page.waitForEvent("download"), download(page, "#countryBtn")]);
    expect(await state()).toBe("Downloaded");
    await page.selectOption("#countrySel", "+"); // HK
    expect(await status()).toBe(`Editing ${form} in HK only - Base changes still flow in. Saved in this browser; download the changes file to keep them.`);
    expect(await state()).toBe("Not downloaded yet"); // the new country's file exists only in this browser
    expect(await page.textContent("#countryBtn")).toContain("HK changes file");
  });

  it("what Base cannot save is switched off with the reason, not offered and undone; the refusal is short with a Why?", async () => {
    const { page } = await openLc();
    const band = page.locator('.cv-band[data-si="0"]');
    await band.click();
    expect(await page.locator('.cv-selbar input[aria-label="Section title"]').isDisabled()).toBe(true);
    expect(await page.locator('.cv-selbar input[aria-label="Section title"]').getAttribute("title")).toContain("lc-form's form file");
    expect(await page.locator('.cv-selbar button:text-is("Delete")').isDisabled()).toBe(true);
    expect(await page.locator('.cv-panel button:text-is("Delete section")').isDisabled()).toBe(true);
    expect(await page.locator('.cv-kind[data-needs-file]').first().isDisabled()).toBe(true); // the palette's Section
    await band.dblclick(); // no title editor: it would only be refused
    expect(await page.locator(".cv-inline-edit").count()).toBe(0);
    const sections = () => page.locator(".cv-sec").count();
    const n = await sections();
    await page.keyboard.press("Delete"); // nothing happens to the section
    expect(await sections()).toBe(n);
    expect(await refused(page)).toBe(false);
    // a question: its condition button is off; its width is still on
    await pick(page, "applicant_town");
    expect(await page.locator('.cv-selbar button:text-is("Condition")').isDisabled()).toBe(true);
    expect(await page.locator('.cv-selbar select[aria-label="Width"]').isDisabled()).toBe(false);
    // the docked toolbar stays on one line
    const tops: number[] = await page.locator(".cv-selbar .cv-float > *").evaluateAll((els: HTMLElement[]) => els.map(e => e.getBoundingClientRect().top));
    expect(Math.max(...tops) - Math.min(...tops)).toBeLessThan(8); // every item on one row
    // a refusal that still gets through (typed into the form file) is short, and Why? opens the list
    await page.click("#cvCodeBtn");
    const code = page.locator('textarea[aria-label="Form file (Python)"]');
    await code.fill((await code.inputValue()).replace('section("Applicant"', 'section("Renamed section"'));
    await page.waitForSelector("#notice:not([hidden])");
    expect(await page.textContent("#noticeText")).toBe("This can't be changed here - change it in lc-form's form file.");
    expect(await page.locator("#noticeMore").isVisible()).toBe(false);
    await page.click("#noticeWhy");
    expect(await page.textContent("#noticeMore")).toContain("Base can hide, move and add questions");
    const box = (await page.locator("#notice").boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(1500); // it wraps: it never runs off the screen
  });

  it("in Base, only what the changes file cannot hold is switched off: a condition does not lock Mandatory No / Always, an added question keeps its type, key and format, a signature block cannot be Half", async () => {
    const { page } = await openLc();
    const type = '.cv-field:has(> span:text-is("Answer type")) select', format = '.cv-field:has(> span:text-is("Format")) select';
    // a base question with a "Mandatory when" condition: No / Always can be saved (they replace the condition); a new condition cannot
    await pick(page, "tolerance_plus");
    expect(await page.locator('.cv-selbar button:text-is("Mandatory")').isDisabled()).toBe(false);
    expect(await page.locator('.cv-panel [aria-label="Mandatory"] button:text-is("No")').isDisabled()).toBe(false);
    expect(await page.locator('.cv-panel [aria-label="Mandatory"] button:text-is("Always")').isDisabled()).toBe(false);
    await page.click('.cv-panel [aria-label="Mandatory"] button:text-is("Always")');
    expect(await refused(page)).toBe(false);
    expect(await saved(page, "studio-base")).toContain('"tolerance_plus":{"required":true}');
    expect(await page.locator('.cv-panel [aria-label="Mandatory"] button:text-is("When…")').isDisabled()).toBe(true); // a new condition
    expect(await page.locator('.cv-panel [aria-label="Mandatory"] button:text-is("When…")').getAttribute("title")).toContain("lc-form's form file");
    // type, key, format of a base question: off
    await pick(page, "applicant_town");
    expect(await page.locator(type).isDisabled()).toBe(true);
    expect(await page.locator("#cvKey").isDisabled()).toBe(true);
    expect(await page.locator(format).isDisabled()).toBe(true);
    // a question added here: on, and the edits are saved
    await page.click('.cv-kind:has-text("Text")');
    expect(await page.locator(type).isDisabled()).toBe(false);
    expect(await page.locator("#cvKey").isDisabled()).toBe(false);
    expect(await page.locator(format).isDisabled()).toBe(false);
    await page.selectOption(format, "amount");
    expect(await refused(page)).toBe(false);
    expect(await saved(page, "studio-base")).toContain('"format":"amount"');
    // a signature block stays full width: Half is off
    await page.selectOption("#templateSel", "smart:bg_form.py");
    await page.waitForSelector(".cv-band");
    const band = page.locator('.cv-band[data-si="12"]');
    await band.scrollIntoViewIfNeeded();
    await band.click();
    expect(await page.locator('.cv-panel [aria-label="Width"] button:text-is("Half")').isDisabled()).toBe(true);
    expect(await page.locator('.cv-panel [aria-label="Width"] button:text-is("Half")').getAttribute("title")).toContain("lc-form's form file"); // the reason it is off
    expect(await page.locator('.cv-panel [aria-label="Width"] button:text-is("Full")').getAttribute("title")).toBeNull(); // an enabled one has none
    expect(await page.locator('.cv-panel [aria-label="Width"] button:text-is("Full")').isDisabled()).toBe(false);
  });

  it.skipIf(!SHOTS)("screenshots of a selected question and a selected section", async () => {
    const { page } = await open();
    mkdirSync(SHOTS!, { recursive: true });
    await pick(page, "applicant_town");
    await page.screenshot({ path: join(SHOTS!, "selected-question.png") });
    await page.locator('.cv-band[data-si="3"]').click();
    await page.locator(".cv-handle.s").scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(SHOTS!, "selected-section.png") });
    await page.locator('.cv-q[data-id="applicant_town"]').click(); // a question inside the selected section
    await page.screenshot({ path: join(SHOTS!, "select-inside.png") });
    const lc = await openLc();
    await lc.page.screenshot({ path: join(SHOTS!, "topbar.png"), clip: { x: 0, y: 0, width: 1500, height: 140 } });
  });
});
