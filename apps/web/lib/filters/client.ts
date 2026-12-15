/**
 * Main-thread client for the filter worker.
 * Returns filtered images as canvases; results are cached by source + parameters.
 */
import type { Adjustment } from "@/lib/schema/project";
import { filterPixels, hasEffect, hasSpatial, toFilterParams, type FilterParams } from "./colorMath";
import type { CubeLut } from "./cube";
import { applySpatial } from "./effects";
import { loadCube } from "./lutAssets";
import type { FilterRequest, FilterResponse } from "./protocol";

/** Preview resolution cap for images on the canvas. */
export const PREVIEW_MAX_SIZE = 4096;
/**
 * Preview cap when the layer uses spatial effects (blur, sharpen, art styles…), which run on the
 * CPU; keeps slider drags responsive. Exports use their own, larger size.
 */
export const SPATIAL_PREVIEW_MAX_SIZE = 2048;
/** Size used when the browser has no worker support (keeps the main thread responsive). */
const MAIN_THREAD_MAX_SIZE = 1024;
const CACHE_LIMIT = 24;

type Pending = { resolve: (bitmap: ImageBitmap) => void; reject: (error: Error) => void };

let worker: Worker | null | undefined;
let nextId = 1;
const pending = new Map<number, Pending>();
const cache = new Map<string, Promise<HTMLCanvasElement>>();
let lastBackend: "webgl" | "cpu" | "main-thread" | null = null;

/** Which backend produced the last result (for diagnostics and tests). */
export function filterBackend(): typeof lastBackend {
  return lastBackend;
}

function getWorker(): Worker | null {
  if (worker !== undefined) return worker;
  if (typeof Worker === "undefined" || typeof createImageBitmap === "undefined") {
    worker = null;
    return worker;
  }
  try {
    worker = new Worker(new URL("./filter.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (event: MessageEvent<FilterResponse>) => {
      const data = event.data;
      const entry = pending.get(data.id);
      if (!entry) return;
      pending.delete(data.id);
      if (data.bitmap) {
        lastBackend = data.backend;
        entry.resolve(data.bitmap);
      } else {
        entry.reject(new Error(data.error));
      }
    };
    worker.onerror = () => {
      for (const entry of pending.values()) entry.reject(new Error("Filter worker crashed"));
      pending.clear();
    };
  } catch {
    worker = null;
  }
  return worker;
}

function bitmapToCanvas(bitmap: ImageBitmap): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext("bitmaprenderer");
  if (ctx) ctx.transferFromImageBitmap(bitmap);
  else canvas.getContext("2d")?.drawImage(bitmap, 0, 0);
  return canvas;
}

function mainThreadFilter(source: CanvasImageSource, w: number, h: number, params: FilterParams, cube: CubeLut | null): HTMLCanvasElement {
  const scale = Math.min(1, MAIN_THREAD_MAX_SIZE / Math.max(w, h));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
  filterPixels(data.data, params, null, cube);
  if (hasSpatial(params)) applySpatial({ data: data.data, width: data.width, height: data.height }, params);
  ctx.putImageData(data, 0, 0);
  lastBackend = "main-thread";
  return canvas;
}

async function runFilter(image: HTMLImageElement | HTMLCanvasElement, params: FilterParams, maxSize: number): Promise<HTMLCanvasElement> {
  const w = image instanceof HTMLImageElement ? image.naturalWidth : image.width;
  const h = image instanceof HTMLImageElement ? image.naturalHeight : image.height;
  const cube = params.lut ? await loadCube(params.lut.assetId) : null;
  const target = getWorker();
  if (!target) return mainThreadFilter(image, w, h, params, cube);

  const scale = Math.min(1, maxSize / Math.max(w, h));
  const bitmap = await createImageBitmap(image, {
    resizeWidth: Math.max(1, Math.round(w * scale)),
    resizeHeight: Math.max(1, Math.round(h * scale)),
    resizeQuality: "high",
  });
  const id = nextId++;
  const result = await new Promise<ImageBitmap>((resolve, reject) => {
    pending.set(id, { resolve, reject });
    const request: FilterRequest = { id, bitmap, params, maxSize, cube };
    target.postMessage(request, [bitmap]);
  });
  return bitmapToCanvas(result);
}

/**
 * Filtered copy of `image` for `adjustments`, or null when they change nothing.
 * The original image is never modified.
 */
export function filterImage(
  key: string,
  image: HTMLImageElement | HTMLCanvasElement,
  adjustments: readonly Adjustment[],
  maxSize = PREVIEW_MAX_SIZE,
): Promise<HTMLCanvasElement> | null {
  const params = toFilterParams(adjustments);
  if (!hasEffect(params)) return null;
  const size = maxSize === PREVIEW_MAX_SIZE && hasSpatial(params) ? SPATIAL_PREVIEW_MAX_SIZE : maxSize;
  const cacheKey = `${key}|${size}|${JSON.stringify(params)}`;
  const cached = cache.get(cacheKey);
  if (cached) return cached;
  const promise = runFilter(image, params, size);
  cache.set(cacheKey, promise);
  promise.catch(() => cache.delete(cacheKey));
  if (cache.size > CACHE_LIMIT) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  return promise;
}
