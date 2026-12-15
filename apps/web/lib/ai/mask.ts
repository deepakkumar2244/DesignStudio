/**
 * Selection masks shared by every AI tool: one byte per pixel, 0 = not selected, 255 = selected.
 * Pure functions on typed arrays so they are easy to test and can move into a worker.
 */

export interface MaskBuffer {
  width: number;
  height: number;
  data: Uint8ClampedArray<ArrayBuffer>;
}

export interface Point {
  x: number;
  y: number;
}

export type BrushMode = "paint" | "erase";

export function createMask(width: number, height: number, fill = 0): MaskBuffer {
  const data = new Uint8ClampedArray(width * height);
  if (fill) data.fill(fill);
  return { width, height, data };
}

export function cloneMask(mask: MaskBuffer): MaskBuffer {
  return { width: mask.width, height: mask.height, data: new Uint8ClampedArray(mask.data) };
}

export function isMaskEmpty(mask: MaskBuffer): boolean {
  for (let i = 0; i < mask.data.length; i++) if (mask.data[i]! > 0) return false;
  return true;
}

/** Fraction of the image that is selected (0..1, soft pixels count partly). */
export function maskCoverage(mask: MaskBuffer): number {
  let sum = 0;
  for (let i = 0; i < mask.data.length; i++) sum += mask.data[i]!;
  return mask.data.length ? sum / (255 * mask.data.length) : 0;
}

export function maskBBox(mask: MaskBuffer, threshold = 128): { x: number; y: number; width: number; height: number } | null {
  let x0 = mask.width;
  let y0 = mask.height;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < mask.height; y++) {
    const row = y * mask.width;
    for (let x = 0; x < mask.width; x++) {
      if (mask.data[row + x]! >= threshold) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  return x1 < 0 ? null : { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
}

function combine(mask: MaskBuffer, index: number, value: number, mode: BrushMode): void {
  const old = mask.data[index]!;
  mask.data[index] = mode === "paint" ? Math.max(old, value) : Math.min(old, 255 - value);
}

export function fillRect(mask: MaskBuffer, x: number, y: number, width: number, height: number, mode: BrushMode = "paint"): void {
  const xa = Math.max(0, Math.floor(Math.min(x, x + width)));
  const xb = Math.min(mask.width, Math.ceil(Math.max(x, x + width)));
  const ya = Math.max(0, Math.floor(Math.min(y, y + height)));
  const yb = Math.min(mask.height, Math.ceil(Math.max(y, y + height)));
  for (let py = ya; py < yb; py++) for (let px = xa; px < xb; px++) combine(mask, py * mask.width + px, 255, mode);
}

/** Lasso / polygon fill (even-odd rule, pixel centres). */
export function fillPolygon(mask: MaskBuffer, points: readonly Point[], mode: BrushMode = "paint"): void {
  if (points.length < 3) return;
  const ys = points.map((p) => p.y);
  const yStart = Math.max(0, Math.floor(Math.min(...ys)));
  const yEnd = Math.min(mask.height - 1, Math.ceil(Math.max(...ys)));
  const xs: number[] = [];
  for (let y = yStart; y <= yEnd; y++) {
    const cy = y + 0.5;
    xs.length = 0;
    for (let i = 0; i < points.length; i++) {
      const a = points[i]!;
      const b = points[(i + 1) % points.length]!;
      if (a.y <= cy !== b.y <= cy) xs.push(a.x + ((cy - a.y) / (b.y - a.y)) * (b.x - a.x));
    }
    xs.sort((p, q) => p - q);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const xa = Math.max(0, Math.ceil(xs[k]! - 0.5));
      const xb = Math.min(mask.width - 1, Math.floor(xs[k + 1]! - 0.5));
      for (let x = xa; x <= xb; x++) combine(mask, y * mask.width + x, 255, mode);
    }
  }
}

/** One round brush dab. hardness 1 = hard edge, 0 = soft fall-off from the centre. */
export function stampBrush(mask: MaskBuffer, cx: number, cy: number, radius: number, hardness: number, mode: BrushMode): void {
  if (radius <= 0) return;
  const hard = Math.min(1, Math.max(0, hardness));
  const inner = radius * hard;
  const x0 = Math.max(0, Math.floor(cx - radius));
  const x1 = Math.min(mask.width - 1, Math.ceil(cx + radius));
  const y0 = Math.max(0, Math.floor(cy - radius));
  const y1 = Math.min(mask.height - 1, Math.ceil(cy + radius));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
      if (d > radius) continue;
      const v = d <= inner ? 1 : 1 - (d - inner) / Math.max(1e-6, radius - inner);
      combine(mask, y * mask.width + x, Math.round(v * 255), mode);
    }
  }
}

/** Brush stroke from `a` to `b` with dabs every quarter radius. */
export function strokeBrush(mask: MaskBuffer, a: Point, b: Point, radius: number, hardness: number, mode: BrushMode): void {
  const dist = Math.hypot(b.x - a.x, b.y - a.y);
  const step = Math.max(1, radius / 4);
  const n = Math.max(1, Math.ceil(dist / step));
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    stampBrush(mask, a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, radius, hardness, mode);
  }
}

export function invertMask(mask: MaskBuffer): MaskBuffer {
  const out = cloneMask(mask);
  for (let i = 0; i < out.data.length; i++) out.data[i] = 255 - out.data[i]!;
  return out;
}

function boxBlur1D(src: Float32Array, dst: Float32Array, w: number, h: number, r: number, horizontal: boolean): void {
  const len = horizontal ? w : h;
  const lines = horizontal ? h : w;
  const stride = horizontal ? 1 : w;
  const lineStep = horizontal ? w : 1;
  const norm = 1 / (2 * r + 1);
  for (let line = 0; line < lines; line++) {
    const base = line * lineStep;
    let acc = 0;
    for (let k = -r; k <= r; k++) acc += src[base + Math.min(len - 1, Math.max(0, k)) * stride]!;
    for (let i = 0; i < len; i++) {
      dst[base + i * stride] = acc * norm;
      const add = Math.min(len - 1, i + r + 1);
      const sub = Math.max(0, i - r);
      acc += src[base + add * stride]! - src[base + sub * stride]!;
    }
  }
}

/** Soft edges: three box blurs approximate a Gaussian with sigma ≈ radius / 2. */
export function featherMask(mask: MaskBuffer, radius: number): MaskBuffer {
  const out = cloneMask(mask);
  if (radius <= 0) return out;
  const { width: w, height: h } = mask;
  const sigma = radius / 2;
  // Box radius for 3 passes with the same variance as the Gaussian.
  const r = Math.max(1, Math.round((Math.sqrt(4 * sigma * sigma + 1) - 1) / 2));
  let a = Float32Array.from(mask.data);
  let b = new Float32Array(a.length);
  for (let pass = 0; pass < 3; pass++) {
    boxBlur1D(a, b, w, h, r, true);
    [a, b] = [b, a];
    boxBlur1D(a, b, w, h, r, false);
    [a, b] = [b, a];
  }
  for (let i = 0; i < out.data.length; i++) out.data[i] = Math.round(a[i]!);
  return out;
}

function minMax1D(src: Uint8ClampedArray, dst: Uint8ClampedArray, w: number, h: number, r: number, horizontal: boolean, max: boolean): void {
  const len = horizontal ? w : h;
  const lines = horizontal ? h : w;
  const stride = horizontal ? 1 : w;
  const lineStep = horizontal ? w : 1;
  for (let line = 0; line < lines; line++) {
    const base = line * lineStep;
    for (let i = 0; i < len; i++) {
      let v = max ? 0 : 255;
      const a = Math.max(0, i - r);
      const b = Math.min(len - 1, i + r);
      for (let k = a; k <= b; k++) {
        const s = src[base + k * stride]!;
        v = max ? (s > v ? s : v) : s < v ? s : v;
      }
      dst[base + i * stride] = v;
    }
  }
}

/** Positive = grow the selection by `pixels`, negative = shrink it. */
export function growMask(mask: MaskBuffer, pixels: number): MaskBuffer {
  const r = Math.round(Math.abs(pixels));
  if (r === 0) return cloneMask(mask);
  const max = pixels > 0;
  const tmp = new Uint8ClampedArray(mask.data.length);
  const out = createMask(mask.width, mask.height);
  minMax1D(mask.data, tmp, mask.width, mask.height, r, true, max);
  minMax1D(tmp, out.data, mask.width, mask.height, r, false, max);
  return out;
}

/** Bilinear resize (e.g. a preview-size mask to the original image size). */
export function resizeMask(mask: MaskBuffer, width: number, height: number): MaskBuffer {
  if (width === mask.width && height === mask.height) return cloneMask(mask);
  const out = createMask(width, height);
  const sx = mask.width / width;
  const sy = mask.height / height;
  for (let y = 0; y < height; y++) {
    const fy = Math.max(0, Math.min(mask.height - 1, (y + 0.5) * sy - 0.5));
    const y0 = Math.floor(fy);
    const y1 = Math.min(mask.height - 1, y0 + 1);
    const ty = fy - y0;
    for (let x = 0; x < width; x++) {
      const fx = Math.max(0, Math.min(mask.width - 1, (x + 0.5) * sx - 0.5));
      const x0 = Math.floor(fx);
      const x1 = Math.min(mask.width - 1, x0 + 1);
      const tx = fx - x0;
      const top = mask.data[y0 * mask.width + x0]! * (1 - tx) + mask.data[y0 * mask.width + x1]! * tx;
      const bottom = mask.data[y1 * mask.width + x0]! * (1 - tx) + mask.data[y1 * mask.width + x1]! * tx;
      out.data[y * width + x] = Math.round(top * (1 - ty) + bottom * ty);
    }
  }
  return out;
}

/** RGBA pixels for drawing the mask as a coloured overlay (alpha = mask * opacity). */
export function maskToOverlay(mask: MaskBuffer, rgb: readonly [number, number, number], opacity = 0.5): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(mask.data.length * 4);
  for (let i = 0; i < mask.data.length; i++) {
    const o = i * 4;
    out[o] = rgb[0];
    out[o + 1] = rgb[1];
    out[o + 2] = rgb[2];
    out[o + 3] = Math.round(mask.data[i]! * opacity);
  }
  return out;
}

/** Opaque grayscale RGBA pixels (white = selected): what the server expects as a mask PNG. */
export function maskToGrayRGBA(mask: MaskBuffer): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(mask.data.length * 4);
  for (let i = 0; i < mask.data.length; i++) {
    const o = i * 4;
    const v = mask.data[i]!;
    out[o] = v;
    out[o + 1] = v;
    out[o + 2] = v;
    out[o + 3] = 255;
  }
  return out;
}
