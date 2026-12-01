// The alignment guides (src/canvas/guides.ts): which edges line up, and where a dragged edge snaps.
import { describe, expect, it } from "vitest";
import { alignedWith, pickEdge, snap, targets } from "../src/canvas/guides";
import { PAD } from "../src/canvas/layout";

describe("alignment guides", () => {
  const boxes = [{ page: 0, x: 100, y: 500, w: 80, h: 20 }];
  const sections = [{ page: 0, x: 42, y: 400, w: 200, h: 200 }];
  const { xs, ys } = targets(boxes, sections);
  it("collects other boxes' edges and the section's edges and centre", () => {
    expect(xs).toEqual(expect.arrayContaining([100, 140, 180, 42, 42 + PAD, 142, 236 - 0, 242]));
    expect(ys).toEqual(expect.arrayContaining([500, 520, 400, 600]));
  });
  it("says an edge lines up only when it is within a hair", () => {
    expect(alignedWith(142.3, xs)).toBe(142);
    expect(alignedWith(143.5, xs)).toBeUndefined(); // negative: close but not aligned
  });
  it("snaps within the tolerance and leaves other values alone", () => {
    expect(snap(103, xs)).toBe(100);
    expect(snap(120, xs)).toBe(120);
  });
  it("prefers a candidate edge that lines up over a slightly nearer one that does not", () => {
    expect(pickEdge([100, 109, 150], 106, [109])).toBe(1);   // 109 lines up
    expect(pickEdge([100, 109, 150], 106, [])).toBe(1);      // nearest anyway
    expect(pickEdge([100, 110, 150], 104, [100])).toBe(0);   // 100 lines up and is within reach of 104
    expect(pickEdge([100, 110, 150], 104, [])).toBe(0);
    expect(pickEdge([100, 108, 150], 105, [100])).toBe(0);   // aligned 100 beats nearer 108 (guide bites)
    expect(pickEdge([100, 108, 150], 105, [])).toBe(1);      // without the guide, 108 is nearest
  });
});
