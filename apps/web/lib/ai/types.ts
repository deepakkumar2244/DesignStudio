/**
 * Shared AI types. Every AI feature runs either in the browser (ONNX / OpenCV.js in a Web Worker)
 * or on our own Python service (workers/ai). No external AI APIs (docs/SELF_HOSTED_AI.md).
 */

/** Quality tier the user picks: Tier 0 classical, Tier 1 small model, Tier 2 generative. */
export type Tier = "fast" | "best" | "generate";

export const TIERS: readonly Tier[] = ["fast", "best", "generate"];

export const TIER_LABELS: Record<Tier, string> = {
  fast: "Fast",
  best: "Best",
  generate: "AI Generate",
};

export const TIER_HINTS: Record<Tier, string> = {
  fast: "Classical image processing. Instant, no download.",
  best: "Small open AI model on your device or our server.",
  generate: "Generative model that creates new pixels. Slower.",
};

export type JobStatus = "queued" | "running" | "succeeded" | "failed" | "cancelled";

export function isFinished(status: JobStatus): boolean {
  return status === "succeeded" || status === "failed" || status === "cancelled";
}

export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

export interface AIRequest {
  task: string;
  tier: Tier;
  image: Blob;
  /** Grayscale PNG, white = selected. Same size as `image`. */
  mask?: Blob | null;
  /** Optional second image, e.g. the replacement for Object Swap. */
  reference?: Blob | null;
  params?: Record<string, JsonValue>;
}

export type AIEvent =
  | { type: "progress"; status: JobStatus; progress: number; message: string; jobId?: string }
  | { type: "result"; image: Blob; meta?: Record<string, JsonValue> };

export interface AIProvider {
  readonly id: "browser" | "server";
  /** Yields progress events and finally one result. Throws AIError on failure or cancel. */
  run(request: AIRequest, signal?: AbortSignal): AsyncIterable<AIEvent>;
}

export type AIErrorCode = "cancelled" | "failed" | "network" | "invalid" | "model-missing";

export class AIError extends Error {
  constructor(
    message: string,
    readonly code: AIErrorCode,
  ) {
    super(message);
    this.name = "AIError";
  }
}
