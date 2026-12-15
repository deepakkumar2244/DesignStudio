/**
 * AI state: running jobs (progress, cancel, result), browser model downloads, and what our own
 * Python service can run. Not part of the design document, so nothing here goes through undo/redo.
 */
import { create } from "zustand";
import { deleteModel as deleteCached, downloadModel as downloadToCache, isModelCached } from "@/lib/ai/modelManager";
import { fetchServerStatus, type ServerPipeline } from "@/lib/ai/providers/server";
import { getModel, registry, filesFor } from "@/lib/ai/registry";
import { AIError, isFinished, type AIProvider, type AIRequest, type JobStatus, type JsonValue, type Tier } from "@/lib/ai/types";

export interface AIJob {
  id: string;
  task: string;
  tier: Tier;
  provider: AIProvider["id"];
  status: JobStatus;
  progress: number;
  message: string;
  error: string | null;
  errorCode: AIError["code"] | null;
  result: Blob | null;
  meta: Record<string, JsonValue> | null;
}

export type ModelCacheState = "unknown" | "missing" | "downloading" | "cached" | "error";

export interface ModelDownload {
  state: ModelCacheState;
  loaded: number;
  total: number;
  error: string | null;
}

export type ServerState =
  | { status: "unknown" | "checking" }
  | { status: "offline" }
  | { status: "online"; pipelines: ServerPipeline[]; modelsOnServer: Record<string, boolean> };

interface AIState {
  jobs: Record<string, AIJob>;
  models: Record<string, ModelDownload>;
  server: ServerState;

  /** Starts a job and resolves with its final state (never rejects). */
  runJob: (provider: AIProvider, request: AIRequest) => { id: string; done: Promise<AIJob> };
  cancelJob: (id: string) => void;
  clearJob: (id: string) => void;

  refreshServer: () => Promise<void>;
  refreshModels: () => Promise<void>;
  downloadModel: (id: string) => Promise<void>;
  cancelDownload: (id: string) => void;
  deleteModel: (id: string) => Promise<void>;
}

const controllers = new Map<string, AbortController>();
let jobCounter = 0;

function emptyDownload(state: ModelCacheState = "unknown"): ModelDownload {
  return { state, loaded: 0, total: 0, error: null };
}

export const useAIStore = create<AIState>()((set, get) => {
  const patchJob = (id: string, patch: Partial<AIJob>) =>
    set((s) => {
      const job = s.jobs[id];
      return job ? { jobs: { ...s.jobs, [id]: { ...job, ...patch } } } : s;
    });
  const patchModel = (id: string, patch: Partial<ModelDownload>) =>
    set((s) => ({ models: { ...s.models, [id]: { ...(s.models[id] ?? emptyDownload()), ...patch } } }));

  return {
    jobs: {},
    models: {},
    server: { status: "unknown" },

    runJob: (provider, request) => {
      const id = `job-${++jobCounter}`;
      const controller = new AbortController();
      controllers.set(id, controller);
      const job: AIJob = {
        id,
        task: request.task,
        tier: request.tier,
        provider: provider.id,
        status: "queued",
        progress: 0,
        message: "Starting",
        error: null,
        errorCode: null,
        result: null,
        meta: null,
      };
      set((s) => ({ jobs: { ...s.jobs, [id]: job } }));

      const done = (async (): Promise<AIJob> => {
        try {
          for await (const event of provider.run(request, controller.signal)) {
            if (event.type === "progress") {
              patchJob(id, { status: event.status, progress: event.progress, message: event.message });
            } else {
              patchJob(id, { status: "succeeded", progress: 1, message: "Done", result: event.image, meta: event.meta ?? null });
            }
          }
          const current = get().jobs[id];
          if (current && !current.result && current.status !== "cancelled") {
            patchJob(id, { status: "failed", error: "The AI job ended without a result", errorCode: "failed" });
          }
        } catch (error) {
          const e = error instanceof AIError ? error : new AIError(error instanceof Error ? error.message : String(error), "failed");
          patchJob(id, {
            status: e.code === "cancelled" ? "cancelled" : "failed",
            message: e.code === "cancelled" ? "Cancelled" : "Failed",
            error: e.code === "cancelled" ? null : e.message,
            errorCode: e.code,
          });
        } finally {
          controllers.delete(id);
        }
        return get().jobs[id] ?? job;
      })();
      return { id, done };
    },

    cancelJob: (id) => {
      const job = get().jobs[id];
      if (!job || isFinished(job.status)) return;
      patchJob(id, { message: "Cancelling…" });
      controllers.get(id)?.abort();
    },

    clearJob: (id) => {
      controllers.get(id)?.abort();
      set((s) => {
        const { [id]: _removed, ...rest } = s.jobs;
        return { jobs: rest };
      });
    },

    refreshServer: async () => {
      set({ server: { status: "checking" } });
      try {
        const status = await fetchServerStatus();
        set({
          server: {
            status: "online",
            pipelines: status.pipelines,
            modelsOnServer: Object.fromEntries(status.models.map((m) => [m.id, m.downloadedOnServer])),
          },
        });
      } catch {
        set({ server: { status: "offline" } });
      }
    },

    refreshModels: async () => {
      const entries = await Promise.all(
        registry.models
          .filter((m) => filesFor(m, "web").length > 0)
          .map(async (m) => [m.id, (await isModelCached(m).catch(() => false)) ? "cached" : "missing"] as const),
      );
      set((s) => {
        const models = { ...s.models };
        for (const [id, state] of entries) {
          if (models[id]?.state === "downloading") continue;
          models[id] = { ...(models[id] ?? emptyDownload()), state, error: null };
        }
        return { models };
      });
    },

    downloadModel: async (id) => {
      const model = getModel(id);
      const controller = new AbortController();
      controllers.set(`download:${id}`, controller);
      patchModel(id, { state: "downloading", loaded: 0, total: 0, error: null });
      try {
        await downloadToCache(model, {
          signal: controller.signal,
          onProgress: (p) => patchModel(id, { loaded: p.loaded, total: p.total }),
        });
        patchModel(id, { state: "cached", error: null });
      } catch (error) {
        const cancelled = error instanceof AIError && error.code === "cancelled";
        patchModel(id, { state: cancelled ? "missing" : "error", error: cancelled ? null : error instanceof Error ? error.message : String(error) });
      } finally {
        controllers.delete(`download:${id}`);
      }
    },

    cancelDownload: (id) => controllers.get(`download:${id}`)?.abort(),

    deleteModel: async (id) => {
      await deleteCached(getModel(id));
      patchModel(id, { state: "missing", loaded: 0, total: 0, error: null });
    },
  };
});
