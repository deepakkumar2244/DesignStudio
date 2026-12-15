"use client";

import { Brush, Check, ImagePlus, RotateCcw, Sparkles, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { BeforeAfter } from "@/components/ai/BeforeAfter";
import { JobProgress } from "@/components/ai/JobProgress";
import { MaskEditor, type SmartSelect } from "@/components/ai/MaskEditor";
import { TierPicker, type TierOption } from "@/components/ai/TierPicker";
import { Button } from "@/components/ui/button";
import { addResultLayer, layerOriginalBlob, maskToPngBlob, placementFromMeta } from "@/lib/ai/layerImage";
import { createMask, isMaskEmpty, resizeMask, type MaskBuffer } from "@/lib/ai/mask";
import { createBrowserProvider, hasBrowserTask } from "@/lib/ai/providers/browser";
import { createServerProvider } from "@/lib/ai/providers/server";
import { applyRefinedAlpha, cutoutBlob, imageToMask, serverSelect } from "@/lib/ai/selection";
import { defaultParams, type ToolControl } from "@/lib/ai/toolDialogs";
import type { JsonValue, Tier } from "@/lib/ai/types";
import type { ImageLayer } from "@/lib/schema/project";
import { useAIStore } from "@/store/aiStore";

/** Longest side of the mask while editing; it is scaled to the full image size when the job starts. */
const MASK_WORK_SIZE = 1600;

export interface AIToolDialogProps {
  layer: ImageLayer;
  task: string;
  title: string;
  tiers: readonly TierOption[];
  /** "required": the user must paint a region; "optional": empty mask = whole image; "none": no mask tools. */
  mask: "required" | "optional" | "none";
  maskHint?: string;
  params?: Record<string, JsonValue>;
  controls?: readonly ToolControl[];
  /** "cutout": no server job, the selection is cut out of the original in the browser. */
  local?: "cutout";
  /** Restore/erase brushes on a transparent result. */
  refine?: boolean;
  initialTool?: "brush" | "wand" | "click";
  autoSubject?: boolean;
  /** Name of the new layer, e.g. "cutout". */
  resultLabel: string;
  onClose: () => void;
}

function useFitSize(w: number, h: number, reserveY: number): { width: number; height: number } {
  const [size, setSize] = useState({ width: w, height: h });
  useEffect(() => {
    const fit = () => {
      const s = Math.min(1, (window.innerWidth * 0.92) / w, Math.max(120, window.innerHeight - reserveY) / h);
      setSize({ width: Math.round(w * s), height: Math.round(h * s) });
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [w, h, reserveY]);
  return size;
}

/** AI selection helpers offered in the mask editor, depending on what the AI service can run. */
function useSmartSelect(layer: ImageLayer, maskW: number, maskH: number): SmartSelect | undefined {
  const server = useAIStore((s) => s.server);
  return useMemo(() => {
    if (server.status !== "online") return undefined;
    const tierOf = (task: string, prefer: readonly Tier[]): Tier | null => {
      const p = server.pipelines.find((x) => x.task === task);
      return prefer.find((t) => p?.tiers.some((pt) => pt.tier === t && pt.available)) ?? null;
    };
    const sx = layer.props.naturalWidth / maskW;
    const sy = layer.props.naturalHeight / maskH;
    // Fast subject model first inside the editor: it answers in about a second.
    const subjectTier = tierOf("select-subject", ["fast", "best"]);
    const clickTier = tierOf("select-click", ["best"]);
    const refineTier = tierOf("refine-edge", ["fast"]);
    const smart: SmartSelect = {};
    if (subjectTier) smart.subject = (signal) => serverSelect(layer, { task: "select-subject", tier: subjectTier, signal }, maskW, maskH);
    if (clickTier)
      smart.click = (points, signal) =>
        serverSelect(
          layer,
          { task: "select-click", tier: clickTier, signal, params: { points: points.map(([x, y, l]) => [Math.round(x * sx), Math.round(y * sy), l]) } },
          maskW,
          maskH,
        );
    if (refineTier) smart.refine = (mask, signal) => serverSelect(layer, { task: "refine-edge", tier: refineTier, mask, signal }, maskW, maskH);
    return smart;
  }, [server, layer, maskW, maskH]);
}

interface ControlsProps {
  controls: readonly ToolControl[];
  values: Record<string, JsonValue>;
  onChange: (key: string, value: JsonValue) => void;
  reference: Blob | null;
  onReference: (file: Blob | null) => void;
}

function ReferencePicker({ label, reference, onReference }: { label: string; reference: Blob | null; onReference: (file: Blob | null) => void }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!reference) {
      setUrl(null);
      return;
    }
    const u = URL.createObjectURL(reference);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [reference]);
  return (
    <div className="flex items-center justify-between gap-2 sm:col-span-2">
      <span className="text-muted-foreground">{label}</span>
      <span className="flex items-center gap-2">
        {/* eslint-disable-next-line @next/next/no-img-element -- local blob: preview of the chosen file */}
        {url && <img src={url} alt="Replacement" className="size-8 rounded border object-contain" />}
        <label className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border px-2 hover:bg-accent">
          <ImagePlus className="size-3.5" aria-hidden /> {reference ? "Change image" : "Choose image"}
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="sr-only"
            data-testid="reference-input"
            onChange={(e) => onReference(e.target.files?.[0] ?? null)}
          />
        </label>
      </span>
    </div>
  );
}

function Controls({ controls, values, onChange, reference, onReference }: ControlsProps) {
  return (
    <div className="grid gap-2 text-xs sm:grid-cols-2">
      {controls.map((c) =>
        c.kind === "image" ? (
          <ReferencePicker key={c.key} label={c.label} reference={reference} onReference={onReference} />
        ) : (
        <label key={c.key} className="flex items-center justify-between gap-2">
          <span className="text-muted-foreground">{c.label}</span>
          {c.kind === "color" ? (
            <input type="color" value={String(values[c.key])} onChange={(e) => onChange(c.key, e.target.value)} className="h-7 w-10 cursor-pointer rounded border bg-transparent" />
          ) : c.kind === "select" ? (
            <select value={String(values[c.key])} onChange={(e) => onChange(c.key, e.target.value)} className="h-7 rounded-md border bg-background px-1.5">
              {c.options.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          ) : c.kind === "range" ? (
            <input type="range" min={c.min} max={c.max} step={c.step ?? 1} value={Number(values[c.key])} onChange={(e) => onChange(c.key, Number(e.target.value))} className="w-28" />
          ) : (
            <input type="checkbox" checked={values[c.key] === true} onChange={(e) => onChange(c.key, e.target.checked)} />
          )}
        </label>
        ),
      )}
    </div>
  );
}

/**
 * Shared shell for every AI tool: mask + options + quality tier → run with progress and cancel →
 * before/after compare (optionally refine by hand) → add the result as a new layer (one undo step).
 * The original is never changed.
 */
export function AIToolDialog(props: AIToolDialogProps) {
  const { layer, task, title, tiers, mask: maskMode, maskHint, controls = [], local, refine, resultLabel, onClose } = props;
  const { naturalWidth: nw, naturalHeight: nh, src } = layer.props;
  const firstAvailable = tiers.find((t) => t.available)?.tier ?? tiers[0]?.tier ?? "fast";
  const [tier, setTier] = useState<Tier>(firstAvailable);
  const workScale = Math.min(1, MASK_WORK_SIZE / Math.max(nw, nh));
  const mw = Math.max(1, Math.round(nw * workScale));
  const mh = Math.max(1, Math.round(nh * workScale));
  const [mask, setMask] = useState<MaskBuffer>(() => createMask(mw, mh));
  const [values, setValues] = useState<Record<string, JsonValue>>(() => ({ ...defaultParams(controls), ...props.params }));
  const [jobId, setJobId] = useState<string | null>(null);
  /** Result shown in the compare view: the job's image, a local cut-out, or a hand-refined version. */
  const [result, setResult] = useState<Blob | null>(null);
  const [resultUrl, setResultUrl] = useState<string | null>(null);
  /** Natural size of the result, when it differs from the original (Expand, Product Photo). */
  const [resultSize, setResultSize] = useState<{ width: number; height: number } | null>(null);
  const [reference, setReference] = useState<Blob | null>(null);
  const needsReference = controls.some((c) => c.kind === "image");
  const needsConfirmation = controls.some((c) => c.kind === "toggle" && c.required && values[c.key] !== true);
  const [refining, setRefining] = useState<MaskBuffer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [applying, setApplying] = useState(false);
  /** Reading the original and encoding the mask, before the job exists. */
  const [preparing, setPreparing] = useState(false);
  const job = useAIStore((s) => (jobId ? s.jobs[jobId] : undefined));
  const view = useFitSize(nw, nh, maskMode === "none" ? 260 : 380);
  const smart = useSmartSelect(layer, mw, mh);

  const provider = useMemo(() => (hasBrowserTask(task) ? createBrowserProvider() : createServerProvider()), [task]);
  const running = job?.status === "queued" || job?.status === "running";

  const close = useCallback(() => {
    if (jobId) useAIStore.getState().clearJob(jobId);
    onClose();
  }, [jobId, onClose]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close]);

  useEffect(() => {
    if (job?.status === "succeeded" && job.result) setResult(job.result);
  }, [job?.status, job?.result]);

  useEffect(() => {
    if (!result) {
      setResultUrl(null);
      return;
    }
    const url = URL.createObjectURL(result);
    setResultUrl(url);
    const probe = new Image();
    probe.onload = () => setResultSize(probe.naturalWidth === nw && probe.naturalHeight === nh ? null : { width: probe.naturalWidth, height: probe.naturalHeight });
    probe.src = url;
    return () => {
      // Stop the size probe before revoking, or the browser logs a failed blob: load.
      probe.onload = null;
      probe.removeAttribute("src");
      URL.revokeObjectURL(url);
    };
  }, [result, nw, nh]);

  const run = async () => {
    setError(null);
    setResult(null);
    if (maskMode === "required" && isMaskEmpty(mask)) {
      setError(local ? "Select something first." : "Paint over the area first.");
      return;
    }
    if (needsReference && !reference) {
      setError("Choose the replacement image first.");
      return;
    }
    if (needsConfirmation) return;
    setPreparing(true);
    try {
      if (local === "cutout") {
        setResult(await cutoutBlob(src, mask));
        return;
      }
      const image = await layerOriginalBlob(layer);
      const sendMask = maskMode !== "none" && !isMaskEmpty(mask) ? await maskToPngBlob(resizeMask(mask, nw, nh)) : null;
      if (jobId) useAIStore.getState().clearJob(jobId);
      const started = useAIStore.getState().runJob(provider, { task, tier, image, mask: sendMask, params: values, reference: needsReference ? reference : null });
      setJobId(started.id);
      setPreparing(false);
      const final = await started.done;
      if (final.status === "failed") setError(final.error ?? "The AI job failed.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not start the AI job.");
    } finally {
      setPreparing(false);
    }
  };

  const startRefine = async () => {
    if (!result) return;
    try {
      setRefining(await imageToMask(result, mw, mh));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not read the result.");
    }
  };

  const finishRefine = async () => {
    if (!result || !refining) return;
    setPreparing(true);
    try {
      setResult(await applyRefinedAlpha(src, result, refining));
      setRefining(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not apply the edit.");
    } finally {
      setPreparing(false);
    }
  };

  const apply = async () => {
    if (!result) return;
    setApplying(true);
    try {
      // Hand-refined and local results keep the source's size; job results may report a placement.
      await addResultLayer(layer, result, resultLabel, resultSize ? placementFromMeta(job?.meta) : undefined);
      close();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not add the result.");
      setApplying(false);
    }
  };

  const tryAgain = () => {
    setJobId(null);
    setResult(null);
    setRefining(null);
  };

  const showResult = !!resultUrl && !refining;
  const transparentResult = refine && values.background === "transparent";

  return createPortal(
    <div role="dialog" aria-modal="true" aria-label={title} className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-3 overflow-y-auto bg-black/95 p-3 text-white">
      <div className="flex w-full max-w-3xl items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <Sparkles className="size-4" aria-hidden /> {title}
        </h2>
        <Button variant="ghost" size="icon" className="size-8 text-white hover:bg-white/10 hover:text-white" onClick={close} aria-label="Close">
          <X />
        </Button>
      </div>

      {refining ? (
        <>
          <p className="text-xs text-white/70">Brush = restore, Eraser = remove. The edge colours stay clean.</p>
          <MaskEditor imageSrc={src} mask={refining} onChange={setRefining} displayWidth={view.width} displayHeight={view.height} />
        </>
      ) : showResult && resultSize ? (
        // A result of another size (expanded canvas, product photo): show it whole, not stretched.
        // eslint-disable-next-line @next/next/no-img-element -- local blob: URL of the AI result
        <img
          src={resultUrl}
          alt="After"
          className="rounded-md bg-[repeating-conic-gradient(#ffffff22_0%_25%,transparent_0%_50%)] bg-[length:16px_16px] object-contain"
          style={{ maxWidth: view.width * 1.4, maxHeight: view.height, width: "auto", height: "auto" }}
        />
      ) : showResult ? (
        <BeforeAfter before={src} after={resultUrl} width={view.width} height={view.height} />
      ) : maskMode === "none" ? (
        // eslint-disable-next-line @next/next/no-img-element -- local blob: URL of the original asset
        <img src={src} alt="" style={{ width: view.width, height: view.height }} className="rounded-md" />
      ) : (
        <>
          {maskHint && <p className="max-w-3xl text-center text-xs text-white/70">{maskHint}</p>}
          <MaskEditor
            imageSrc={src}
            mask={mask}
            onChange={setMask}
            displayWidth={view.width}
            displayHeight={view.height}
            smart={smart}
            initialTool={props.initialTool}
            autoSubject={props.autoSubject}
          />
        </>
      )}

      <div className="w-full max-w-md space-y-3 rounded-lg bg-background p-3 text-foreground">
        {!showResult && !refining && !running && !preparing && controls.length > 0 && (
          <Controls
            controls={controls}
            values={values}
            onChange={(k, v) => setValues((s) => ({ ...s, [k]: v }))}
            reference={reference}
            onReference={setReference}
          />
        )}
        {!showResult && !refining && !running && !preparing && !local && <TierPicker options={tiers} value={tier} onChange={setTier} />}
        {preparing && <p className="text-xs text-muted-foreground">Preparing the image…</p>}
        {job && running && <JobProgress job={job} onCancel={() => useAIStore.getState().cancelJob(job.id)} />}
        {job?.status === "cancelled" && <p className="text-xs text-muted-foreground">Cancelled.</p>}
        {error && (
          <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">
            {error}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          {refining ? (
            <>
              <Button variant="secondary" onClick={() => setRefining(null)}>
                Back
              </Button>
              <Button onClick={finishRefine} disabled={preparing}>
                <Check /> Apply edits
              </Button>
            </>
          ) : showResult ? (
            <>
              <Button variant="secondary" onClick={tryAgain}>
                <RotateCcw /> Try again
              </Button>
              {transparentResult && (
                <Button variant="secondary" onClick={startRefine}>
                  <Brush /> Refine
                </Button>
              )}
              <Button onClick={apply} disabled={applying}>
                <Check /> Add as new layer
              </Button>
            </>
          ) : running ? null : (
            <>
              <Button variant="secondary" onClick={close}>
                Cancel
              </Button>
              <Button onClick={run} disabled={preparing || needsConfirmation || (!local && !tiers.some((t) => t.tier === tier && t.available))}>
                <Sparkles /> {local === "cutout" ? "Cut out selection" : "Run"}
              </Button>
            </>
          )}
        </div>
        <p className="text-[11px] text-muted-foreground">Runs on your device or our own server. The original image is never changed.</p>
      </div>
    </div>,
    document.body,
  );
}
