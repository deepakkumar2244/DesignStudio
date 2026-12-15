"use client";

import { basicValue, findOp, removeOps, setBasic, setOp, type AdjustmentOf } from "@/lib/filters/adjustments";
import type { ArtStyle, BlurAdjustment, BlurKind, GrainAdjustment, ImageLayer, VignetteAdjustment } from "@/lib/schema/project";
import { SliderField } from "../../properties/controls";
import { CollapsibleSection, Segmented, ThumbGrid, editAdjustments, percent, signed } from "./shared";

export function DetailSection({ layer }: { layer: ImageLayer }) {
  const sharpen = basicValue(layer.adjustments, "sharpen");
  const clarity = basicValue(layer.adjustments, "clarity");
  return (
    <CollapsibleSection
      title="Detail"
      active={sharpen !== 0 || clarity !== 0}
      onReset={() => editAdjustments(layer, "detail-reset", "Reset detail", (a) => removeOps(a, ["sharpen", "clarity"]))}
    >
      <SliderField
        label="Sharpen"
        value={Math.round(sharpen * 100)}
        min={0}
        max={100}
        onChange={(v) => editAdjustments(layer, "sharpen", "Sharpen", (a) => setBasic(a, "sharpen", v / 100))}
      />
      <SliderField
        label="Clarity"
        value={Math.round(clarity * 100)}
        min={-100}
        max={100}
        format={signed}
        onChange={(v) => editAdjustments(layer, "clarity", "Clarity", (a) => setBasic(a, "clarity", v / 100))}
      />
    </CollapsibleSection>
  );
}

const DEFAULT_BLUR: BlurAdjustment = { op: "blur", kind: "gaussian", amount: 0.3, angle: 0, position: 0.5, size: 0.3 };
type BlurChoice = BlurKind | "off";

export function BlurSection({ layer }: { layer: ImageLayer }) {
  const blur = findOp(layer.adjustments, "blur");
  const set = (label: string, patch: Partial<Omit<BlurAdjustment, "op">>) =>
    editAdjustments(layer, `blur:${Object.keys(patch).join(",")}`, label, (a) =>
      setOp(a, "blur", { ...(findOp(a, "blur") ?? DEFAULT_BLUR), ...patch }),
    );
  return (
    <CollapsibleSection
      title="Blur"
      active={blur !== null && blur.amount > 0}
      onReset={() => editAdjustments(layer, "blur-reset", "Remove blur", (a) => setOp(a, "blur", null))}
    >
      <Segmented<BlurChoice>
        label="Blur type"
        value={blur?.kind ?? "off"}
        options={[
          { value: "off", label: "Off" },
          { value: "gaussian", label: "Soft" },
          { value: "motion", label: "Motion" },
          { value: "tilt-shift", label: "Tilt-shift" },
        ]}
        onChange={(kind) =>
          kind === "off"
            ? editAdjustments(layer, "blur-kind", "Remove blur", (a) => setOp(a, "blur", null))
            : set("Blur type", { kind })
        }
      />
      {blur && (
        <>
          <SliderField
            label="Blur amount"
            value={Math.round(blur.amount * 100)}
            min={0}
            max={100}
            onChange={(v) => set("Blur amount", { amount: v / 100 })}
          />
          {blur.kind === "motion" && (
            <SliderField
              label="Direction"
              value={Math.round(blur.angle)}
              min={0}
              max={180}
              format={(v) => `${v}°`}
              onChange={(v) => set("Blur direction", { angle: v })}
            />
          )}
          {blur.kind === "tilt-shift" && (
            <>
              <SliderField
                label="Focus position"
                value={Math.round(blur.position * 100)}
                min={0}
                max={100}
                format={percent}
                onChange={(v) => set("Focus position", { position: v / 100 })}
              />
              <SliderField
                label="Focus size"
                value={Math.round(blur.size * 100)}
                min={0}
                max={100}
                format={percent}
                onChange={(v) => set("Focus size", { size: v / 100 })}
              />
            </>
          )}
        </>
      )}
    </CollapsibleSection>
  );
}

const DEFAULT_VIGNETTE: VignetteAdjustment = { op: "vignette", amount: 0, size: 0.5, feather: 0.5 };
const DEFAULT_GRAIN: GrainAdjustment = { op: "grain", amount: 0, size: 0.25 };

/** Writes a structured op, dropping it when every field is back to its default. */
function setOrClear<K extends "vignette" | "grain">(layer: ImageLayer, op: K, defaults: AdjustmentOf<K>, label: string, patch: Partial<AdjustmentOf<K>>) {
  editAdjustments(layer, `${op}:${Object.keys(patch).join(",")}`, label, (a) => {
    const next = { ...(findOp(a, op) ?? defaults), ...patch } as AdjustmentOf<K>;
    const isDefault = JSON.stringify(next) === JSON.stringify(defaults);
    return setOp(a, op, isDefault ? null : next);
  });
}

export function EffectsSection({ layer }: { layer: ImageLayer }) {
  const v = findOp(layer.adjustments, "vignette") ?? DEFAULT_VIGNETTE;
  const g = findOp(layer.adjustments, "grain") ?? DEFAULT_GRAIN;
  return (
    <CollapsibleSection
      title="Vignette & grain"
      active={v.amount !== 0 || g.amount !== 0}
      onReset={() => editAdjustments(layer, "effects-reset", "Reset vignette & grain", (a) => removeOps(a, ["vignette", "grain"]))}
    >
      <SliderField
        label="Vignette"
        value={Math.round(v.amount * 100)}
        min={-100}
        max={100}
        format={signed}
        onChange={(x) => setOrClear(layer, "vignette", DEFAULT_VIGNETTE, "Vignette", { amount: x / 100 })}
      />
      <SliderField
        label="Vignette size"
        value={Math.round(v.size * 100)}
        min={0}
        max={100}
        onChange={(x) => setOrClear(layer, "vignette", DEFAULT_VIGNETTE, "Vignette size", { size: x / 100 })}
      />
      <SliderField
        label="Vignette softness"
        value={Math.round(v.feather * 100)}
        min={0}
        max={100}
        onChange={(x) => setOrClear(layer, "vignette", DEFAULT_VIGNETTE, "Vignette softness", { feather: x / 100 })}
      />
      <SliderField
        label="Grain"
        value={Math.round(g.amount * 100)}
        min={0}
        max={100}
        onChange={(x) => setOrClear(layer, "grain", DEFAULT_GRAIN, "Grain", { amount: x / 100 })}
      />
      <SliderField
        label="Grain size"
        value={Math.round(g.size * 100)}
        min={0}
        max={100}
        onChange={(x) => setOrClear(layer, "grain", DEFAULT_GRAIN, "Grain size", { size: x / 100 })}
      />
    </CollapsibleSection>
  );
}

const ART_STYLES: readonly { id: ArtStyle; name: string }[] = [
  { id: "sketch", name: "Pencil sketch" },
  { id: "oil", name: "Oil paint" },
  { id: "cartoon", name: "Cartoon" },
  { id: "watercolor", name: "Watercolor" },
  { id: "posterize", name: "Poster" },
  { id: "pixelate", name: "Pixel" },
];

export function ArtSection({ layer }: { layer: ImageLayer }) {
  const art = findOp(layer.adjustments, "art");
  return (
    <CollapsibleSection
      title="Art styles"
      active={art !== null}
      onReset={() => editAdjustments(layer, "art-reset", "Remove art style", (a) => setOp(a, "art", null))}
    >
      <ThumbGrid
        label="Art styles"
        src={layer.props.src}
        value={art?.style ?? null}
        options={[
          { id: null, name: "None", adjustments: [] },
          ...ART_STYLES.map((s) => ({ id: s.id, name: s.name, adjustments: [{ op: "art" as const, style: s.id, strength: 1 }] })),
        ]}
        onChange={(id) =>
          editAdjustments(layer, "art-style", id ? `Art: ${ART_STYLES.find((s) => s.id === id)?.name ?? id}` : "Remove art style", (a) =>
            setOp(a, "art", id ? { op: "art", style: id as ArtStyle, strength: art?.strength ?? 1 } : null),
          )
        }
      />
      {art && (
        <SliderField
          label="Style strength"
          value={Math.round(art.strength * 100)}
          min={0}
          max={100}
          format={percent}
          onChange={(v) =>
            editAdjustments(layer, "art-strength", "Style strength", (a) => {
              const current = findOp(a, "art");
              return current ? setOp(a, "art", { ...current, strength: v / 100 }) : a;
            })
          }
        />
      )}
      <p className="text-[11px] text-muted-foreground">Styles are made with image-processing algorithms in your browser (no AI credits).</p>
    </CollapsibleSection>
  );
}
