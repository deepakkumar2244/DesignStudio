"use client";

import { AlertTriangle, CheckCircle2, Download, Globe, Loader2, Monitor, RefreshCw, Server, Stethoscope, Trash2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { API_START_COMMAND, API_URL } from "@/lib/ai/providers/server";
import { filesFor, formatBytes, registry, webSize, type ModelEntry } from "@/lib/ai/registry";
import { cn } from "@/lib/utils";
import { useAIStore } from "@/store/aiStore";

const DESKTOP = process.env.NEXT_PUBLIC_DESIGNSTUDIO_DESKTOP === "1";

/** Loads a downloaded model in its worker to prove it runs here (WebGPU or WASM), then frees it. */
async function checkModel(model: ModelEntry): Promise<string> {
  const started = performance.now();
  if (model.id === "opencv-js") {
    const { openCvVersion } = await import("@/lib/ai/opencv/client");
    return `OpenCV ${await openCvVersion()} ready in ${Math.round(performance.now() - started)} ms`;
  }
  const { OnnxSession } = await import("@/lib/ai/onnx/client");
  const session = await OnnxSession.fromRegistry(model.id);
  const ms = Math.round(performance.now() - started);
  await session.release();
  return `Loaded on ${session.backend.toUpperCase()} in ${ms} ms · inputs: ${session.inputNames.join(", ")}`;
}

function CheckButton({ model }: { model: ModelEntry }) {
  const [state, setState] = useState<{ busy: boolean; text: string | null; ok: boolean }>({ busy: false, text: null, ok: true });
  const run = async () => {
    setState({ busy: true, text: null, ok: true });
    try {
      setState({ busy: false, text: await checkModel(model), ok: true });
    } catch (error) {
      setState({ busy: false, text: error instanceof Error ? error.message : String(error), ok: false });
    }
  };
  return (
    <div className="space-y-1">
      <Button size="sm" variant="ghost" onClick={() => void run()} disabled={state.busy}>
        {state.busy ? <Loader2 className="animate-spin" /> : <Stethoscope />} Check
      </Button>
      {state.text && (
        <p role={state.ok ? "status" : "alert"} className={cn("max-w-xs text-[11px]", state.ok ? "text-muted-foreground" : "text-destructive")}>
          {state.text}
        </p>
      )}
    </div>
  );
}

const TIER_NAMES = ["Tier 0 · classical", "Tier 1 · small model", "Tier 2 · generative"] as const;

function LicenseBadge({ model }: { model: ModelEntry }) {
  const verified = model.licenseStatus === "verified";
  return (
    <a
      href={model.licenseUrl}
      target="_blank"
      rel="noreferrer"
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium",
        verified ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400" : "bg-amber-500/15 text-amber-700 dark:text-amber-400",
      )}
      title={verified ? "Commercial use allowed" : "The owner must confirm this license before release"}
    >
      {verified ? <CheckCircle2 className="size-3" aria-hidden /> : <AlertTriangle className="size-3" aria-hidden />}
      {model.license}
      {!verified && " · to confirm"}
    </a>
  );
}

function BrowserColumn({ model }: { model: ModelEntry }) {
  const state = useAIStore((s) => s.models[model.id]);
  const download = useAIStore((s) => s.downloadModel);
  const cancel = useAIStore((s) => s.cancelDownload);
  const remove = useAIStore((s) => s.deleteModel);
  const size = webSize(model);
  if (size === 0) return <span className="text-xs text-muted-foreground">Server only</span>;

  if (state?.state === "downloading") {
    const pct = state.total ? Math.round((state.loaded / state.total) * 100) : 0;
    return (
      <div className="flex min-w-40 items-center gap-2">
        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted" role="progressbar" aria-label={`Downloading ${model.name}`} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
          <div className="h-full bg-primary transition-[width]" style={{ width: `${pct}%` }} />
        </div>
        <span className="w-9 text-right text-xs tabular-nums text-muted-foreground">{pct}%</span>
        <Button variant="ghost" size="icon" className="size-7" onClick={() => cancel(model.id)} aria-label="Cancel download">
          <X />
        </Button>
      </div>
    );
  }
  if (state?.state === "cached") {
    const checkable = model.runtime === "onnx" || model.id === "opencv-js";
    return (
      <div className="space-y-1">
        <div className="flex items-center gap-2">
          <span className="flex items-center gap-1 text-xs text-emerald-700 dark:text-emerald-400">
            <CheckCircle2 className="size-3.5" aria-hidden /> On this device
          </span>
          <Button variant="ghost" size="icon" className="size-7" onClick={() => void remove(model.id)} aria-label={`Delete ${model.name} from this device`}>
            <Trash2 />
          </Button>
        </div>
        {checkable && <CheckButton model={model} />}
      </div>
    );
  }
  const unverified = model.licenseStatus !== "verified";
  return (
    <div className="space-y-1">
      <Button size="sm" variant="outline" disabled={unverified || state?.state === undefined || state.state === "unknown"} onClick={() => void download(model.id)}>
        {state?.state === "unknown" || state === undefined ? <Loader2 className="animate-spin" /> : <Download />}
        Download {formatBytes(size)}
      </Button>
      {unverified && <p className="text-[11px] text-muted-foreground">Waiting for license confirmation.</p>}
      {state?.state === "error" && state.error && <p role="alert" className="max-w-xs text-[11px] text-destructive">{state.error}</p>}
    </div>
  );
}

function ServerColumn({ model }: { model: ModelEntry }) {
  const server = useAIStore((s) => s.server);
  if (filesFor(model, "server").length === 0) return <span className="text-xs text-muted-foreground">Browser only</span>;
  if (server.status !== "online") return <span className="text-xs text-muted-foreground">{server.status === "offline" ? "Service offline" : "Checking…"}</span>;
  if (server.modelsOnServer[model.id]) {
    return (
      <span className="flex items-center gap-1 text-xs text-emerald-700 dark:text-emerald-400">
        <CheckCircle2 className="size-3.5" aria-hidden /> Downloaded
      </span>
    );
  }
  if (model.licenseStatus !== "verified") {
    return <span className="text-xs text-muted-foreground">License review pending</span>;
  }
  if (DESKTOP) {
    return <span className="text-xs text-muted-foreground">Not installed</span>;
  }
  return (
    <code className="block max-w-[16rem] select-all whitespace-normal break-all rounded bg-muted px-1.5 py-1 text-[11px]">
      python scripts/download_models.py {model.id}
    </code>
  );
}

export function AIModelsManager() {
  const refreshModels = useAIStore((s) => s.refreshModels);
  const refreshServer = useAIStore((s) => s.refreshServer);
  const models = useAIStore((s) => s.models);
  const [onDevice, setOnDevice] = useState(0);

  useEffect(() => {
    void refreshModels();
    void refreshServer();
  }, [refreshModels, refreshServer]);

  useEffect(() => {
    setOnDevice(registry.models.reduce((sum, m) => sum + (models[m.id]?.state === "cached" ? webSize(m) : 0), 0));
  }, [models]);

  return (
    <div className="space-y-4">
      {DESKTOP && (
        <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-muted/40 p-4">
          <div className="space-y-1">
            <h2 className="text-sm font-semibold">Install optional AI models</h2>
            <p className="text-sm text-muted-foreground">Open <strong>Download AI Models</strong> from the DesignStudio folder in the Windows Start menu. After downloading, check what is installed below.</p>
          </div>
          <Button variant="outline" size="sm" onClick={() => void refreshServer()}><RefreshCw aria-hidden /> Check installed models</Button>
        </section>
      )}
      <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm text-muted-foreground">
        <span className="flex items-center gap-1.5">
          <Monitor className="size-4" aria-hidden /> On this device: {formatBytes(onDevice)}
        </span>
        <span className="flex items-center gap-1.5">
          <Server className="size-4" aria-hidden /> {DESKTOP ? "Desktop AI service:" : "Our AI service:"}{" "}
          <ServerStatusText />
        </span>
      </div>

      <ul className="divide-y rounded-lg border">
        {registry.models.map((m) => (
          <li key={m.id} className="grid gap-3 p-4 md:grid-cols-[1fr_auto_auto] md:items-center md:gap-6">
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{m.name}</span>
                <LicenseBadge model={m} />
              </div>
              <p className="text-xs text-muted-foreground">
                {TIER_NAMES[m.tier]} · {m.tasks.join(", ")} · {formatBytes(m.files.reduce((s, f) => s + f.size, 0))} total
                {m.features.length > 0 && ` · used by ${m.features.map((f) => `§${f}`).join(" ")}`}
              </p>
              {m.notes && <p className="text-xs text-muted-foreground/80">{m.notes}</p>}
              <a href={m.homepage} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[11px] text-primary underline-offset-4 hover:underline">
                <Globe className="size-3" aria-hidden /> Source
              </a>
            </div>
            <div className="space-y-1">
              <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground md:hidden">This device</p>
              <BrowserColumn model={m} />
            </div>
            <div className="space-y-1">
              <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground md:hidden">AI service</p>
              <ServerColumn model={m} />
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function ServerStatusText() {
  const server = useAIStore((s) => s.server);
  if (server.status === "online") return <span className="text-emerald-700 dark:text-emerald-400">online</span>;
  if (server.status === "offline" && DESKTOP) return <span>offline. Reopen DesignStudio from the Windows Start menu.</span>;
  if (server.status === "offline")
    return (
      <span>
        offline at {API_URL} (start it: <code className="text-xs">{API_START_COMMAND}</code>)
      </span>
    );
  return <span>checking…</span>;
}
