import { describe, expect, it } from "vitest";
import { HealStroke, PaintStroke, applyTilePatches, capturePatches, dabWeight, type PixelImage } from "./brush";

function solid(width: number, height: number, rgb: [number, number, number]): PixelImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) data.set([...rgb, 255], i * 4);
  return { width, height, data };
}

const px = (img: PixelImage, x: number, y: number) => Array.from(img.data.subarray((y * img.width + x) * 4, (y * img.width + x) * 4 + 4));
const brush = { radius: 10, hardness: 0.5, strength: 1 };

describe("dabWeight", () => {
  it("is 1 in the hard core and fades to 0 at the radius", () => {
    expect(dabWeight(0, 10, 0.5)).toBe(1);
    expect(dabWeight(5, 10, 0.5)).toBe(1);
    expect(dabWeight(7.5, 10, 0.5)).toBeCloseTo(0.5);
    expect(dabWeight(10, 10, 0.5)).toBe(0);
  });
});

describe("PaintStroke", () => {
  it("dodges and burns only under the brush", () => {
    const img = solid(100, 100, [100, 100, 100]);
    const dodge = new PaintStroke(img, { kind: "dodge" }, brush);
    dodge.dab(30, 30);
    expect(px(img, 30, 30)[0]).toBeGreaterThan(130);
    expect(px(img, 60, 60)[0]).toBe(100);
    const burn = new PaintStroke(img, { kind: "burn" }, brush);
    burn.dab(70, 70);
    expect(px(img, 70, 70)[0]).toBeLessThan(80);
  });

  it("does not build up when the same spot is painted twice in one stroke", () => {
    const img = solid(50, 50, [100, 100, 100]);
    const s = new PaintStroke(img, { kind: "dodge" }, { ...brush, strength: 0.5 });
    s.dab(25, 25);
    const once = px(img, 25, 25)[0];
    s.line(25, 25, 25, 25);
    s.dab(25, 25);
    expect(px(img, 25, 25)[0]).toBe(once);
  });

  it("saturates and desaturates around the grey value", () => {
    const img = solid(40, 40, [180, 100, 100]);
    new PaintStroke(img, { kind: "desaturate" }, brush).dab(20, 20);
    const [r, g, b] = px(img, 20, 20);
    expect(r).toBe(g);
    expect(g).toBe(b);
  });

  it("clones from the offset source", () => {
    const img = solid(100, 40, [0, 0, 0]);
    for (let y = 0; y < 40; y++) for (let x = 60; x < 100; x++) img.data.set([250, 10, 10, 255], (y * 100 + x) * 4);
    new PaintStroke(img, { kind: "clone", dx: 50, dy: 0 }, brush).dab(20, 20);
    expect(px(img, 20, 20)).toEqual([250, 10, 10, 255]);
    expect(px(img, 5, 5)).toEqual([0, 0, 0, 255]);
  });

  it("sharpen pushes pixels away from the blurred image", () => {
    const img = solid(20, 20, [120, 120, 120]);
    const blurred = new Uint8ClampedArray(img.data.length).fill(100);
    new PaintStroke(img, { kind: "sharpen", blurred }, brush).dab(10, 10);
    expect(px(img, 10, 10)[0]).toBeGreaterThan(140);
  });

  it("undo patches restore the pixels and redo captures them", () => {
    const img = solid(150, 150, [90, 90, 90]);
    const before = img.data.slice();
    const s = new PaintStroke(img, { kind: "burn" }, brush);
    s.line(10, 10, 140, 140);
    const after = img.data.slice();
    const redo = capturePatches(img, s.patches());
    applyTilePatches(img, s.patches());
    expect(img.data).toEqual(before);
    applyTilePatches(img, redo);
    expect(img.data).toEqual(after);
  });
});

describe("HealStroke", () => {
  it("removes a spot and blends into a gradient", () => {
    const w = 160;
    const h = 120;
    const img = solid(w, h, [0, 0, 0]);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) img.data.set([80 + x / 2, 120, 160 - y / 2, 255], (y * w + x) * 4);
    for (let y = 55; y < 65; y++) for (let x = 75; x < 85; x++) img.data.set([255, 0, 0, 255], (y * w + x) * 4);
    const s = new HealStroke(img, { radius: 9, hardness: 0.8, strength: 1 });
    s.dab(80, 60);
    expect(px(img, 80, 60)).toEqual([255, 0, 0, 255]); // nothing changes until release
    expect(s.finish()).not.toBeNull();
    const [r, g, b] = px(img, 80, 60);
    expect(Math.abs((r ?? 0) - 120)).toBeLessThan(12);
    expect(Math.abs((g ?? 0) - 120)).toBeLessThan(12);
    expect(Math.abs((b ?? 0) - 130)).toBeLessThan(12);
    expect(px(img, 10, 10)).toEqual([85, 120, 155, 255]);
  });
});

describe("boxBlur", () => {
  it("keeps flat areas and softens an edge", async () => {
    const { boxBlur } = await import("./brush");
    const img = solid(10, 4, [0, 0, 0]);
    for (let y = 0; y < 4; y++) for (let x = 5; x < 10; x++) img.data.set([200, 200, 200, 255], (y * 10 + x) * 4);
    const b = boxBlur(img, 1, 2);
    expect(b[(1 * 10 + 0) * 4]).toBe(0);
    expect(b[(1 * 10 + 9) * 4]).toBe(200);
    const edge = b[(1 * 10 + 5) * 4] ?? 0;
    expect(edge).toBeGreaterThan(60);
    expect(edge).toBeLessThan(200);
    expect(b[3]).toBe(255);
  });
});
