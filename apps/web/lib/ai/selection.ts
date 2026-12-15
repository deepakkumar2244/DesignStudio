/**
 * Selections for AI tools: ask the AI service for a mask (subject, click, refine edge), turn result
 * images into masks, and build cut-outs. Browser-only helpers (canvas); the original is never changed.
 */
import { loadImage } from "@/lib/assets/loadImage";
import type { ImageLayer } from "@/lib/schema/project";
import { layerOriginalBlob, maskToPngBlob } from "./layerImage";
import { createMask, resizeMask, type MaskBuffer } from "./mask";
import { createServerProvider } from "./providers/server";
import type { PixelBuffer } from "./magicWand";
import { AIError, type JsonValue, type Tier } from "./types";

function canvas2d(width: number, height: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("No 2D canvas");
  return { canvas, ctx };
}

function toBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Could not encode the image"))), "image/png"));
}

/** Pixels of an image URL drawn at (width, height). */
export async function readPixels(src: string, width: number, height: number): Promise<PixelBuffer> {
  const img = await loadImage(src);
  const { ctx } = canvas2d(width, height);
  ctx.drawImage(img, 0, 0, width, height);
  const d = ctx.getImageData(0, 0, width, height);
  return { width, height, data: d.data };
}

/** Mask from an image: its alpha channel when it has transparency, else its gray value (white = selected). */
export async function imageToMask(blob: Blob, width: number, height: number): Promise<MaskBuffer> {
  const url = URL.createObjectURL(blob);
  try {
    const px = await readPixels(url, width, height);
    const mask = createMask(width, height);
    let transparent = false;
    for (let i = 3; i < px.data.length; i += 4) {
      if (px.data[i]! < 255) {
        transparent = true;
        break;
      }
    }
    for (let i = 0; i < mask.data.length; i++) mask.data[i] = transparent ? px.data[i * 4 + 3]! : px.data[i * 4]!;
    return mask;
  } finally {
    URL.revokeObjectURL(url);
  }
}

// The original PNG of a layer is re-used for every click of a selection session.
const originals = new Map<string, Promise<Blob>>();
function originalOf(layer: ImageLayer): Promise<Blob> {
  const key = layer.props.src;
  let p = originals.get(key);
  if (!p) {
    p = layerOriginalBlob(layer);
    originals.set(key, p);
    if (originals.size > 4) originals.delete(originals.keys().next().value as string);
    p.catch(() => originals.delete(key));
  }
  return p;
}

export interface SelectRequest {
  task: "select-subject" | "select-click" | "refine-edge";
  tier: Tier;
  params?: Record<string, JsonValue>;
  /** Rough selection to refine (refine-edge), at any size. */
  mask?: MaskBuffer;
  signal?: AbortSignal;
}

/** Runs a selection job on the AI service; returns the mask at (width, height). */
export async function serverSelect(layer: ImageLayer, request: SelectRequest, width: number, height: number): Promise<MaskBuffer> {
  const { naturalWidth: nw, naturalHeight: nh } = layer.props;
  const image = await originalOf(layer);
  const mask = request.mask ? await maskToPngBlob(resizeMask(request.mask, nw, nh)) : null;
  const provider = createServerProvider();
  for await (const ev of provider.run({ task: request.task, tier: request.tier, image, mask, params: request.params }, request.signal)) {
    if (ev.type === "result") return imageToMask(ev.image, width, height);
  }
  throw new AIError("The AI service returned no result", "failed");
}

/** The layer's original pixels with the mask as alpha (selection → new transparent layer). */
export async function cutoutBlob(src: string, mask: MaskBuffer): Promise<Blob> {
  const img = await loadImage(src);
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  const full = mask.width === w && mask.height === h ? mask : resizeMask(mask, w, h);
  const { canvas, ctx } = canvas2d(w, h);
  ctx.drawImage(img, 0, 0);
  const d = ctx.getImageData(0, 0, w, h);
  for (let i = 0; i < full.data.length; i++) d.data[i * 4 + 3] = Math.round((d.data[i * 4 + 3]! * full.data[i]!) / 255);
  ctx.putImageData(d, 0, 0);
  return toBlob(canvas);
}

/**
 * Re-applies a hand-refined mask to a transparent cut-out: colours come from the cut-out where it was
 * visible (edge colours already cleaned) and from the original where the user restored hidden parts.
 */
export async function applyRefinedAlpha(originalSrc: string, cutout: Blob, mask: MaskBuffer): Promise<Blob> {
  const orig = await loadImage(originalSrc);
  const w = orig.naturalWidth;
  const h = orig.naturalHeight;
  const url = URL.createObjectURL(cutout);
  try {
    const cut = await readPixels(url, w, h);
    const base = await readPixels(originalSrc, w, h);
    const full = mask.width === w && mask.height === h ? mask : resizeMask(mask, w, h);
    const { canvas, ctx } = canvas2d(w, h);
    const out = ctx.createImageData(w, h);
    for (let i = 0; i < w * h; i++) {
      const fromCut = cut.data[i * 4 + 3]! > 0;
      const src = fromCut ? cut.data : base.data;
      out.data[i * 4] = src[i * 4]!;
      out.data[i * 4 + 1] = src[i * 4 + 1]!;
      out.data[i * 4 + 2] = src[i * 4 + 2]!;
      out.data[i * 4 + 3] = Math.round((base.data[i * 4 + 3]! * full.data[i]!) / 255);
    }
    ctx.putImageData(out, 0, 0);
    return toBlob(canvas);
  } finally {
    URL.revokeObjectURL(url);
  }
}
