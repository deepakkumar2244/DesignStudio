/**
 * Runs AI jobs on our own Python service (apps/api + workers/ai). Never an external AI API.
 * Live progress over WebSocket, with HTTP polling as a fallback. Aborting the signal cancels the job.
 */
import { AIError, isFinished, type AIEvent, type AIProvider, type AIRequest, type JobStatus, type JsonValue } from "../types";

export interface ServerJob {
  id: string;
  task: string;
  tier: string;
  status: JobStatus;
  progress: number;
  message: string;
  error: string | null;
  resultUrl: string | null;
  /** Pipeline facts, e.g. offset/scale when the result has another size. */
  meta?: Record<string, JsonValue>;
}

export interface ServerProviderOptions {
  baseUrl?: string;
  fetch?: typeof fetch;
  /** Set to null to force polling (tests, or networks that block WebSockets). */
  WebSocket?: typeof WebSocket | null;
  pollMs?: number;
}

export const API_URL = (process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000").replace(/\/$/, "");

function apiPort(url: string): string {
  try {
    const u = new URL(url);
    return u.port || (u.protocol === "https:" ? "443" : "80");
  } catch {
    return "8000";
  }
}

/** Command that starts the AI service on the port this app expects (NEXT_PUBLIC_API_URL). */
export const API_START_COMMAND = `cd apps/api && uv run uvicorn app.main:app --port ${apiPort(API_URL)}`;

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => {
      clearTimeout(t);
      resolve();
    });
  });
}

async function errorMessage(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { detail?: unknown };
    if (typeof body.detail === "string") return body.detail;
  } catch {
    // not JSON
  }
  return `HTTP ${res.status}`;
}

export function createServerProvider(options: ServerProviderOptions = {}): AIProvider {
  const baseUrl = (options.baseUrl ?? API_URL).replace(/\/$/, "");
  const doFetch = options.fetch ?? ((...args: Parameters<typeof fetch>) => fetch(...args));
  const WS = options.WebSocket === undefined ? (typeof WebSocket === "undefined" ? null : WebSocket) : options.WebSocket;
  const pollMs = options.pollMs ?? 500;

  async function getJob(id: string): Promise<ServerJob> {
    const res = await doFetch(`${baseUrl}/ai/jobs/${id}`);
    if (!res.ok) throw new AIError(await errorMessage(res), "network");
    return (await res.json()) as ServerJob;
  }

  /** Job states until the job is finished: WebSocket first, polling if the socket fails. */
  async function* watch(id: string, signal?: AbortSignal): AsyncGenerator<ServerJob> {
    if (WS) {
      const updates: ServerJob[] = [];
      let wake: (() => void) | null = null;
      let socketDone = false;
      let socketFailed = false;
      const socket = new WS(`${baseUrl.replace(/^http/, "ws")}/ai/jobs/${id}/ws`);
      const notify = () => {
        const w = wake;
        wake = null;
        w?.();
      };
      socket.onmessage = (event: MessageEvent<string>) => {
        updates.push(JSON.parse(event.data) as ServerJob);
        notify();
      };
      socket.onerror = () => {
        socketFailed = true;
        notify();
      };
      socket.onclose = () => {
        socketDone = true;
        notify();
      };
      const onAbort = () => notify();
      signal?.addEventListener("abort", onAbort);
      try {
        for (;;) {
          const next = updates.shift();
          if (next) {
            yield next;
            if (isFinished(next.status)) return;
            continue;
          }
          if (signal?.aborted || socketFailed || socketDone) break;
          await new Promise<void>((resolve) => {
            wake = resolve;
          });
        }
      } finally {
        signal?.removeEventListener("abort", onAbort);
        socket.onmessage = socket.onerror = socket.onclose = null;
        if (socket.readyState === socket.CONNECTING || socket.readyState === socket.OPEN) socket.close();
      }
      if (signal?.aborted) return;
    }
    for (;;) {
      const job = await getJob(id);
      yield job;
      if (isFinished(job.status) || signal?.aborted) return;
      await sleep(pollMs, signal);
    }
  }

  async function* run(request: AIRequest, signal?: AbortSignal): AsyncGenerator<AIEvent> {
    const form = new FormData();
    form.append("task", request.task);
    form.append("tier", request.tier);
    form.append("params", JSON.stringify(request.params ?? {}));
    form.append("image", request.image, "image.png");
    if (request.mask) form.append("mask", request.mask, "mask.png");
    if (request.reference) form.append("reference", request.reference, "reference.png");

    let res: Response;
    try {
      res = await doFetch(`${baseUrl}/ai/jobs`, { method: "POST", body: form, signal });
    } catch {
      if (signal?.aborted) throw new AIError("Cancelled", "cancelled");
      throw new AIError(process.env.NEXT_PUBLIC_DESIGNSTUDIO_DESKTOP === "1"
        ? "Local AI service is offline. Reopen DesignStudio from the Windows Start menu."
        : `The AI service is not running at ${baseUrl}. Start it with: ${API_START_COMMAND}`, "network");
    }
    if (!res.ok) throw new AIError(await errorMessage(res), res.status === 422 ? "invalid" : "network");
    const created = (await res.json()) as ServerJob;
    yield { type: "progress", status: created.status, progress: created.progress, message: created.message, jobId: created.id };

    let final: ServerJob | null = null;
    for await (const job of watch(created.id, signal)) {
      if (signal?.aborted) break;
      yield { type: "progress", status: job.status, progress: job.progress, message: job.message, jobId: job.id };
      if (isFinished(job.status)) {
        final = job;
        break;
      }
    }
    if (signal?.aborted || !final) {
      // Best effort: tell the server to stop working on it.
      await doFetch(`${baseUrl}/ai/jobs/${created.id}`, { method: "DELETE" }).catch(() => undefined);
      throw new AIError("Cancelled", "cancelled");
    }
    if (final.status === "cancelled") throw new AIError("Cancelled", "cancelled");
    if (final.status === "failed") {
      const message = final.error ?? "The AI job failed";
      const missing = message.includes("download_models.py");
      throw new AIError(missing && process.env.NEXT_PUBLIC_DESIGNSTUDIO_DESKTOP === "1"
        ? "Install the required model from AI Studio > AI models on this device, then try again."
        : message, missing ? "model-missing" : "failed");
    }
    const result = await doFetch(`${baseUrl}${final.resultUrl ?? `/ai/jobs/${final.id}/result`}`, { signal });
    if (!result.ok) throw new AIError(await errorMessage(result), "network");
    yield { type: "result", image: await result.blob(), meta: final.meta ?? {} };
  }

  return { id: "server", run };
}

export interface ServerTier {
  tier: "fast" | "best" | "generate";
  available: boolean;
  models: string[];
}

export interface ServerPipeline {
  task: string;
  title: string;
  needsMask: boolean;
  mock: boolean;
  tiers: ServerTier[];
}

export interface ServerModelStatus {
  id: string;
  downloadedOnServer: boolean;
}

/** What the Python service can run right now. Throws AIError("network") when it is offline. */
export async function fetchServerStatus(
  options: Pick<ServerProviderOptions, "baseUrl" | "fetch"> = {},
): Promise<{ pipelines: ServerPipeline[]; models: ServerModelStatus[] }> {
  const baseUrl = (options.baseUrl ?? API_URL).replace(/\/$/, "");
  const doFetch = options.fetch ?? ((...args: Parameters<typeof fetch>) => fetch(...args));
  try {
    const [p, m] = await Promise.all([doFetch(`${baseUrl}/ai/pipelines`), doFetch(`${baseUrl}/ai/models`)]);
    if (!p.ok || !m.ok) throw new Error("bad status");
    return { pipelines: (await p.json()) as ServerPipeline[], models: (await m.json()) as ServerModelStatus[] };
  } catch {
    throw new AIError("The AI service is offline", "network");
  }
}
