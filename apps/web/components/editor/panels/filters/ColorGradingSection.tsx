"use client";

import { FileUp, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { findOp, setOp } from "@/lib/filters/adjustments";
import { importCubeFile } from "@/lib/filters/lutAssets";
import { DUOTONE_PRESETS } from "@/lib/filters/tone";
import type { DuotoneAdjustment, ImageLayer, SplitToneAdjustment } from "@/lib/schema/project";
import { cn } from "@/lib/utils";
import { ColorField, SliderField } from "../../properties/controls";
import { CollapsibleSection, HueSlider, editAdjustments, percent, signed } from "./shared";

const NEUTRAL_SPLIT: SplitToneAdjustment = {
  op: "split-tone",
  shadowHue: 210,
  shadowSaturation: 0,
  highlightHue: 40,
  highlightSaturation: 0,
  balance: 0,
};

function SplitTone({ layer }: { layer: ImageLayer }) {
  const current = findOp(layer.adjustments, "split-tone") ?? NEUTRAL_SPLIT;
  const set = (field: keyof Omit<SplitToneAdjustment, "op">, value: number) =>
    editAdjustments(layer, `split:${field}`, "Split toning", (adjustments) => {
      const next = { ...(findOp(adjustments, "split-tone") ?? NEUTRAL_SPLIT), [field]: value };
      const neutral = next.shadowSaturation === 0 && next.highlightSaturation === 0 && next.balance === 0;
      return setOp(adjustments, "split-tone", neutral && next.shadowHue === 210 && next.highlightHue === 40 ? null : next);
    });
  return (
    <div className="space-y-3">
      <h4 className="text-xs font-medium">Split toning</h4>
      <HueSlider label="Shadows hue" value={current.shadowHue} onChange={(v) => set("shadowHue", v)} />
      <SliderField
        label="Shadows amount"
        value={Math.round(current.shadowSaturation * 100)}
        min={0}
        max={100}
        format={percent}
        onChange={(v) => set("shadowSaturation", v / 100)}
      />
      <HueSlider label="Highlights hue" value={current.highlightHue} onChange={(v) => set("highlightHue", v)} />
      <SliderField
        label="Highlights amount"
        value={Math.round(current.highlightSaturation * 100)}
        min={0}
        max={100}
        format={percent}
        onChange={(v) => set("highlightSaturation", v / 100)}
      />
      <SliderField
        label="Balance"
        value={Math.round(current.balance * 100)}
        min={-100}
        max={100}
        format={signed}
        onChange={(v) => set("balance", v / 100)}
      />
    </div>
  );
}

function Duotone({ layer }: { layer: ImageLayer }) {
  const current = findOp(layer.adjustments, "duotone");
  const set = (label: string, patch: Partial<Omit<DuotoneAdjustment, "op">> | null) =>
    editAdjustments(layer, "duotone", label, (adjustments) => {
      if (!patch) return setOp(adjustments, "duotone", null);
      const base: DuotoneAdjustment = findOp(adjustments, "duotone") ?? { op: "duotone", shadow: "#1e1b4b", highlight: "#fdba74", intensity: 1 };
      return setOp(adjustments, "duotone", { ...base, ...patch });
    });
  return (
    <div className="space-y-3">
      <h4 className="text-xs font-medium">Duotone</h4>
      <div role="radiogroup" aria-label="Duotone presets" className="grid grid-cols-7 gap-1.5">
        <button
          type="button"
          role="radio"
          aria-checked={current === null}
          aria-label="No duotone"
          title="None"
          onClick={() => set("Remove duotone", null)}
          className={cn(
            "aspect-square rounded-md border bg-[linear-gradient(135deg,transparent_45%,hsl(var(--muted-foreground))_45%,hsl(var(--muted-foreground))_55%,transparent_55%)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            current === null && "ring-2 ring-primary",
          )}
        />
        {DUOTONE_PRESETS.map((p) => {
          const active = current?.shadow === p.shadow && current.highlight === p.highlight;
          return (
            <button
              key={p.id}
              type="button"
              role="radio"
              aria-checked={active}
              aria-label={p.name}
              title={p.name}
              onClick={() => set(`Duotone: ${p.name}`, { shadow: p.shadow, highlight: p.highlight, intensity: current?.intensity ?? 1 })}
              className={cn(
                "aspect-square rounded-md border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                active && "ring-2 ring-primary",
              )}
              style={{ background: `linear-gradient(135deg, ${p.shadow} 50%, ${p.highlight} 50%)` }}
            />
          );
        })}
      </div>
      {current && (
        <>
          <div className="grid grid-cols-2 gap-2">
            <ColorField label="Shadows" value={current.shadow} onChange={(shadow) => /^#[0-9a-f]{6}$/i.test(shadow) && set("Duotone color", { shadow })} />
            <ColorField
              label="Highlights"
              value={current.highlight}
              onChange={(highlight) => /^#[0-9a-f]{6}$/i.test(highlight) && set("Duotone color", { highlight })}
            />
          </div>
          <SliderField
            label="Duotone intensity"
            value={Math.round(current.intensity * 100)}
            min={0}
            max={100}
            format={percent}
            onChange={(v) => set("Duotone intensity", { intensity: v / 100 })}
          />
        </>
      )}
    </div>
  );
}

function LutImport({ layer }: { layer: ImageLayer }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const current = findOp(layer.adjustments, "lut");

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    setBusy(true);
    try {
      const { assetId, name } = await importCubeFile(file);
      editAdjustments(layer, "lut-import", `LUT: ${name}`, (a) => setOp(a, "lut", { op: "lut", assetId, name, intensity: 1 }));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not read this LUT file.");
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  return (
    <div className="space-y-3">
      <h4 className="text-xs font-medium">LUT (.cube)</h4>
      <input
        ref={inputRef}
        type="file"
        accept=".cube"
        className="hidden"
        data-testid="lut-input"
        onChange={(e) => void onFile(e.target.files?.[0])}
      />
      {current ? (
        <>
          <div className="flex items-center gap-2 rounded-md border px-2 py-1.5">
            <span className="min-w-0 flex-1 truncate text-xs" title={current.name}>
              {current.name}
            </span>
            <Button
              variant="ghost"
              size="icon"
              className="size-7"
              aria-label="Remove LUT"
              onClick={() => editAdjustments(layer, "lut-remove", "Remove LUT", (a) => setOp(a, "lut", null))}
            >
              <Trash2 />
            </Button>
          </div>
          <SliderField
            label="LUT intensity"
            value={Math.round(current.intensity * 100)}
            min={0}
            max={100}
            format={percent}
            onChange={(v) =>
              editAdjustments(layer, "lut-intensity", "LUT intensity", (a) => {
                const lut = findOp(a, "lut");
                return lut ? setOp(a, "lut", { ...lut, intensity: v / 100 }) : a;
              })
            }
          />
        </>
      ) : null}
      <Button variant="secondary" size="sm" className="w-full gap-2" disabled={busy} onClick={() => inputRef.current?.click()}>
        <FileUp />
        {busy ? "Reading…" : current ? "Replace LUT" : "Import .cube LUT"}
      </Button>
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

export function ColorGradingSection({ layer }: { layer: ImageLayer }) {
  const active =
    findOp(layer.adjustments, "split-tone") !== null || findOp(layer.adjustments, "duotone") !== null || findOp(layer.adjustments, "lut") !== null;
  return (
    <CollapsibleSection
      title="Color grading"
      active={active}
      onReset={() =>
        editAdjustments(layer, "grading-reset", "Reset color grading", (a) =>
          a.filter((x) => x.op !== "split-tone" && x.op !== "duotone" && x.op !== "lut"),
        )
      }
    >
      <SplitTone layer={layer} />
      <div className="border-t pt-3">
        <Duotone layer={layer} />
      </div>
      <div className="border-t pt-3">
        <LutImport layer={layer} />
      </div>
    </CollapsibleSection>
  );
}
