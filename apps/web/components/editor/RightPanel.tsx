"use client";

import { MousePointerClick, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { selectActivePage, useEditorStore } from "@/store/editorStore";
import { useWorkspaceStore } from "@/store/workspaceStore";
import { PanelSection } from "./PanelSection";
import { ArrangeSection } from "./properties/ArrangeSection";
import { LayerProperties } from "./properties/LayerProperties";

export function RightPanel() {
  const open = useEditorStore((s) => s.rightPanelOpen);
  const collapsed = useWorkspaceStore((s) => s.propertiesCollapsed);
  const setOpen = useEditorStore((s) => s.setRightPanelOpen);
  const page = useEditorStore(selectActivePage);
  const selectedIds = useEditorStore((s) => s.selectedLayerIds);
  const selected = page ? page.layers.filter((l) => selectedIds.includes(l.id)) : [];
  const [single] = selected;
  const background = page?.background.type === "color" ? page.background.value : null;

  return (
    <aside
      aria-label="Properties"
      className={cn(
        "absolute inset-y-0 right-0 z-20 w-72 max-w-[calc(100vw-72px)] flex-col border-l bg-background shadow-xl lg:static lg:shadow-none",
        open ? "flex" : "hidden",
        collapsed ? "lg:hidden" : "lg:flex",
      )}
    >
      <div className="flex h-12 shrink-0 items-center justify-between border-b px-4">
        <h2 className="text-sm font-semibold">Properties</h2>
        <Button
          variant="ghost"
          size="icon"
          className="size-8 lg:hidden"
          onClick={() => setOpen(false)}
          aria-label="Close properties"
        >
          <X />
        </Button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {selected.length === 1 && single ? (
          <LayerProperties key={single.id} layer={single} />
        ) : selected.length > 1 ? (
          <>
            <div className="border-b px-4 py-3">
              <p className="text-sm font-medium" data-testid="selection-summary">
                {selected.length} layers selected
              </p>
            </div>
            <ArrangeSection layers={selected} />
          </>
        ) : (
          <>
            <div className="flex flex-col items-center gap-2 border-b px-4 py-6 text-center">
              <MousePointerClick className="size-6 text-muted-foreground" aria-hidden />
              <p className="text-sm text-muted-foreground">Select a layer to edit its properties.</p>
            </div>
            {page && (
              <PanelSection title="Page">
                <div className="grid grid-cols-2 gap-2">
                  <label className="space-y-1 text-xs text-muted-foreground">
                    Width
                    <Input value={page.width} readOnly aria-label="Page width" className="h-8" />
                  </label>
                  <label className="space-y-1 text-xs text-muted-foreground">
                    Height
                    <Input value={page.height} readOnly aria-label="Page height" className="h-8" />
                  </label>
                </div>
                {background && (
                  <label className="block space-y-1 text-xs text-muted-foreground">
                    Background
                    <div className="flex items-center gap-2">
                      <span className="size-8 shrink-0 rounded-md border" style={{ background }} aria-hidden />
                      <Input value={background} readOnly aria-label="Background color" className="h-8" />
                    </div>
                  </label>
                )}
              </PanelSection>
            )}
          </>
        )}
      </div>
    </aside>
  );
}
