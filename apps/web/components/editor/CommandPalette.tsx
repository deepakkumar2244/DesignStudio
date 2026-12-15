"use client";

import {
  Download,
  FilePlus2,
  Grid3x3,
  Keyboard,
  Layers,
  Maximize,
  PanelLeft,
  Ruler,
  Search,
  Sparkles,
  ZoomIn,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { TOOL_DIALOGS } from "@/lib/ai/toolDialogs";
import { AI_TOOLS } from "@/lib/ai/tools";
import { cn } from "@/lib/utils";
import { useEditorStore, type LeftTab } from "@/store/editorStore";
import { useWorkspaceStore } from "@/store/workspaceStore";
import { ACTIONS, contextFrom, type ActionContext } from "./editorActions";
import { RETOUCH_TOOLS } from "./retouch/retouchTools";
import { startNewDesign, toggleFullscreen } from "./workspaceCommands";

interface Item {
  id: string;
  label: string;
  group: string;
  icon: LucideIcon;
  hint?: string;
  keywords?: string;
  blocked?: string | null;
  run: () => void;
}

const PANELS: readonly [LeftTab, string][] = [
  ["edit", "Edit tools"],
  ["adjust", "Adjust (light & colour)"],
  ["effects", "Effects"],
  ["filters", "Filter presets"],
  ["ai", "AI Tools"],
  ["text", "Text"],
  ["elements", "Elements & shapes"],
  ["uploads", "Uploads"],
  ["layers", "Layers"],
];

/** Everything Ctrl+K can do, for the current selection. */
function buildItems(ctx: ActionContext): Item[] {
  const editor = useEditorStore.getState();
  const ws = useWorkspaceStore.getState();
  const items: Item[] = Object.values(ACTIONS).map((a) => ({
    id: `action:${a.id}`,
    label: a.label,
    group: "Tools",
    icon: a.icon,
    hint: a.shortcut ?? a.description,
    keywords: `${a.description} ${a.keywords ?? ""}`,
    blocked: a.blocked(ctx),
    run: () => void a.run(ctx),
  }));
  const covered = new Set(["bg-remove", "object-erase", "object-swap", "expand", "restore", "upscale"]);
  for (const tool of AI_TOOLS) {
    if (tool.status !== "ready" || covered.has(tool.id) || !TOOL_DIALOGS[tool.id]) continue;
    items.push({
      id: `ai:${tool.id}`,
      label: tool.name,
      group: "AI Tools",
      icon: Sparkles,
      hint: tool.description,
      keywords: tool.description,
      blocked: ctx.image ? null : "Select one image first",
      run: () => {
        if (ctx.image) ws.openDialog({ kind: "ai", toolId: tool.id, layerId: ctx.image.id });
      },
    });
  }
  for (const t of RETOUCH_TOOLS) {
    items.push({
      id: `retouch:${t.id}`,
      label: t.label,
      group: "Retouch",
      icon: t.icon,
      hint: t.description,
      keywords: `${t.description} brush retouch`,
      blocked: ctx.image ? null : "Select one image first",
      run: () => {
        if (ctx.image) ws.openDialog({ kind: "retouch", tool: t.id, layerId: ctx.image.id });
      },
    });
  }
  for (const [tab, label] of PANELS) {
    items.push({
      id: `panel:${tab}`,
      label: `Open ${label}`,
      group: "Panels",
      icon: tab === "layers" ? Layers : PanelLeft,
      run: () => useEditorStore.setState({ leftTab: tab, leftTabSource: "user" }),
    });
  }
  items.push(
    { id: "view:fit", label: "Zoom to fit", group: "View", icon: Maximize, hint: "Ctrl+0", run: editor.zoomToFit },
    { id: "view:100", label: "Zoom to 100%", group: "View", icon: ZoomIn, run: () => editor.setZoom(1) },
    { id: "view:rulers", label: editor.showRulers ? "Hide rulers" : "Show rulers", group: "View", icon: Ruler, run: () => editor.toggleView("showRulers") },
    { id: "view:grid", label: editor.showGrid ? "Hide grid" : "Show grid", group: "View", icon: Grid3x3, run: () => editor.toggleView("showGrid") },
    { id: "view:full", label: "Full screen", group: "View", icon: Maximize, keywords: "fullscreen focus", run: toggleFullscreen },
    { id: "file:export", label: "Export / download", group: "File", icon: Download, keywords: "png jpg pdf svg save", run: () => ws.setExportOpen(true) },
    { id: "file:new", label: "New design", group: "File", icon: FilePlus2, run: startNewDesign },
    { id: "help:keys", label: "Keyboard shortcuts", group: "Help", icon: Keyboard, hint: "?", run: () => ws.setShortcutsOpen(true) },
  );
  return items;
}

function matches(item: Item, query: string): boolean {
  if (!query) return true;
  const hay = `${item.label} ${item.group} ${item.keywords ?? ""}`.toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .every((word) => hay.includes(word));
}

export function CommandPalette() {
  const open = useWorkspaceStore((s) => s.commandOpen);
  const setOpen = useWorkspaceStore((s) => s.setCommandOpen);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);

  // Built when opened, so it reflects the selection at that moment.
  const items = useMemo(() => (open ? buildItems(contextFrom(useEditorStore.getState())) : []), [open]);
  const shown = useMemo(() => items.filter((i) => matches(i, query.trim())), [items, query]);

  useEffect(() => {
    if (!open) {
      setQuery("");
      setActive(0);
    }
  }, [open]);
  useEffect(() => setActive(0), [query]);
  useEffect(() => {
    listRef.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  if (!open) return null;

  const choose = (item: Item | undefined) => {
    if (!item) return;
    if (item.blocked) {
      useWorkspaceStore.getState().setNotice(item.blocked);
      return;
    }
    setOpen(false);
    item.run();
  };

  let lastGroup = "";
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 p-3 pt-[12vh]" onClick={() => setOpen(false)}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Search tools and commands"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg overflow-hidden rounded-xl border bg-popover text-popover-foreground shadow-2xl"
      >
        <div className="flex items-center gap-2 border-b px-3">
          <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          <input
            autoFocus
            role="combobox"
            aria-expanded="true"
            aria-controls="command-list"
            aria-activedescendant={shown[active] ? `command-${shown[active].id}` : undefined}
            aria-label="Search tools and commands"
            placeholder="Search tools, panels, commands…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setOpen(false);
              else if (e.key === "ArrowDown") {
                e.preventDefault();
                setActive((a) => Math.min(shown.length - 1, a + 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setActive((a) => Math.max(0, a - 1));
              } else if (e.key === "Enter") {
                e.preventDefault();
                choose(shown[active]);
              }
            }}
            className="h-12 w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />
          <kbd className="hidden rounded border px-1.5 py-0.5 text-[10px] text-muted-foreground sm:block">Esc</kbd>
        </div>
        <ul id="command-list" role="listbox" aria-label="Results" ref={listRef} className="max-h-[min(60vh,420px)] overflow-y-auto p-1.5">
          {shown.length === 0 && <li className="px-3 py-6 text-center text-sm text-muted-foreground">Nothing found for “{query}”.</li>}
          {shown.map((item, index) => {
            const header = item.group !== lastGroup ? item.group : null;
            lastGroup = item.group;
            const Icon = item.icon;
            return (
              <li key={item.id} role="presentation">
                {header && <div className="px-2 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{header}</div>}
                <div
                  id={`command-${item.id}`}
                  role="option"
                  aria-selected={index === active}
                  aria-disabled={item.blocked ? true : undefined}
                  data-index={index}
                  onMouseMove={() => setActive(index)}
                  onClick={() => choose(item)}
                  className={cn(
                    "flex cursor-pointer items-center gap-3 rounded-md px-2 py-2 text-sm",
                    index === active && "bg-accent text-accent-foreground",
                    item.blocked && "opacity-50",
                  )}
                >
                  <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                  <span className="min-w-0 flex-1 truncate">{item.label}</span>
                  <span className="hidden max-w-[45%] truncate text-xs text-muted-foreground sm:block">{item.blocked ?? item.hint}</span>
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    </div>,
    document.body,
  );
}
