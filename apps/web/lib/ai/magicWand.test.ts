import { describe, expect, it } from "vitest";
import { createMask } from "./mask";
import { colorSelect, combineMasks, toLab, type PixelBuffer } from "./magicWand";

/** 10x4 image: left half red, right half blue, with a red pixel island at (9, 0). */
function image(): PixelBuffer {
  const width = 10;
  const height = 4;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const red = x < 5 || (x === 9 && y === 0);
      data.set(red ? [220, 20, 20, 255] : [20, 20, 220, 255], i);
    }
  }
  return { width, height, data };
}

describe("colorSelect", () => {
  it("selects the connected region only (magic wand)", () => {
    const m = colorSelect(image(), 1, 1, { tolerance: 10, contiguous: true, softness: 0 });
    expect(m.data[1 * 10 + 1]).toBe(255);
    expect(m.data[1 * 10 + 4]).toBe(255);
    expect(m.data[1 * 10 + 6]).toBe(0);
    expect(m.data[9]).toBe(0); // the island is not connected
  });

  it("selects every similar pixel in color-range mode", () => {
    const m = colorSelect(image(), 1, 1, { tolerance: 10, contiguous: false, softness: 0 });
    expect(m.data[9]).toBe(255);
    expect(m.data[1 * 10 + 6]).toBe(0);
  });

  it("a high tolerance selects both colors", () => {
    const m = colorSelect(image(), 1, 1, { tolerance: 200, contiguous: true });
    expect(Array.from(m.data).every((v) => v === 255)).toBe(true);
  });

  it("clamps the click point and reuses a cached Lab buffer", () => {
    const img = image();
    const lab = toLab(img);
    expect(lab.length).toBe(10 * 4 * 3);
    const m = colorSelect(img, -5, 99, { tolerance: 10, contiguous: true }, lab);
    expect(m.data[3 * 10]).toBe(255);
  });

  it("gives soft values just above the tolerance", () => {
    const px: PixelBuffer = { width: 2, height: 1, data: new Uint8ClampedArray([100, 100, 100, 255, 110, 100, 100, 255]) };
    const dist = (() => {
      const lab = toLab(px);
      return Math.hypot(lab[3]! - lab[0]!, lab[4]! - lab[1]!, lab[5]! - lab[2]!);
    })();
    const m = colorSelect(px, 0, 0, { tolerance: dist - 1, contiguous: true, softness: 4 });
    expect(m.data[1]).toBeGreaterThan(0);
    expect(m.data[1]).toBeLessThan(255);
  });
});

describe("combineMasks", () => {
  it("adds, subtracts and replaces", () => {
    const a = createMask(2, 1);
    a.data.set([255, 0]);
    const b = createMask(2, 1);
    b.data.set([100, 200]);
    expect(Array.from(combineMasks(a, b, "add").data)).toEqual([255, 200]);
    expect(Array.from(combineMasks(a, b, "subtract").data)).toEqual([155, 0]);
    expect(combineMasks(a, b, "replace")).toBe(b);
  });
});
