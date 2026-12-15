"use client";

import { CheckCircle2, Download, Loader2, RefreshCw, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Button } from "@/components/ui/button";
import { API_URL } from "@/lib/ai/providers/server";
import { formatBytes } from "@/lib/ai/registry";
import { useAIStore } from "@/store/aiStore";

const MODELS: Record<string, [string, string]> = {
  u2netp: ["Subject Cutout", "Select the main subject quickly."],
  "yunet-face": ["Face Detection", "Enable Face Swap and improve Face Retouch."],
  "birefnet-lite-fp32": ["Precise Background Removal", "Cut out hair and other fine detail in Best mode."],
  lama: ["Object Removal & Expand", "Fill erased objects and extend image backgrounds in Best mode."],
  "sam2.1-tiny": ["Click Select", "Select an object by clicking on it."],
  "depth-anything-v2-small": ["Portrait Depth", "Add depth-aware blur to portraits."],
  "realesr-general-x4v3": ["Image Upscale", "Sharpen photos as you enlarge them in Best mode."],
};

interface ModelStatus {
  id: string;
  state: "installed" | "missing" | "downloading" | "error";
  loaded: number;
  total: number;
  error: string | null;
}

async function request<T>(route = "", options?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(API_URL + "/desktop/models" + route, { cache: "no-store", ...options });
  } catch {
    throw new Error("Local AI service is offline. Close and reopen DesignStudio from the Windows Start menu.");
  }
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.detail ?? "Couldn't connect to the local model manager. Reopen DesignStudio and try again.");
  }
  return response.json() as Promise<T>;
}

export function DesktopModels() {
  const [models, setModels] = useState<ModelStatus[]>([]);
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  const refreshServer = useAIStore((s) => s.refreshServer);

  useEffect(() => {
    let closed = false;
    let timer: ReturnType<typeof setTimeout>;
    const controller = new AbortController();
    const poll = async () => {
      try {
        const next = await request<ModelStatus[]>("", { signal: controller.signal });
        if (!closed) {
          setModels(next);
          setError(null);
          if (next.some((m) => m.state === "downloading")) timer = setTimeout(() => void poll(), 850);
          else void refreshServer();
        }
      } catch (e) {
        if (!closed) setError((e as Error).message);
      }
    };
    void poll();
    return () => { closed = true; controller.abort(); clearTimeout(timer); };
  }, [refresh, refreshServer]);

  async function install(id: string) {
    setPending(id);
    setError(null);
    try {
      const status = await request<ModelStatus>("/" + encodeURIComponent(id), { method: "POST" });
      setModels((current) => current.map((m) => m.id === id ? status : m));
      setRefresh((n) => n + 1);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPending(null);
    }
  }

  const busy = pending !== null || models.some((m) => m.state === "downloading");
  const size = models.filter((m) => m.state === "installed").reduce((sum, m) => sum + m.total, 0);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-muted-foreground">
        <span>Installed on this PC: {formatBytes(size)}</span>
        <Button size="sm" variant="outline" onClick={() => setRefresh((n) => n + 1)}>
          <RefreshCw aria-hidden /> Refresh
        </Button>
      </div>
      {error && <p role="alert" className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">{error}</p>}
      {!error && models.length === 0 && <p role="status" className="text-sm text-muted-foreground">Checking local AI models…</p>}
      {models.length > 0 && (
        <ul className="divide-y rounded-lg border">
          {models.map((m) => {
            const [name, description] = MODELS[m.id] ?? [m.id, ""];
            const pct = Math.min(99, Math.floor(100 * m.loaded / Math.max(m.total, 1)));
            return (
              <li key={m.id} className="flex flex-wrap items-center justify-between gap-3 p-3">
                <div className="space-y-1">
                  <div className="text-sm font-medium">{name}</div>
                  <p className="text-xs text-muted-foreground">{description}</p>
                  {m.error && <p role="alert" className="text-xs text-destructive">{m.error}</p>}
                </div>
                {m.state === "installed" ? (
                  <span className="flex items-center gap-1.5 text-xs text-emerald-700 dark:text-emerald-400">
                    <CheckCircle2 className="size-4" aria-hidden /> Ready offline
                  </span>
                ) : m.state === "downloading" ? (
                  <div className="flex items-center gap-2 text-xs text-muted-foreground">
                    <progress max={100} value={pct} aria-label={`Downloading ${name}`} className="w-24" />
                    <span>{pct}%</span>
                  </div>
                ) : (
                  <Button size="sm" variant="outline" disabled={busy || !!error} onClick={() => void install(m.id)} aria-label={`${m.error ? "Retry" : "Download"} ${name}`}>
                    {pending === m.id ? <Loader2 className="animate-spin" /> : <Download />}
                    {m.error ? "Retry" : "Download"} {formatBytes(m.total)}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {busy && <p className="text-xs text-muted-foreground">You can close this panel and keep editing. Keep DesignStudio running until the download finishes.</p>}
    </div>
  );
}

export function DesktopModelsDialog({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = dialog.current;
    if (!node) return;
    node.showModal();
    return () => { if (node.open) node.close(); };
  }, []);

  return createPortal(
    <dialog ref={dialog} aria-labelledby="desktop-models-title" className="m-auto max-h-[85vh] w-[92vw] max-w-2xl overflow-y-auto rounded-xl border bg-background p-0 text-foreground shadow-2xl backdrop:bg-black/60" onCancel={(event) => { event.preventDefault(); onClose(); }}>
      <header className="sticky top-0 z-10 flex items-start justify-between gap-4 border-b bg-background p-4">
        <div className="space-y-1">
          <h2 id="desktop-models-title" className="text-lg font-semibold">AI models on this device</h2>
          <p className="text-sm text-muted-foreground">Download once, then use the tools offline. Your images stay on this PC.</p>
        </div>
        <Button variant="ghost" size="icon" onClick={onClose} aria-label="Close AI models"><X /></Button>
      </header>
      <div className="p-4"><DesktopModels /></div>
    </dialog>,
    document.body,
  );
}
