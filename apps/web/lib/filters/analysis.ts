/**
 * Image analysis on a small copy of an image: histograms for the Levels panel and the
 * 1-click auto enhance (auto levels + grey-world white balance + vibrance).
 * The analysis copy is at most 256 px, so this is cheap enough for the main thread.
 */
import { loadImage } from "@/lib/assets/loadImage";
import type { Adjustment, BasicAdjustmentOp, LevelsAdjustment } from "@/lib/schema/project";

export interface Histogram {
  red: Uint32Array;
  green: Uint32Array;
  blue: Uint32Array;
  luma: Uint32Array;
  /** Pixels counted (fully transparent pixels are skipped). */
  total: number;
}

export function histogram(pixels: Uint8ClampedArray): Histogram {
  const red = new Uint32Array(256);
  const green = new Uint32Array(256);
  const blue = new Uint32Array(256);
  const luma = new Uint32Array(256);
  let total = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    if ((pixels[i + 3] ?? 0) < 8) continue;
    const r = pixels[i] ?? 0;
    const g = pixels[i + 1] ?? 0;
    const b = pixels[i + 2] ?? 0;
    red[r] = (red[r] ?? 0) + 1;
    green[g] = (green[g] ?? 0) + 1;
    blue[b] = (blue[b] ?? 0) + 1;
    const l = Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b);
    luma[l] = (luma[l] ?? 0) + 1;
    total++;
  }
  return { red, green, blue, luma, total };
}

/** Value (0..255) below which a fraction `q` of the counted pixels lie. */
export function percentile(bins: Uint32Array, total: number, q: number): number {
  const target = total * q;
  let acc = 0;
  for (let v = 0; v < 256; v++) {
    acc += bins[v] ?? 0;
    if (acc >= target) return v;
  }
  return 255;
}

const round2 = (v: number) => Math.round(v * 100) / 100;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

export type AutoEnhanceResult = {
  levels: LevelsAdjustment | null;
  basic: Partial<Record<BasicAdjustmentOp, number>>;
};

/**
 * Suggests settings that fix exposure, contrast and colour cast:
 * - levels: stretch the 0.5–99.5% brightness range, then pull the median towards mid-grey
 * - temperature / tint: grey-world white balance (partial, so the mood is kept)
 * - vibrance: more for dull images
 */
export function autoEnhance(pixels: Uint8ClampedArray): AutoEnhanceResult {
  const hist = histogram(pixels);
  if (hist.total === 0) return { levels: null, basic: {} };

  let levels: LevelsAdjustment | null = null;
  const lo = percentile(hist.luma, hist.total, 0.005) / 255;
  const hi = percentile(hist.luma, hist.total, 0.995) / 255;
  if (hi - lo > 0.05) {
    // Stretch most (not all) of the way, so the result keeps some of the original mood.
    const inBlack = round2(Math.min(0.2, lo * 0.75));
    const inWhite = round2(Math.max(0.8, 1 - (1 - hi) * 0.75));
    const median = percentile(hist.luma, hist.total, 0.5) / 255;
    const m = clamp((median - inBlack) / (inWhite - inBlack), 0.02, 0.98);
    const ideal = Math.log(m) / Math.log(0.47);
    const gamma = round2(clamp(1 + (ideal - 1) * 0.6, 0.7, 1.5));
    if (inBlack > 0.01 || inWhite < 0.99 || Math.abs(gamma - 1) > 0.05) {
      levels = { op: "levels", inBlack, inWhite, gamma, outBlack: 0, outWhite: 1 };
    }
  }

  // Grey world, ignoring clipped pixels.
  let r = 0;
  let g = 0;
  let b = 0;
  let n = 0;
  let chroma = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    if ((pixels[i + 3] ?? 0) < 8) continue;
    const pr = (pixels[i] ?? 0) / 255;
    const pg = (pixels[i + 1] ?? 0) / 255;
    const pb = (pixels[i + 2] ?? 0) / 255;
    const max = Math.max(pr, pg, pb);
    const min = Math.min(pr, pg, pb);
    chroma += max - min;
    if (max > 0.97 || max < 0.03) continue;
    r += pr;
    g += pg;
    b += pb;
    n++;
  }
  const basic: AutoEnhanceResult["basic"] = {};
  if (n > 0) {
    r /= n;
    g /= n;
    b /= n;
    // Matches the shader: temperature moves r up / b down by 0.1 per unit; tint moves g down by 0.1, r and b up by 0.05.
    // Grey world over-corrects scenes that really are mostly one colour (grass, sky), so only a
    // third of the cast is removed, and tint (green/magenta) even less.
    const temperature = round2(clamp(((b - r) / 0.2) * 0.35, -0.3, 0.3));
    const tint = round2(clamp(((g - (r + b) / 2) / 0.15) * 0.2, -0.15, 0.15));
    if (Math.abs(temperature) >= 0.02) basic.temperature = temperature;
    if (Math.abs(tint) >= 0.02) basic.tint = tint;
  }
  const avgChroma = chroma / hist.total;
  basic.vibrance = avgChroma < 0.15 ? 0.2 : avgChroma < 0.3 ? 0.1 : 0;
  return { levels, basic };
}

/** Applies an auto-enhance result to an adjustment stack (replacing those settings). */
export function withAutoEnhance(adjustments: readonly Adjustment[], result: AutoEnhanceResult): Adjustment[] {
  const ops = new Set<string>(["levels", "temperature", "tint", "vibrance"]);
  const next: Adjustment[] = adjustments.filter((a) => !ops.has(a.op));
  if (result.levels) next.push(result.levels);
  for (const [op, value] of Object.entries(result.basic) as [BasicAdjustmentOp, number][]) {
    if (value !== 0) next.push({ op, value });
  }
  return next;
}

/** Reads a small copy (≤ `maxSide` px) of an image's pixels. Browser only. */
export async function readImagePixels(src: string, maxSide = 256): Promise<ImageData> {
  const img = await loadImage(src);
  const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("Canvas is not available");
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}
