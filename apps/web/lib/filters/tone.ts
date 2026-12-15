/**
 * Per-pixel tone and colour tools (levels, tone regions, curves, vibrance, HSL, split toning, duotone).
 * Plain math on 0..1 channels. These run once per LUT grid point (see colorMath.buildToneLut),
 * so they can be exact rather than fast.
 */
import type {
  CurvePoint,
  DuotoneAdjustment,
  HslAdjustment,
  HslRange,
  HslShift,
  LevelsAdjustment,
  SplitToneAdjustment,
} from "@/lib/schema/project";
import { HSL_RANGES } from "@/lib/schema/project";

export type RGB = [number, number, number];

export const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
export const mix = (a: number, b: number, t: number) => a + (b - a) * t;
export const luma = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

// ---------------------------------------------------------------------------
// Curves
// ---------------------------------------------------------------------------

export const IDENTITY_CURVE: readonly CurvePoint[] = [
  [0, 0],
  [1, 1],
];

/** True when every point lies on the diagonal (the curve changes nothing). */
export function isIdentityCurve(points: readonly CurvePoint[]): boolean {
  return points.every(([x, y]) => Math.abs(x - y) < 1e-4) && points.some(([x]) => x <= 1e-4) && points.some(([x]) => x >= 1 - 1e-4);
}

/** Sorted points with unique x (the later point wins), as used for interpolation. */
export function normalizeCurve(points: readonly CurvePoint[]): CurvePoint[] {
  const byX = new Map<number, number>();
  for (const [x, y] of points) byX.set(Math.round(clamp01(x) * 1e4) / 1e4, clamp01(y));
  return [...byX.entries()].sort((a, b) => a[0] - b[0]).map(([x, y]) => [x, y] as CurvePoint);
}

/**
 * Monotone cubic interpolation (Fritsch–Carlson) through the control points, so the curve
 * never overshoots between points. Outside the first/last point the curve is flat.
 */
export function curveFunction(points: readonly CurvePoint[]): (x: number) => number {
  const pts = normalizeCurve(points);
  const n = pts.length;
  if (n === 0) return (x) => x;
  if (n === 1) {
    const y = pts[0]?.[1] ?? 0;
    return () => y;
  }
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const delta: number[] = [];
  for (let k = 0; k < n - 1; k++) delta.push(((ys[k + 1] ?? 0) - (ys[k] ?? 0)) / ((xs[k + 1] ?? 1) - (xs[k] ?? 0)));
  const m: number[] = new Array<number>(n).fill(0);
  m[0] = delta[0] ?? 0;
  m[n - 1] = delta[n - 2] ?? 0;
  for (let k = 1; k < n - 1; k++) {
    const d0 = delta[k - 1] ?? 0;
    const d1 = delta[k] ?? 0;
    m[k] = d0 * d1 <= 0 ? 0 : (d0 + d1) / 2;
  }
  for (let k = 0; k < n - 1; k++) {
    const d = delta[k] ?? 0;
    if (d === 0) {
      m[k] = 0;
      m[k + 1] = 0;
      continue;
    }
    const a = (m[k] ?? 0) / d;
    const b = (m[k + 1] ?? 0) / d;
    const h = a * a + b * b;
    if (h > 9) {
      const t = 3 / Math.sqrt(h);
      m[k] = t * a * d;
      m[k + 1] = t * b * d;
    }
  }
  const x0 = xs[0] ?? 0;
  const xn = xs[n - 1] ?? 1;
  return (x: number) => {
    if (x <= x0) return ys[0] ?? 0;
    if (x >= xn) return ys[n - 1] ?? 1;
    let k = 0;
    while (k < n - 2 && x > (xs[k + 1] ?? 1)) k++;
    const xa = xs[k] ?? 0;
    const h = (xs[k + 1] ?? 1) - xa;
    const t = (x - xa) / h;
    const t2 = t * t;
    const t3 = t2 * t;
    const y =
      (2 * t3 - 3 * t2 + 1) * (ys[k] ?? 0) +
      (t3 - 2 * t2 + t) * h * (m[k] ?? 0) +
      (-2 * t3 + 3 * t2) * (ys[k + 1] ?? 0) +
      (t3 - t2) * h * (m[k + 1] ?? 0);
    return clamp01(y);
  };
}

// ---------------------------------------------------------------------------
// Levels and tone regions
// ---------------------------------------------------------------------------

export const NEUTRAL_LEVELS: Omit<LevelsAdjustment, "op"> = { inBlack: 0, inWhite: 1, gamma: 1, outBlack: 0, outWhite: 1 };

export function isNeutralLevels(l: Omit<LevelsAdjustment, "op">): boolean {
  return l.inBlack === 0 && l.inWhite === 1 && l.gamma === 1 && l.outBlack === 0 && l.outWhite === 1;
}

export function levelsValue(v: number, l: Omit<LevelsAdjustment, "op">): number {
  const range = Math.max(1e-4, l.inWhite - l.inBlack);
  const t = clamp01((v - l.inBlack) / range);
  return clamp01(mix(l.outBlack, l.outWhite, t ** (1 / l.gamma)));
}

export interface ToneRegions {
  highlights: number;
  shadows: number;
  whites: number;
  blacks: number;
}

/**
 * Lightroom-style tone sliders. Each one moves brightness in its own range of tones
 * (shadows peak at 1/3, highlights at 2/3, blacks/whites at the ends) and keeps colour.
 */
export function toneRegions([r, g, b]: RGB, t: ToneRegions): RGB {
  const l = luma(r, g, b);
  const inv = 1 - l;
  const shift =
    0.3 * t.shadows * inv * inv * l * 6.75 +
    0.3 * t.highlights * l * l * inv * 6.75 +
    0.25 * t.whites * l ** 4 +
    0.25 * t.blacks * inv ** 4;
  return [clamp01(r + shift), clamp01(g + shift), clamp01(b + shift)];
}

/** Saturation boost that protects colours that are already saturated. */
export function vibrance([r, g, b]: RGB, amount: number): RGB {
  const chroma = Math.max(r, g, b) - Math.min(r, g, b);
  const k = 1 + (amount > 0 ? amount * (1 - chroma) : amount);
  const l = luma(r, g, b);
  return [clamp01(mix(l, r, k)), clamp01(mix(l, g, k)), clamp01(mix(l, b, k))];
}

// ---------------------------------------------------------------------------
// HSL
// ---------------------------------------------------------------------------

/** Hue in degrees 0..360, saturation and lightness 0..1. */
export function rgbToHsl([r, g, b]: RGB): RGB {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d < 1e-9) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  let h: number;
  if (max === r) h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  h *= 60;
  if (h < 0) h += 360;
  return [h, clamp01(s), l];
}

export function hslToRgb([h, s, l]: RGB): RGB {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const hp = (((h % 360) + 360) % 360) / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  let rgb: RGB;
  if (hp < 1) rgb = [c, x, 0];
  else if (hp < 2) rgb = [x, c, 0];
  else if (hp < 3) rgb = [0, c, x];
  else if (hp < 4) rgb = [0, x, c];
  else if (hp < 5) rgb = [x, 0, c];
  else rgb = [c, 0, x];
  const m = l - c / 2;
  return [clamp01(rgb[0] + m), clamp01(rgb[1] + m), clamp01(rgb[2] + m)];
}

/** Centre hue of each HSL range, degrees. */
export const HSL_CENTERS: Record<HslRange, number> = {
  red: 0,
  orange: 30,
  yellow: 60,
  green: 120,
  aqua: 180,
  blue: 240,
  purple: 270,
  magenta: 300,
};

/** How much each range applies to `hue` (linear blend between the two nearest centres; sums to 1). */
export function hslWeights(hue: number): Record<HslRange, number> {
  const h = ((hue % 360) + 360) % 360;
  const weights = Object.fromEntries(HSL_RANGES.map((r) => [r, 0])) as Record<HslRange, number>;
  for (let i = 0; i < HSL_RANGES.length; i++) {
    const a = HSL_RANGES[i] as HslRange;
    const b = HSL_RANGES[(i + 1) % HSL_RANGES.length] as HslRange;
    const ca = HSL_CENTERS[a];
    const cb = HSL_CENTERS[b] === 0 ? 360 : HSL_CENTERS[b];
    if (h >= ca && h < cb) {
      const t = (h - ca) / (cb - ca);
      weights[a] = 1 - t;
      weights[b] += t;
      break;
    }
  }
  return weights;
}

export const NEUTRAL_HSL_SHIFT: HslShift = { hue: 0, saturation: 0, lightness: 0 };

export function neutralHslRanges(): HslAdjustment["ranges"] {
  return {
    red: { ...NEUTRAL_HSL_SHIFT },
    orange: { ...NEUTRAL_HSL_SHIFT },
    yellow: { ...NEUTRAL_HSL_SHIFT },
    green: { ...NEUTRAL_HSL_SHIFT },
    aqua: { ...NEUTRAL_HSL_SHIFT },
    blue: { ...NEUTRAL_HSL_SHIFT },
    purple: { ...NEUTRAL_HSL_SHIFT },
    magenta: { ...NEUTRAL_HSL_SHIFT },
  };
}

export function isNeutralHsl(ranges: HslAdjustment["ranges"]): boolean {
  return HSL_RANGES.every((r) => {
    const s = ranges[r];
    return s.hue === 0 && s.saturation === 0 && s.lightness === 0;
  });
}

/**
 * Shifts hue (±30°), saturation and lightness per colour range.
 * Greys have no hue, so the effect fades out as colours get less saturated.
 */
export function applyHsl(c: RGB, ranges: HslAdjustment["ranges"]): RGB {
  const chroma = Math.max(...c) - Math.min(...c);
  if (chroma < 1e-4) return c;
  const [h, s, l] = rgbToHsl(c);
  const w = hslWeights(h);
  let dh = 0;
  let ds = 0;
  let dl = 0;
  for (const range of HSL_RANGES) {
    const weight = w[range];
    if (weight === 0) continue;
    dh += weight * ranges[range].hue;
    ds += weight * ranges[range].saturation;
    dl += weight * ranges[range].lightness;
  }
  const s2 = ds >= 0 ? s + (1 - s) * ds : s * (1 + ds);
  const l2 = clamp01(l + dl * 0.3);
  const shifted = hslToRgb([h + dh * 30, clamp01(s2), l2]);
  const strength = Math.min(1, chroma * 4);
  return [mix(c[0], shifted[0], strength), mix(c[1], shifted[1], strength), mix(c[2], shifted[2], strength)];
}

// ---------------------------------------------------------------------------
// Toning
// ---------------------------------------------------------------------------

export function splitTone([r, g, b]: RGB, t: Omit<SplitToneAdjustment, "op">): RGB {
  const l = luma(r, g, b);
  const ws = (1 - l) ** 2 * Math.max(0, 1 - t.balance);
  const wh = l * l * Math.max(0, 1 + t.balance);
  const shadow = hslToRgb([t.shadowHue, 1, 0.5]);
  const highlight = hslToRgb([t.highlightHue, 1, 0.5]);
  const ls = luma(...shadow);
  const lh = luma(...highlight);
  const k = 0.5;
  const out = [r, g, b].map(
    (v, i) =>
      v + k * (ws * t.shadowSaturation * ((shadow[i] ?? 0) - ls) + wh * t.highlightSaturation * ((highlight[i] ?? 0) - lh)),
  );
  return [clamp01(out[0] ?? 0), clamp01(out[1] ?? 0), clamp01(out[2] ?? 0)];
}

export function hexToRgb(hex: string): RGB {
  const n = Number.parseInt(hex.slice(1, 7), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

export function rgbToHex([r, g, b]: RGB): string {
  const h = (v: number) =>
    Math.round(clamp01(v) * 255)
      .toString(16)
      .padStart(2, "0");
  return `#${h(r)}${h(g)}${h(b)}`;
}

export function duotone([r, g, b]: RGB, d: Omit<DuotoneAdjustment, "op">): RGB {
  const l = luma(r, g, b);
  const s = hexToRgb(d.shadow);
  const h = hexToRgb(d.highlight);
  return [mix(r, mix(s[0], h[0], l), d.intensity), mix(g, mix(s[1], h[1], l), d.intensity), mix(b, mix(s[2], h[2], l), d.intensity)];
}

/** Original duotone colour pairs. */
export const DUOTONE_PRESETS: readonly { id: string; name: string; shadow: string; highlight: string }[] = [
  { id: "indigo-peach", name: "Indigo Peach", shadow: "#1e1b4b", highlight: "#fdba74" },
  { id: "forest-mint", name: "Forest Mint", shadow: "#052e16", highlight: "#a7f3d0" },
  { id: "plum-gold", name: "Plum Gold", shadow: "#3b0764", highlight: "#fde047" },
  { id: "navy-coral", name: "Navy Coral", shadow: "#0c1e3e", highlight: "#fb7185" },
  { id: "teal-sand", name: "Teal Sand", shadow: "#134e4a", highlight: "#fef3c7" },
  { id: "ink-rose", name: "Ink Rose", shadow: "#111827", highlight: "#fbcfe8" },
];
