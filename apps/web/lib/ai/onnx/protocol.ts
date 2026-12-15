/** Messages between the main thread and the ONNX Runtime worker. */

export type TensorType = "float32" | "float16" | "uint8" | "int32" | "int64" | "bool";

export type TensorData = Float32Array | Uint16Array | Uint8Array | Int32Array | BigInt64Array;

export interface WireTensor {
  type: TensorType;
  data: TensorData;
  dims: number[];
}

export type Backend = "webgpu" | "wasm";

export type OnnxRequest =
  | {
      id: number;
      op: "load";
      key: string;
      model: ArrayBuffer;
      /** External weight files (e.g. `model.onnx_data`) referenced by the graph. */
      externalData?: { path: string; data: ArrayBuffer }[];
      preferWebGPU: boolean;
    }
  | { id: number; op: "run"; key: string; feeds: Record<string, WireTensor> }
  | { id: number; op: "release"; key: string };

export type OnnxResponse =
  | {
      id: number;
      ok: true;
      backend?: Backend;
      inputNames?: string[];
      outputNames?: string[];
      outputs?: Record<string, WireTensor>;
    }
  | { id: number; ok: false; error: string };

/** Buffers to transfer (not copy) with a set of tensors. */
export function tensorTransferables(tensors: Record<string, WireTensor>): ArrayBuffer[] {
  const seen = new Set<ArrayBuffer>();
  for (const t of Object.values(tensors)) {
    const buf = t.data.buffer;
    if (buf instanceof ArrayBuffer) seen.add(buf);
  }
  return [...seen];
}
