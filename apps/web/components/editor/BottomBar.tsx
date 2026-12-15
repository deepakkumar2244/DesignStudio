"use client";

import { Files, Grid3x3, Magnet, Maximize, Ruler, ZoomIn, ZoomOut } from "lucide-react";
import { Button } from "@/components/ui/button";
import { MAX_ZOOM, MIN_ZOOM, selectActivePage, useEditorStore } from "@/store/editorStore";

export function BottomBar() {
  const zoom = useEditorStore((s) => s.zoom);
  const page = useEditorStore(selectActivePage);
  const pageCount = useEditorStore((s) => s.project?.pages.length ?? 0);
  const pageIndex = useEditorStore((s) => s.project?.pages.findIndex((p) => p.id === s.activePageId) ?? -1);
  const setZoom = useEditorStore((s) => s.setZoom);
  const zoomIn = useEditorStore((s) => s.zoomIn);
  const zoomOut = useEditorStore((s) => s.zoomOut);
  const zoomToFit = useEditorStore((s) => s.zoomToFit);
  const percent = Math.round(zoom * 100);
  const toggleView = useEditorStore((s) => s.toggleView);
  const showRulers = useEditorStore((s) => s.showRulers);
  const showGrid = useEditorStore((s) => s.showGrid);
  const snapping = useEditorStore((s) => s.snapping);
  const view = { showRulers, showGrid, snapping };

  return (
    <footer className="flex h-11 shrink-0 items-center gap-2 border-t bg-background px-2 sm:px-3">
      <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Files className="size-4" aria-hidden />
        <span>
          <span title="Active page">{pageIndex >= 0 ? `Page ${pageIndex + 1}` : "No page"}</span>
          <span className="hidden sm:inline">{pageCount > 1 && ` / ${pageCount}`}</span>
        </span>
        {page && <span className="hidden whitespace-nowrap border-l pl-1.5 tabular-nums md:inline">{page.width} x {page.height} px</span>}
      </div>

      <div className="flex-1" />

      <div className="hidden items-center gap-0.5 border-r pr-2 md:flex" role="group" aria-label="View aids">
        {(
          [
            ["showRulers", "Rulers", Ruler],
            ["showGrid", "Grid", Grid3x3],
            ["snapping", "Snapping and smart guides", Magnet],
          ] as const
        ).map(([key, label, Icon]) => (
          <Button
            key={key}
            variant={view[key] ? "secondary" : "ghost"}
            size="icon"
            className="size-8"
            aria-label={label}
            aria-pressed={view[key]}
            title={label}
            onClick={() => toggleView(key)}
          >
            <Icon />
          </Button>
        ))}
      </div>

      <Button variant="ghost" size="icon" className="size-8" onClick={zoomOut} aria-label="Zoom out" title="Zoom out">
        <ZoomOut />
      </Button>
      <input
        type="range"
        min={MIN_ZOOM * 100}
        max={MAX_ZOOM * 100}
        step={1}
        value={percent}
        onChange={(e) => setZoom(Number(e.target.value) / 100)}
        className="hidden w-32 accent-primary sm:block"
        aria-label="Zoom"
      />
      <Button variant="ghost" size="icon" className="size-8" onClick={zoomIn} aria-label="Zoom in" title="Zoom in">
        <ZoomIn />
      </Button>
      <Button
        variant="ghost"
        size="sm"
        className="h-8 w-14 px-0 tabular-nums"
        onClick={() => setZoom(1)}
        title="Reset to 100%"
        data-testid="zoom-percent"
      >
        {percent}%
      </Button>
      <Button variant="ghost" size="icon" className="size-8" onClick={zoomToFit} aria-label="Fit to screen" title="Fit to screen">
        <Maximize />
      </Button>
    </footer>
  );
}
