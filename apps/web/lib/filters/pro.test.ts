import { describe, expect, it } from "vitest";
import { adjustmentSchema, type Adjustment } from "@/lib/schema/project";
import { findOp, removeOps, setOp } from "./adjustments";
import { autoEnhance, histogram, percentile, withAutoEnhance } from "./analysis";
import {
  LUT_SIZE,
  NEUTRAL_PARAMS,
  adjustColor,
  buildToneLut,
  filterColor,
  filterPixels,
  hasEffect,
  hasSpatial,
  needsToneLut,
  sampleLut,
  toFilterParams,
  type FilterParams,
  type RGB,
} from "./colorMath";
import { parseCube, sampleCube } from "./cube";
import {
  applyHsl,
  curveFunction,
  duotone,
  hslWeights,
  hslToRgb,
  isIdentityCurve,
  levelsValue,
  neutralHslRanges,
  rgbToHsl,
  splitTone,
  toneRegions,
  vibrance,
} from "./tone";

const close = (a: readonly number[], b: readonly number[], digits = 3) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i] ?? 0, digits));

describe("curves", () => {
  it("identity curve changes nothing", () => {
    const f = curveFunction([
      [0, 0],
      [1, 1],
    ]);
    for (const x of [0, 0.1, 0.5, 0.77, 1]) expect(f(x)).toBeCloseTo(x, 6);
    expect(isIdentityCurve([[0, 0], [0.5, 0.5], [1, 1]])).toBe(true);
    expect(isIdentityCurve([[0, 0], [0.5, 0.6], [1, 1]])).toBe(false);
  });

  it("passes through every control point and never overshoots", () => {
    const pts: [number, number][] = [
      [0, 0],
      [0.25, 0.1],
      [0.5, 0.6],
      [0.75, 0.62],
      [1, 1],
    ];
    const f = curveFunction(pts);
    for (const [x, y] of pts) expect(f(x)).toBeCloseTo(y, 6);
    // Monotone data gives a monotone curve.
    let prev = -1;
    for (let x = 0; x <= 1; x += 0.01) {
      const y = f(x);
      expect(y).toBeGreaterThanOrEqual(prev - 1e-9);
      prev = y;
    }
  });

  it("is flat outside the first and last point and handles unsorted input", () => {
    const f = curveFunction([
      [0.8, 0.9],
      [0.2, 0.3],
    ]);
    expect(f(0)).toBeCloseTo(0.3);
    expect(f(1)).toBeCloseTo(0.9);
    expect(f(0.5)).toBeGreaterThan(0.3);
  });
});

describe("tone tools", () => {
  it("levels maps black/white points, gamma and output range", () => {
    const l = { inBlack: 0.2, inWhite: 0.8, gamma: 1, outBlack: 0, outWhite: 1 };
    expect(levelsValue(0.2, l)).toBeCloseTo(0);
    expect(levelsValue(0.8, l)).toBeCloseTo(1);
    expect(levelsValue(0.5, l)).toBeCloseTo(0.5);
    expect(levelsValue(0.5, { ...l, gamma: 2 })).toBeGreaterThan(0.5);
    expect(levelsValue(1, { ...l, outWhite: 0.9 })).toBeCloseTo(0.9);
  });

  it("shadows lift dark tones more than bright ones; highlights the reverse", () => {
    const dark: RGB = [0.25, 0.25, 0.25];
    const bright: RGB = [0.8, 0.8, 0.8];
    const s = { highlights: 0, shadows: 1, whites: 0, blacks: 0 };
    expect(toneRegions(dark, s)[0] - 0.25).toBeGreaterThan(toneRegions(bright, s)[0] - 0.8);
    const h = { highlights: -1, shadows: 0, whites: 0, blacks: 0 };
    expect(0.8 - toneRegions(bright, h)[0]).toBeGreaterThan(0.25 - toneRegions(dark, h)[0]);
    expect(toneRegions([0, 0, 0], { highlights: 0, shadows: 0, whites: 0, blacks: 1 })[0]).toBeGreaterThan(0.2);
  });

  it("vibrance boosts dull colours more than saturated ones", () => {
    const dull: RGB = [0.5, 0.45, 0.4];
    const vivid: RGB = [0.9, 0.1, 0.1];
    const gain = (c: RGB) => {
      const o = vibrance(c, 1);
      return Math.max(...o) - Math.min(...o) - (Math.max(...c) - Math.min(...c));
    };
    expect(gain(dull) / 0.1).toBeGreaterThan(gain(vivid) / 0.8);
  });

  it("converts RGB ↔ HSL", () => {
    for (const c of [
      [0.9, 0.2, 0.1],
      [0.1, 0.6, 0.9],
      [0.3, 0.8, 0.4],
      [0.5, 0.5, 0.5],
    ] as RGB[]) {
      close(hslToRgb(rgbToHsl(c)), c, 5);
    }
    expect(rgbToHsl([0, 0, 1])[0]).toBeCloseTo(240);
  });

  it("HSL range weights blend the two nearest colours and sum to 1", () => {
    expect(hslWeights(0).red).toBeCloseTo(1);
    expect(hslWeights(15).red).toBeCloseTo(0.5);
    expect(hslWeights(15).orange).toBeCloseTo(0.5);
    expect(hslWeights(330).magenta).toBeCloseTo(0.5);
    expect(hslWeights(330).red).toBeCloseTo(0.5);
    for (const h of [0, 47, 133, 211, 359]) {
      expect(Object.values(hslWeights(h)).reduce((a, b) => a + b, 0)).toBeCloseTo(1);
    }
  });

  it("HSL changes only the targeted colours and leaves greys alone", () => {
    const ranges = neutralHslRanges();
    ranges.blue = { hue: 0, saturation: -1, lightness: 0 };
    const blue = applyHsl([0.1, 0.2, 0.9], ranges);
    // This blue is 88% "blue" and 12% "aqua", so it keeps a little colour.
    expect(Math.max(...blue) - Math.min(...blue)).toBeLessThan(0.15);
    close(applyHsl([0.9, 0.1, 0.1], ranges), [0.9, 0.1, 0.1]);
    close(applyHsl([0.4, 0.4, 0.4], ranges), [0.4, 0.4, 0.4]);
  });

  it("split tone tints shadows and highlights separately", () => {
    const t = { shadowHue: 220, shadowSaturation: 1, highlightHue: 40, highlightSaturation: 1, balance: 0 };
    const dark = splitTone([0.15, 0.15, 0.15], t);
    const light = splitTone([0.85, 0.85, 0.85], t);
    expect(dark[2]).toBeGreaterThan(dark[0]); // bluish shadows
    expect(light[0]).toBeGreaterThan(light[2]); // warm highlights
  });

  it("duotone maps black and white to the two colours", () => {
    const d = { shadow: "#000080", highlight: "#ffff00", intensity: 1 };
    close(duotone([0, 0, 0], d), [0, 0, 128 / 255]);
    close(duotone([1, 1, 1], d), [1, 1, 0]);
  });
});

describe("pipeline parameters", () => {
  it("drops settings that change nothing", () => {
    const adjustments: Adjustment[] = [
      { op: "curves", rgb: [[0, 0], [1, 1]], red: [[0, 0], [1, 1]], green: [[0, 0], [1, 1]], blue: [[0, 0], [1, 1]] },
      { op: "levels", inBlack: 0, inWhite: 1, gamma: 1, outBlack: 0, outWhite: 1 },
      { op: "hsl", ranges: neutralHslRanges() },
      { op: "blur", kind: "gaussian", amount: 0, angle: 0, position: 0.5, size: 0.3 },
      { op: "vignette", amount: 0, size: 0.5, feather: 0.5 },
    ];
    const p = toFilterParams(adjustments);
    expect(hasEffect(p)).toBe(false);
  });

  it("puts each op in its stage", () => {
    const p = toFilterParams([
      { op: "tint", value: 0.2 },
      { op: "shadows", value: 0.4 },
      { op: "sharpen", value: 0.5 },
      { op: "art", style: "oil", strength: 1 },
    ]);
    expect(p.tint).toBe(0.2);
    expect(needsToneLut(p)).toBe(true);
    expect(hasSpatial(p)).toBe(true);
    expect(p.art).toEqual({ style: "oil", strength: 1 });
  });

  it("tint shifts green ↔ magenta like the shader", () => {
    const [r, g, b] = adjustColor([0.5, 0.5, 0.5], { ...NEUTRAL_PARAMS, tint: 1 });
    expect(g).toBeCloseTo(0.4);
    expect(r).toBeCloseTo(0.55);
    expect(b).toBeCloseTo(0.55);
  });

  it("the baked tone LUT matches the exact maths", () => {
    const p: FilterParams = toFilterParams([
      { op: "levels", inBlack: 0.05, inWhite: 0.95, gamma: 1.2, outBlack: 0, outWhite: 1 },
      { op: "curves", rgb: [[0, 0], [0.5, 0.6], [1, 1]], red: [[0, 0], [1, 1]], green: [[0, 0], [1, 1]], blue: [[0, 0], [1, 0.9]] },
      { op: "vibrance", value: 0.4 },
      { op: "preset", presetId: "golden-hour", intensity: 0.7 },
    ]);
    const lut = buildToneLut(p);
    expect(lut.length).toBe(LUT_SIZE ** 3 * 4);
    for (const c of [
      [0.1, 0.2, 0.3],
      [0.9, 0.2, 0.1],
      [0.5, 0.5, 0.5],
      [0.33, 0.71, 0.48],
    ] as RGB[]) {
      const exact = filterColor(c, p);
      const looked = sampleLut(lut, LUT_SIZE, c);
      looked.forEach((v, i) => expect(Math.abs(v - (exact[i] ?? 0))).toBeLessThan(0.02));
    }
  });

  it("filterPixels runs shader and tone stages and keeps alpha", () => {
    const pixels = new Uint8ClampedArray([200, 100, 50, 77]);
    filterPixels(pixels, toFilterParams([{ op: "duotone", shadow: "#000000", highlight: "#ffffff", intensity: 1 }]));
    expect(pixels[0]).toBe(pixels[1]);
    expect(pixels[1]).toBe(pixels[2]);
    expect(pixels[3]).toBe(77);
  });

  it("validates new adjustment ops in the project schema", () => {
    expect(adjustmentSchema.safeParse({ op: "art", style: "oil", strength: 0.5 }).success).toBe(true);
    expect(adjustmentSchema.safeParse({ op: "art", style: "neural", strength: 0.5 }).success).toBe(false);
    expect(adjustmentSchema.safeParse({ op: "duotone", shadow: "#000", highlight: "#ffffff", intensity: 1 }).success).toBe(false);
    expect(adjustmentSchema.safeParse({ op: "levels", inBlack: 0, inWhite: 1, gamma: 0, outBlack: 0, outWhite: 1 }).success).toBe(false);
    expect(adjustmentSchema.safeParse({ op: "curves", rgb: [[0, 0]], red: [], green: [], blue: [] }).success).toBe(false);
  });
});

describe("adjustment stack helpers", () => {
  it("finds, replaces and removes structured ops", () => {
    let a: Adjustment[] = [{ op: "contrast", value: 0.2 }];
    a = setOp(a, "vignette", { op: "vignette", amount: -0.5, size: 0.5, feather: 0.5 });
    a = setOp(a, "vignette", { op: "vignette", amount: -0.8, size: 0.5, feather: 0.5 });
    expect(a).toHaveLength(2);
    expect(findOp(a, "vignette")?.amount).toBe(-0.8);
    expect(findOp(a, "grain")).toBeNull();
    expect(removeOps(a, ["vignette", "contrast"])).toEqual([]);
    expect(setOp(a, "vignette", null)).toEqual([{ op: "contrast", value: 0.2 }]);
  });
});

describe(".cube LUTs", () => {
  const identity2 = [
    'TITLE "Identity"',
    "# comment",
    "LUT_3D_SIZE 2",
    "0 0 0",
    "1 0 0",
    "0 1 0",
    "1 1 0",
    "0 0 1",
    "1 0 1",
    "0 1 1",
    "1 1 1",
  ].join("\n");

  it("parses a LUT and samples it with trilinear interpolation", () => {
    const lut = parseCube(identity2);
    expect(lut.title).toBe("Identity");
    expect(lut.size).toBe(2);
    close(sampleCube(lut, [0.3, 0.6, 0.9]), [0.3, 0.6, 0.9], 5);
  });

  it("supports inverted LUTs and custom domains", () => {
    const invert = parseCube(identity2.replace(/^([01]) ([01]) ([01])$/gm, (_, r: string, g: string, b: string) => `${1 - Number(r)} ${1 - Number(g)} ${1 - Number(b)}`));
    close(sampleCube(invert, [0.2, 0.5, 1]), [0.8, 0.5, 0]);
    const wide = parseCube(`DOMAIN_MIN 0 0 0\nDOMAIN_MAX 2 2 2\n${identity2}`);
    close(sampleCube(wide, [1, 1, 1]), [0.5, 0.5, 0.5]);
  });

  it("rejects broken files with a clear message", () => {
    expect(() => parseCube("0 0 0")).toThrow(/LUT_3D_SIZE/);
    expect(() => parseCube("LUT_1D_SIZE 16")).toThrow(/1D/);
    expect(() => parseCube("LUT_3D_SIZE 2\n0 0 0")).toThrow(/Expected 8/);
    expect(() => parseCube("LUT_3D_SIZE 2\n0 0 x")).toThrow(/three numbers/);
  });

  it("a LUT adjustment is applied in the tone stage", () => {
    const cube = parseCube(identity2.replace(/^([01]) ([01]) ([01])$/gm, (_, r: string, g: string, b: string) => `${1 - Number(r)} ${1 - Number(g)} ${1 - Number(b)}`));
    const p = toFilterParams([{ op: "lut", assetId: "lut-1", name: "Invert", intensity: 1 }]);
    close(filterColor([0.2, 0.4, 0.6], p, cube), [0.8, 0.6, 0.4]);
    // Without the file (e.g. not loaded yet), the LUT step is skipped.
    close(filterColor([0.2, 0.4, 0.6], p, null), [0.2, 0.4, 0.6]);
  });
});

describe("analysis and auto enhance", () => {
  function image(fn: (i: number) => [number, number, number]): Uint8ClampedArray {
    const px = new Uint8ClampedArray(64 * 64 * 4);
    for (let i = 0; i < 64 * 64; i++) {
      const [r, g, b] = fn(i);
      px.set([r, g, b, 255], i * 4);
    }
    return px;
  }

  it("builds histograms and percentiles, skipping transparent pixels", () => {
    const px = new Uint8ClampedArray([0, 0, 0, 255, 255, 255, 255, 255, 128, 128, 128, 0]);
    const h = histogram(px);
    expect(h.total).toBe(2);
    expect(h.luma[0]).toBe(1);
    expect(h.luma[255]).toBe(1);
    expect(percentile(h.luma, h.total, 0.5)).toBe(0);
    expect(percentile(h.luma, h.total, 1)).toBe(255);
  });

  it("stretches a flat, dark image and fixes a blue cast", () => {
    // Low-contrast, dark, blue-tinted gradient.
    const px = image((i) => {
      const v = 40 + (i % 64);
      return [v, v + 5, v + 40];
    });
    const result = autoEnhance(px);
    expect(result.levels).not.toBeNull();
    expect(result.levels?.inBlack).toBeGreaterThan(0.1);
    expect(result.levels?.inWhite).toBeLessThan(0.8 + 1e-9);
    expect(result.basic.temperature).toBeGreaterThan(0); // warm up a blue image
    const next = withAutoEnhance([{ op: "temperature", value: -0.5 }, { op: "contrast", value: 0.1 }], result);
    expect(next.filter((a) => a.op === "temperature")).toHaveLength(1);
    expect(next.some((a) => a.op === "contrast")).toBe(true);
    for (const a of next) expect(adjustmentSchema.safeParse(a).success).toBe(true);
  });

  it("leaves a well-exposed neutral image mostly alone", () => {
    const px = image((i) => {
      const v = Math.round(((i % 64) / 63) * 255);
      return [v, v, v];
    });
    const result = autoEnhance(px);
    expect(result.levels).toBeNull();
    expect(result.basic.temperature).toBeUndefined();
    expect(result.basic.tint).toBeUndefined();
  });
});
