/**
 * Color select (magic wand / color range), Tier 0: runs instantly in the browser, no model.
 * Distance is measured in CIE Lab, so "similar" matches what people see rather than raw RGB.
 */
import { createMask, type MaskBuffer } from "./mask";

export interface PixelBuffer {
  width: number;
  height: number;
  /** RGBA, 4 bytes per pixel (ImageData layout). */
  data: Uint8ClampedArray;
}

function srgbToLinear(c: number): number {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}

const LINEAR = Float32Array.from({ length: 256 }, (_, i) => srgbToLinear(i));

function labF(t: number): number {
  return t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116;
}

/** Lab values of every pixel (L, a, b interleaved). */
export function toLab(pixels: PixelBuffer): Float32Array {
  const n = pixels.width * pixels.height;
  const out = new Float32Array(n * 3);
  const d = pixels.data;
  for (let i = 0; i < n; i++) {
    const r = LINEAR[d[i * 4]!]!;
    const g = LINEAR[d[i * 4 + 1]!]!;
    const b = LINEAR[d[i * 4 + 2]!]!;
    const x = labF((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047);
    const y = labF(0.2126 * r + 0.7152 * g + 0.0722 * b);
    const z = labF((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883);
    out[i * 3] = 116 * y - 16;
    out[i * 3 + 1] = 500 * (x - y);
    out[i * 3 + 2] = 200 * (y - z);
  }
  return out;
}

export interface ColorSelectOptions {
  /** 0–100: how different a color may be (Lab distance). */
  tolerance: number;
  /** true = only pixels connected to the clicked one (magic wand); false = everywhere (color range). */
  contiguous: boolean;
  /** Soft edge width in Lab units above the tolerance (0 = hard edge). */
  softness?: number;
}

/**
 * Mask of pixels similar to the one at (x, y). `lab` is optional: pass a cached `toLab(pixels)` to make
 * repeated clicks on the same image fast.
 */
export function colorSelect(pixels: PixelBuffer, x: number, y: number, options: ColorSelectOptions, lab = toLab(pixels)): MaskBuffer {
  const { width: w, height: h } = pixels;
  const mask = createMask(w, h);
  const sx = Math.min(w - 1, Math.max(0, Math.round(x)));
  const sy = Math.min(h - 1, Math.max(0, Math.round(y)));
  const s = (sy * w + sx) * 3;
  const L = lab[s]!;
  const A = lab[s + 1]!;
  const B = lab[s + 2]!;
  const tol = Math.max(0, options.tolerance);
  const soft = Math.max(0, options.softness ?? 4);
  const value = (i: number): number => {
    const dl = lab[i * 3]! - L;
    const da = lab[i * 3 + 1]! - A;
    const db = lab[i * 3 + 2]! - B;
    const dist = Math.sqrt(dl * dl + da * da + db * db);
    if (dist <= tol) return 255;
    if (soft > 0 && dist < tol + soft) return Math.round(255 * (1 - (dist - tol) / soft));
    return 0;
  };

  if (!options.contiguous) {
    for (let i = 0; i < w * h; i++) mask.data[i] = value(i);
    return mask;
  }

  // Scanline-free BFS flood fill over 4-connected neighbours; soft pixels are included but do not spread.
  const seen = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);
  let head = 0;
  let tail = 0;
  const start = sy * w + sx;
  queue[tail++] = start;
  seen[start] = 1;
  while (head < tail) {
    const i = queue[head++]!;
    const v = value(i);
    if (v === 0) continue;
    mask.data[i] = v;
    if (v < 255) continue;
    const px = i % w;
    const py = (i - px) / w;
    if (px > 0 && !seen[i - 1]) {
      seen[i - 1] = 1;
      queue[tail++] = i - 1;
    }
    if (px < w - 1 && !seen[i + 1]) {
      seen[i + 1] = 1;
      queue[tail++] = i + 1;
    }
    if (py > 0 && !seen[i - w]) {
      seen[i - w] = 1;
      queue[tail++] = i - w;
    }
    if (py < h - 1 && !seen[i + w]) {
      seen[i + w] = 1;
      queue[tail++] = i + w;
    }
  }
  return mask;
}

/** Union (max) or subtraction of two same-size masks. */
export function combineMasks(base: MaskBuffer, add: MaskBuffer, mode: "add" | "subtract" | "replace"): MaskBuffer {
  if (mode === "replace") return add;
  const out = createMask(base.width, base.height);
  for (let i = 0; i < out.data.length; i++) {
    out.data[i] = mode === "add" ? Math.max(base.data[i]!, add.data[i]!) : Math.max(0, base.data[i]! - add.data[i]!);
  }
  return out;
}
