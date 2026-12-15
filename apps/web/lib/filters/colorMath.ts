/**
 * Colour adjustments and original filter presets, as plain math.
 *
 * The filter pipeline has three stages, always in this order:
 *  1. Shader stage: exposure → brightness → contrast → saturation → temperature → tint.
 *     Exact formulas, identical in the WebGL shader (webgl.ts) and here (`adjustColor`).
 *  2. Tone stage: levels → tone regions → curves → vibrance → HSL → split tone → duotone → preset → .cube LUT.
 *     Baked into one 3D LUT (`buildToneLut`), looked up by the GPU or by `sampleLut` on the CPU.
 *  3. Spatial stage: art style → clarity → sharpen → blur → vignette → grain (effects.ts, CPU in the worker).
 * All channels are 0..1.
 */
import type {
  Adjustment,
  ArtAdjustment,
  BasicAdjustmentOp,
  BlurAdjustment,
  CurvesAdjustment,
  DuotoneAdjustment,
  GrainAdjustment,
  HslAdjustment,
  LevelsAdjustment,
  SplitToneAdjustment,
  VignetteAdjustment,
} from "@/lib/schema/project";
import { sampleCube, type CubeLut } from "./cube";
import {
  applyHsl,
  clamp01,
  curveFunction,
  duotone,
  isIdentityCurve,
  isNeutralHsl,
  isNeutralLevels,
  levelsValue,
  luma,
  mix,
  splitTone,
  toneRegions,
  vibrance,
  type RGB,
} from "./tone";

export { luma, type RGB };

type Without<T> = Omit<T, "op">;

export interface FilterParams {
  // Shader stage
  brightness: number;
  contrast: number;
  saturation: number;
  exposure: number;
  temperature: number;
  tint: number;
  // Tone stage
  highlights: number;
  shadows: number;
  whites: number;
  blacks: number;
  vibrance: number;
  levels: Without<LevelsAdjustment> | null;
  curves: Without<CurvesAdjustment> | null;
  hsl: HslAdjustment["ranges"] | null;
  splitTone: Without<SplitToneAdjustment> | null;
  duotone: Without<DuotoneAdjustment> | null;
  presetId: string | null;
  /** 0..1, how strongly the preset is mixed in. */
  intensity: number;
  /** Imported .cube LUT (asset id) and its mix. */
  lut: { assetId: string; intensity: number } | null;
  // Spatial stage
  sharpen: number;
  clarity: number;
  blur: Without<BlurAdjustment> | null;
  vignette: Without<VignetteAdjustment> | null;
  grain: Without<GrainAdjustment> | null;
  art: Without<ArtAdjustment> | null;
}

export const NEUTRAL_PARAMS: FilterParams = {
  brightness: 0,
  contrast: 0,
  saturation: 0,
  exposure: 0,
  temperature: 0,
  tint: 0,
  highlights: 0,
  shadows: 0,
  whites: 0,
  blacks: 0,
  vibrance: 0,
  levels: null,
  curves: null,
  hsl: null,
  splitTone: null,
  duotone: null,
  presetId: null,
  intensity: 0,
  lut: null,
  sharpen: 0,
  clarity: 0,
  blur: null,
  vignette: null,
  grain: null,
  art: null,
};

/** Ops computed exactly in the shader. */
export const SHADER_OPS = ["brightness", "contrast", "saturation", "exposure", "temperature", "tint"] as const satisfies readonly BasicAdjustmentOp[];
/** Single-value ops baked into the tone LUT. */
export const TONE_OPS = ["highlights", "shadows", "whites", "blacks", "vibrance"] as const satisfies readonly BasicAdjustmentOp[];
/** Kept for callers that list the original five sliders. */
export const BASIC_OPS: readonly BasicAdjustmentOp[] = ["brightness", "contrast", "saturation", "exposure", "temperature"];

function strip<T extends { op: string }>(a: T): Without<T> {
  const copy: Partial<T> = { ...a };
  delete copy.op;
  return copy as Without<T>;
}

/**
 * Collapses an adjustment stack into pipeline parameters. Each op is applied once, at its
 * fixed place in the pipeline; if an op appears twice, the later one wins. Settings that
 * change nothing are dropped, so `hasEffect` and cache keys stay accurate.
 */
export function toFilterParams(adjustments: readonly Adjustment[]): FilterParams {
  const p: FilterParams = { ...NEUTRAL_PARAMS };
  for (const a of adjustments) {
    switch (a.op) {
      case "preset":
        p.presetId = a.presetId;
        p.intensity = a.intensity;
        break;
      case "curves": {
        const c = strip(a);
        p.curves = [c.rgb, c.red, c.green, c.blue].every(isIdentityCurve) ? null : c;
        break;
      }
      case "levels": {
        const l = strip(a);
        p.levels = isNeutralLevels(l) ? null : l;
        break;
      }
      case "hsl":
        p.hsl = isNeutralHsl(a.ranges) ? null : a.ranges;
        break;
      case "split-tone":
        p.splitTone = a.shadowSaturation === 0 && a.highlightSaturation === 0 ? null : strip(a);
        break;
      case "duotone":
        p.duotone = a.intensity === 0 ? null : strip(a);
        break;
      case "lut":
        p.lut = a.intensity === 0 ? null : { assetId: a.assetId, intensity: a.intensity };
        break;
      case "blur":
        p.blur = a.amount === 0 ? null : strip(a);
        break;
      case "vignette":
        p.vignette = a.amount === 0 ? null : strip(a);
        break;
      case "grain":
        p.grain = a.amount === 0 ? null : strip(a);
        break;
      case "art":
        p.art = a.strength === 0 ? null : strip(a);
        break;
      default:
        p[a.op] = a.value;
    }
  }
  return p;
}

export function needsToneLut(p: FilterParams): boolean {
  return (
    TONE_OPS.some((op) => p[op] !== 0) ||
    p.levels !== null ||
    p.curves !== null ||
    p.hsl !== null ||
    p.splitTone !== null ||
    p.duotone !== null ||
    (findPreset(p.presetId) !== undefined && p.intensity > 0) ||
    p.lut !== null
  );
}

export function hasSpatial(p: FilterParams): boolean {
  return p.sharpen !== 0 || p.clarity !== 0 || p.blur !== null || p.vignette !== null || p.grain !== null || p.art !== null;
}

export function hasEffect(p: FilterParams): boolean {
  return SHADER_OPS.some((op) => p[op] !== 0) || needsToneLut(p) || hasSpatial(p);
}

/** Stage 1 (shader stage). Mirrors the WebGL shader exactly. */
export function adjustColor([r0, g0, b0]: RGB, p: FilterParams): RGB {
  const exposure = 2 ** (p.exposure * 2);
  let r = r0 * exposure;
  let g = g0 * exposure;
  let b = b0 * exposure;
  r += p.brightness * 0.4;
  g += p.brightness * 0.4;
  b += p.brightness * 0.4;
  const k = 1 + p.contrast;
  r = (r - 0.5) * k + 0.5;
  g = (g - 0.5) * k + 0.5;
  b = (b - 0.5) * k + 0.5;
  const l = luma(r, g, b);
  const s = 1 + p.saturation;
  r = mix(l, r, s);
  g = mix(l, g, s);
  b = mix(l, b, s);
  r += p.temperature * 0.1;
  b -= p.temperature * 0.1;
  // Tint: positive = magenta, negative = green.
  r += p.tint * 0.05;
  g -= p.tint * 0.1;
  b += p.tint * 0.05;
  return [clamp01(r), clamp01(g), clamp01(b)];
}

// ---------------------------------------------------------------------------
// Presets (original looks, defined as colour functions and baked into 3D LUTs)
// ---------------------------------------------------------------------------

export interface FilterPreset {
  id: string;
  name: string;
  transform: (c: RGB) => RGB;
}

const curve = (v: number, lift: number, gain: number) => clamp01(lift + v * (gain - lift));
const sCurve = (v: number, amount: number) => clamp01(v + amount * (v - 0.5) * (1 - Math.abs(2 * v - 1)) * 2);
function saturate([r, g, b]: RGB, amount: number): RGB {
  const l = luma(r, g, b);
  return [clamp01(mix(l, r, amount)), clamp01(mix(l, g, amount)), clamp01(mix(l, b, amount))];
}
/** Tints shadows and highlights with different colours. */
function presetSplitTone([r, g, b]: RGB, shadow: RGB, highlight: RGB, strength: number): RGB {
  const l = luma(r, g, b);
  const w = l;
  const tone = (i: 0 | 1 | 2) => (1 - w) * (shadow[i] - 0.5) + w * (highlight[i] - 0.5);
  return [clamp01(r + tone(0) * strength), clamp01(g + tone(1) * strength), clamp01(b + tone(2) * strength)];
}

export const FILTER_PRESETS: readonly FilterPreset[] = [
  {
    id: "mango",
    name: "Mango",
    transform: (c) => {
      const [r, g, b] = saturate(c, 1.15);
      return [curve(r, 0.04, 1), curve(g, 0.02, 0.97), curve(b, 0, 0.86)];
    },
  },
  {
    id: "monsoon",
    name: "Monsoon",
    transform: (c) => {
      const [r, g, b] = saturate(c, 0.75);
      return [curve(r, 0.03, 0.9), curve(g, 0.05, 0.97), curve(b, 0.08, 1)];
    },
  },
  {
    id: "chai",
    name: "Chai",
    transform: ([r, g, b]) => {
      const l = luma(r, g, b);
      const sepia: RGB = [clamp01(l * 1.07 + 0.08), clamp01(l * 0.93 + 0.04), clamp01(l * 0.72)];
      return [mix(r, sepia[0], 0.75), mix(g, sepia[1], 0.75), mix(b, sepia[2], 0.75)];
    },
  },
  {
    id: "neon-night",
    name: "Neon Night",
    transform: (c) => {
      const toned = presetSplitTone(c, [0.35, 0.55, 0.85], [0.95, 0.45, 0.8], 0.6);
      return saturate([sCurve(toned[0], 0.5), sCurve(toned[1], 0.5), sCurve(toned[2], 0.5)], 1.2);
    },
  },
  {
    id: "matte",
    name: "Matte",
    transform: ([r, g, b]) => [curve(r, 0.1, 0.94), curve(g, 0.1, 0.93), curve(b, 0.12, 0.92)],
  },
  {
    id: "mono",
    name: "Mono",
    transform: ([r, g, b]) => {
      const l = sCurve(luma(r, g, b), 0.35);
      return [l, l, l];
    },
  },
  {
    id: "mono-soft",
    name: "Mono Soft",
    transform: ([r, g, b]) => {
      const l = curve(luma(r, g, b), 0.08, 0.95);
      return [clamp01(l + 0.02), l, clamp01(l - 0.03)];
    },
  },
  {
    id: "golden-hour",
    name: "Golden Hour",
    transform: (c) => presetSplitTone(saturate(c, 1.1), [0.5, 0.45, 0.4], [1, 0.75, 0.35], 0.5),
  },
  {
    id: "teal-pop",
    name: "Teal Pop",
    transform: (c) => {
      const [r, g, b] = presetSplitTone(c, [0.2, 0.55, 0.6], [1, 0.65, 0.4], 0.55);
      return [sCurve(r, 0.25), sCurve(g, 0.25), sCurve(b, 0.25)];
    },
  },
  {
    id: "vivid",
    name: "Vivid",
    transform: (c) => {
      const [r, g, b] = saturate(c, 1.4);
      return [sCurve(r, 0.3), sCurve(g, 0.3), sCurve(b, 0.3)];
    },
  },
];

export function findPreset(id: string | null): FilterPreset | undefined {
  return id ? FILTER_PRESETS.find((p) => p.id === id) : undefined;
}

// ---------------------------------------------------------------------------
// Tone stage
// ---------------------------------------------------------------------------

/**
 * Builds the tone-stage colour function for `p` (curves etc. are prepared once).
 * `cube` is the parsed .cube file for `p.lut`; without it the LUT step is skipped.
 */
export function prepareTone(p: FilterParams, cube: CubeLut | null = null): (c: RGB) => RGB {
  const steps: ((c: RGB) => RGB)[] = [];
  const levels = p.levels;
  if (levels) steps.push((c) => [levelsValue(c[0], levels), levelsValue(c[1], levels), levelsValue(c[2], levels)]);
  if (p.highlights || p.shadows || p.whites || p.blacks) {
    const t = { highlights: p.highlights, shadows: p.shadows, whites: p.whites, blacks: p.blacks };
    steps.push((c) => toneRegions(c, t));
  }
  if (p.curves) {
    const master = curveFunction(p.curves.rgb);
    const red = curveFunction(p.curves.red);
    const green = curveFunction(p.curves.green);
    const blue = curveFunction(p.curves.blue);
    steps.push((c) => [red(master(c[0])), green(master(c[1])), blue(master(c[2]))]);
  }
  if (p.vibrance) {
    const amount = p.vibrance;
    steps.push((c) => vibrance(c, amount));
  }
  const hsl = p.hsl;
  if (hsl) steps.push((c) => applyHsl(c, hsl));
  const tone = p.splitTone;
  if (tone) steps.push((c) => splitTone(c, tone));
  const duo = p.duotone;
  if (duo) steps.push((c) => duotone(c, duo));
  const preset = findPreset(p.presetId);
  if (preset && p.intensity > 0) {
    const t = p.intensity;
    steps.push((c) => {
      const looked = preset.transform(c);
      return [mix(c[0], looked[0], t), mix(c[1], looked[1], t), mix(c[2], looked[2], t)];
    });
  }
  if (p.lut && cube) {
    const t = p.lut.intensity;
    steps.push((c) => {
      const looked = sampleCube(cube, c);
      return [mix(c[0], looked[0], t), mix(c[1], looked[1], t), mix(c[2], looked[2], t)];
    });
  }
  return (c) => {
    let out = c;
    for (const step of steps) out = step(out);
    return [clamp01(out[0]), clamp01(out[1]), clamp01(out[2])];
  };
}

/** Full per-pixel pipeline for one colour (exact, without LUT rounding). */
export function filterColor(c: RGB, p: FilterParams, cube: CubeLut | null = null): RGB {
  const adjusted = adjustColor(c, p);
  return needsToneLut(p) ? prepareTone(p, cube)(adjusted) : adjusted;
}

export const LUT_SIZE = 33;

/**
 * Bakes a colour function into a 3D LUT laid out as a 2D strip: width = size², height = size.
 * Pixel (b·size + r, g) holds transform(r, g, b).
 */
export function bakeLut(transform: (c: RGB) => RGB, size = LUT_SIZE): Uint8Array {
  const data = new Uint8Array(size * size * size * 4);
  const n = size - 1;
  for (let g = 0; g < size; g++) {
    for (let b = 0; b < size; b++) {
      for (let r = 0; r < size; r++) {
        const [or, og, ob] = transform([r / n, g / n, b / n]);
        const i = (g * size * size + b * size + r) * 4;
        data[i] = Math.round(or * 255);
        data[i + 1] = Math.round(og * 255);
        data[i + 2] = Math.round(ob * 255);
        data[i + 3] = 255;
      }
    }
  }
  return data;
}

export function buildLut(preset: FilterPreset, size = LUT_SIZE): Uint8Array {
  return bakeLut(preset.transform, size);
}

/** The whole tone stage as one LUT (what the GPU and CPU paths both use). */
export function buildToneLut(p: FilterParams, cube: CubeLut | null = null, size = LUT_SIZE): Uint8Array {
  return bakeLut(prepareTone(p, cube), size);
}

/** Identifies the tone stage of `p`, for caching baked LUTs. */
export function toneKey(p: FilterParams): string {
  return JSON.stringify([
    p.highlights,
    p.shadows,
    p.whites,
    p.blacks,
    p.vibrance,
    p.levels,
    p.curves,
    p.hsl,
    p.splitTone,
    p.duotone,
    p.presetId,
    p.intensity,
    p.lut,
  ]);
}

/** Trilinear LUT lookup on the CPU; same layout and interpolation as the shader. */
export function sampleLut(lut: Uint8Array, size: number, c: RGB): RGB {
  const n = size - 1;
  const fr = clamp01(c[0]) * n;
  const fg = clamp01(c[1]) * n;
  const fb = clamp01(c[2]) * n;
  const r0 = Math.min(Math.floor(fr), n - 1);
  const g0 = Math.min(Math.floor(fg), n - 1);
  const b0 = Math.min(Math.floor(fb), n - 1);
  const tr = fr - r0;
  const tg = fg - g0;
  const tb = fb - b0;
  const at = (r: number, g: number, b: number, ch: number) => (lut[(g * size * size + b * size + r) * 4 + ch] ?? 0) / 255;
  const out: RGB = [0, 0, 0];
  for (let ch = 0; ch < 3; ch++) {
    const c00 = at(r0, g0, b0, ch) * (1 - tr) + at(r0 + 1, g0, b0, ch) * tr;
    const c10 = at(r0, g0 + 1, b0, ch) * (1 - tr) + at(r0 + 1, g0 + 1, b0, ch) * tr;
    const c01 = at(r0, g0, b0 + 1, ch) * (1 - tr) + at(r0 + 1, g0, b0 + 1, ch) * tr;
    const c11 = at(r0, g0 + 1, b0 + 1, ch) * (1 - tr) + at(r0 + 1, g0 + 1, b0 + 1, ch) * tr;
    const c0 = c00 * (1 - tg) + c10 * tg;
    const c1 = c01 * (1 - tg) + c11 * tg;
    out[ch] = c0 * (1 - tb) + c1 * tb;
  }
  return out;
}

/**
 * CPU colour stages: filters RGBA pixels in place (alpha untouched).
 * `toneLut` is the baked tone stage (built here when missing).
 */
export function filterPixels(pixels: Uint8ClampedArray, p: FilterParams, toneLut: Uint8Array | null = null, cube: CubeLut | null = null): void {
  const shader = SHADER_OPS.some((op) => p[op] !== 0);
  const lut = needsToneLut(p) ? (toneLut ?? buildToneLut(p, cube)) : null;
  if (!shader && !lut) return;
  for (let i = 0; i < pixels.length; i += 4) {
    let c: RGB = [(pixels[i] ?? 0) / 255, (pixels[i + 1] ?? 0) / 255, (pixels[i + 2] ?? 0) / 255];
    if (shader) c = adjustColor(c, p);
    if (lut) c = sampleLut(lut, LUT_SIZE, c);
    pixels[i] = c[0] * 255;
    pixels[i + 1] = c[1] * 255;
    pixels[i + 2] = c[2] * 255;
  }
}
