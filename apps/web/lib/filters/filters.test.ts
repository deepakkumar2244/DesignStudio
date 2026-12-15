import { describe, expect, it } from "vitest";
import { basicValue, presetOf, setBasic, setPreset } from "./adjustments";
import {
  FILTER_PRESETS,
  LUT_SIZE,
  NEUTRAL_PARAMS,
  adjustColor,
  buildLut,
  filterColor,
  filterPixels,
  hasEffect,
  luma,
  toFilterParams,
  type RGB,
} from "./colorMath";

const SAMPLES: RGB[] = [
  [0, 0, 0],
  [1, 1, 1],
  [0.5, 0.5, 0.5],
  [0.9, 0.2, 0.1],
  [0.1, 0.6, 0.9],
  [0.3, 0.8, 0.4],
];

describe("colour math", () => {
  it("neutral parameters change nothing", () => {
    for (const c of SAMPLES) {
      const out = filterColor(c, NEUTRAL_PARAMS);
      out.forEach((v, i) => expect(v).toBeCloseTo(c[i] ?? 0, 6));
    }
    expect(hasEffect(NEUTRAL_PARAMS)).toBe(false);
  });

  it("brightness and exposure brighten, negative values darken", () => {
    const grey: RGB = [0.5, 0.5, 0.5];
    expect(adjustColor(grey, { ...NEUTRAL_PARAMS, brightness: 0.5 })[0]).toBeGreaterThan(0.5);
    expect(adjustColor(grey, { ...NEUTRAL_PARAMS, brightness: -0.5 })[0]).toBeLessThan(0.5);
    expect(adjustColor(grey, { ...NEUTRAL_PARAMS, exposure: 0.5 })[0]).toBeCloseTo(1, 6);
  });

  it("contrast spreads values around mid-grey", () => {
    const [low] = adjustColor([0.3, 0.3, 0.3], { ...NEUTRAL_PARAMS, contrast: 0.5 });
    const [high] = adjustColor([0.7, 0.7, 0.7], { ...NEUTRAL_PARAMS, contrast: 0.5 });
    expect(low).toBeCloseTo(0.2);
    expect(high).toBeCloseTo(0.8);
    expect(adjustColor([0.9, 0.9, 0.9], { ...NEUTRAL_PARAMS, contrast: -1 })[0]).toBeCloseTo(0.5);
  });

  it("saturation −100 gives greyscale", () => {
    const [r, g, b] = adjustColor([0.9, 0.2, 0.1], { ...NEUTRAL_PARAMS, saturation: -1 });
    expect(r).toBeCloseTo(g);
    expect(g).toBeCloseTo(b);
    expect(r).toBeCloseTo(luma(0.9, 0.2, 0.1));
  });

  it("temperature warms (more red, less blue)", () => {
    const [r, , b] = adjustColor([0.5, 0.5, 0.5], { ...NEUTRAL_PARAMS, temperature: 1 });
    expect(r).toBeGreaterThan(0.5);
    expect(b).toBeLessThan(0.5);
  });

  it("has 10 original presets that stay in range and differ from the original", () => {
    expect(FILTER_PRESETS).toHaveLength(10);
    expect(new Set(FILTER_PRESETS.map((p) => p.id)).size).toBe(10);
    for (const preset of FILTER_PRESETS) {
      let changed = false;
      for (const c of SAMPLES) {
        const out = preset.transform(c);
        for (const v of out) {
          expect(v).toBeGreaterThanOrEqual(0);
          expect(v).toBeLessThanOrEqual(1);
        }
        if (out.some((v, i) => Math.abs(v - (c[i] ?? 0)) > 0.01)) changed = true;
      }
      expect(changed, preset.id).toBe(true);
    }
  });

  it("preset intensity 0 is the original, 1 is the full look", () => {
    const c: RGB = [0.9, 0.2, 0.1];
    const zero = filterColor(c, { ...NEUTRAL_PARAMS, presetId: "mono", intensity: 0 });
    zero.forEach((v, i) => expect(v).toBeCloseTo(c[i] ?? 0));
    const [r, g, b] = filterColor(c, { ...NEUTRAL_PARAMS, presetId: "mono", intensity: 1 });
    expect(r).toBeCloseTo(g);
    expect(g).toBeCloseTo(b);
  });

  it("bakes presets into a 3D LUT strip", () => {
    const mono = FILTER_PRESETS.find((p) => p.id === "mono");
    if (!mono) throw new Error("missing preset");
    const lut = buildLut(mono);
    expect(lut.length).toBe(LUT_SIZE ** 3 * 4);
    // Pure red (r = max, g = 0, b = 0) is pixel (b·size + r, g) = (size - 1, 0).
    const i = (LUT_SIZE - 1) * 4;
    expect(lut[i]).toBe(lut[i + 1]);
    expect(lut[i + 3]).toBe(255);
  });

  it("filters RGBA pixels on the CPU and keeps alpha", () => {
    const pixels = new Uint8ClampedArray([255, 0, 0, 128, 0, 0, 255, 255]);
    filterPixels(pixels, { ...NEUTRAL_PARAMS, saturation: -1 });
    expect(pixels[0]).toBe(pixels[1]);
    expect(pixels[3]).toBe(128);
    expect(pixels[7]).toBe(255);
  });
});

describe("adjustment stack", () => {
  it("sets, replaces and removes basic adjustments", () => {
    let a = setBasic([], "brightness", 0.2);
    a = setBasic(a, "contrast", -0.3);
    a = setBasic(a, "brightness", 0.5);
    expect(a).toEqual([
      { op: "contrast", value: -0.3 },
      { op: "brightness", value: 0.5 },
    ]);
    expect(basicValue(a, "brightness")).toBe(0.5);
    a = setBasic(a, "brightness", 0);
    expect(a).toEqual([{ op: "contrast", value: -0.3 }]);
    expect(setBasic([], "exposure", 3)).toEqual([{ op: "exposure", value: 1 }]);
  });

  it("keeps a single preset", () => {
    let a = setPreset([], "mango", 0.8);
    a = setPreset(a, "vivid");
    expect(presetOf(a)).toEqual({ presetId: "vivid", intensity: 1 });
    expect(setPreset(a, null)).toEqual([]);
    expect(toFilterParams(setPreset(setBasic([], "contrast", 0.4), "chai", 0.5))).toMatchObject({
      contrast: 0.4,
      presetId: "chai",
      intensity: 0.5,
    });
  });
});
