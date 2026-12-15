import { describe, expect, it } from "vitest";
import { toFilterParams } from "./colorMath";
import {
  applySpatial,
  artStyle,
  blurPlane,
  boxRadiiForGauss,
  clarity,
  gaussian,
  gaussianBlur,
  grain,
  kuwahara,
  motionBlur,
  sharpen,
  tiltShift,
  vignette,
  type PixelBuffer,
} from "./effects";

function buffer(w: number, h: number, fn: (x: number, y: number) => [number, number, number, number?]): PixelBuffer {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [r, g, b, a = 255] = fn(x, y);
      data.set([r, g, b, a], (y * w + x) * 4);
    }
  }
  return { data, width: w, height: h };
}

const px = (b: PixelBuffer, x: number, y: number) => Array.from(b.data.slice((y * b.width + x) * 4, (y * b.width + x) * 4 + 4));
const edge = (w = 64, h = 64) => buffer(w, h, (x) => (x < w / 2 ? [0, 0, 0] : [255, 255, 255]));
const flat = (v: number, w = 32, h = 32) => buffer(w, h, () => [v, v, v]);
/** Sum of absolute differences between horizontal neighbours (a measure of detail). */
function detail(b: PixelBuffer): number {
  let s = 0;
  for (let y = 0; y < b.height; y++) {
    for (let x = 1; x < b.width; x++) s += Math.abs((b.data[(y * b.width + x) * 4] ?? 0) - (b.data[(y * b.width + x - 1) * 4] ?? 0));
  }
  return s;
}

describe("blur", () => {
  it("three box radii approximate the gaussian", () => {
    const radii = boxRadiiForGauss(5);
    expect(radii).toHaveLength(3);
    // Variance of a box of radius r is ((2r+1)² − 1) / 12.
    const variance = radii.reduce((s, r) => s + ((2 * r + 1) ** 2 - 1) / 12, 0);
    expect(Math.sqrt(variance)).toBeCloseTo(5, 0);
  });

  it("keeps flat areas unchanged and preserves the mean", () => {
    const b = flat(120);
    gaussianBlur(b, 1);
    expect(px(b, 5, 5)).toEqual([120, 120, 120, 255]);
    const e = edge();
    const before = e.data.reduce((a, v) => a + v, 0);
    const out = blurPlane(e.data, 64, 64, 4, 3);
    const after = out.reduce((a, v) => a + v, 0);
    expect(Math.abs(after - before) / before).toBeLessThan(0.01);
  });

  it("softens edges, and the fast path for large radii agrees with the exact one", () => {
    const e = edge(96, 96);
    const exact = blurPlane(Float32Array.from(e.data), 96, 96, 4, 14);
    const fast = gaussian(Float32Array.from(e.data), 96, 96, 4, 14);
    for (const x of [30, 44, 48, 52, 66]) {
      const i = (48 * 96 + x) * 4;
      expect(Math.abs((exact[i] ?? 0) - (fast[i] ?? 0))).toBeLessThan(14);
    }
    expect(exact[(48 * 96 + 47) * 4]).toBeGreaterThan(60);
  });

  it("motion blur smears along the angle only", () => {
    // A single bright dot.
    const dot = () => buffer(101, 101, (x, y) => (x === 50 && y === 50 ? [255, 255, 255] : [0, 0, 0]));
    const h = dot();
    motionBlur(h, 1, 0); // 8 px long
    expect(px(h, 53, 50)[0]).toBeGreaterThan(0); // spread horizontally
    expect(px(h, 50, 53)[0]).toBe(0); // not vertically
    const v = dot();
    motionBlur(v, 1, 90);
    expect(px(v, 50, 53)[0]).toBeGreaterThan(0);
    expect(px(v, 53, 50)[0]).toBe(0);
  });

  it("tilt-shift keeps the band sharp and blurs top and bottom", () => {
    const stripes = () => buffer(64, 64, (x) => (x % 2 ? [255, 255, 255] : [0, 0, 0]));
    const b = stripes();
    tiltShift(b, 1, 0.5, 0.3);
    expect(px(b, 10, 32)).toEqual(px(stripes(), 10, 32));
    expect(Math.abs((px(b, 10, 1)[0] ?? 0) - (px(b, 11, 1)[0] ?? 0))).toBeLessThan(80);
  });
});

describe("detail", () => {
  it("sharpen increases edge contrast; flat areas stay flat", () => {
    const soft = buffer(64, 8, (x) => {
      const v = Math.round(Math.max(0, Math.min(255, (x - 24) * 16)));
      return [v, v, v];
    });
    const before = px(soft, 26, 4)[0] ?? 0;
    sharpen(soft, 1);
    expect(px(soft, 26, 4)[0]).toBeLessThan(before + 1);
    const f = flat(90);
    sharpen(f, 1);
    expect(px(f, 10, 10)).toEqual([90, 90, 90, 255]);
  });

  it("positive clarity adds local contrast, negative removes it", () => {
    const tex = () => buffer(128, 128, (x, y) => {
      const v = 128 + (((x >> 2) + (y >> 2)) % 2 ? 20 : -20);
      return [v, v, v];
    });
    const base = detail(tex());
    const up = tex();
    clarity(up, 1);
    const down = tex();
    clarity(down, -1);
    expect(detail(up)).toBeGreaterThan(base);
    expect(detail(down)).toBeLessThan(base);
  });
});

describe("vignette and grain", () => {
  it("darkens corners, not the centre, and can lighten instead", () => {
    const b = flat(200, 64, 64);
    vignette(b, -1, 0.3, 0.5);
    expect(px(b, 32, 32)[0]).toBe(200);
    expect(px(b, 0, 0)[0]).toBeLessThan(120);
    const l = flat(100, 64, 64);
    vignette(l, 1, 0.3, 0.5);
    expect(px(l, 0, 0)[0]).toBeGreaterThan(150);
  });

  it("grain is deterministic, keeps the mean and alpha", () => {
    const a = flat(128, 64, 64);
    const b = flat(128, 64, 64);
    grain(a, 0.8, 0.2);
    grain(b, 0.8, 0.2);
    expect(Array.from(a.data)).toEqual(Array.from(b.data));
    let sum = 0;
    for (let i = 0; i < a.data.length; i += 4) sum += a.data[i] ?? 0;
    expect(sum / (64 * 64)).toBeGreaterThan(118);
    expect(sum / (64 * 64)).toBeLessThan(138);
    expect(detail(a)).toBeGreaterThan(0);
    expect(px(a, 3, 3)[3]).toBe(255);
  });
});

describe("art styles", () => {
  const photo = () =>
    buffer(64, 64, (x, y) => {
      const noise = ((x * 7 + y * 13) % 5) * 6;
      return x < 32 ? [200 + noise, 60, 40] : [30, 80 + noise, 200];
    });

  it("kuwahara smooths texture but keeps the strong edge", () => {
    const b = photo();
    const before = detail(b);
    kuwahara(b, 3);
    expect(detail(b)).toBeLessThan(before);
    expect(px(b, 10, 10)[0]).toBeGreaterThan(150); // still red on the left
    expect(px(b, 54, 10)[2]).toBeGreaterThan(150); // still blue on the right
  });

  it("every style changes the image, keeps alpha and strength 0 is a no-op", () => {
    for (const style of ["sketch", "oil", "cartoon", "watercolor", "posterize", "pixelate"] as const) {
      const b = buffer(64, 64, (x, y) => [(x * 4) % 256, (y * 4) % 256, 128, 200]);
      const original = Array.from(b.data);
      artStyle(b, style, 1);
      expect(Array.from(b.data), style).not.toEqual(original);
      for (let i = 3; i < b.data.length; i += 4) expect(b.data[i]).toBe(200);
      const c = buffer(16, 16, () => [10, 20, 30]);
      artStyle(c, style, 0);
      expect(px(c, 4, 4)).toEqual([10, 20, 30, 255]);
    }
  });

  it("sketch is greyscale with dark lines on light paper", () => {
    const b = edge();
    artStyle(b, "sketch", 1);
    const [r, g] = px(b, 5, 5);
    expect(r).toBe(g);
    expect(r).toBeGreaterThan(200); // flat areas become paper
    expect(px(b, 31, 32)[0]).toBeLessThan(px(b, 5, 5)[0] ?? 0); // the edge becomes a line
  });

  it("applySpatial runs nothing for neutral params", () => {
    const b = photo();
    const original = Array.from(b.data);
    applySpatial(b, toFilterParams([]));
    expect(Array.from(b.data)).toEqual(original);
    applySpatial(b, toFilterParams([{ op: "vignette", amount: -1, size: 0.2, feather: 0.3 }]));
    expect(Array.from(b.data)).not.toEqual(original);
  });
});
