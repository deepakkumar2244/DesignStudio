/** Main-thread client for the OpenCV.js worker. */
import { AIError } from "../types";
import type { CvRequest, CvResponse } from "./protocol";

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, { resolve: (r: Extract<CvResponse, { ok: true }>) => void; reject: (e: Error) => void }>();

function getWorker(): Worker {
  if (worker) return worker;
  if (typeof Worker === "undefined") throw new AIError("This browser has no Web Worker support.", "failed");
  const w = new Worker(new URL("./opencv.worker.ts", import.meta.url), { type: "module" });
  w.onmessage = (event: MessageEvent<CvResponse>) => {
    const entry = pending.get(event.data.id);
    if (!entry) return;
    pending.delete(event.data.id);
    if (event.data.ok) entry.resolve(event.data);
    else entry.reject(new AIError(event.data.error, event.data.error.includes("Download") ? "model-missing" : "failed"));
  };
  w.onerror = (event) => {
    for (const entry of pending.values()) entry.reject(new AIError(event.message || "OpenCV worker crashed", "failed"));
    pending.clear();
    worker = null;
  };
  worker = w;
  return w;
}

function send(body: Omit<CvRequest, "id">): Promise<Extract<CvResponse, { ok: true }>> {
  const id = nextId++;
  const w = getWorker();
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    w.postMessage({ ...body, id } as CvRequest);
  });
}

/** Loads OpenCV.js in the worker (downloads must be done first) and returns its version. */
export async function openCvVersion(): Promise<string> {
  return (await send({ op: "info" })).version;
}
