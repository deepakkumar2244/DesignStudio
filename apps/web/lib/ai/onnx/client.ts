/**
 * Main-thread client for the ONNX worker. One worker for all models; each loaded model is a session key.
 *
 *   const session = await OnnxSession.fromRegistry("u2netp");
 *   const out = await session.run({ input: { type: "float32", data, dims: [1, 3, 320, 320] } });
 */
import { getModelFile } from "../modelManager";
import { filesFor, getModel } from "../registry";
import { AIError } from "../types";
import { tensorTransferables, type Backend, type OnnxRequest, type OnnxResponse, type WireTensor } from "./protocol";

type Pending = { resolve: (r: Extract<OnnxResponse, { ok: true }>) => void; reject: (e: Error) => void };
type RequestBody = OnnxRequest extends infer R ? (R extends OnnxRequest ? Omit<R, "id"> : never) : never;

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, Pending>();

function getWorker(): Worker {
  if (worker) return worker;
  if (typeof Worker === "undefined") throw new AIError("This browser cannot run AI models (no Web Worker support).", "failed");
  const w = new Worker(new URL("./onnx.worker.ts", import.meta.url), { type: "module" });
  w.onmessage = (event: MessageEvent<OnnxResponse>) => {
    const data = event.data;
    const entry = pending.get(data.id);
    if (!entry) return;
    pending.delete(data.id);
    if (data.ok) entry.resolve(data);
    else entry.reject(new AIError(data.error, "failed"));
  };
  w.onerror = (event) => {
    for (const entry of pending.values()) entry.reject(new AIError(event.message || "AI worker crashed", "failed"));
    pending.clear();
    worker = null;
  };
  worker = w;
  return w;
}

function send(body: RequestBody, transfer: Transferable[] = []): Promise<Extract<OnnxResponse, { ok: true }>> {
  const id = nextId++;
  const w = getWorker();
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    w.postMessage({ ...body, id } as OnnxRequest, transfer);
  });
}

export class OnnxSession {
  private constructor(
    readonly key: string,
    readonly backend: Backend,
    readonly inputNames: string[],
    readonly outputNames: string[],
  ) {}

  static async create(
    key: string,
    model: ArrayBuffer,
    externalData: { path: string; data: ArrayBuffer }[] = [],
    preferWebGPU = true,
  ): Promise<OnnxSession> {
    const transfer = [model, ...externalData.map((d) => d.data)];
    const r = await send({ op: "load", key, model, externalData, preferWebGPU }, transfer);
    return new OnnxSession(key, r.backend ?? "wasm", r.inputNames ?? [], r.outputNames ?? []);
  }

  /**
   * Loads a registry model from the browser cache (download it first with the model manager).
   * The first .onnx file is the graph; files ending in .onnx_data are passed as external weights.
   */
  static async fromRegistry(modelId: string, preferWebGPU = true): Promise<OnnxSession> {
    const model = getModel(modelId);
    const files = filesFor(model, "web");
    const graph = files.find((f) => f.path.endsWith(".onnx"));
    if (!graph) throw new AIError(`${modelId} has no ONNX graph for the browser`, "invalid");
    const data = await getModelFile(model, graph.path);
    const external = await Promise.all(
      files
        .filter((f) => f.path.endsWith(".onnx_data"))
        .map(async (f) => ({ path: f.path.split("/").pop() ?? f.path, data: await getModelFile(model, f.path) })),
    );
    return OnnxSession.create(modelId, data, external, preferWebGPU);
  }

  async run(feeds: Record<string, WireTensor>): Promise<Record<string, WireTensor>> {
    const r = await send({ op: "run", key: this.key, feeds }, tensorTransferables(feeds));
    return r.outputs ?? {};
  }

  async release(): Promise<void> {
    await send({ op: "release", key: this.key });
  }
}
