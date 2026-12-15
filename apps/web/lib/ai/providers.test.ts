import { afterEach, describe, expect, it, vi } from "vitest";
import { useAIStore } from "@/store/aiStore";
import { AsyncQueue } from "./asyncQueue";
import { createBrowserProvider, registerBrowserTask } from "./providers/browser";
import { createServerProvider, type ServerJob } from "./providers/server";
import { AIError, type AIEvent, type AIRequest } from "./types";

const request = (task = "mock"): AIRequest => ({ task, tier: "fast", image: new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" }) });

async function collect(it: AsyncIterable<AIEvent>): Promise<AIEvent[]> {
  const out: AIEvent[] = [];
  for await (const e of it) out.push(e);
  return out;
}

function job(status: ServerJob["status"], progress: number, extra: Partial<ServerJob> = {}): ServerJob {
  return { id: "a".repeat(32), task: "mock", tier: "fast", status, progress, message: status, error: null, resultUrl: null, ...extra };
}

/** Fake API: POST creates the job, each GET returns the next state, result returns PNG bytes. */
function fakeApi(states: ServerJob[], opts: { postStatus?: number; postDetail?: string } = {}) {
  const calls: { method: string; url: string }[] = [];
  let i = 0;
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    calls.push({ method, url });
    if (method === "POST") {
      if (opts.postStatus) return new Response(JSON.stringify({ detail: opts.postDetail }), { status: opts.postStatus });
      expect(init?.body).toBeInstanceOf(FormData);
      return new Response(JSON.stringify(job("queued", 0)), { status: 202 });
    }
    if (method === "DELETE") return new Response(JSON.stringify(job("cancelled", 0)));
    if (url.endsWith("/result")) return new Response(new Uint8Array([9, 9]), { headers: { "content-type": "image/png" } });
    const state = states[Math.min(i++, states.length - 1)]!;
    return new Response(JSON.stringify(state));
  });
  return { fetch: fetchMock as unknown as typeof fetch, calls };
}

describe("AsyncQueue", () => {
  it("delivers pushed items in order and ends on close", async () => {
    const q = new AsyncQueue<number>();
    q.push(1);
    setTimeout(() => {
      q.push(2);
      q.close();
    }, 0);
    const got: number[] = [];
    for await (const n of q) got.push(n);
    expect(got).toEqual([1, 2]);
  });

  it("rejects waiting consumers on fail", async () => {
    const q = new AsyncQueue<number>();
    setTimeout(() => q.fail(new Error("x")), 0);
    await expect(collect(q as unknown as AsyncIterable<AIEvent>)).rejects.toThrow("x");
  });
});

describe("server provider", () => {
  it("creates a job, streams progress (polling) and returns the result", async () => {
    const api = fakeApi([job("running", 0.5), job("succeeded", 1, { resultUrl: `/ai/jobs/${"a".repeat(32)}/result` })]);
    const provider = createServerProvider({ baseUrl: "http://api", fetch: api.fetch, WebSocket: null, pollMs: 1 });
    const events = await collect(provider.run(request()));
    const progress = events.filter((e) => e.type === "progress").map((e) => (e.type === "progress" ? e.status : ""));
    expect(progress).toEqual(["queued", "running", "succeeded"]);
    const result = events.at(-1);
    expect(result?.type).toBe("result");
    expect(api.calls[0]).toEqual({ method: "POST", url: "http://api/ai/jobs" });
  });

  it("maps validation errors and offline service", async () => {
    const invalid = createServerProvider({ baseUrl: "http://api", fetch: fakeApi([], { postStatus: 422, postDetail: "Unknown tier" }).fetch, WebSocket: null });
    await expect(collect(invalid.run(request()))).rejects.toMatchObject({ code: "invalid", message: "Unknown tier" });
    const offline = createServerProvider({ baseUrl: "http://api", fetch: vi.fn().mockRejectedValue(new TypeError("fetch failed")), WebSocket: null });
    await expect(collect(offline.run(request()))).rejects.toMatchObject({ code: "network" });
  });

  it("reports failed jobs and missing models", async () => {
    const api = fakeApi([job("failed", 0.2, { error: "Model 'lama' is not downloaded. Run: python scripts/download_models.py lama" })]);
    const provider = createServerProvider({ baseUrl: "http://api", fetch: api.fetch, WebSocket: null, pollMs: 1 });
    await expect(collect(provider.run(request()))).rejects.toMatchObject({ code: "model-missing" });
  });

  it("cancels the server job when aborted", async () => {
    const api = fakeApi([job("running", 0.1)]);
    const provider = createServerProvider({ baseUrl: "http://api", fetch: api.fetch, WebSocket: null, pollMs: 5 });
    const controller = new AbortController();
    const run = collect(provider.run(request(), controller.signal));
    setTimeout(() => controller.abort(), 20);
    await expect(run).rejects.toMatchObject({ code: "cancelled" });
    expect(api.calls.some((c) => c.method === "DELETE")).toBe(true);
  });
});

describe("browser provider", () => {
  afterEach(() => vi.useRealTimers());

  it("runs a registered task with progress", async () => {
    const off = registerBrowserTask("test-invert", async (_req, ctx) => {
      ctx.progress(0.5, "half");
      return { image: new Blob(["ok"]) };
    });
    const events = await collect(createBrowserProvider().run(request("test-invert")));
    expect(events.map((e) => e.type)).toEqual(["progress", "progress", "progress", "result"]);
    off();
  });

  it("fails for unknown tasks and supports cancel", async () => {
    await expect(collect(createBrowserProvider().run(request("nope")))).rejects.toMatchObject({ code: "invalid" });
    const off = registerBrowserTask("test-slow", () => new Promise(() => undefined));
    const controller = new AbortController();
    const run = collect(createBrowserProvider().run(request("test-slow"), controller.signal));
    controller.abort();
    await expect(run).rejects.toMatchObject({ code: "cancelled" });
    off();
  });
});

describe("aiStore jobs", () => {
  it("tracks a job to success and keeps the result", async () => {
    const off = registerBrowserTask("test-ok", async (_r, ctx) => {
      ctx.progress(0.3, "working");
      return { image: new Blob(["png"]), meta: { tier: "fast" } };
    });
    const { id, done } = useAIStore.getState().runJob(createBrowserProvider(), request("test-ok"));
    expect(useAIStore.getState().jobs[id]?.status).toBe("queued");
    const final = await done;
    expect(final.status).toBe("succeeded");
    expect(final.result).toBeInstanceOf(Blob);
    expect(final.meta).toEqual({ tier: "fast" });
    useAIStore.getState().clearJob(id);
    expect(useAIStore.getState().jobs[id]).toBeUndefined();
    off();
  });

  it("records failures and cancellation", async () => {
    const offFail = registerBrowserTask("test-fail", async () => {
      throw new AIError("no model", "model-missing");
    });
    const failed = await useAIStore.getState().runJob(createBrowserProvider(), request("test-fail")).done;
    expect(failed).toMatchObject({ status: "failed", error: "no model", errorCode: "model-missing" });

    const offSlow = registerBrowserTask("test-hang", () => new Promise(() => undefined));
    const started = useAIStore.getState().runJob(createBrowserProvider(), request("test-hang"));
    useAIStore.getState().cancelJob(started.id);
    expect((await started.done).status).toBe("cancelled");
    offFail();
    offSlow();
  });
});
