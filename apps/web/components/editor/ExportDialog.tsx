"use client";

import { Download, Loader2, X } from "lucide-react";
import { useEffect, useId, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  downloadFiles,
  estimateExportSize,
  exportDesign,
  ExportError,
  selectPages,
  type SizeEstimate,
} from "@/lib/export/exportDesign";
import {
  DEFAULT_EXPORT_OPTIONS,
  DPI_OPTIONS,
  FORMAT_LABELS,
  SCALE_PRESETS,
  formatBytes,
  outputSize,
  printInches,
  supportsDpi,
  supportsQuality,
  supportsTransparency,
  validateExport,
  type ExportFormat,
  type ExportOptions,
} from "@/lib/export/options";
import { cn } from "@/lib/utils";
import { useEditorStore } from "@/store/editorStore";

const FORMATS: readonly ExportFormat[] = ["png", "jpg", "webp", "svg", "pdf"];

function Segmented<T extends string | number>({
  label,
  value,
  options,
  onChange,
  format = String,
}: {
  label: string;
  value: T;
  options: readonly T[];
  onChange: (v: T) => void;
  format?: (v: T) => string;
}) {
  return (
    <div className="space-y-1.5">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <div className="flex flex-wrap gap-1" role="radiogroup" aria-label={label}>
        {options.map((o) => (
          <button
            key={String(o)}
            type="button"
            role="radio"
            aria-checked={o === value}
            onClick={() => onChange(o)}
            className={cn(
              "h-8 min-w-12 flex-1 rounded-md border px-2 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              o === value ? "border-primary bg-primary text-primary-foreground" : "hover:bg-accent",
            )}
          >
            {format(o)}
          </button>
        ))}
      </div>
    </div>
  );
}

export function ExportDialog({ onClose }: { onClose: () => void }) {
  const engine = useEditorStore((s) => s.engine);
  const project = useEditorStore((s) => s.project);
  const activePageId = useEditorStore((s) => s.activePageId);
  const [options, setOptions] = useState<ExportOptions>(DEFAULT_EXPORT_OPTIONS);
  const [estimate, setEstimate] = useState<SizeEstimate | null>(null);
  const [estimating, setEstimating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const qualityId = useId();
  const widthId = useId();

  const pages = useMemo(() => (project ? selectPages(project, activePageId, options) : []), [project, activePageId, options]);
  const firstPage = pages[0];
  const size = firstPage ? outputSize(firstPage, options) : null;
  const problem = firstPage ? validateExport(firstPage, options) : "Nothing to export.";
  const set = (patch: Partial<ExportOptions>) => setOptions((o) => ({ ...o, ...patch }));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  // Estimated file size: re-measured (debounced) whenever the options change.
  useEffect(() => {
    if (!engine || !project || problem) {
      setEstimate(null);
      return;
    }
    let cancelled = false;
    setEstimating(true);
    const timer = setTimeout(() => {
      estimateExportSize(engine, project, pages, options)
        .then((e) => !cancelled && setEstimate(e))
        .catch(() => !cancelled && setEstimate(null))
        .finally(() => !cancelled && setEstimating(false));
    }, 350);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [engine, project, pages, options, problem]);

  const download = async () => {
    if (!engine || !project) return;
    setBusy(true);
    setError(null);
    try {
      const files = await exportDesign(engine, project, pages, options);
      downloadFiles(files);
      onClose();
    } catch (e) {
      setError(e instanceof ExportError ? e.message : "Export failed. Try a smaller size or another format.");
    } finally {
      setBusy(false);
    }
  };

  const inches = size ? printInches(size, options.dpi) : null;

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center" onClick={() => !busy && onClose()}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="export-title"
        onClick={(e) => e.stopPropagation()}
        className="max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-t-xl border bg-background p-5 shadow-2xl sm:rounded-xl"
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 id="export-title" className="text-lg font-semibold">
            Download
          </h2>
          <Button variant="ghost" size="icon" className="size-8" onClick={onClose} aria-label="Close" disabled={busy}>
            <X />
          </Button>
        </div>

        <div className="space-y-4">
          <Segmented
            label="File type"
            value={options.format}
            options={FORMATS}
            format={(f) => FORMAT_LABELS[f]}
            onChange={(format) => set({ format, transparent: supportsTransparency(format) ? options.transparent : false })}
          />

          {supportsQuality(options.format) && (
            <div className="space-y-1.5">
              <div className="flex justify-between">
                <label htmlFor={qualityId} className="text-xs font-medium text-muted-foreground">
                  Quality
                </label>
                <span className="text-xs tabular-nums text-muted-foreground">{options.quality}%</span>
              </div>
              <input
                id={qualityId}
                type="range"
                min={10}
                max={100}
                value={options.quality}
                onChange={(e) => set({ quality: Number(e.target.value) })}
                className="w-full accent-primary"
              />
            </div>
          )}

          <div className="space-y-1.5">
            <Segmented
              label="Size"
              value={options.customWidth === null ? options.scale : -1}
              options={[...SCALE_PRESETS, -1]}
              format={(v) => (v === -1 ? "Custom" : `${v}×`)}
              onChange={(v) =>
                v === -1
                  ? set({ customWidth: size?.width ?? firstPage?.width ?? 1080 })
                  : set({ scale: v, customWidth: null })
              }
            />
            {options.customWidth !== null && (
              <div className="flex items-center gap-2">
                <label htmlFor={widthId} className="text-xs text-muted-foreground">
                  Width
                </label>
                <Input
                  id={widthId}
                  type="number"
                  min={1}
                  value={options.customWidth}
                  onChange={(e) => set({ customWidth: Number(e.target.value) })}
                  className="h-8 w-28"
                />
                <span className="text-xs text-muted-foreground">px (height keeps the ratio)</span>
              </div>
            )}
            {size && (
              <p className="text-xs text-muted-foreground" data-testid="export-dimensions">
                {size.width} × {size.height} px
                {supportsDpi(options.format) && inches && ` · ${inches.width.toFixed(2)} × ${inches.height.toFixed(2)} in at ${options.dpi} DPI`}
              </p>
            )}
          </div>

          {supportsDpi(options.format) && (
            <Segmented label="DPI" value={options.dpi} options={DPI_OPTIONS} format={(d) => (d === 72 ? "72 (web)" : d === 300 ? "300 (print)" : "150")} onChange={(dpi) => set({ dpi })} />
          )}

          {supportsTransparency(options.format) && (
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={options.transparent}
                onChange={(e) => set({ transparent: e.target.checked })}
                className="accent-primary"
              />
              Transparent background
            </label>
          )}

          {(project?.pages.length ?? 0) > 1 && (
            <Segmented
              label="Pages"
              value={options.pages}
              options={["current", "all"] as const}
              format={(p) => (p === "current" ? "Current page" : `All ${project?.pages.length} pages`)}
              onChange={(p) => set({ pages: p })}
            />
          )}

          <div className="flex items-center justify-between rounded-md bg-muted px-3 py-2 text-sm">
            <span className="text-muted-foreground">Estimated size</span>
            <span className="font-medium tabular-nums" data-testid="export-estimate">
              {problem ? "—" : estimating || !estimate ? <Loader2 className="size-4 animate-spin" aria-label="Calculating" /> : `${estimate.exact ? "" : "≈ "}${formatBytes(estimate.bytes)}`}
            </span>
          </div>

          {(problem || error) && (
            <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">
              {error ?? problem}
            </p>
          )}

          <Button className="w-full gap-2" onClick={() => void download()} disabled={!engine || !!problem || busy}>
            {busy ? <Loader2 className="animate-spin" /> : <Download />}
            {busy ? "Preparing…" : `Download ${FORMAT_LABELS[options.format]}`}
          </Button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
