/**
 * Spatial stage of the filter pipeline: effects that look at neighbouring pixels
 * (art styles, clarity, sharpen, blur) or at the pixel position (vignette, grain).
 *
 * Pure functions on RGBA buffers, run inside the filter worker (never on the main thread
 * for real images). Every size is relative to the image's shorter side, so a 1000 px
 * preview and an 8000 px export look the same.
 */
import type { ArtStyle } from "@/lib/schema/project";
import type { FilterParams } from "./colorMath";

export interface PixelBuffer {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

type Plane = Float32Array | Uint8ClampedArray;

/** Kuwahara-based art styles are computed at most at this size, then scaled up (memory and speed). */
export const ART_MAX_SIZE = 2048;

const shortSide = (b: PixelBuffer) => Math.min(b.width, b.height);
const clamp255 = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : v);
const smoothstep = (e0: number, e1: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

// ---------------------------------------------------------------------------
// Box and gaussian blur (interleaved channels, edges clamped)
// ---------------------------------------------------------------------------

function boxH(src: Plane, dst: Plane, w: number, h: number, ch: number, r: number): void {
  const norm = 1 / (2 * r + 1);
  const lastX = w - 1;
  for (let y = 0; y < h; y++) {
    const row = y * w * ch;
    for (let c = 0; c < ch; c++) {
      let acc = (r + 1) * (src[row + c] as number);
      for (let i = 1; i <= r; i++) acc += src[row + Math.min(i, lastX) * ch + c] as number;
      for (let x = 0; x < w; x++) {
        dst[row + x * ch + c] = acc * norm;
        const add = x + r + 1 > lastX ? lastX : x + r + 1;
        const sub = x - r < 0 ? 0 : x - r;
        acc += (src[row + add * ch + c] as number) - (src[row + sub * ch + c] as number);
      }
    }
  }
}

function boxV(src: Plane, dst: Plane, w: number, h: number, ch: number, r: number): void {
  const norm = 1 / (2 * r + 1);
  const lastY = h - 1;
  const stride = w * ch;
  for (let x = 0; x < w; x++) {
    for (let c = 0; c < ch; c++) {
      const col = x * ch + c;
      let acc = (r + 1) * (src[col] as number);
      for (let i = 1; i <= r; i++) acc += src[Math.min(i, lastY) * stride + col] as number;
      for (let y = 0; y < h; y++) {
        dst[y * stride + col] = acc * norm;
        const add = y + r + 1 > lastY ? lastY : y + r + 1;
        const sub = y - r < 0 ? 0 : y - r;
        acc += (src[add * stride + col] as number) - (src[sub * stride + col] as number);
      }
    }
  }
}

/** Radii of three box blurs that together approximate a gaussian with this sigma. */
export function boxRadiiForGauss(sigma: number, n = 3): number[] {
  const ideal = Math.sqrt((12 * sigma * sigma) / n + 1);
  let wl = Math.floor(ideal);
  if (wl % 2 === 0) wl--;
  const wu = wl + 2;
  const m = Math.round((12 * sigma * sigma - n * wl * wl - 4 * n * wl - 3 * n) / (-4 * wl - 4));
  return Array.from({ length: n }, (_, i) => ((i < m ? wl : wu) - 1) / 2);
}

/** Gaussian blur of an interleaved plane (new array; `src` is untouched). */
export function blurPlane<T extends Plane>(src: T, w: number, h: number, ch: number, sigma: number): T {
  const a = src.slice() as T;
  if (sigma < 0.3 || w < 2 || h < 2) return a;
  const b = src.slice() as T;
  for (const r of boxRadiiForGauss(sigma)) {
    if (r < 1) continue;
    boxH(a, b, w, h, ch, r);
    boxV(b, a, w, h, ch, r);
  }
  return a;
}

/** Box-average downscale by an integer factor. */
function downscale(src: Plane, w: number, h: number, ch: number, f: number): { data: Float32Array; w: number; h: number } {
  const sw = Math.max(1, Math.ceil(w / f));
  const sh = Math.max(1, Math.ceil(h / f));
  const out = new Float32Array(sw * sh * ch);
  const count = new Float32Array(sw * sh);
  for (let y = 0; y < h; y++) {
    const sy = Math.floor(y / f);
    for (let x = 0; x < w; x++) {
      const si = sy * sw + Math.floor(x / f);
      count[si] = (count[si] as number) + 1;
      for (let c = 0; c < ch; c++) out[si * ch + c] = (out[si * ch + c] as number) + (src[(y * w + x) * ch + c] as number);
    }
  }
  for (let i = 0; i < sw * sh; i++) {
    const n = count[i] as number;
    for (let c = 0; c < ch; c++) out[i * ch + c] = (out[i * ch + c] as number) / n;
  }
  return { data: out, w: sw, h: sh };
}

/** Bilinear upscale of a small plane to w×h, written into `dst`. */
function upscaleInto(src: Float32Array, sw: number, sh: number, dst: Plane, w: number, h: number, ch: number): void {
  const fx = sw / w;
  const fy = sh / h;
  for (let y = 0; y < h; y++) {
    const syf = Math.max(0, Math.min(sh - 1, (y + 0.5) * fy - 0.5));
    const y0 = Math.floor(syf);
    const y1 = Math.min(sh - 1, y0 + 1);
    const ty = syf - y0;
    for (let x = 0; x < w; x++) {
      const sxf = Math.max(0, Math.min(sw - 1, (x + 0.5) * fx - 0.5));
      const x0 = Math.floor(sxf);
      const x1 = Math.min(sw - 1, x0 + 1);
      const tx = sxf - x0;
      for (let c = 0; c < ch; c++) {
        const a = (src[(y0 * sw + x0) * ch + c] as number) * (1 - tx) + (src[(y0 * sw + x1) * ch + c] as number) * tx;
        const b = (src[(y1 * sw + x0) * ch + c] as number) * (1 - tx) + (src[(y1 * sw + x1) * ch + c] as number) * tx;
        dst[(y * w + x) * ch + c] = a * (1 - ty) + b * ty;
      }
    }
  }
}

/**
 * Gaussian blur that stays fast for big radii: large blurs are computed on a smaller copy
 * (a strong blur has no fine detail to lose) and scaled back up.
 */
export function gaussian<T extends Plane>(src: T, w: number, h: number, ch: number, sigma: number): T {
  const f = Math.floor(sigma / 6);
  if (f < 2) return blurPlane(src, w, h, ch, sigma);
  const small = downscale(src, w, h, ch, f);
  const blurred = blurPlane(small.data, small.w, small.h, ch, sigma / f);
  const out = src.slice() as T;
  upscaleInto(blurred, small.w, small.h, out, w, h, ch);
  return out;
}

function lumaPlane(buf: PixelBuffer): Float32Array {
  const { data } = buf;
  const out = new Float32Array(buf.width * buf.height);
  for (let i = 0, p = 0; p < out.length; i += 4, p++) {
    out[p] = 0.2126 * (data[i] as number) + 0.7152 * (data[i + 1] as number) + 0.0722 * (data[i + 2] as number);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Detail: sharpen and clarity
// ---------------------------------------------------------------------------

/** Unsharp mask on brightness (no colour fringes). `amount` 0..1. */
export function sharpen(buf: PixelBuffer, amount: number): void {
  if (amount <= 0) return;
  const l = lumaPlane(buf);
  const blurred = blurPlane(l, buf.width, buf.height, 1, Math.max(0.7, shortSide(buf) * 0.0012));
  const k = amount * 1.6;
  const { data } = buf;
  for (let p = 0, i = 0; p < l.length; p++, i += 4) {
    const d = ((l[p] as number) - (blurred[p] as number)) * k;
    data[i] = clamp255((data[i] as number) + d);
    data[i + 1] = clamp255((data[i + 1] as number) + d);
    data[i + 2] = clamp255((data[i + 2] as number) + d);
  }
}

/** Local contrast in the mid-tones (negative values soften). `amount` −1..1. */
export function clarity(buf: PixelBuffer, amount: number): void {
  if (amount === 0) return;
  const l = lumaPlane(buf);
  const blurred = gaussian(l, buf.width, buf.height, 1, Math.max(2, shortSide(buf) * 0.02));
  const k = amount * 0.9;
  const { data } = buf;
  for (let p = 0, i = 0; p < l.length; p++, i += 4) {
    const v = (l[p] as number) / 255;
    const mid = 1 - (2 * v - 1) ** 2;
    const d = ((l[p] as number) - (blurred[p] as number)) * k * mid;
    data[i] = clamp255((data[i] as number) + d);
    data[i + 1] = clamp255((data[i + 1] as number) + d);
    data[i + 2] = clamp255((data[i + 2] as number) + d);
  }
}

// ---------------------------------------------------------------------------
// Blur
// ---------------------------------------------------------------------------

export function gaussianBlur(buf: PixelBuffer, amount: number): void {
  const sigma = amount * 0.025 * shortSide(buf);
  buf.data.set(gaussian(buf.data, buf.width, buf.height, 4, sigma));
}

/** Directional blur along `angle` (degrees). Long blurs are computed at half size (they have no fine detail along the motion). */
export function motionBlur(buf: PixelBuffer, amount: number, angle: number): void {
  const length = amount * 0.08 * shortSide(buf);
  if (length < 1) return;
  if (length > 24 && buf.width > 64 && buf.height > 64) {
    const small = downscale(buf.data, buf.width, buf.height, 4, 2);
    const smallBuf: PixelBuffer = { data: Uint8ClampedArray.from(small.data), width: small.w, height: small.h };
    motionLine(smallBuf, length / 2, angle);
    upscaleInto(Float32Array.from(smallBuf.data), small.w, small.h, buf.data, buf.width, buf.height, 4);
    return;
  }
  motionLine(buf, length, angle);
}

function motionLine(buf: PixelBuffer, length: number, angle: number): void {
  const { width: w, height: h, data } = buf;
  const taps = Math.max(2, Math.min(24, Math.round(length)));
  const rad = (angle * Math.PI) / 180;
  const dx = Math.cos(rad);
  const dy = -Math.sin(rad);
  const offsets: number[] = [];
  for (let t = 0; t < taps; t++) {
    const s = (t / (taps - 1) - 0.5) * length;
    offsets.push(Math.round(s * dx), Math.round(s * dy));
  }
  const src = data.slice();
  const norm = 1 / taps;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let t = 0; t < offsets.length; t += 2) {
        let sx = x + (offsets[t] as number);
        let sy = y + (offsets[t + 1] as number);
        sx = sx < 0 ? 0 : sx >= w ? w - 1 : sx;
        sy = sy < 0 ? 0 : sy >= h ? h - 1 : sy;
        const j = (sy * w + sx) * 4;
        r += src[j] as number;
        g += src[j + 1] as number;
        b += src[j + 2] as number;
        a += src[j + 3] as number;
      }
      const i = (y * w + x) * 4;
      data[i] = r * norm;
      data[i + 1] = g * norm;
      data[i + 2] = b * norm;
      data[i + 3] = a * norm;
    }
  }
  // Smooth the gaps between taps.
  const spacing = length / taps;
  if (spacing > 1) data.set(blurPlane(data, w, h, 4, spacing / 2));
}

/** Miniature look: a sharp horizontal band, blurred above and below. */
export function tiltShift(buf: PixelBuffer, amount: number, position: number, size: number): void {
  const { width: w, height: h, data } = buf;
  const blurred = gaussian(data, w, h, 4, amount * 0.02 * shortSide(buf));
  const half = size / 2;
  const feather = 0.12 + size * 0.2;
  for (let y = 0; y < h; y++) {
    const d = Math.abs((y + 0.5) / h - position) - half;
    const t = smoothstep(0, feather, d);
    if (t === 0) continue;
    const row = y * w * 4;
    for (let i = row; i < row + w * 4; i++) data[i] = (data[i] as number) + ((blurred[i] as number) - (data[i] as number)) * t;
  }
}

// ---------------------------------------------------------------------------
// Vignette and grain
// ---------------------------------------------------------------------------

export function vignette(buf: PixelBuffer, amount: number, size: number, feather: number): void {
  if (amount === 0) return;
  const { width: w, height: h, data } = buf;
  const inner = size * 0.9;
  const outer = inner + 0.05 + feather * (1.1 - inner);
  for (let y = 0; y < h; y++) {
    const ny = ((y + 0.5) / h - 0.5) * 2;
    for (let x = 0; x < w; x++) {
      const nx = ((x + 0.5) / w - 0.5) * 2;
      const d = Math.sqrt((nx * nx + ny * ny) / 2);
      const t = smoothstep(inner, outer, d) * Math.abs(amount);
      if (t === 0) continue;
      const i = (y * w + x) * 4;
      for (let c = 0; c < 3; c++) {
        const v = data[i + c] as number;
        data[i + c] = amount < 0 ? v * (1 - t) : v + (255 - v) * t;
      }
    }
  }
}

/** Deterministic hash noise in −1..1 for an integer cell. */
function hashNoise(x: number, y: number): number {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return ((h >>> 0) / 4294967295) * 2 - 1;
}

/** Film grain: monochrome noise, strongest in the mid-tones. Grain size is relative to the image. */
export function grain(buf: PixelBuffer, amount: number, size: number): void {
  if (amount <= 0) return;
  const { width: w, height: h, data } = buf;
  const cell = Math.max(1, (0.4 + size * 2.6) * (shortSide(buf) / 1000));
  const strength = amount * 70;
  for (let y = 0; y < h; y++) {
    const fy = y / cell;
    const y0 = Math.floor(fy);
    const ty = fy - y0;
    for (let x = 0; x < w; x++) {
      const fx = x / cell;
      const x0 = Math.floor(fx);
      const tx = fx - x0;
      const n0 = hashNoise(x0, y0) * (1 - tx) + hashNoise(x0 + 1, y0) * tx;
      const n1 = hashNoise(x0, y0 + 1) * (1 - tx) + hashNoise(x0 + 1, y0 + 1) * tx;
      const n = n0 * (1 - ty) + n1 * ty;
      const i = (y * w + x) * 4;
      const l = (0.2126 * (data[i] as number) + 0.7152 * (data[i + 1] as number) + 0.0722 * (data[i + 2] as number)) / 255;
      const d = n * strength * (1 - Math.abs(2 * l - 1) * 0.6);
      data[i] = clamp255((data[i] as number) + d);
      data[i + 1] = clamp255((data[i + 1] as number) + d);
      data[i + 2] = clamp255((data[i + 2] as number) + d);
    }
  }
}

// ---------------------------------------------------------------------------
// Art styles
// ---------------------------------------------------------------------------

/** Mean of the (2·floor(size/2)+1)² window centred on each pixel (edges clamped), written into `out`. */
function windowMean<T extends Plane>(src: Plane, w: number, h: number, ch: number, size: number, out: T): T {
  const r = Math.max(1, Math.floor(size / 2));
  const tmp = new Float32Array(src.length);
  boxH(src, tmp, w, h, ch, r);
  boxV(tmp, out, w, h, ch, r);
  return out;
}

/**
 * Kuwahara filter: each pixel takes the mean colour of the least-varied of its four
 * neighbouring quadrants. Flattens texture into brush-like strokes but keeps edges.
 */
export function kuwahara(buf: PixelBuffer, radius: number): void {
  const { width: w, height: h, data } = buf;
  const r = Math.max(1, Math.round(radius));
  const l = lumaPlane(buf);
  const l2 = new Float32Array(l.length);
  for (let p = 0; p < l.length; p++) l2[p] = (l[p] as number) * (l[p] as number);
  const size = r + 1;
  // Each quadrant is a window centred `half` pixels away diagonally, so it ends at the pixel.
  const meanL = windowMean(l, w, h, 1, size, new Float32Array(l.length));
  const meanL2 = windowMean(l2, w, h, 1, size, new Float32Array(l.length));
  const meanRGB = windowMean(data, w, h, 4, size, new Uint8ClampedArray(data.length));
  const half = Math.floor(size / 2);
  const cx = (x: number) => (x < 0 ? 0 : x >= w ? w - 1 : x);
  const cy = (y: number) => (y < 0 ? 0 : y >= h ? h - 1 : y);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      // Centres of the four quadrant windows.
      let best = 0;
      let bestVar = Infinity;
      for (let q = 0; q < 4; q++) {
        const qx = cx(x + (q & 1 ? half : -half));
        const qy = cy(y + (q & 2 ? half : -half));
        const p = qy * w + qx;
        const m = meanL[p] as number;
        const v = (meanL2[p] as number) - m * m;
        if (v < bestVar) {
          bestVar = v;
          best = p;
        }
      }
      const i = (y * w + x) * 4;
      data[i] = meanRGB[best * 4] as number;
      data[i + 1] = meanRGB[best * 4 + 1] as number;
      data[i + 2] = meanRGB[best * 4 + 2] as number;
    }
  }
}

/** Pencil lines: brightness divided by its blurred copy (colour-dodge sketch). 0 = line, 1 = paper. */
function sketchLines(buf: PixelBuffer, sigmaRel: number, darkness: number): Float32Array {
  const l = lumaPlane(buf);
  const blurred = blurPlane(l, buf.width, buf.height, 1, Math.max(1, shortSide(buf) * sigmaRel));
  const out = new Float32Array(l.length);
  for (let p = 0; p < l.length; p++) {
    const v = Math.min(1, ((l[p] as number) + 1) / ((blurred[p] as number) + 1));
    out[p] = v ** darkness;
  }
  return out;
}

function posterize(buf: PixelBuffer, levels: number): void {
  const { data } = buf;
  const step = 255 / (levels - 1);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = Math.round((data[i] as number) / step) * step;
    data[i + 1] = Math.round((data[i + 1] as number) / step) * step;
    data[i + 2] = Math.round((data[i + 2] as number) / step) * step;
  }
}

function pixelate(buf: PixelBuffer, block: number): void {
  const { width: w, height: h, data } = buf;
  const s = Math.max(2, Math.round(block));
  for (let by = 0; by < h; by += s) {
    for (let bx = 0; bx < w; bx += s) {
      const ye = Math.min(h, by + s);
      const xe = Math.min(w, bx + s);
      let r = 0;
      let g = 0;
      let b = 0;
      let n = 0;
      for (let y = by; y < ye; y++) {
        for (let x = bx; x < xe; x++) {
          const i = (y * w + x) * 4;
          r += data[i] as number;
          g += data[i + 1] as number;
          b += data[i + 2] as number;
          n++;
        }
      }
      for (let y = by; y < ye; y++) {
        for (let x = bx; x < xe; x++) {
          const i = (y * w + x) * 4;
          data[i] = r / n;
          data[i + 1] = g / n;
          data[i + 2] = b / n;
        }
      }
    }
  }
}

function saturateBuf(buf: PixelBuffer, k: number, lift = 0): void {
  const { data } = buf;
  for (let i = 0; i < data.length; i += 4) {
    const l = 0.2126 * (data[i] as number) + 0.7152 * (data[i + 1] as number) + 0.0722 * (data[i + 2] as number);
    for (let c = 0; c < 3; c++) {
      const v = l + ((data[i + c] as number) - l) * k;
      data[i + c] = clamp255(v + (255 - v) * lift);
    }
  }
}

function multiplyLines(buf: PixelBuffer, lines: Float32Array, strength: number): void {
  const { data } = buf;
  for (let p = 0, i = 0; p < lines.length; p++, i += 4) {
    const m = 1 - (1 - (lines[p] as number)) * strength;
    data[i] = (data[i] as number) * m;
    data[i + 1] = (data[i + 1] as number) * m;
    data[i + 2] = (data[i + 2] as number) * m;
  }
}

/** Runs `fn` on a copy no larger than `max`, then scales the result back up into `buf`. */
function atMostSize(buf: PixelBuffer, max: number, fn: (b: PixelBuffer) => void): void {
  const f = Math.ceil(Math.max(buf.width, buf.height) / max);
  if (f <= 1) {
    fn(buf);
    return;
  }
  const small = downscale(buf.data, buf.width, buf.height, 4, f);
  const smallBuf: PixelBuffer = { data: Uint8ClampedArray.from(small.data), width: small.w, height: small.h };
  fn(smallBuf);
  const alpha = buf.data.slice();
  upscaleInto(Float32Array.from(smallBuf.data), small.w, small.h, buf.data, buf.width, buf.height, 4);
  for (let i = 3; i < alpha.length; i += 4) buf.data[i] = alpha[i] as number;
}

/** Applies an art style, mixed with the input by `strength` (0..1). */
export function artStyle(buf: PixelBuffer, style: ArtStyle, strength: number): void {
  if (strength <= 0) return;
  const original = buf.data.slice();
  const s = shortSide(buf);
  switch (style) {
    case "sketch": {
      const lines = sketchLines(buf, 0.006, 2.2);
      const { data } = buf;
      for (let p = 0, i = 0; p < lines.length; p++, i += 4) {
        const v = (lines[p] as number) * 255;
        data[i] = v;
        data[i + 1] = v;
        data[i + 2] = v * 0.97;
      }
      break;
    }
    case "oil":
      atMostSize(buf, ART_MAX_SIZE, (b) => {
        kuwahara(b, Math.max(2, shortSide(b) * 0.007));
        saturateBuf(b, 1.15);
      });
      break;
    case "cartoon": {
      const lines = sketchLines(buf, 0.004, 6);
      for (let p = 0; p < lines.length; p++) lines[p] = (lines[p] as number) < 0.55 ? 0 : 1;
      atMostSize(buf, ART_MAX_SIZE, (b) => {
        kuwahara(b, Math.max(2, shortSide(b) * 0.004));
        posterize(b, 6);
        saturateBuf(b, 1.25);
      });
      multiplyLines(buf, lines, 0.9);
      break;
    }
    case "watercolor": {
      const lines = sketchLines(buf, 0.01, 1.5);
      atMostSize(buf, ART_MAX_SIZE, (b) => {
        kuwahara(b, Math.max(2, shortSide(b) * 0.009));
        saturateBuf(b, 1.1, 0.08);
      });
      multiplyLines(buf, lines, 0.45);
      grain(buf, 0.12, 1);
      break;
    }
    case "posterize":
      posterize(buf, 5);
      break;
    case "pixelate":
      pixelate(buf, s * 0.015);
      break;
  }
  if (strength < 1) {
    const { data } = buf;
    for (let i = 0; i < data.length; i++) data[i] = (original[i] as number) + ((data[i] as number) - (original[i] as number)) * strength;
  }
}

// ---------------------------------------------------------------------------
// Whole spatial stage
// ---------------------------------------------------------------------------

/** Applies the spatial stage of `p` to `buf` in place: art → clarity → sharpen → blur → vignette → grain. */
export function applySpatial(buf: PixelBuffer, p: FilterParams): void {
  if (p.art) artStyle(buf, p.art.style, p.art.strength);
  if (p.clarity) clarity(buf, p.clarity);
  if (p.sharpen > 0) sharpen(buf, p.sharpen);
  if (p.blur) {
    const b = p.blur;
    if (b.kind === "gaussian") gaussianBlur(buf, b.amount);
    else if (b.kind === "motion") motionBlur(buf, b.amount, b.angle);
    else tiltShift(buf, b.amount, b.position, b.size);
  }
  if (p.vignette) vignette(buf, p.vignette.amount, p.vignette.size, p.vignette.feather);
  if (p.grain) grain(buf, p.grain.amount, p.grain.size);
}
