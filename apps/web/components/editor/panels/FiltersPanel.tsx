"use client";

import { Image as ImageIcon, ImageUp, RotateCcw, WandSparkles } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { basicValue, presetOf, removeOps, setBasic, setPreset } from "@/lib/filters/adjustments";
import { autoEnhance, readImagePixels, withAutoEnhance } from "@/lib/filters/analysis";
import { FILTER_PRESETS } from "@/lib/filters/colorMath";
import type { BasicAdjustmentOp, ImageLayer } from "@/lib/schema/project";
import { selectActivePage, useEditorStore } from "@/store/editorStore";
import { SliderField } from "../properties/controls";
import { ComingSoon, PanelSection } from "../PanelSection";
import { ColorGradingSection } from "./filters/ColorGradingSection";
import { CurvesSection } from "./filters/CurvesSection";
import { ArtSection, BlurSection, DetailSection, EffectsSection } from "./filters/EffectsSections";
import { HslSection } from "./filters/HslSection";
import { LevelsSection } from "./filters/LevelsSection";
import { CollapsibleSection, ThumbGrid, editAdjustments, percent, signed } from "./filters/shared";

const LIGHT: readonly { op: BasicAdjustmentOp; label: string }[] = [
  { op: "exposure", label: "Exposure" },
  { op: "brightness", label: "Brightness" },
  { op: "contrast", label: "Contrast" },
  { op: "highlights", label: "Highlights" },
  { op: "shadows", label: "Shadows" },
  { op: "whites", label: "Whites" },
  { op: "blacks", label: "Blacks" },
];

const COLOR: readonly { op: BasicAdjustmentOp; label: string }[] = [
  { op: "temperature", label: "Temperature" },
  { op: "tint", label: "Tint" },
  { op: "vibrance", label: "Vibrance" },
  { op: "saturation", label: "Saturation" },
];

function SliderGroup({ layer, title, sliders, defaultOpen }: { layer: ImageLayer; title: string; sliders: typeof LIGHT; defaultOpen?: boolean }) {
  const active = sliders.some(({ op }) => basicValue(layer.adjustments, op) !== 0);
  return (
    <CollapsibleSection
      title={title}
      defaultOpen={defaultOpen}
      active={active}
      onReset={() => editAdjustments(layer, `${title}-reset`, `Reset ${title.toLowerCase()}`, (a) => removeOps(a, sliders.map((s) => s.op)))}
    >
      {sliders.map(({ op, label }) => (
        <SliderField
          key={op}
          label={label}
          value={Math.round(basicValue(layer.adjustments, op) * 100)}
          min={-100}
          max={100}
          format={signed}
          onChange={(v) => editAdjustments(layer, op, label, (a) => setBasic(a, op, v / 100))}
        />
      ))}
    </CollapsibleSection>
  );
}

function QuickActions({ layer }: { layer: ImageLayer }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const runAuto = async () => {
    setBusy(true);
    setError(null);
    try {
      const pixels = await readImagePixels(layer.props.src);
      const result = autoEnhance(pixels.data);
      editAdjustments(layer, "auto-enhance", "Auto enhance", (a) => withAutoEnhance(a, result));
    } catch {
      setError("Could not analyse this image.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2 border-b px-4 py-3">
      <div className="flex gap-2">
        <Button size="sm" className="flex-1 gap-2" disabled={busy} onClick={() => void runAuto()}>
          <WandSparkles />
          {busy ? "Enhancing…" : "Auto enhance"}
        </Button>
        <Button
          variant="secondary"
          size="sm"
          className="gap-2"
          disabled={layer.adjustments.length === 0}
          onClick={() => editAdjustments(layer, "reset", "Reset adjustments", () => [])}
        >
          <RotateCcw />
          Reset all
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
      <p className="text-[11px] text-muted-foreground">
        Edits are stored as settings; the original image is never changed. Processing runs in a background worker.
      </p>
    </div>
  );
}

const TOOL_LIST = [
  "Auto enhance (1 click)",
  "Light & color: highlights, shadows, tint, vibrance…",
  "Curves, Levels with histogram, HSL",
  "Color grading: split toning, duotone, .cube LUTs",
  "Sharpen, clarity, blur (soft, motion, tilt-shift)",
  "Vignette, film grain",
  "Art styles: sketch, oil paint, cartoon, watercolor…",
];

/** Shown until one image is selected: explains what is here and how to get to it. */
function EmptyState({ images }: { images: readonly ImageLayer[] }) {
  const setSelection = useEditorStore((s) => s.setSelection);
  const toggleLeftTab = useEditorStore((s) => s.toggleLeftTab);
  const last = images[images.length - 1];
  return (
    <div className="space-y-4 px-4 py-4" data-testid="filters-empty">
      <ComingSoon>
        {images.length > 0
          ? "Select one image on the canvas to edit it with these photo tools."
          : "Add a photo first. The photo tools appear here when an image is selected."}
      </ComingSoon>
      {last ? (
        <Button size="sm" className="w-full gap-2" onClick={() => setSelection([last.id])}>
          <ImageIcon />
          {images.length > 1 ? "Select the top image" : "Select the image"}
        </Button>
      ) : (
        <Button size="sm" className="w-full gap-2" onClick={() => toggleLeftTab("uploads")}>
          <ImageUp />
          Upload a photo
        </Button>
      )}
      <div className="space-y-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Photo tools</h3>
        <ul className="space-y-1.5 text-xs text-muted-foreground">
          {TOOL_LIST.map((t) => (
            <li key={t} className="flex gap-2">
              <span className="mt-1.5 size-1 shrink-0 rounded-full bg-muted-foreground" aria-hidden />
              {t}
            </li>
          ))}
        </ul>
        <p className="text-[11px] text-muted-foreground">Blend modes are in the Properties panel for any selected layer.</p>
      </div>
    </div>
  );
}

export type PhotoView = "all" | "adjust" | "effects" | "filters";

/** Photo editing for the selected image. `view` picks a part: light & colour, effects or presets. */
export function FiltersPanel({ view = "all" }: { view?: PhotoView }) {
  const page = useEditorStore(selectActivePage);
  const selectedIds = useEditorStore((s) => s.selectedLayerIds);
  const selected = page?.layers.filter((l) => selectedIds.includes(l.id)) ?? [];
  const [layer] = selected;

  if (selected.length !== 1 || !layer || layer.type !== "image") {
    const images = page?.layers.filter((l): l is ImageLayer => l.type === "image") ?? [];
    return <EmptyState images={images} />;
  }

  const preset = presetOf(layer.adjustments);
  const show = (part: Exclude<PhotoView, "all">) => view === "all" || view === part;

  return (
    <div data-testid="filters-panel">
      {view !== "effects" && <QuickActions layer={layer} />}
      {show("filters") && (
        <PanelSection title="Presets">
          <ThumbGrid
            label="Filter presets"
            src={layer.props.src}
            value={preset?.presetId ?? null}
            options={[
              { id: null, name: "Original", adjustments: [] },
              ...FILTER_PRESETS.map((p) => ({ id: p.id, name: p.name, adjustments: [{ op: "preset" as const, presetId: p.id, intensity: 1 }] })),
            ]}
            onChange={(id) => editAdjustments(layer, "preset", "Filter", (a) => setPreset(a, id, preset?.intensity ?? 1))}
          />
          {preset && (
            <SliderField
              label="Intensity"
              value={Math.round(preset.intensity * 100)}
              min={0}
              max={100}
              format={percent}
              onChange={(v) => editAdjustments(layer, "intensity", "Filter intensity", (a) => setPreset(a, preset.presetId, v / 100))}
            />
          )}
        </PanelSection>
      )}
      {show("adjust") && (
        <>
          <SliderGroup layer={layer} title="Light" sliders={LIGHT} defaultOpen />
          <SliderGroup layer={layer} title="Color" sliders={COLOR} defaultOpen />
          <CurvesSection layer={layer} />
          <LevelsSection layer={layer} />
          <HslSection layer={layer} />
          <ColorGradingSection layer={layer} />
        </>
      )}
      {show("effects") && (
        <>
          <DetailSection layer={layer} />
          <BlurSection layer={layer} />
          <EffectsSection layer={layer} />
          <ArtSection layer={layer} />
        </>
      )}
    </div>
  );
}
