"use client";

import { useEffect, useRef, useState } from "react";
import { findOp, setOp } from "@/lib/filters/adjustments";
import { histogram, readImagePixels, type Histogram } from "@/lib/filters/analysis";
import { NEUTRAL_LEVELS, isNeutralLevels } from "@/lib/filters/tone";
import type { ImageLayer, LevelsAdjustment } from "@/lib/schema/project";
import { SliderField } from "../../properties/controls";
import { CollapsibleSection, editAdjustments } from "./shared";

type Levels = Omit<LevelsAdjustment, "op">;

/** Histogram of the original image (brightness filled, RGB channels as lines). */
function HistogramView({ src, levels }: { src: string; levels: Levels }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [hist, setHist] = useState<Histogram | null>(null);

  useEffect(() => {
    let cancelled = false;
    readImagePixels(src)
      .then((data) => !cancelled && setHist(histogram(data.data)))
      .catch(() => !cancelled && setHist(null));
    return () => {
      cancelled = true;
    };
  }, [src]);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const { width: w, height: h } = canvas;
    ctx.clearRect(0, 0, w, h);
    if (!hist) return;
    // Square-root scale so small peaks stay visible.
    let max = 1;
    for (let v = 1; v < 255; v++) max = Math.max(max, Math.sqrt(hist.luma[v] ?? 0));
    const y = (count: number) => h - Math.min(1, Math.sqrt(count) / max) * (h - 2);
    ctx.fillStyle = "rgba(128,128,128,0.45)";
    ctx.beginPath();
    ctx.moveTo(0, h);
    for (let v = 0; v < 256; v++) ctx.lineTo((v / 255) * w, y(hist.luma[v] ?? 0));
    ctx.lineTo(w, h);
    ctx.fill();
    const channels: [Uint32Array, string][] = [
      [hist.red, "rgba(239,68,68,0.7)"],
      [hist.green, "rgba(34,197,94,0.7)"],
      [hist.blue, "rgba(59,130,246,0.7)"],
    ];
    for (const [bins, color] of channels) {
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let v = 0; v < 256; v++) {
        const px = (v / 255) * w;
        if (v === 0) ctx.moveTo(px, y(bins[v] ?? 0));
        else ctx.lineTo(px, y(bins[v] ?? 0));
      }
      ctx.stroke();
    }
    // Shade the clipped ends.
    ctx.fillStyle = "rgba(0,0,0,0.25)";
    ctx.fillRect(0, 0, levels.inBlack * w, h);
    ctx.fillRect(levels.inWhite * w, 0, w - levels.inWhite * w, h);
  }, [hist, levels.inBlack, levels.inWhite]);

  return (
    <canvas
      ref={ref}
      width={256}
      height={90}
      role="img"
      aria-label="Brightness histogram of the image"
      className="h-[90px] w-full rounded-md border bg-muted/40"
    />
  );
}

export function LevelsSection({ layer }: { layer: ImageLayer }) {
  const current = findOp(layer.adjustments, "levels");
  const levels: Levels = current ?? NEUTRAL_LEVELS;

  const set = (field: keyof Levels, label: string, patch: Partial<Levels>) =>
    editAdjustments(layer, `levels:${field}`, label, (adjustments) => {
      const base = findOp(adjustments, "levels") ?? { op: "levels" as const, ...NEUTRAL_LEVELS };
      const next = { ...base, ...patch };
      return setOp(adjustments, "levels", isNeutralLevels(next) ? null : next);
    });

  const gap = 2 / 255;
  return (
    <CollapsibleSection
      title="Levels"
      active={current !== null && !isNeutralLevels(levels)}
      onReset={() => editAdjustments(layer, "levels-reset", "Reset levels", (a) => setOp(a, "levels", null))}
    >
      <HistogramView src={layer.props.src} levels={levels} />
      <SliderField
        label="Input black"
        value={Math.round(levels.inBlack * 255)}
        min={0}
        max={253}
        onChange={(v) => set("inBlack", "Levels", { inBlack: Math.min(v / 255, levels.inWhite - gap) })}
      />
      <SliderField
        label="Midtones (gamma)"
        value={Math.round(Math.log(levels.gamma) * 100)}
        min={-230}
        max={229}
        format={() => levels.gamma.toFixed(2)}
        onChange={(v) => set("gamma", "Levels", { gamma: Math.round(Math.exp(v / 100) * 100) / 100 })}
      />
      <SliderField
        label="Input white"
        value={Math.round(levels.inWhite * 255)}
        min={2}
        max={255}
        onChange={(v) => set("inWhite", "Levels", { inWhite: Math.max(v / 255, levels.inBlack + gap) })}
      />
      <SliderField
        label="Output black"
        value={Math.round(levels.outBlack * 255)}
        min={0}
        max={255}
        onChange={(v) => set("outBlack", "Levels", { outBlack: v / 255 })}
      />
      <SliderField
        label="Output white"
        value={Math.round(levels.outWhite * 255)}
        min={0}
        max={255}
        onChange={(v) => set("outWhite", "Levels", { outWhite: v / 255 })}
      />
    </CollapsibleSection>
  );
}
