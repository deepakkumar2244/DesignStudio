/**
 * Filter worker: runs the whole filter pipeline off the main thread.
 * Colour stages on WebGL (OffscreenCanvas) when available, otherwise the same math on the CPU;
 * the spatial stage (blur, sharpen, art styles, vignette, grain) always runs on the CPU here.
 */
import { buildToneLut, filterPixels, hasSpatial, needsToneLut, toneKey, SHADER_OPS } from "./colorMath";
import { applySpatial } from "./effects";
import type { FilterRequest, FilterResponse } from "./protocol";
import { createGLRenderer, type GLFilterRenderer, type ToneLut } from "./webgl";

const scope = self as unknown as DedicatedWorkerGlobalScope;

let gl: GLFilterRenderer | null | undefined;
let lastLut: ToneLut | null = null;

function renderer(): GLFilterRenderer | null {
  if (gl === undefined) {
    try {
      gl = createGLRenderer();
    } catch {
      gl = null;
    }
  }
  return gl;
}

function toneLut(request: FilterRequest): ToneLut | null {
  const { params, cube } = request;
  if (!needsToneLut(params)) return null;
  const key = `${toneKey(params)}|${cube ? "cube" : "none"}`;
  if (lastLut?.key !== key) lastLut = { key, data: buildToneLut(params, cube) };
  return lastLut;
}

/** Draws `source` into a 2D OffscreenCanvas no larger than `max` on either side. */
function to2D(source: ImageBitmap, max: number): OffscreenCanvas {
  const scale = Math.min(1, max / Math.max(source.width, source.height));
  const canvas = new OffscreenCanvas(Math.max(1, Math.round(source.width * scale)), Math.max(1, Math.round(source.height * scale)));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("No 2D context in worker");
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

function process(request: FilterRequest): { bitmap: ImageBitmap; backend: "webgl" | "cpu" } {
  const { bitmap, params, maxSize } = request;
  const lut = toneLut(request);
  const colour = lut !== null || SHADER_OPS.some((op) => params[op] !== 0);
  const spatial = hasSpatial(params);
  const gpu = colour ? renderer() : null;

  if (gpu) {
    const limit = Math.min(maxSize, gpu.maxTextureSize);
    const source = Math.max(bitmap.width, bitmap.height) > limit ? to2D(bitmap, limit) : bitmap;
    const coloured = gpu.render(source, params, lut);
    if (!spatial) return { bitmap: coloured, backend: "webgl" };
    const canvas = to2D(coloured, limit);
    coloured.close();
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("No 2D context in worker");
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
    applySpatial({ data: data.data, width: data.width, height: data.height }, params);
    ctx.putImageData(data, 0, 0);
    return { bitmap: canvas.transferToImageBitmap(), backend: "webgl" };
  }

  const canvas = to2D(bitmap, maxSize);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("No 2D context in worker");
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
  if (colour) filterPixels(data.data, params, lut?.data ?? null, request.cube);
  if (spatial) applySpatial({ data: data.data, width: data.width, height: data.height }, params);
  ctx.putImageData(data, 0, 0);
  return { bitmap: canvas.transferToImageBitmap(), backend: "cpu" };
}

scope.onmessage = (event: MessageEvent<FilterRequest>) => {
  const request = event.data;
  let response: FilterResponse;
  try {
    const result = process(request);
    response = { id: request.id, bitmap: result.bitmap, backend: result.backend };
    scope.postMessage(response, [result.bitmap]);
  } catch (error) {
    response = { id: request.id, error: error instanceof Error ? error.message : "Filter failed" };
    scope.postMessage(response);
  } finally {
    request.bitmap.close();
  }
};
