"use client";

import {
  Check,
  CloudOff,
  Download,
  FilePlus2,
  Keyboard,
  Layers,
  Maximize,
  Menu as MenuIcon,
  Minus,
  PanelRight,
  Pencil,
  Plus,
  Redo2,
  Scan,
  Search,
  Undo2,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Menu } from "@/components/ui/menu";
import { cn } from "@/lib/utils";
import { useEditorStore } from "@/store/editorStore";
import { useWorkspaceStore } from "@/store/workspaceStore";
import { PageSizePicker } from "./PageSizePicker";
import { useSaveStore } from "./useAutosave";
import { startNewDesign, toggleFullscreen } from "./workspaceCommands";

/** "just now", "2 min ago"; refreshes itself every 30 s. */
function useRelativeTime(at: number | undefined): string {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = window.setInterval(() => tick((n) => n + 1), 30_000);
    return () => window.clearInterval(t);
  }, []);
  if (!at) return "";
  const s = Math.max(0, (Date.now() - at) / 1000);
  if (s < 45) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  return new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function SaveStatus() {
  const status = useSaveStore((s) => s.status);
  const message = useSaveStore((s) => s.message);
  const savedAt = useSaveStore((s) => s.savedAt);
  const ago = useRelativeTime(savedAt);
  return (
    <span
      className={cn("hidden shrink-0 items-center gap-1.5 text-xs md:flex", status === "error" ? "text-destructive" : "text-muted-foreground")}
      title={message ?? "Saved in this browser"}
      data-testid="save-status"
      aria-live="polite"
    >
      {status === "saving" && "Saving…"}
      {status === "saved" && (
        <>
          <Check className="size-3.5 text-emerald-500" aria-hidden /> Saved {ago}
        </>
      )}
      {status === "error" && (
        <>
          <CloudOff className="size-3.5" aria-hidden /> Not saved
        </>
      )}
    </span>
  );
}

function FileName() {
  const name = useEditorStore((s) => s.project?.name ?? "");
  const [renaming, setRenaming] = useState(false);
  if (renaming) {
    return (
      <input
        autoFocus
        defaultValue={name}
        aria-label="Design name"
        maxLength={120}
        className="h-8 w-40 rounded-md border border-input bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:w-56"
        onFocus={(e) => e.currentTarget.select()}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
          if (e.key === "Escape") setRenaming(false);
        }}
        onBlur={(e) => {
          useEditorStore.getState().renameProject(e.currentTarget.value);
          setRenaming(false);
        }}
      />
    );
  }
  return (
    <button
      type="button"
      onClick={() => setRenaming(true)}
      className="group flex min-w-0 items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-sm font-medium hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      title="Rename design"
    >
      <span className="truncate sm:max-w-[16rem]" data-testid="file-name">
        {name}
      </span>
      <Pencil className="size-3.5 shrink-0 text-muted-foreground opacity-70 group-hover:opacity-100" aria-hidden />
    </button>
  );
}

/** Row 2: the open design (menu, name, save state, undo/redo, page size, zoom, panels). */
export function DocumentBar() {
  const canUndo = useEditorStore((s) => s.canUndo);
  const canRedo = useEditorStore((s) => s.canRedo);
  const undoLabel = useEditorStore((s) => s.undoLabel);
  const redoLabel = useEditorStore((s) => s.redoLabel);
  const undo = useEditorStore((s) => s.undo);
  const redo = useEditorStore((s) => s.redo);
  const zoom = useEditorStore((s) => s.zoom);
  const zoomIn = useEditorStore((s) => s.zoomIn);
  const zoomOut = useEditorStore((s) => s.zoomOut);
  const zoomToFit = useEditorStore((s) => s.zoomToFit);
  const setZoom = useEditorStore((s) => s.setZoom);
  const rightPanelOpen = useEditorStore((s) => s.rightPanelOpen);
  const setRightPanelOpen = useEditorStore((s) => s.setRightPanelOpen);
  const layersColumn = useWorkspaceStore((s) => s.layersColumn);
  const toggleLayersColumn = useWorkspaceStore((s) => s.toggleLayersColumn);
  const ws = useWorkspaceStore.getState;
  const percent = Math.round(zoom * 100);

  const layersVisible = () => (layersColumn === "auto" ? window.matchMedia("(min-width: 1536px)").matches : layersColumn === "open");

  return (
    <div className="flex h-11 shrink-0 items-center gap-1 border-b bg-chrome px-2 sm:px-3" role="toolbar" aria-label="Design">
      <Menu
        label="File"
        trigger={(p) => (
          <Button variant="ghost" size="icon" className="size-8" aria-label="Menu" title="Menu" {...p}>
            <MenuIcon />
          </Button>
        )}
        items={[
          { label: "New design", icon: <FilePlus2 />, onSelect: startNewDesign },
          { label: "Export / download", icon: <Download />, onSelect: () => ws().setExportOpen(true) },
          "separator",
          { label: "Search tools", icon: <Search />, hint: "Ctrl K", onSelect: () => ws().setCommandOpen(true) },
          { label: "Keyboard shortcuts", icon: <Keyboard />, hint: "?", onSelect: () => ws().setShortcutsOpen(true) },
          { label: "Full screen", icon: <Maximize />, onSelect: toggleFullscreen },
        ]}
      />
      <div className="flex min-w-0 items-center gap-2">
        <FileName />
        <SaveStatus />
      </div>

      <div className="flex-1" />

      <div className="flex items-center" role="group" aria-label="History">
        <Button
          variant="ghost"
          size="icon"
          className="size-8"
          disabled={!canUndo}
          onClick={undo}
          aria-label="Undo (Ctrl+Z)"
          title={undoLabel ? `Undo ${undoLabel} (Ctrl+Z)` : "Undo (Ctrl+Z)"}
        >
          <Undo2 />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="size-8"
          disabled={!canRedo}
          onClick={redo}
          aria-label="Redo (Ctrl+Shift+Z)"
          title={redoLabel ? `Redo ${redoLabel} (Ctrl+Shift+Z)` : "Redo (Ctrl+Shift+Z)"}
        >
          <Redo2 />
        </Button>
      </div>

      <PageSizePicker className="mx-1 hidden md:block" />

      <div className="hidden items-center rounded-md border md:flex" role="group" aria-label="Zoom">
        <Button variant="ghost" size="icon" className="size-8 rounded-r-none" onClick={zoomOut} aria-label="Zoom out" title="Zoom out (Ctrl −)">
          <Minus />
        </Button>
        <button
          type="button"
          className="h-8 w-14 border-x text-sm tabular-nums hover:bg-accent"
          onClick={() => setZoom(1)}
          title="Zoom to 100%"
        >
          {percent}%
        </button>
        <Button variant="ghost" size="icon" className="size-8 rounded-l-none" onClick={zoomIn} aria-label="Zoom in" title="Zoom in (Ctrl +)">
          <Plus />
        </Button>
      </div>

      <div className="flex-1" />

      <Button variant="ghost" size="icon" className="hidden size-8 sm:inline-flex" onClick={zoomToFit} aria-label="Zoom to fit" title="Zoom to fit (Ctrl 0)">
        <Scan />
      </Button>
      <Button variant="ghost" size="icon" className="hidden size-8 sm:inline-flex" onClick={toggleFullscreen} aria-label="Full screen" title="Full screen">
        <Maximize />
      </Button>
      <Button
        variant={rightPanelOpen ? "secondary" : "ghost"}
        size="icon"
        className="size-8 lg:hidden"
        onClick={() => setRightPanelOpen(!rightPanelOpen)}
        aria-label="Toggle properties panel"
        aria-pressed={rightPanelOpen}
        title="Properties"
      >
        <PanelRight />
      </Button>
      <Button
        variant="ghost"
        size="icon"
        className="hidden size-8 lg:inline-flex"
        onClick={() => toggleLayersColumn(layersVisible())}
        aria-label="Toggle layers panel"
        title="Layers panel"
      >
        <Layers />
      </Button>
    </div>
  );
}
