"use client";

import { useState } from "react";
import { findOp, setOp } from "@/lib/filters/adjustments";
import { isNeutralHsl, neutralHslRanges } from "@/lib/filters/tone";
import { HSL_RANGES, type HslRange, type HslShift, type ImageLayer } from "@/lib/schema/project";
import { cn } from "@/lib/utils";
import { SliderField } from "../../properties/controls";
import { CollapsibleSection, editAdjustments, signed } from "./shared";

const SWATCH: Record<HslRange, string> = {
  red: "#ef4444",
  orange: "#f97316",
  yellow: "#eab308",
  green: "#22c55e",
  aqua: "#06b6d4",
  blue: "#3b82f6",
  purple: "#8b5cf6",
  magenta: "#d946ef",
};

const label = (r: HslRange) => r[0]?.toUpperCase() + r.slice(1);

export function HslSection({ layer }: { layer: ImageLayer }) {
  const [range, setRange] = useState<HslRange>("red");
  const current = findOp(layer.adjustments, "hsl");
  const ranges = current?.ranges ?? neutralHslRanges();
  const shift = ranges[range];
  const changed = (r: HslRange) => ranges[r].hue !== 0 || ranges[r].saturation !== 0 || ranges[r].lightness !== 0;

  const set = (field: keyof HslShift, value: number) =>
    editAdjustments(layer, `hsl:${range}:${field}`, `HSL ${label(range)}`, (adjustments) => {
      const base = findOp(adjustments, "hsl")?.ranges ?? neutralHslRanges();
      const next = { ...base, [range]: { ...base[range], [field]: value } };
      return setOp(adjustments, "hsl", isNeutralHsl(next) ? null : { op: "hsl", ranges: next });
    });

  return (
    <CollapsibleSection
      title="HSL / Color"
      active={current !== null && !isNeutralHsl(ranges)}
      onReset={() => editAdjustments(layer, "hsl-reset", "Reset HSL", (a) => setOp(a, "hsl", null))}
    >
      <div role="radiogroup" aria-label="Color range" className="flex justify-between gap-1">
        {HSL_RANGES.map((r) => (
          <button
            key={r}
            type="button"
            role="radio"
            aria-checked={range === r}
            aria-label={label(r)}
            title={label(r)}
            onClick={() => setRange(r)}
            className={cn(
              "relative size-7 rounded-full border-2 transition-transform focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1",
              range === r ? "scale-110 border-foreground" : "border-transparent",
            )}
            style={{ background: SWATCH[r] }}
          >
            {changed(r) && <span className="absolute -right-0.5 -top-0.5 size-2 rounded-full border border-background bg-foreground" />}
          </button>
        ))}
      </div>
      <SliderField
        label={`${label(range)} hue`}
        value={Math.round(shift.hue * 100)}
        min={-100}
        max={100}
        format={signed}
        onChange={(v) => set("hue", v / 100)}
      />
      <SliderField
        label={`${label(range)} saturation`}
        value={Math.round(shift.saturation * 100)}
        min={-100}
        max={100}
        format={signed}
        onChange={(v) => set("saturation", v / 100)}
      />
      <SliderField
        label={`${label(range)} lightness`}
        value={Math.round(shift.lightness * 100)}
        min={-100}
        max={100}
        format={signed}
        onChange={(v) => set("lightness", v / 100)}
      />
    </CollapsibleSection>
  );
}
