import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { deleteModel, downloadModel, getModelFile, isModelCached, type ModelManagerDeps } from "./modelManager";
import { parseRegistry, type ModelEntry } from "./registry";
import { AIError } from "./types";

const payloadA = new Uint8Array(3000).fill(7);
const payloadB = new Uint8Array(1200).fill(9);
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

function testModel(): ModelEntry {
  const reg = parseRegistry({
    version: 1,
    allowedLicenses: ["MIT"],
    bannedModels: [],
    models: [
      {
        id: "tiny",
        name: "Tiny",
        tasks: ["test"],
        tier: 1,
        runtime: "onnx",
        targets: ["web", "server"],
        license: "MIT",
        licenseStatus: "verified",
        licenseUrl: "https://example.com/l",
        homepage: "https://example.com",
        files: [
          { path: "tiny/a.onnx", url: "https://example.com/a", sha256: sha(payloadA), size: payloadA.length },
          { path: "tiny/a.onnx_data", url: "https://example.com/b", sha256: sha(payloadB), size: payloadB.length },
          { path: "tiny/server.bin", url: "https://example.com/c", sha256: sha(payloadB), size: payloadB.length, targets: ["server"] },
        ],
      },
    ],
  });
  return reg.models[0]!;
}

/** In-memory Cache Storage good enough for the model manager. */
function fakeCaches(): CacheStorage {
  const store = new Map<string, ArrayBuffer>();
  const cache = {
    match: async (url: string) => (store.has(url) ? new Response(store.get(url)!) : undefined),
    put: async (url: string, res: Response) => void store.set(url, await res.arrayBuffer()),
    delete: async (url: string) => store.delete(url),
  };
  return { open: async () => cache } as unknown as CacheStorage;
}

function streamResponse(bytes: Uint8Array, chunk = 1000): Response {
  let offset = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (offset >= bytes.length) return controller.close();
      controller.enqueue(bytes.slice(offset, offset + chunk));
      offset += chunk;
    },
  });
  return new Response(body, { status: 200 });
}

function deps(files: Record<string, Uint8Array | number>): ModelManagerDeps & { fetch: ReturnType<typeof vi.fn> } {
  const fetchMock = vi.fn(async (url: string) => {
    const f = files[url];
    if (f === undefined) return new Response(null, { status: 404 });
    if (typeof f === "number") return new Response(null, { status: f });
    return streamResponse(f);
  });
  return {
    fetch: fetchMock as unknown as typeof fetch & ReturnType<typeof vi.fn>,
    caches: fakeCaches(),
    sha256: async (b) => sha(b),
  };
}

describe("model manager", () => {
  it("downloads only the browser files with progress, verifies them, and caches them", async () => {
    const model = testModel();
    const d = deps({ "/models/tiny/a.onnx": payloadA, "/models/tiny/a.onnx_data": payloadB });
    const progress: number[] = [];
    expect(await isModelCached(model, d)).toBe(false);
    await downloadModel(model, { onProgress: (p) => progress.push(p.loaded / p.total) }, d);
    expect(await isModelCached(model, d)).toBe(true);
    expect(d.fetch).toHaveBeenCalledTimes(2); // server-only file is not downloaded
    expect(progress.at(-1)).toBe(1);
    expect(progress).toEqual([...progress].sort((a, b) => a - b));
    expect(new Uint8Array(await getModelFile(model, "tiny/a.onnx", d))).toEqual(payloadA);

    await downloadModel(model, {}, d);
    expect(d.fetch).toHaveBeenCalledTimes(2); // nothing downloaded twice

    await deleteModel(model, d);
    expect(await isModelCached(model, d)).toBe(false);
  });

  it("refuses a damaged file and caches nothing", async () => {
    const model = testModel();
    const d = deps({ "/models/tiny/a.onnx": new Uint8Array(3000).fill(1), "/models/tiny/a.onnx_data": payloadB });
    await expect(downloadModel(model, {}, d)).rejects.toThrow(/checksum/);
    expect(await isModelCached(model, d)).toBe(false);
  });

  it("explains how to get a model that is not on the server yet", async () => {
    const model = testModel();
    const d = deps({});
    const error = await downloadModel(model, {}, d).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AIError);
    expect((error as AIError).code).toBe("model-missing");
    expect((error as AIError).message).toContain("download_models.py tiny");
  });

  it("can be cancelled", async () => {
    const model = testModel();
    const controller = new AbortController();
    controller.abort();
    const d = deps({ "/models/tiny/a.onnx": payloadA, "/models/tiny/a.onnx_data": payloadB });
    const error = await downloadModel(model, { signal: controller.signal }, d).catch((e: unknown) => e);
    expect((error as AIError).code).toBe("cancelled");
  });

  it("reports a missing model when reading a file that was never downloaded", async () => {
    const error = await getModelFile(testModel(), "tiny/a.onnx", deps({})).catch((e: unknown) => e);
    expect((error as AIError).code).toBe("model-missing");
  });
});
