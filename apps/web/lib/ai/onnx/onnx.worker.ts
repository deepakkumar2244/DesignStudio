/**
 * ONNX Runtime Web worker: loads models and runs inference off the main thread.
 * WebGPU when the browser has it, WASM otherwise. The WASM runtime is served from /ort/ (our own server).
 */
import * as ort from "onnxruntime-web/webgpu";
import { tensorTransferables, type Backend, type OnnxRequest, type OnnxResponse, type TensorType, type WireTensor } from "./protocol";

const scope = self as unknown as DedicatedWorkerGlobalScope;

ort.env.wasm.wasmPaths = "/ort/";
// Multi-threaded WASM needs a cross-origin isolated page; use one thread otherwise.
ort.env.wasm.numThreads = scope.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;

const sessions = new Map<string, { session: ort.InferenceSession; backend: Backend }>();

function hasWebGPU(): boolean {
  return "gpu" in navigator;
}

async function createSession(request: Extract<OnnxRequest, { op: "load" }>): Promise<{ session: ort.InferenceSession; backend: Backend }> {
  const base: ort.InferenceSession.SessionOptions = {
    graphOptimizationLevel: "all",
    externalData: request.externalData?.map((d) => ({ path: d.path, data: new Uint8Array(d.data) })),
  };
  const model = new Uint8Array(request.model);
  if (request.preferWebGPU && hasWebGPU()) {
    try {
      const session = await ort.InferenceSession.create(model, { ...base, executionProviders: ["webgpu"] });
      return { session, backend: "webgpu" };
    } catch {
      // No usable adapter or an unsupported op: fall back to WASM below.
    }
  }
  const session = await ort.InferenceSession.create(model, { ...base, executionProviders: ["wasm"] });
  return { session, backend: "wasm" };
}

function toOrt(t: WireTensor): ort.Tensor {
  return new ort.Tensor(t.type, t.data, t.dims);
}

function fromOrt(t: ort.Tensor): WireTensor {
  const type = t.type as TensorType;
  const data = t.data as WireTensor["data"];
  return { type, data, dims: [...t.dims] };
}

async function handle(request: OnnxRequest): Promise<OnnxResponse> {
  switch (request.op) {
    case "load": {
      const old = sessions.get(request.key);
      if (old) await old.session.release();
      const created = await createSession(request);
      sessions.set(request.key, created);
      return {
        id: request.id,
        ok: true,
        backend: created.backend,
        inputNames: [...created.session.inputNames],
        outputNames: [...created.session.outputNames],
      };
    }
    case "run": {
      const entry = sessions.get(request.key);
      if (!entry) throw new Error(`Model ${request.key} is not loaded`);
      const feeds: Record<string, ort.Tensor> = {};
      for (const [name, t] of Object.entries(request.feeds)) feeds[name] = toOrt(t);
      const results = await entry.session.run(feeds);
      const outputs: Record<string, WireTensor> = {};
      for (const [name, t] of Object.entries(results)) {
        outputs[name] = fromOrt(t.location === "cpu" ? t : new ort.Tensor(t.type, (await t.getData()) as WireTensor["data"], t.dims));
      }
      return { id: request.id, ok: true, backend: entry.backend, outputs };
    }
    case "release": {
      const entry = sessions.get(request.key);
      sessions.delete(request.key);
      if (entry) await entry.session.release();
      return { id: request.id, ok: true };
    }
  }
}

scope.onmessage = async (event: MessageEvent<OnnxRequest>) => {
  const request = event.data;
  try {
    const response = await handle(request);
    scope.postMessage(response, response.ok && response.outputs ? tensorTransferables(response.outputs) : []);
  } catch (error) {
    const response: OnnxResponse = { id: request.id, ok: false, error: error instanceof Error ? error.message : String(error) };
    scope.postMessage(response);
  }
};
