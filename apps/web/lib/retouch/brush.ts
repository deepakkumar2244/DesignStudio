/**
 * Retouch brushes on RGBA pixels (pure functions, no DOM; unit-tested).
 *
 * A stroke always works from the pixels as they were when the stroke began ("base"), and keeps the
 * strongest brush weight each pixel has received, so going over the same spot within one stroke does
 * not build up. Base pixels are copied lazily per 64 px tile the first time the stroke writes there;
 * those copies are also the undo data for the stroke.
 */

export interface PixelImage {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface BrushOptions {
  /** Radius in image pixels. */
  radius: number;
  /** 0 = very soft edge, 1 = hard edge. */
  hardness: number;
  /** 0..1 */
  strength: number;
}

export type PaintOp =
  | { kind: "dodge" | "burn" | "saturate" | "desaturate" }
  | { kind: "sharpen"; blurred: Uint8ClampedArray }
  | { kind: "clone"; dx: number; dy: number };

/** Saved pixels of the tiles a stroke changed, to undo it. */
export interface TilePatch {
  x: number;
  y: number;
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

const TILE = 64;

/** Brush weight at distance d from the centre: 1 inside the hard core, smooth fall-off to 0 at the radius. */
export function dabWeight(d: number, radius: number, hardness: number): number {
  if (d >= radius) return 0;
  const core = radius * Math.min(0.99, Math.max(0, hardness));
  if (d <= core) return 1;
  const t = (d - core) / (radius - core);
  return 1 - t * t * (3 - 2 * t);
}

export function unionRect(a: Rect | null, b: Rect | null): Rect | null {
  if (!a) return b;
  if (!b) return a;
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, width: Math.max(a.x + a.width, b.x + b.width) - x, height: Math.max(a.y + a.height, b.y + b.height) - y };
}

/** Lookup tables for the tone brushes (gamma curves keep black and white in place). */
const DODGE = new Uint8ClampedArray(256);
const BURN = new Uint8ClampedArray(256);
for (let v = 0; v < 256; v++) {
  DODGE[v] = Math.round(255 * Math.pow(v / 255, 0.6));
  BURN[v] = Math.round(255 * Math.pow(v / 255, 1.6));
}

export function applyTilePatches(img: PixelImage, patches: readonly TilePatch[]): Rect | null {
  let dirty: Rect | null = null;
  for (const p of patches) {
    for (let row = 0; row < p.height; row++) {
      const src = row * p.width * 4;
      img.data.set(p.data.subarray(src, src + p.width * 4), ((p.y + row) * img.width + p.x) * 4);
    }
    dirty = unionRect(dirty, p);
  }
  return dirty;
}

/** The current pixels of the given patches' areas (to redo after an undo). */
export function capturePatches(img: PixelImage, like: readonly TilePatch[]): TilePatch[] {
  return like.map((p) => {
    const data = new Uint8ClampedArray(p.width * p.height * 4);
    for (let row = 0; row < p.height; row++) {
      const start = ((p.y + row) * img.width + p.x) * 4;
      data.set(img.data.subarray(start, start + p.width * 4), row * p.width * 4);
    }
    return { ...p, data };
  });
}

/** Shared tile bookkeeping for a stroke: lazy copies of the base pixels and the stroke mask. */
class StrokeBase {
  protected readonly tiles = new Map<number, Uint8ClampedArray>();
  protected readonly tilesX: number;
  /** Strongest brush weight per pixel in this stroke (0..1), only inside touched tiles. */
  protected readonly mask = new Map<number, Float32Array>();
  protected dirty: Rect | null = null;

  constructor(protected readonly img: PixelImage) {
    this.tilesX = Math.ceil(img.width / TILE);
  }

  protected tileOf(x: number, y: number): number {
    return Math.floor(y / TILE) * this.tilesX + Math.floor(x / TILE);
  }

  /** Copies the tile's pixels before the stroke first changes it. */
  protected touch(tile: number): void {
    if (this.tiles.has(tile)) return;
    const { width, height, data } = this.img;
    const tx = (tile % this.tilesX) * TILE;
    const ty = Math.floor(tile / this.tilesX) * TILE;
    const w = Math.min(TILE, width - tx);
    const h = Math.min(TILE, height - ty);
    const copy = new Uint8ClampedArray(w * h * 4);
    for (let row = 0; row < h; row++) {
      const start = ((ty + row) * width + tx) * 4;
      copy.set(data.subarray(start, start + w * 4), row * w * 4);
    }
    this.tiles.set(tile, copy);
    this.mask.set(tile, new Float32Array(w * h));
  }

  /** Index into a tile array for pixel (x, y). */
  protected local(x: number, y: number): number {
    const tx = Math.floor(x / TILE) * TILE;
    const ty = Math.floor(y / TILE) * TILE;
    const w = Math.min(TILE, this.img.width - tx);
    return (y - ty) * w + (x - tx);
  }

  /** The pixel as it was when the stroke started (channel c). */
  protected base(x: number, y: number, c: number): number {
    const tile = this.tiles.get(this.tileOf(x, y));
    if (tile) return tile[this.local(x, y) * 4 + c] ?? 0;
    return this.img.data[(y * this.img.width + x) * 4 + c] ?? 0;
  }

  /**
   * Stamps one dab into the stroke mask and calls `visit` for every pixel whose weight grew, with
   * that pixel's base copy (`tile`, index `li` * 4). Returns the dab's pixel rectangle.
   */
  protected stampMask(
    cx: number,
    cy: number,
    brush: BrushOptions,
    visit: (x: number, y: number, weight: number, tile: Uint8ClampedArray, li: number) => void,
  ): Rect | null {
    const { width, height } = this.img;
    const r = Math.max(0.5, brush.radius);
    const r2 = r * r;
    const x0 = Math.max(0, Math.floor(cx - r));
    const y0 = Math.max(0, Math.floor(cy - r));
    const x1 = Math.min(width - 1, Math.ceil(cx + r));
    const y1 = Math.min(height - 1, Math.ceil(cy + r));
    if (x0 > x1 || y0 > y1) return null;
    let lastTile = -1;
    let base: Uint8ClampedArray | undefined;
    let mask: Float32Array | undefined;
    let tx = 0;
    let ty = 0;
    let tw = 0;
    for (let y = y0; y <= y1; y++) {
      const dy = y + 0.5 - cy;
      const rowTile = Math.floor(y / TILE) * this.tilesX;
      for (let x = x0; x <= x1; x++) {
        const dx = x + 0.5 - cx;
        const d2 = dx * dx + dy * dy;
        if (d2 >= r2) continue;
        const w = dabWeight(Math.sqrt(d2), r, brush.hardness) * brush.strength;
        if (w <= 0) continue;
        const tile = rowTile + Math.floor(x / TILE);
        if (tile !== lastTile) {
          this.touch(tile);
          base = this.tiles.get(tile);
          mask = this.mask.get(tile);
          tx = (tile % this.tilesX) * TILE;
          ty = Math.floor(tile / this.tilesX) * TILE;
          tw = Math.min(TILE, width - tx);
          lastTile = tile;
        }
        if (!base || !mask) continue;
        const li = (y - ty) * tw + (x - tx);
        if (w <= (mask[li] ?? 0)) continue;
        mask[li] = w;
        visit(x, y, w, base, li);
      }
    }
    const rect = { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
    this.dirty = unionRect(this.dirty, rect);
    return rect;
  }

  /** Calls `dab` along the segment with spacing of a quarter radius. */
  protected walk(x0: number, y0: number, x1: number, y1: number, radius: number, dab: (x: number, y: number) => Rect | null): Rect | null {
    const step = Math.max(1, radius / 4);
    const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / step));
    let dirty: Rect | null = null;
    for (let i = 1; i <= n; i++) dirty = unionRect(dirty, dab(x0 + ((x1 - x0) * i) / n, y0 + ((y1 - y0) * i) / n));
    return dirty;
  }

  /** The undo data: the original pixels of every tile this stroke changed. */
  patches(): TilePatch[] {
    const out: TilePatch[] = [];
    for (const [tile, data] of this.tiles) {
      const x = (tile % this.tilesX) * TILE;
      const y = Math.floor(tile / this.tilesX) * TILE;
      out.push({ x, y, width: Math.min(TILE, this.img.width - x), height: Math.min(TILE, this.img.height - y), data });
    }
    return out;
  }

  get changed(): Rect | null {
    return this.dirty;
  }
}

/** Dodge, burn, saturation, sharpen and clone: the result shows while painting. */
export class PaintStroke extends StrokeBase {
  constructor(
    img: PixelImage,
    private readonly op: PaintOp,
    private readonly brush: BrushOptions,
  ) {
    super(img);
  }

  dab(cx: number, cy: number): Rect | null {
    const { width, height, data } = this.img;
    const op = this.op;
    return this.stampMask(cx, cy, this.brush, (x, y, w, tile, li) => {
      const o = (y * width + x) * 4;
      const t = li * 4;
      const r = tile[t] ?? 0;
      const g = tile[t + 1] ?? 0;
      const b = tile[t + 2] ?? 0;
      let tr = r;
      let tg = g;
      let tb = b;
      switch (op.kind) {
        case "dodge":
          tr = DODGE[r] ?? r;
          tg = DODGE[g] ?? g;
          tb = DODGE[b] ?? b;
          break;
        case "burn":
          tr = BURN[r] ?? r;
          tg = BURN[g] ?? g;
          tb = BURN[b] ?? b;
          break;
        case "saturate":
        case "desaturate": {
          const l = 0.299 * r + 0.587 * g + 0.114 * b;
          const k = op.kind === "saturate" ? 1.8 : 0;
          tr = l + (r - l) * k;
          tg = l + (g - l) * k;
          tb = l + (b - l) * k;
          break;
        }
        case "sharpen":
          tr = r + 1.6 * (r - (op.blurred[o] ?? r));
          tg = g + 1.6 * (g - (op.blurred[o + 1] ?? g));
          tb = b + 1.6 * (b - (op.blurred[o + 2] ?? b));
          break;
        case "clone": {
          const sx = Math.round(x + op.dx);
          const sy = Math.round(y + op.dy);
          if (sx < 0 || sy < 0 || sx >= width || sy >= height) return;
          tr = this.base(sx, sy, 0);
          tg = this.base(sx, sy, 1);
          tb = this.base(sx, sy, 2);
          // Clone the transparency too, so cloning onto a cut-out edge works.
          const a = tile[t + 3] ?? 255;
          data[o + 3] = a + (this.base(sx, sy, 3) - a) * w;
          break;
        }
      }
      data[o] = r + (tr - r) * w;
      data[o + 1] = g + (tg - g) * w;
      data[o + 2] = b + (tb - b) * w;
    });
  }

  line(x0: number, y0: number, x1: number, y1: number): Rect | null {
    return this.walk(x0, y0, x1, y1, this.brush.radius, (x, y) => this.dab(x, y));
  }
}

/**
 * Spot healing: paint over a blemish; on release the area is filled from the best matching nearby
 * patch, and its colour is blended into the surroundings by solving a smooth correction field
 * (membrane / Laplace interpolation of the border difference on a small grid).
 */
export class HealStroke extends StrokeBase {
  constructor(
    img: PixelImage,
    private readonly brush: BrushOptions,
  ) {
    super(img);
  }

  /** Marks the area to heal (no pixels change until `finish`). */
  dab(cx: number, cy: number): Rect | null {
    return this.stampMask(cx, cy, { ...this.brush, strength: 1 }, () => undefined);
  }

  line(x0: number, y0: number, x1: number, y1: number): Rect | null {
    return this.walk(x0, y0, x1, y1, this.brush.radius, (x, y) => this.dab(x, y));
  }

  /** Mask weight 0..1 of pixel (x, y) in this stroke. */
  weight(x: number, y: number): number {
    const m = this.mask.get(this.tileOf(x, y));
    return m ? (m[this.local(x, y)] ?? 0) : 0;
  }

  /** Heals the painted area; returns the changed rectangle (null if nothing was painted). */
  finish(): Rect | null {
    const area = this.dirty;
    if (!area) return null;
    const { width, height, data } = this.img;
    const band = Math.max(2, Math.round(this.brush.radius * 0.35));
    // The region plus a border band around it, clamped to the image.
    const rx = Math.max(0, area.x - band);
    const ry = Math.max(0, area.y - band);
    const rw = Math.min(width, area.x + area.width + band) - rx;
    const rh = Math.min(height, area.y + area.height + band) - ry;
    const inside = (x: number, y: number) => this.weight(x, y) > 0.02;

    // Border band pixels: near the painted area but not in it.
    const ring: number[] = [];
    const ringStep = Math.max(1, Math.floor(Math.sqrt((rw * rh) / 4000)));
    for (let y = ry; y < ry + rh; y += ringStep) {
      for (let x = rx; x < rx + rw; x += ringStep) if (!inside(x, y)) ring.push(x, y);
    }

    // Best source offset: around the area, where the border band matches best.
    const size = Math.max(area.width, area.height);
    let best: [number, number] | null = null;
    let bestCost = Infinity;
    for (const dist of [1.15, 1.6, 2.2, 3]) {
      for (let k = 0; k < 16; k++) {
        const a = (k / 16) * Math.PI * 2;
        const dx = Math.round(Math.cos(a) * size * dist);
        const dy = Math.round(Math.sin(a) * size * dist);
        if (rx + dx < 0 || ry + dy < 0 || rx + rw + dx > width || ry + rh + dy > height) continue;
        // The source must not overlap the painted area (or it would copy the blemish).
        if (Math.abs(dx) < area.width + band && Math.abs(dy) < area.height + band) continue;
        let cost = 0;
        for (let i = 0; i < ring.length && cost < bestCost; i += 2) {
          const x = ring[i] ?? 0;
          const y = ring[i + 1] ?? 0;
          for (let c = 0; c < 3; c++) {
            const d = this.base(x, y, c) - this.base(x + dx, y + dy, c);
            cost += d * d;
          }
        }
        // Prefer nearer sources a little (similar lighting).
        cost *= 1 + 0.05 * dist;
        if (cost < bestCost) {
          bestCost = cost;
          best = [dx, dy];
        }
      }
    }
    if (!best) return null;
    const [dx, dy] = best;

    // Correction field on a small grid: fixed to (dest - src) on the border, smooth inside.
    const f = Math.max(1, Math.ceil(Math.max(rw, rh) / 48));
    const gw = Math.ceil(rw / f);
    const gh = Math.ceil(rh / f);
    const fixed = new Uint8Array(gw * gh);
    const field = [new Float32Array(gw * gh), new Float32Array(gw * gh), new Float32Array(gw * gh)] as const;
    for (let gy = 0; gy < gh; gy++) {
      for (let gx = 0; gx < gw; gx++) {
        const x = Math.min(rx + rw - 1, rx + gx * f + (f >> 1));
        const y = Math.min(ry + rh - 1, ry + gy * f + (f >> 1));
        const edge = gx === 0 || gy === 0 || gx === gw - 1 || gy === gh - 1;
        if (edge || !inside(x, y)) {
          const gi = gy * gw + gx;
          fixed[gi] = 1;
          for (const c of [0, 1, 2] as const) field[c][gi] = this.base(x, y, c) - this.base(x + dx, y + dy, c);
        }
      }
    }
    for (let iter = 0; iter < 300; iter++) {
      for (let gy = 1; gy < gh - 1; gy++) {
        for (let gx = 1; gx < gw - 1; gx++) {
          const gi = gy * gw + gx;
          if (fixed[gi]) continue;
          for (const c of [0, 1, 2] as const) {
            const fc = field[c];
            fc[gi] = ((fc[gi - 1] ?? 0) + (fc[gi + 1] ?? 0) + (fc[gi - gw] ?? 0) + (fc[gi + gw] ?? 0)) / 4;
          }
        }
      }
    }
    const sample = (c: 0 | 1 | 2, x: number, y: number) => {
      const fx = Math.min(gw - 1, Math.max(0, (x - rx - (f >> 1)) / f));
      const fy = Math.min(gh - 1, Math.max(0, (y - ry - (f >> 1)) / f));
      const x0 = Math.floor(fx);
      const y0 = Math.floor(fy);
      const x1 = Math.min(gw - 1, x0 + 1);
      const y1 = Math.min(gh - 1, y0 + 1);
      const tx = fx - x0;
      const ty = fy - y0;
      const fc = field[c];
      const top = (fc[y0 * gw + x0] ?? 0) * (1 - tx) + (fc[y0 * gw + x1] ?? 0) * tx;
      const bottom = (fc[y1 * gw + x0] ?? 0) * (1 - tx) + (fc[y1 * gw + x1] ?? 0) * tx;
      return top * (1 - ty) + bottom * ty;
    };

    for (let y = area.y; y < area.y + area.height; y++) {
      for (let x = area.x; x < area.x + area.width; x++) {
        const w = this.weight(x, y);
        if (w <= 0) continue;
        const o = (y * width + x) * 4;
        for (const c of [0, 1, 2] as const) {
          const healed = this.base(x + dx, y + dy, c) + sample(c, x, y);
          const orig = this.base(x, y, c);
          data[o + c] = orig + (healed - orig) * w;
        }
      }
    }
    return area;
  }
}

/** Box blur of the RGB channels (radius r, two passes ≈ Gaussian), for the sharpen brush. */
export function boxBlur(img: PixelImage, r = 1, passes = 2): Uint8ClampedArray {
  const { width: w, height: h } = img;
  const src = Float32Array.from(img.data);
  const tmp = new Float32Array(src.length);
  const size = 2 * r + 1;
  for (let pass = 0; pass < passes; pass++) {
    // Horizontal
    for (let y = 0; y < h; y++) {
      for (let c = 0; c < 3; c++) {
        let acc = 0;
        for (let k = -r; k <= r; k++) acc += src[(y * w + Math.min(w - 1, Math.max(0, k))) * 4 + c] ?? 0;
        for (let x = 0; x < w; x++) {
          tmp[(y * w + x) * 4 + c] = acc / size;
          const add = Math.min(w - 1, x + r + 1);
          const sub = Math.max(0, x - r);
          acc += (src[(y * w + add) * 4 + c] ?? 0) - (src[(y * w + sub) * 4 + c] ?? 0);
        }
      }
    }
    // Vertical
    for (let x = 0; x < w; x++) {
      for (let c = 0; c < 3; c++) {
        let acc = 0;
        for (let k = -r; k <= r; k++) acc += tmp[(Math.min(h - 1, Math.max(0, k)) * w + x) * 4 + c] ?? 0;
        for (let y = 0; y < h; y++) {
          src[(y * w + x) * 4 + c] = acc / size;
          const add = Math.min(h - 1, y + r + 1);
          const sub = Math.max(0, y - r);
          acc += (tmp[(add * w + x) * 4 + c] ?? 0) - (tmp[(sub * w + x) * 4 + c] ?? 0);
        }
      }
    }
  }
  const out = new Uint8ClampedArray(img.data.length);
  for (let i = 0; i < out.length; i++) out[i] = i % 4 === 3 ? (img.data[i] ?? 255) : Math.round(src[i] ?? 0);
  return out;
}
