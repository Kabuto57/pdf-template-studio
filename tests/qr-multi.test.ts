// 1 to 16 QR codes (structured append) joined by the workbench's reader. The codes are drawn by lc-form's own encoder
// (lcQrMatrix with [index, total, parity], copied into src/fill/gen), read back with zxing-wasm as a scanner would, and
// joined in the order their labels say. Payload as lc-form makes it: JSON padded with spaces to n x 2300 bytes, n equal slices.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SAMPLES, samplePdf } from "./fixtures/demo-applications";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { codesIn, joinCodes, joinPages, joinResult, MAX_CODES, MAX_PAGE_SIDE, MAX_PDF_PAGES, MAX_RENDER_PIXELS, nextPage, QrRefusal, readDocument, readQr, readPages, renderScale, textPageCodes, type Code } from "../src/qr-read";

const CAP = 2300;
const src = readFileSync(new URL("../src/fill/gen/lc_form.ts", import.meta.url), "utf8");
const encode = new Function(`${src.slice(src.indexOf("function lcQrMatrix("), src.indexOf("// lcDrawQr("))}; return lcQrMatrix;`)() as
  (bytes: string, part: number[] | null) => boolean[][];

/** A square picture of one code: 3 pixels a square, 4 white squares around it. */
function picture(m: boolean[][], px = 3) {
  const w = (m.length + 8) * px, data = new Uint8ClampedArray(w * w * 4).fill(255);
  for (let y = 0; y < m.length; y++) for (let x = 0; x < m.length; x++) if (m[y][x])
    for (let dy = 0; dy < px; dy++) for (let dx = 0; dx < px; dx++) data.fill(0, (((y + 4) * px + dy) * w + (x + 4) * px + dx) * 4, (((y + 4) * px + dy) * w + (x + 4) * px + dx) * 4 + 3);
  return { data, width: w, height: w, colorSpace: "srgb" } as unknown as ImageData;
}
/** Two or more codes side by side on one white "page". */
function page(ms: boolean[][][], px = 3) {
  const pics = ms.map(m => picture(m, px)), h = pics[0].height, w = pics.reduce((n, p) => n + p.width, 0), data = new Uint8ClampedArray(w * h * 4).fill(255);
  let at = 0;
  for (const p of pics) { for (let y = 0; y < h; y++) data.set(p.data.subarray(y * p.width * 4, (y + 1) * p.width * 4), (y * w + at) * 4); at += p.width; }
  return { data, width: w, height: h, colorSpace: "srgb" } as unknown as ImageData;
}

/** An application of exactly n codes: its JSON, the n slices of the padded text (one char a byte), and the parity. */
function app(n: number, tag: string, parityLie = 0) {
  const head = `{"form":"LC-01","version":"1.0","saved":"2026-11-25T10:00","complete":true,"data":{"tag":"${tag}","a":"`;
  let json: string;
  if (n === 1) json = head + "short" + '"}}';
  else {
    // the first slice ends between the two bytes of "é" (a character split across two codes must survive)
    const base = head + "x".repeat(CAP - 1 - Buffer.byteLength(head)) + "é";
    json = base + "y".repeat((n - 1) * CAP + 50 - Buffer.byteLength(base) - 3) + '"}}';
  }
  const bytes = Buffer.from(json, "utf8");
  expect(bytes.length).toBeLessThanOrEqual(n * CAP);
  expect(bytes.length).toBeGreaterThan((n - 1) * CAP);
  const padded = Buffer.concat([bytes, Buffer.alloc(n * CAP - bytes.length, 32)]), parity = padded.reduce((x, b) => x ^ b, 0);
  const slices = Array.from({ length: n }, (_, k) => padded.subarray(k * CAP, (k + 1) * CAP).toString("latin1"));
  return { json: JSON.parse(json), n, parity, slices, matrices: slices.map((s, k) => encode(s, n > 1 ? [k, n, (parity ^ parityLie) & 255] : null)) };
}
type App = ReturnType<typeof app>;
/** What a scanner reads from each code of the application, in order (index k is element k). */
async function scan(a: App): Promise<Code[]> {
  const out: Code[] = [];
  for (const m of a.matrices) { const r = await codesIn(picture(m)); expect(r).toHaveLength(1); out.push(r[0]); }
  return out;
}
const shuffled = <T,>(a: T[]) => a.map((x, i) => [x, (i * 7919 + 13) % 101] as const).sort((p, q) => p[1] - q[1]).map(p => p[0]);
const msg = (c: Code[]) => { const r = joinResult(c); return "error" in r ? r.error : "joined"; };

describe("1 to 16 structured-append codes", () => {
  for (const n of [1, 2, 3, 7, 16]) {
    it(`${n} code${n > 1 ? "s" : ""}: joined, in any order, to exactly the source JSON`, async () => {
      const a = app(n, `app-${n}`), codes = await scan(a);
      if (n > 1) expect(codes.map(c => [c.index, c.size]).sort((p, q) => p[0] - q[0])).toEqual(a.slices.map((_, k) => [k, n]));
      expect(joinCodes(codes)).toEqual(a.json);
      expect(joinCodes([...codes].reverse())).toEqual(a.json);
      expect(joinCodes(shuffled(codes))).toEqual(a.json);
      if (n > 1) expect(codes.every(c => c.id === String(a.parity))).toBe(true); // zxing-wasm's sequenceId is the parity
    }, 60000);
  }

  it("the split character (é across two codes) survives", async () => {
    const a = app(3, "split"), p = joinCodes(await scan(a))!;
    expect((p.data as { a: string }).a.includes("é")).toBe(true);
    expect(p).toEqual(a.json);
  }, 30000);

  it("a missing middle code is refused, naming it", async () => {
    const codes = await scan(app(7, "missing"));
    expect(joinCodes(codes.filter(c => c.index !== 3))).toBeUndefined();
    expect(msg(codes.filter(c => c.index !== 3))).toBe("Code 4 of 7 not found; scan all 7 codes.");
    expect(msg(codes.filter(c => c.index !== 1 && c.index !== 5))).toBe("Codes 2, 6 of 7 not found; scan all 7 codes.");
    expect(msg(codes.slice(0, 1))).toBe("Codes 2, 3, 4, 5, 6, 7 of 7 not found; scan all 7 codes.");
  }, 30000);

  it("the same code found twice counts once", async () => {
    const a = app(3, "dup"), codes = await scan(a);
    expect(joinCodes([...codes, codes[1], codes[1], codes[0]])).toEqual(a.json);
  }, 30000);

  it("codes of two applications mixed are not merged", async () => {
    const A = app(3, "app-A"), B = app(3, "app-B");
    expect(A.parity).not.toBe(B.parity); // (else the parity can't tell them apart: the next test covers that)
    const mixed = [...(await scan(A)), ...(await scan(B))];
    expect(joinCodes(shuffled(mixed))).toBeUndefined();
    expect(msg(mixed)).toMatch(/2 different applications/);
    expect(msg([...(await scan(A)).slice(0, 2), ...(await scan(B)).slice(2)])).toMatch(/different applications/);
  }, 30000);

  it("two applications with the same parity and total: a clash on an index is refused", async () => {
    const A = await scan(app(3, "app-A")), B = (await scan(app(3, "app-B"))).map(c => ({ ...c, id: A[0].id }));
    expect(msg([...A, ...B])).toMatch(/Two different QR codes both say they are code \d of 3/);
    expect(msg([B[0], A[1], A[2]])).toMatch(/check value/); // a lucky parity match still fails the parity of the joined text
  }, 30000);

  it("codes that disagree on the total are refused", async () => {
    const codes = await scan(app(3, "total"));
    expect(msg([codes[0], codes[1], { ...codes[2], size: 4 }])).toMatch(/disagree on how many codes there are \(3 and 4\)/);
  }, 30000);

  it("a wrong parity (in the labels, or from a damaged code) is refused", async () => {
    const lie = await scan(app(3, "lie", 5));
    expect(joinCodes(lie)).toBeUndefined();
    expect(msg(lie)).toMatch(/check value \(parity\)/);
    const good = await scan(app(3, "flip")), bytes = good[1].bytes.slice();
    bytes[10] ^= 1;
    expect(msg([good[0], { ...good[1], bytes }, good[2]])).toMatch(/check value \(parity\)/);
  }, 30000);

  it("more than 16 codes, an index beyond the total, or too many bytes: refused", async () => {
    const [c] = await scan(app(2, "limit"));
    expect(msg([{ ...c, index: 0, size: 17 }])).toMatch(/1 to 16/);
    expect(msg([{ ...c, index: 3, size: 2 }])).toMatch(/code 4 of 2/);
    const big = Array.from({ length: MAX_CODES }, (_, index) => ({ bytes: new Uint8Array(2400).fill(32), index, size: MAX_CODES, id: "32" }));
    big.forEach(b => (b.bytes[0] = 123)); // not 2400 x 16 equal bytes: just oversize
    expect(msg(big)).toMatch(/longer than 16 codes can hold/);
  });

  it("labelled and unlabelled codes mixed are refused", async () => {
    const [a] = await scan(app(2, "mixed")), plain = { bytes: new TextEncoder().encode('{"form":"LC-01","data":{}}'), index: -1, size: -1, id: "" };
    expect(msg([a, plain])).toMatch(/some are not/);
  }, 30000);

  it("the JSON is data only: a hostile key does not touch Object.prototype", () => {
    const text = '{"form":"LC-01","data":{"__proto__":{"polluted":1},"x":"y"}}', bytes = new TextEncoder().encode(text);
    const p = joinCodes([{ bytes, index: -1, size: -1, id: "" }])!;
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.keys(p.data)).toContain("x");
  });

  it("codes 1-2 on one page and 3-4 on another (two to a page) join up", async () => {
    const a = app(4, "pages"), p1 = await codesIn(page(a.matrices.slice(0, 2))), p2 = await codesIn(page(a.matrices.slice(2)));
    expect(p1).toHaveLength(2);
    expect(p2).toHaveLength(2);
    expect(joinCodes(p1)).toBeUndefined(); // the first page alone is not an application
    expect(msg(p1)).toBe("Codes 3, 4 of 4 not found; scan all 4 codes.");
    expect(joinCodes([...p2, ...p1])).toEqual(a.json);
  }, 30000);

  it("three unlabelled codes are refused (an unlabelled set is one or two codes), even when they would join in the order given", () => {
    const text = new TextEncoder().encode('{"form":"LC-01","version":"1.0","saved":"x","complete":true,"data":{"a":"' + "z".repeat(60) + '"}}');
    const third = Math.floor(text.length / 3), plain = (b: Uint8Array): Code => ({ bytes: b, index: -1, size: -1, id: "" });
    const three = [plain(text.slice(0, third)), plain(text.slice(third, 2 * third)), plain(text.slice(2 * third))];
    expect(msg(three)).toMatch(/3 different QR codes without a "code N of M" label/);
    expect(joinCodes([plain(text.slice(0, 40)), plain(text.slice(40))])!.form).toBe("LC-01"); // two unlabelled codes still join
  });

  it("one image holding all 16 codes: every code is read (not just a few)", async () => {
    const a = app(16, "sixteen"), found = await codesIn(page(a.matrices));
    expect(found).toHaveLength(16);
    expect(joinCodes(found)).toEqual(a.json);
  }, 60000);

  it("the joined bytes must be valid UTF-8, and only JSON's own white space may surround the JSON", () => {
    const enc = (s: string) => [...new TextEncoder().encode(s)];
    const one = (bytes: number[]): Code => ({ bytes: Uint8Array.from(bytes), index: 0, size: 1, id: String(bytes.reduce((x, b) => x ^ b, 0)) });
    const json = '{"form":"LC-01","data":{"a":"x"}}';
    expect(joinCodes([one(enc(json))])!.form).toBe("LC-01");
    expect(joinCodes([one(enc(json + "   "))])!.form).toBe("LC-01"); // the padding
    expect(joinCodes([one([...enc('{"form":"LC-01","data":{"a":"'), 0xff, ...enc('"}}')])])).toBeUndefined(); // invalid UTF-8: not guessed at
    expect(joinCodes([one([...enc(json), 0xc2, 0xa0])])).toBeUndefined(); // a trailing no-break space is not padding
    expect(joinCodes([one([0xef, 0xbb, 0xbf, ...enc(json)])])).toBeUndefined(); // nor is a byte order mark
  });

  it("the check value must be ASCII digits", () => {
    const bytes = new TextEncoder().encode('{"form":"LC-01","data":{}}');
    for (const id of ["", String.fromCharCode(178), "+1", "1e1", " 7"]) expect(msg([{ bytes, index: 0, size: 1, id }]), JSON.stringify(id)).toMatch(/not a number/);
  });

  it("joinPages decides on the codes of every page together", async () => {
    const A = await scan(app(4, "pa")), B = await scan(app(4, "pb"));
    const ok = joinPages([{ page: 5, codes: [A[0], A[1]] }, { page: 4, codes: [] }, { page: 3, codes: [A[3], A[2]] }])!;
    expect(ok.page).toBe(5);
    expect(ok.codes).toBe(4);
    expect(joinPages([{ page: 2, codes: [] }])).toBeUndefined();
    // codes of another application on an earlier page: refused, even though the later pages alone would join
    const mixed = [{ page: 5, codes: A }, { page: 2, codes: [B[0]] }];
    expect(() => joinPages(mixed)).toThrow(QrRefusal);
    expect(() => joinPages(mixed)).toThrow(/different applications/);
    expect(() => joinPages([{ page: 5, codes: [A[0]] }])).toThrow(/not found; scan all 4 codes/);
  }, 30000);

  // The page-selection logic of readQr (which pages of a PDF are rendered), driven without a canvas.
  describe("which pages are read", () => {
    /** Reads a numPages-page document whose pages hold `at` (page number -> codes), as readQr does (readPages); returns the page numbers asked for. */
    async function reading(numPages: number, at: Record<number, Code[]>, all = true) {
      const asked: number[] = [];
      const result = await readPages(numPages, all, async n => (asked.push(n), at[n] ?? []));
      return { asked, result };
    }
    const plain = (b: Uint8Array): Code => ({ bytes: b, index: -1, size: -1, id: "" });
    /** The codes of an n-code application laid out as lc-form does: two a page from page `from`, `step` pages apart. */
    async function laidOut(n: number, from: number, step = 1) {
      const codes = await scan(app(n, `lay-${n}`)), at: Record<number, Code[]> = {};
      for (let k = 0; k < Math.ceil(n / 2); k++) at[from + k * step] = codes.slice(2 * k, 2 * k + 2);
      return { codes, at };
    }
    const down = (from: number, n: number) => Array.from({ length: n }, (_, k) => from - k);

    for (const [n, pagesRead] of [[1, 1], [2, 1], [7, 4], [16, 8]] as const) {
      it(`${n} code${n > 1 ? "s" : ""} on the last pages of a 30-page PDF: ${pagesRead} page${pagesRead > 1 ? "s" : ""} read, then it stops`, async () => {
        const { at } = await laidOut(n, 30 - pagesRead + 1), { asked, result } = await reading(30, at);
        expect(asked).toEqual(down(30, pagesRead));
        expect(result!.codes).toBe(n);
      }, 60000);
    }

    it("16 codes with a blank back to every page (duplex), over 15 pages, join", async () => {
      const { at } = await laidOut(16, 1, 2), { asked, result } = await reading(15, at); // codes on pages 1, 3, ..., 15
      expect(Object.keys(at)).toHaveLength(8);
      expect(asked).toEqual(down(15, 15));
      expect(result!.codes).toBe(16);
    }, 60000);

    it("1 code followed by 13 attachment pages joins", async () => {
      const { at } = await laidOut(1, 1), { asked, result } = await reading(14, at);
      expect(asked).toEqual(down(14, 14));
      expect(result!.codes).toBe(1);
    }, 30000);

    it("no code anywhere: every page of a 30-page PDF is read and the answer is 'none', not an exception", async () => {
      const { asked, result } = await reading(30, {});
      expect(asked).toEqual(down(30, 30));
      expect(result).toBeUndefined();
    });

    it("the page ceiling: 30 pages are read, 31 are refused before any page is read", async () => {
      expect(MAX_PDF_PAGES).toBe(30);
      expect((await reading(30, {})).asked).toHaveLength(30);
      let asked = 0;
      await expect(readPages(31, true, async () => (asked++, []))).rejects.toThrow("This PDF has 31 pages; the workbench reads PDFs of up to 30 pages.");
      expect(asked).toBe(0);
      await expect(readPages(5000, false, async () => [])).rejects.toBeInstanceOf(QrRefusal);
    });

    it("only the last page is read when `all` is false", async () => {
      const { at } = await laidOut(2, 30);
      expect((await reading(30, at, false)).asked).toEqual([30]);
      await expect(reading(30, { 29: at[30] }, false)).resolves.toMatchObject({ asked: [30], result: undefined });
    });

    it("a foreign code on a QR page is refused at once, without reading further", async () => {
      const { at } = await laidOut(4, 29), foreign = (await scan(app(1, "foreign")))[0];
      at[30] = [...at[30], foreign];
      const asked: number[] = [];
      await expect(readPages(30, true, async n => (asked.push(n), at[n] ?? []))).rejects.toThrow(/Some QR codes are labelled|different applications/);
      expect(asked).toEqual([30]);
      const other = (await scan(app(4, "foreign4")))[1];
      at[30] = [...at[30].slice(0, 2), other];
      await expect(readPages(30, true, async n => at[n] ?? [])).rejects.toThrow(/different applications/);
    }, 30000);

    it("a missing code: every earlier page is read looking for it, then the refusal names it", async () => {
      const { codes } = await laidOut(4, 29), at: Record<number, Code[]> = { 30: [codes[2], codes[3]] }; // codes 1 and 2 are nowhere
      const seen: number[] = [];
      await expect(readPages(30, true, async n => (seen.push(n), at[n] ?? []))).rejects.toThrow(/Codes 1, 2 of 4 not found/);
      expect(seen).toEqual(down(30, 30));
    }, 30000);

    it("a hostile total (255) is refused at once", async () => {
      const hostile: Code = { bytes: new Uint8Array([123]), index: 0, size: 255, id: "123" };
      const asked: number[] = [];
      await expect(readPages(30, true, async n => (asked.push(n), n === 30 ? [hostile] : []))).rejects.toThrow(/1 to 16/);
      expect(asked).toEqual([30]);
    });

    // A legacy two-code set (no structured-append label, each half a code of its own) on two pages, in either order.
    const text = new TextEncoder().encode('{"form":"LC-01","version":"1.0","saved":"x","complete":true,"data":{"a":"' + "z".repeat(60) + '"}}');
    const half1 = plain(text.slice(0, 40)), half2 = plain(text.slice(40));
    it("unlabelled halves on pages 4 and 5 of 5 join (the other half is looked for on the page before)", async () => {
      for (const [a, b] of [[half1, half2], [half2, half1]]) {
        const { asked, result } = await reading(5, { 5: [a], 4: [b] });
        expect(asked).toEqual([5, 4]);
        expect(result!.payload.form).toBe("LC-01");
        expect(result!.codes).toBe(2);
      }
    });
    it("a lone unlabelled half with no partner refuses after the whole document is read", async () => {
      const seen: number[] = [];
      await expect(readPages(5, true, async n => (seen.push(n), n === 5 ? [half1] : []))).rejects.toThrow(/only part of an application/);
      expect(seen).toEqual([5, 4, 3, 2, 1]);
    });

    it("a printed-text code whose text is not an application is not taken as a code (the page picture is read instead)", async () => {
      const draw = (t: string) => { // as the form's own drawing: a dark square is a text item "n", 3.5 pt apart
        const m = encode(t, null), items: { str: string; transform: number[] }[] = [];
        m.forEach((row, y) => row.forEach((dark, x) => dark && items.push({ str: "n", transform: [3.5, 0, 0, 3.5, x * 3.5, 800 - y * 3.5] })));
        return items;
      };
      expect(await textPageCodes(draw("just some words, not JSON"))).toBeUndefined();
      const ok = await textPageCodes(draw('{"form":"LC-01","data":{}}'));
      expect(ok).toHaveLength(1);
    }, 30000);

    it("a code drawn as printed text goes through the same rules as a picture code (a foreign code on its page is refused)", async () => {
      const s = SAMPLES.find(x => x.printed)!, bytes = await samplePdf(s);
      const doc = await getDocument({ data: bytes.slice(), isEvalSupported: false }).promise;
      const last = doc.numPages, items = (await (await doc.getPage(last)).getTextContent()).items as { str: string; transform: number[] }[];
      const fromText = (await textPageCodes(items))!;
      expect(fromText).toHaveLength(1);
      expect(fromText[0].index).toBe(-1);
      const ok = await readPages(last, true, async n => (n === last ? fromText : []));
      expect(ok!.payload.form).toBe("LC-01");
      expect(ok!.page).toBe(last);
      const foreign = (await scan(app(2, "foreign-on-page")))[0];
      await expect(readPages(last, true, async n => (n === last ? [...fromText, foreign] : []))).rejects.toThrow(/Some QR codes are labelled/);
    }, 60000);
  });

  describe("rendering limits, odd page counts, repeats, and the pdf.js glue", () => {
    it("the render scale: 2 for an A4 page, scaled down so a huge page stays under the pixel cap, none past 14,400 units", () => {
      expect(renderScale(595, 842)).toBe(2);
      for (const [w, h] of [[14400, 14400], [14400, 5000], [10000, 10000]]) {
        const k = renderScale(w, h)!;
        expect(k).toBeLessThan(2);
        expect(w * h * k * k).toBeLessThanOrEqual(MAX_RENDER_PIXELS * 1.0000001);
        expect(Math.ceil(w * k) * Math.ceil(h * k)).toBeLessThanOrEqual(MAX_RENDER_PIXELS * 1.01); // the canvas that is made
      }
      expect(renderScale(MAX_PAGE_SIDE, 100)).toBe(2);
      expect(renderScale(MAX_PAGE_SIDE + 1, 100)).toBeUndefined();
      expect(renderScale(100, MAX_PAGE_SIDE + 1)).toBeUndefined();
      for (const bad of [0, -1, NaN]) expect(renderScale(bad, 100)).toBeUndefined();
    });

    it("a page count that is not a whole number is refused and always terminates", async () => {
      for (const n of [NaN, 2.5, -1, Infinity]) {
        let asked = 0;
        await expect(readPages(n, true, async () => (asked++, [])), String(n)).rejects.toBeInstanceOf(QrRefusal);
        expect(asked).toBe(0);
      }
      expect(nextPage([], NaN)).toBeUndefined();
      expect(await readPages(0, true, async () => [])).toBeUndefined();
    });

    it("30 pages that all repeat the same 16 codes read fast: a code seen before adds nothing", async () => {
      const a = app(16, "repeat"), codes = await scan(a);
      let called = 0;
      const t = Date.now();
      // codes 1-15 on every page and the 16th nowhere: all 30 pages are read looking for it
      await expect(readPages(30, true, async () => (called++, codes.slice(0, 15)))).rejects.toThrow(/Code 16 of 16 not found/);
      expect(called).toBe(30);
      expect(Date.now() - t).toBeLessThan(2500);
    }, 60000);

    // readQr's pdf.js glue with fakes: a document of pages with a viewport, text items and a picture reader.
    const fakePage = (w: number, h: number, items: { str: string; transform: number[] }[] = []) => ({
      getTextContent: async () => ({ items: [...items, { type: "beginMarked" }] }), getViewport: () => ({ width: w, height: h }),
    });
    const fakeDoc = (pages: Record<number, ReturnType<typeof fakePage>>, numPages: number) => ({ numPages, getPage: async (n: number) => pages[n] ?? fakePage(595, 842) });

    it("readDocument: pictures are read at the scale renderScale gives, and the codes join", async () => {
      const a = app(3, "glue"), codes = await scan(a), scales: [number, number][] = [];
      const doc = fakeDoc({ 9: fakePage(595, 842), 8: fakePage(14400, 14400) }, 9);
      const found = await readDocument(doc, true, async (page, scale) => {
        const v = page.getViewport({ scale: 1 });
        scales.push([v.width, scale]);
        return scales.length === 1 ? codes.slice(0, 1) : codes.slice(1);
      });
      expect(found!.payload).toEqual(a.json);
      expect(scales[0]).toEqual([595, 2]);
      expect(scales[1][0]).toBe(14400);
      expect(scales[1][1]).toBeLessThan(0.9);
    }, 30000);

    it("readDocument: a page too large to draw is skipped and counted; with no code anywhere that is said", async () => {
      let drawn = 0;
      const doc = fakeDoc({ 3: fakePage(20000, 100), 2: fakePage(20000, 100), 1: fakePage(595, 842) }, 3);
      await expect(readDocument(doc, true, async () => (drawn++, []))).rejects.toThrow(/2 pages are too large to read .*no QR code was found on the others/);
      expect(drawn).toBe(1); // only page 1 was drawn
      const one = fakeDoc({ 1: fakePage(20000, 100) }, 1);
      await expect(readDocument(one, true, async () => [])).rejects.toThrow(/Page 1 is too large/);
      expect(await readDocument(fakeDoc({}, 2), true, async () => [])).toBeUndefined(); // normal pages, no code: none
    });

    it("readDocument: a failing render or decode is a QrRefusal naming the page, not a bare error", async () => {
      const doc = fakeDoc({}, 4);
      const err = await readDocument(doc, true, async () => { throw new Error("Invalid canvas size"); }).catch(e => e);
      expect(err).toBeInstanceOf(QrRefusal);
      expect(err.kind).toBe("render");
      expect(err.message).toBe("Page 4 could not be read: Invalid canvas size");
      const bad = { numPages: 2, getPage: async () => { throw new Error("broken page"); } };
      await expect(readDocument(bad, true, async () => [])).rejects.toThrow("Page 2 could not be read: broken page");
    });

    it("readDocument: pages skipped as too large are mentioned in a missing-code refusal and reported with a complete application", async () => {
      const a = app(3, "skip"), codes = await scan(a);
      const doc = fakeDoc({ 3: fakePage(20000, 100) }, 3); // page 3 too large; pages 2 and 1 are normal
      const partial = await readDocument(doc, true, async () => codes.slice(0, 1)).catch(e => e); // codes 2 and 3 are nowhere
      expect(partial).toBeInstanceOf(QrRefusal);
      expect(partial.message).toMatch(/not found/);
      expect(partial.message.endsWith(" 1 page(s) were too large to read.")).toBe(true);
      const whole = await readDocument(doc, true, async () => codes);
      expect(whole!.payload).toEqual(a.json);
      expect(whole!.skipped).toBe(1);
      const none = fakeDoc({}, 2); // nothing skipped: no mention, no count
      expect((await readDocument(none, true, async () => codes))!.skipped).toBe(0);
      expect((await readDocument(none, true, async () => codes.slice(0, 1)).catch(e => e)).message).not.toMatch(/too large/);
    }, 30000);

    it("readQr: a file pdf.js can't open, or a document that won't close, is a 'render' refusal, never a bare error", async () => {
      const junk = new Uint8Array([1, 2, 3]);
      const open = (doc: unknown) => async () => doc as never;
      const bad = await readQr(junk, true, async () => { throw new Error("Invalid PDF structure."); }).catch(e => e);
      expect(bad).toBeInstanceOf(QrRefusal);
      expect(bad.kind).toBe("render");
      expect(bad.message).toBe("The PDF could not be opened: Invalid PDF structure.");
      const stuck = await readQr(junk, true, open({ ...fakeDoc({}, 0), destroy: async () => { throw new Error("worker gone"); } })).catch(e => e);
      expect(stuck).toBeInstanceOf(QrRefusal);
      expect(stuck.kind).toBe("render");
      expect(stuck.message).toBe("The PDF could not be closed: worker gone");
      // a page error is reported as it was, even when closing fails too
      const both = await readQr(junk, true, open({ numPages: 1, getPage: async () => { throw new Error("broken page"); }, destroy: async () => { throw new Error("worker gone"); } })).catch(e => e);
      expect(both.message).toBe("Page 1 could not be read: broken page");
      let closed = 0;
      await readQr(junk, true, open({ ...fakeDoc({}, 0), destroy: async () => { closed++; } })); // normal: closed once
      expect(closed).toBe(1);
    });

    it("readDocument: a printed-text code is used before any picture is drawn", async () => {
      const s = SAMPLES.find(x => x.printed)!, bytes = await samplePdf(s);
      const pdf = await getDocument({ data: bytes.slice(), isEvalSupported: false }).promise;
      let drawn = 0;
      const found = await readDocument(pdf, true, async () => (drawn++, []));
      expect(found!.payload.form).toBe("LC-01");
      expect(drawn).toBe(0);
    }, 60000);

    it("the page-count and render refusals have their own kind (the workbench words them differently)", async () => {
      expect((await readPages(31, true, async () => []).catch(e => e)).kind).toBe("pages");
      expect((await readPages(10, true, async () => []).then(() => ({ kind: "none" }))).kind).toBe("none");
      const err = await readPages(2, true, async () => (await scan(app(2, "k"))).slice(0, 1)).catch(e => e);
      expect(err.kind).toBe("codes");
    }, 30000);
  });
});

// The refusal and notice messages carry pdf.js error text from an untrusted file: they must be shown as text nodes.
describe("the workbench shows reader messages as text", () => {
  const html = /innerHTML|outerHTML|insertAdjacentHTML|document\.write|createContextualFragment/;
  it("src/ops.ts and src/dom.ts never build HTML from strings", () => {
    for (const f of ["../src/ops.ts", "../src/dom.ts"]) {
      const code = readFileSync(new URL(f, import.meta.url), "utf8");
      expect(code.length).toBeGreaterThan(300); // something was read
      expect(code).not.toMatch(html);
    }
  });
  it("the guard bites: it flags an innerHTML assignment", () => {
    expect('el.innerHTML = `<b>${e.message}</b>`').toMatch(html);
  });
});
