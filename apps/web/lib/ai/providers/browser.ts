/**
 * Runs AI tasks in the browser. Each feature batch registers a handler that uses the ONNX or OpenCV.js
 * workers, so the heavy work never runs on the main thread.
 */
import { AsyncQueue } from "../asyncQueue";
import { AIError, type AIEvent, type AIProvider, type AIRequest, type JsonValue } from "../types";

export interface BrowserTaskContext {
  progress: (fraction: number, message: string) => void;
  signal?: AbortSignal;
}

export type BrowserTaskHandler = (request: AIRequest, ctx: BrowserTaskContext) => Promise<{ image: Blob; meta?: Record<string, JsonValue> }>;

const handlers = new Map<string, BrowserTaskHandler>();

export function registerBrowserTask(task: string, handler: BrowserTaskHandler): () => void {
  handlers.set(task, handler);
  return () => {
    if (handlers.get(task) === handler) handlers.delete(task);
  };
}

export function hasBrowserTask(task: string): boolean {
  return handlers.has(task);
}

export function createBrowserProvider(): AIProvider {
  function run(request: AIRequest, signal?: AbortSignal): AsyncIterable<AIEvent> {
    const queue = new AsyncQueue<AIEvent>();
    const handler = handlers.get(request.task);
    if (!handler) {
      queue.fail(new AIError(`${request.task} does not run in the browser`, "invalid"));
      return queue;
    }
    const onAbort = () => queue.fail(new AIError("Cancelled", "cancelled"));
    if (signal?.aborted) {
      onAbort();
      return queue;
    }
    signal?.addEventListener("abort", onAbort, { once: true });
    queue.push({ type: "progress", status: "running", progress: 0, message: "Starting" });
    handler(request, {
      signal,
      progress: (fraction, message) =>
        queue.push({ type: "progress", status: "running", progress: Math.min(1, Math.max(0, fraction)), message }),
    })
      .then((result) => {
        queue.push({ type: "progress", status: "succeeded", progress: 1, message: "Done" });
        queue.push({ type: "result", image: result.image, meta: result.meta });
        queue.close();
      })
      .catch((error: unknown) => queue.fail(error instanceof AIError ? error : new AIError(error instanceof Error ? error.message : String(error), "failed")))
      .finally(() => signal?.removeEventListener("abort", onAbort));
    return queue;
  }
  return { id: "browser", run };
}
