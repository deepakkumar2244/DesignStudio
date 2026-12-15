"use client";

import { ChevronRight, RotateCcw } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import { loadImage } from "@/lib/assets/loadImage";
import { filterImage } from "@/lib/filters/client";
import type { Adjustment, ImageLayer } from "@/lib/schema/project";
import { cn } from "@/lib/utils";
import { useEditorStore } from "@/store/editorStore";

/**
 * Records one adjustment edit as an undoable command. Edits with the same `field` merge,
 * so a slider drag or a curve-point drag is one undo step.
 */
export function editAdjustments(
  layer: ImageLayer,
  field: string,
  label: string,
  update: (adjustments: Adjustment[]) => Adjustment[],
): void {
  useEditorStore
    .getState()
    .updateLayers([layer.id], (l) => ({ ...l, adjustments: update(l.adjustments) }), label, `adj:${field}:${layer.id}`);
}

/** −100..100 slider display. */
export const signed = (v: number) => (v > 0 ? `+${v}` : String(v));
export const percent = (v: number) => `${v}%`;

interface CollapsibleProps {
  title: string;
  children: ReactNode;
  defaultOpen?: boolean;
  /** Shows a dot when this section changes the image. */
  active?: boolean;
  onReset?: () => void;
}

/** Collapsible panel section (native <details>, so it works with the keyboard and screen readers). */
export function CollapsibleSection({ title, children, defaultOpen = false, active = false, onReset }: CollapsibleProps) {
  return (
    <details open={defaultOpen} className="group border-b last:border-b-0">
      <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
        <ChevronRight className="size-3.5 transition-transform group-open:rotate-90" aria-hidden />
        <span className="flex-1">{title}</span>
        {active && <span className="size-1.5 rounded-full bg-primary" aria-label="changed" />}
      </summary>
      <div className="space-y-3 px-4 pb-4">
        {children}
        {onReset && active && (
          <button
            type="button"
            onClick={onReset}
            className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <RotateCcw className="size-3" aria-hidden />
            Reset {title.toLowerCase()}
          </button>
        )}
      </div>
    </details>
  );
}

interface SegmentedProps<T extends string> {
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
}

/** Small radio group of text buttons. */
export function Segmented<T extends string>({ label, value, options, onChange }: SegmentedProps<T>) {
  return (
    <div role="radiogroup" aria-label={label} className="grid auto-cols-fr grid-flow-col gap-1 rounded-md bg-muted p-0.5">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn(
            "rounded px-1.5 py-1 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            value === o.value ? "bg-background font-medium shadow-sm" : "text-muted-foreground hover:text-foreground",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Small square preview of the image with `adjustments` (filtered in the worker). */
export function AdjustedThumb({ src, adjustments, size = 96 }: { src: string; adjustments: readonly Adjustment[]; size?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const key = JSON.stringify(adjustments);
  useEffect(() => {
    let cancelled = false;
    const list = JSON.parse(key) as Adjustment[];
    void loadImage(src)
      .then(async (img) => {
        const filtered = filterImage(src, img, list, 160);
        const source: HTMLImageElement | HTMLCanvasElement = filtered ? await filtered : img;
        const canvas = ref.current;
        if (cancelled || !canvas) return;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        // Cover-fit into the square thumbnail.
        const sw = source instanceof HTMLImageElement ? source.naturalWidth : source.width;
        const sh = source instanceof HTMLImageElement ? source.naturalHeight : source.height;
        const side = Math.min(sw, sh);
        ctx.drawImage(source, (sw - side) / 2, (sh - side) / 2, side, side, 0, 0, canvas.width, canvas.height);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [src, key]);
  return <canvas ref={ref} width={size} height={size} className="aspect-square w-full rounded-md bg-muted" />;
}

interface ThumbOption {
  id: string | null;
  name: string;
  adjustments: readonly Adjustment[];
}

/** Grid of thumbnail radio buttons (presets, art styles). */
export function ThumbGrid({
  label,
  src,
  options,
  value,
  onChange,
}: {
  label: string;
  src: string;
  options: readonly ThumbOption[];
  value: string | null;
  onChange: (id: string | null) => void;
}) {
  return (
    <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label={label}>
      {options.map((o) => {
        const active = value === o.id;
        return (
          <button
            key={o.id ?? "none"}
            type="button"
            role="radio"
            aria-checked={active}
            aria-label={o.name}
            onClick={() => onChange(o.id)}
            className={cn(
              "space-y-1 rounded-md p-0.5 text-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              active && "ring-2 ring-primary",
            )}
          >
            <AdjustedThumb src={src} adjustments={o.adjustments} />
            <span className="block truncate text-[11px] text-muted-foreground">{o.name}</span>
          </button>
        );
      })}
    </div>
  );
}

/** Hue slider with a rainbow track. */
export function HueSlider({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }) {
  return (
    <div className="space-y-1.5">
      <div className="flex justify-between">
        <span className="text-xs text-muted-foreground">{label}</span>
        <span className="text-xs tabular-nums text-muted-foreground">{Math.round(value)}°</span>
      </div>
      <input
        type="range"
        min={0}
        max={360}
        value={value}
        aria-label={label}
        onChange={(e) => onChange(Number(e.target.value))}
        className="h-2 w-full cursor-pointer appearance-none rounded-full accent-foreground"
        style={{
          background: "linear-gradient(to right, #f00, #ff0 16.7%, #0f0 33.3%, #0ff 50%, #00f 66.7%, #f0f 83.3%, #f00)",
        }}
      />
    </div>
  );
}
