import { describe, expect, it } from "vitest";
import {
  createMask,
  featherMask,
  fillPolygon,
  fillRect,
  growMask,
  invertMask,
  isMaskEmpty,
  maskBBox,
  maskCoverage,
  maskToGrayRGBA,
  maskToOverlay,
  resizeMask,
  stampBrush,
  strokeBrush,
} from "./mask";

const at = (m: { width: number; data: Uint8ClampedArray }, x: number, y: number) => m.data[y * m.width + x]!;

describe("mask tools", () => {
  it("rectangle and bbox", () => {
    const m = createMask(20, 10);
    expect(isMaskEmpty(m)).toBe(true);
    fillRect(m, 2, 3, 5, 4);
    expect(maskBBox(m)).toEqual({ x: 2, y: 3, width: 5, height: 4 });
    expect(maskCoverage(m)).toBeCloseTo(20 / 200);
    fillRect(m, 0, 0, 20, 10, "erase");
    expect(isMaskEmpty(m)).toBe(true);
  });

  it("lasso fills the polygon inside only", () => {
    const m = createMask(40, 40);
    fillPolygon(m, [
      { x: 10, y: 10 },
      { x: 30, y: 10 },
      { x: 30, y: 30 },
      { x: 10, y: 30 },
    ]);
    expect(at(m, 20, 20)).toBe(255);
    expect(at(m, 5, 5)).toBe(0);
    expect(at(m, 35, 20)).toBe(0);
    expect(maskBBox(m)).toEqual({ x: 10, y: 10, width: 20, height: 20 });
  });

  it("brush: hard centre, soft edge, eraser removes", () => {
    const m = createMask(50, 50);
    stampBrush(m, 25, 25, 10, 0.5, "paint");
    expect(at(m, 25, 25)).toBe(255);
    expect(at(m, 33, 25)).toBeGreaterThan(0);
    expect(at(m, 33, 25)).toBeLessThan(255);
    expect(at(m, 40, 25)).toBe(0);
    stampBrush(m, 25, 25, 4, 1, "erase");
    expect(at(m, 25, 25)).toBe(0);
  });

  it("stroke covers the whole segment", () => {
    const m = createMask(100, 20);
    strokeBrush(m, { x: 10, y: 10 }, { x: 90, y: 10 }, 3, 1, "paint");
    for (let x = 10; x <= 90; x += 5) expect(at(m, x, 10)).toBe(255);
  });

  it("invert, grow and shrink", () => {
    const m = createMask(30, 30);
    fillRect(m, 10, 10, 10, 10);
    expect(maskCoverage(invertMask(m))).toBeCloseTo(1 - 100 / 900);
    expect(maskBBox(growMask(m, 3))).toEqual({ x: 7, y: 7, width: 16, height: 16 });
    expect(maskBBox(growMask(m, -3))).toEqual({ x: 13, y: 13, width: 4, height: 4 });
    expect(growMask(m, 0).data).toEqual(m.data);
  });

  it("feather softens the edge but keeps the centre and far area", () => {
    const m = createMask(60, 60);
    fillRect(m, 20, 20, 20, 20);
    const f = featherMask(m, 6);
    expect(at(f, 30, 30)).toBeGreaterThan(245);
    expect(at(f, 2, 2)).toBe(0);
    expect(at(f, 20, 30)).toBeGreaterThan(60);
    expect(at(f, 20, 30)).toBeLessThan(200);
  });

  it("resize keeps the selected region in place", () => {
    const m = createMask(10, 10);
    fillRect(m, 5, 0, 5, 10);
    const big = resizeMask(m, 100, 100);
    expect(at(big, 25, 50)).toBe(0);
    expect(at(big, 75, 50)).toBe(255);
    expect(resizeMask(m, 10, 10).data).toEqual(m.data);
  });

  it("overlay and gray export", () => {
    const m = createMask(2, 1);
    m.data[1] = 200;
    expect([...maskToOverlay(m, [255, 0, 0], 0.5)]).toEqual([255, 0, 0, 0, 255, 0, 0, 100]);
    expect([...maskToGrayRGBA(m)]).toEqual([0, 0, 0, 255, 200, 200, 200, 255]);
  });
});
