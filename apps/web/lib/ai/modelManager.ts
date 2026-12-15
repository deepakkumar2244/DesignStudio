/**
 * Browser model manager: downloads model files on first use (with progress), verifies their sha256,
 * and keeps them in Cache Storage so they are downloaded only once. Works in windows and workers.
 */
import { AIError } from "./types";
import { filesFor, modelFileUrl, webSize, type ModelEntry, type ModelFile } from "./registry";

export const MODEL_CACHE_NAME = "ds-models-v1";

export interface ModelManagerDeps {
  fetch: typeof fetch;
  /** null when Cache Storage is missing (non-secure origin): files then live in memory for the session. */
  caches: CacheStorage | null;
  sha256: (data: Uint8Array<ArrayBuffer>) => Promise<string>;
}

export interface DownloadProgress {
  loaded: number;
  total: number;
  file: string;
}

async function webCryptoSha256(data: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

export function defaultDeps(): ModelManagerDeps {
  return {
    fetch: (...args) => fetch(...args),
    caches: typeof caches === "undefined" ? null : caches,
    sha256: webCryptoSha256,
  };
}

const memory = new Map<string, ArrayBuffer>();

async function cachedResponse(url: string, deps: ModelManagerDeps): Promise<Response | undefined> {
  if (!deps.caches) {
    const buf = memory.get(url);
    return buf ? new Response(buf) : undefined;
  }
  const cache = await deps.caches.open(MODEL_CACHE_NAME);
  return cache.match(url);
}

/** True when every browser file of the model is already downloaded. */
export async function isModelCached(model: ModelEntry, deps: ModelManagerDeps = defaultDeps()): Promise<boolean> {
  const files = filesFor(model, "web");
  if (files.length === 0) return false;
  for (const f of files) {
    if (!(await cachedResponse(modelFileUrl(f), deps))) return false;
  }
  return true;
}

async function readBody(response: Response, onChunk: (bytes: number) => void, signal?: AbortSignal): Promise<Uint8Array<ArrayBuffer>> {
  if (!response.body) {
    const buf = new Uint8Array(await response.arrayBuffer());
    onChunk(buf.byteLength);
    return buf;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  for (;;) {
    if (signal?.aborted) {
      await reader.cancel();
      throw new AIError("Download cancelled", "cancelled");
    }
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    length += value.byteLength;
    onChunk(value.byteLength);
  }
  const out = new Uint8Array(length);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

async function downloadFile(
  model: ModelEntry,
  file: ModelFile,
  deps: ModelManagerDeps,
  onChunk: (bytes: number) => void,
  signal?: AbortSignal,
): Promise<void> {
  const url = modelFileUrl(file);
  let response: Response;
  try {
    response = await deps.fetch(url, { signal });
  } catch (error) {
    if (signal?.aborted) throw new AIError("Download cancelled", "cancelled");
    throw new AIError(`Could not download ${file.path}: ${error instanceof Error ? error.message : "network error"}`, "network");
  }
  if (response.status === 404) {
    throw new AIError(
      `${model.name} is not on this server yet. Run: python scripts/download_models.py ${model.id} --target web`,
      "model-missing",
    );
  }
  if (!response.ok) throw new AIError(`Could not download ${file.path} (HTTP ${response.status})`, "network");
  const bytes = await readBody(response, onChunk, signal);
  if (bytes.byteLength !== file.size || (await deps.sha256(bytes)) !== file.sha256) {
    throw new AIError(`${file.path} is damaged (checksum mismatch). Try again.`, "failed");
  }
  const body = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength ? bytes.buffer : bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  if (!deps.caches) {
    memory.set(url, body);
    return;
  }
  const cache = await deps.caches.open(MODEL_CACHE_NAME);
  await cache.put(url, new Response(body, { headers: { "content-type": "application/octet-stream", "content-length": String(body.byteLength) } }));
}

/** Downloads every browser file of the model that is not cached yet. */
export async function downloadModel(
  model: ModelEntry,
  options: { onProgress?: (p: DownloadProgress) => void; signal?: AbortSignal } = {},
  deps: ModelManagerDeps = defaultDeps(),
): Promise<void> {
  const files = filesFor(model, "web");
  if (files.length === 0) throw new AIError(`${model.name} does not run in the browser`, "invalid");
  const total = webSize(model);
  let loaded = 0;
  for (const file of files) {
    if (await cachedResponse(modelFileUrl(file), deps)) {
      loaded += file.size;
      options.onProgress?.({ loaded, total, file: file.path });
      continue;
    }
    const before = loaded;
    try {
      await downloadFile(
        model,
        file,
        deps,
        (bytes) => {
          loaded += bytes;
          options.onProgress?.({ loaded: Math.min(loaded, total), total, file: file.path });
        },
        options.signal,
      );
    } catch (error) {
      loaded = before;
      throw error;
    }
  }
}

/** Removes the model's files from the browser cache. */
export async function deleteModel(model: ModelEntry, deps: ModelManagerDeps = defaultDeps()): Promise<void> {
  for (const f of filesFor(model, "web")) {
    const url = modelFileUrl(f);
    memory.delete(url);
    if (deps.caches) await (await deps.caches.open(MODEL_CACHE_NAME)).delete(url);
  }
}

/** Bytes of one downloaded file. Throws "model-missing" when the model has not been downloaded. */
export async function getModelFile(model: ModelEntry, path: string, deps: ModelManagerDeps = defaultDeps()): Promise<ArrayBuffer> {
  const file = filesFor(model, "web").find((f) => f.path === path);
  if (!file) throw new AIError(`${model.id} has no browser file ${path}`, "invalid");
  const response = await cachedResponse(modelFileUrl(file), deps);
  if (!response) throw new AIError(`Download ${model.name} first (AI Models settings).`, "model-missing");
  return response.arrayBuffer();
}

/** Bytes used by downloaded models in this browser. */
export async function cachedBytes(models: readonly ModelEntry[], deps: ModelManagerDeps = defaultDeps()): Promise<number> {
  let sum = 0;
  for (const m of models) {
    for (const f of filesFor(m, "web")) {
      if (await cachedResponse(modelFileUrl(f), deps)) sum += f.size;
    }
  }
  return sum;
}
