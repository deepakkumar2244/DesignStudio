"use client";

import { ArrowRight, Circle, Minus, Search, Square, Star, Triangle, type LucideIcon } from "lucide-react";
import { Input } from "@/components/ui/input";
import { createDefaultShape } from "@/lib/schema/factories";
import type { ShapeKind } from "@/lib/schema/project";
import { selectActivePage, useEditorStore } from "@/store/editorStore";
import { ComingSoon, PanelSection } from "../PanelSection";
import { closeLeftPanelOnPhone } from "../panelUtils";

const SHAPES: readonly { kind: ShapeKind; label: string; icon: LucideIcon }[] = [
  { kind: "rect", label: "Rectangle", icon: Square },
  { kind: "circle", label: "Circle", icon: Circle },
  { kind: "triangle", label: "Triangle", icon: Triangle },
  { kind: "line", label: "Line", icon: Minus },
  { kind: "arrow", label: "Arrow", icon: ArrowRight },
  { kind: "star", label: "Star", icon: Star },
];

function addShape(kind: ShapeKind): void {
  const state = useEditorStore.getState();
  const page = selectActivePage(state);
  if (!page) return;
  const count = page.layers.filter((l) => l.type === "shape" && l.props.kind === kind).length;
  state.addLayer(createDefaultShape(kind, page, count + 1));
  closeLeftPanelOnPhone();
}

export function ElementsPanel() {
  const ready = useEditorStore((s) => s.project !== null);

  return (
    <>
      <div className="px-4 pt-4">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input placeholder="Search elements" className="pl-8" disabled aria-label="Search elements" />
        </div>
      </div>
      <PanelSection title="Shapes">
        <div className="grid grid-cols-3 gap-2">
          {SHAPES.map(({ kind, label, icon: Icon }) => (
            <button
              key={kind}
              type="button"
              disabled={!ready}
              onClick={() => addShape(kind)}
              title={`Add ${label.toLowerCase()}`}
              className="flex aspect-square flex-col items-center justify-center gap-1 rounded-md border bg-muted/40 text-muted-foreground transition-colors hover:border-primary/40 hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60"
            >
              <Icon className="size-7" strokeWidth={1.5} aria-hidden />
              <span className="text-[11px]">{label}</span>
            </button>
          ))}
        </div>
      </PanelSection>
      <PanelSection title="Icons & stickers">
        <ComingSoon>Icons, stickers, frames and QR codes come in Phase 2.</ComingSoon>
      </PanelSection>
    </>
  );
}
