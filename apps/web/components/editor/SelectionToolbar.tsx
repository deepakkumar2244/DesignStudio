"use client";

import {
  ArrowDownToLine,
  ArrowUpToLine,
  ChevronDown,
  ChevronUp,
  Copy,
  Crop,
  Ellipsis,
  Group,
  Layers,
  Lock,
  LockOpen,
  Replace,
  Scissors,
  Trash2,
  Ungroup,
  type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { Menu } from "@/components/ui/menu";
import { layerBounds, unionBounds } from "@/lib/schema/geometry";
import { cn } from "@/lib/utils";
import { useEditorStore } from "@/store/editorStore";
import { useWorkspaceStore } from "@/store/workspaceStore";
import { ACTIONS, runAction, useActionContext } from "./editorActions";

const BAR_HEIGHT = 40;
/** Above the selection, clear of the canvas rotation handle (about 40 px tall). */
const GAP = 54;

function BarButton({ label, icon: Icon, onClick, active, disabled }: { label: string; icon: LucideIcon; onClick: () => void; active?: boolean; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      aria-pressed={active}
      title={label}
      className={cn(
        "grid size-8 place-items-center rounded-md text-white/85 transition-colors hover:bg-white/15 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 disabled:opacity-40",
        active && "bg-white/20 text-white",
      )}
    >
      <Icon className="size-4" />
    </button>
  );
}

/** A small dark bar that floats above the selection with the most used layer actions. */
export function SelectionToolbar() {
  const ctx = useActionContext();
  const zoom = useEditorStore((s) => s.zoom);
  const pan = useEditorStore((s) => s.pan);
  const viewport = useEditorStore((s) => s.viewport);
  const arrange = useEditorStore((s) => s.arrangeLayers);
  const tool = useWorkspaceStore((s) => s.tool);
  const dialog = useWorkspaceStore((s) => s.dialog);

  const bounds = unionBounds(ctx.selection.map((l) => layerBounds(l)));
  if (!bounds || tool === "hand" || dialog) return null;

  const ids = ctx.selection.map((l) => l.id);
  const left = bounds.left * zoom + pan.x;
  const right = bounds.right * zoom + pan.x;
  const top = bounds.top * zoom + pan.y;
  const bottom = bounds.bottom * zoom + pan.y;
  // Off screen: nothing to point at.
  if (right < 0 || left > viewport.width || bottom < 0 || top > viewport.height) return null;
  const above = top - GAP - BAR_HEIGHT >= 4;
  const y = above ? top - GAP - BAR_HEIGHT : Math.min(bottom + 16, viewport.height - BAR_HEIGHT - 4);
  const x = Math.min(Math.max((left + right) / 2, 150), Math.max(150, viewport.width - 150));
  const locked = ctx.layer?.locked ?? false;
  const group = ctx.layer?.type === "group";

  const items: ReactNode[] = [];
  if (ctx.image) {
    items.push(
      <BarButton key="crop" label="Crop" icon={Crop} onClick={() => runAction("crop")} />,
      <BarButton key="replace" label="Replace image" icon={Replace} onClick={() => runAction("replace")} />,
      <BarButton key="bg" label="Remove background" icon={Scissors} onClick={() => runAction("removeBg")} />,
    );
  }

  return (
    <div
      role="toolbar"
      aria-label="Selection"
      data-testid="selection-toolbar"
      className="pointer-events-auto absolute z-10 flex -translate-x-1/2 items-center gap-0.5 rounded-lg bg-zinc-900/95 p-1 shadow-xl ring-1 ring-white/10 backdrop-blur"
      style={{ left: x, top: y, height: BAR_HEIGHT }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <Menu
        label="Arrange"
        trigger={(p) => (
          <button
            type="button"
            aria-label="Arrange"
            title="Arrange (order)"
            className="flex h-8 items-center gap-0.5 rounded-md px-1.5 text-white/85 hover:bg-white/15 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
            {...p}
          >
            <Layers className="size-4" />
            <ChevronDown className="size-3" />
          </button>
        )}
        items={[
          { label: "Bring to front", icon: <ArrowUpToLine />, onSelect: () => arrange(ids, "front") },
          { label: "Bring forward", icon: <ChevronUp />, onSelect: () => arrange(ids, "forward") },
          { label: "Send backward", icon: <ChevronDown />, onSelect: () => arrange(ids, "backward") },
          { label: "Send to back", icon: <ArrowDownToLine />, onSelect: () => arrange(ids, "back") },
        ]}
      />
      {items}
      <div className="mx-0.5 h-5 w-px bg-white/15" aria-hidden />
      {ctx.layer && <BarButton label={locked ? "Unlock" : "Lock"} icon={locked ? Lock : LockOpen} active={locked} onClick={() => runAction("lock")} />}
      <BarButton label="Duplicate (Ctrl+D)" icon={Copy} onClick={() => runAction("duplicate")} />
      <BarButton label="Delete (Del)" icon={Trash2} onClick={() => runAction("remove")} />
      <Menu
        label="More"
        align="end"
        trigger={(p) => (
          <button
            type="button"
            aria-label="More actions"
            title="More"
            className="grid size-8 place-items-center rounded-md text-white/85 hover:bg-white/15 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
            {...p}
          >
            <Ellipsis className="size-4" />
          </button>
        )}
        items={[
          ...(ctx.layer && !group ? [{ label: ACTIONS.rotate.label, icon: <ACTIONS.rotate.icon />, onSelect: () => runAction("rotate") }] : []),
          ...(ctx.image ? [{ label: ACTIONS.flip.label, icon: <ACTIONS.flip.icon />, onSelect: () => runAction("flip") }] : []),
          ...(ctx.selection.length > 1
            ? [{ label: "Group", icon: <Group />, hint: "Ctrl G", onSelect: () => useEditorStore.getState().groupLayers(ids) }]
            : []),
          ...(group ? [{ label: "Ungroup", icon: <Ungroup />, hint: "Ctrl Shift G", onSelect: () => useEditorStore.getState().ungroupLayers(ids) }] : []),
          { label: "Search all tools", hint: "Ctrl K", onSelect: () => useWorkspaceStore.getState().setCommandOpen(true) },
        ]}
      />
    </div>
  );
}
