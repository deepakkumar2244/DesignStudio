"use client";

import { createPresetText, type TextPreset } from "@/lib/schema/factories";
import { selectActivePage, useEditorStore } from "@/store/editorStore";
import { PanelSection } from "../PanelSection";
import { closeLeftPanelOnPhone } from "../panelUtils";

const PRESETS: readonly { preset: TextPreset; label: string; className: string }[] = [
  { preset: "heading", label: "Add a heading", className: "text-2xl font-bold" },
  { preset: "subheading", label: "Add a subheading", className: "text-lg font-semibold" },
  { preset: "body", label: "Add a little bit of body text", className: "text-sm" },
];

function addText(preset: TextPreset): void {
  const state = useEditorStore.getState();
  const page = selectActivePage(state);
  if (!page) return;
  state.addLayer(createPresetText(preset, page));
  closeLeftPanelOnPhone();
}

export function TextPanel() {
  const ready = useEditorStore((s) => s.project !== null);
  return (
    <PanelSection title="Text styles">
      <div className="space-y-2">
        {PRESETS.map(({ preset, label, className }) => (
          <button
            key={preset}
            type="button"
            disabled={!ready}
            onClick={() => addText(preset)}
            className="w-full rounded-md border bg-muted/40 px-3 py-3 text-left transition-colors hover:border-primary/40 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60"
          >
            <span className={className}>{label}</span>
          </button>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">
        Double-click text on the canvas to type. Change font, size, colour and spacing in Properties.
      </p>
    </PanelSection>
  );
}
