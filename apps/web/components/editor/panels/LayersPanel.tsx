"use client";

import {
  Copy,
  Eye,
  EyeOff,
  GripVertical,
  Group,
  Image as ImageIcon,
  Lock,
  PenTool,
  Shapes,
  Trash2,
  Type,
  Unlock,
  type LucideIcon,
} from "lucide-react";
import { useState, type DragEvent, type KeyboardEvent, type MouseEvent } from "react";
import type { Layer, LayerType } from "@/lib/schema/project";
import { cn } from "@/lib/utils";
import { selectActivePage, useEditorStore } from "@/store/editorStore";

const TYPE_ICONS: Record<LayerType, LucideIcon> = {
  text: Type,
  image: ImageIcon,
  shape: Shapes,
  group: Group,
  "vector-path": PenTool,
};

/** Where a dragged row lands relative to the row under the pointer. */
type DropPosition = { id: string; place: "above" | "below" };

/** Final stack index when dropping layer `from` above/below the layer at stack index `target`. */
export function dropIndex(from: number, target: number, place: "above" | "below"): number {
  if (place === "above") return from < target ? target : target + 1;
  return from < target ? target - 1 : target;
}

function IconButton({ label, onClick, children, active }: { label: string; onClick: () => void; children: React.ReactNode; active?: boolean }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      className={cn(
        "grid size-7 shrink-0 place-items-center rounded text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&_svg]:size-3.5",
        active && "text-foreground",
      )}
    >
      {children}
    </button>
  );
}

function LayerRow({
  layer,
  selected,
  dropHint,
  onSelect,
  onDragStart,
  onDragOver,
  onDrop,
}: {
  layer: Layer;
  selected: boolean;
  dropHint: "above" | "below" | null;
  onSelect: (e: MouseEvent | KeyboardEvent) => void;
  onDragStart: (e: DragEvent) => void;
  onDragOver: (e: DragEvent) => void;
  onDrop: (e: DragEvent) => void;
}) {
  const store = useEditorStore.getState;
  const [renaming, setRenaming] = useState(false);
  const Icon = TYPE_ICONS[layer.type];

  return (
    <li
      draggable={!renaming}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDrop={onDrop}
      aria-selected={selected}
      role="option"
      tabIndex={0}
      onClick={onSelect}
      onKeyDown={(e) => {
        if (e.key === "Enter" && !renaming) onSelect(e);
      }}
      className={cn(
        "group relative flex h-10 cursor-pointer items-center gap-1 rounded-md px-1 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        selected ? "bg-primary/10 text-foreground" : "hover:bg-accent",
        !layer.visible && "opacity-50",
      )}
      data-testid={`layer-row-${layer.id}`}
    >
      {dropHint && (
        <span
          aria-hidden
          className={cn("absolute inset-x-1 h-0.5 rounded bg-primary", dropHint === "above" ? "-top-px" : "-bottom-px")}
        />
      )}
      <GripVertical className="size-3.5 shrink-0 cursor-grab text-muted-foreground" aria-hidden />
      <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      {renaming ? (
        <input
          autoFocus
          defaultValue={layer.name}
          aria-label="Layer name"
          className="h-7 min-w-0 flex-1 rounded border border-input bg-background px-1.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter") e.currentTarget.blur();
            if (e.key === "Escape") setRenaming(false);
          }}
          onBlur={(e) => {
            store().renameLayer(layer.id, e.currentTarget.value);
            setRenaming(false);
          }}
        />
      ) : (
        <span
          className="min-w-0 flex-1 truncate"
          title="Double-click to rename"
          onDoubleClick={(e) => {
            e.stopPropagation();
            setRenaming(true);
          }}
        >
          {layer.name}
        </span>
      )}
      <IconButton label={layer.visible ? "Hide" : "Show"} onClick={() => store().setLayerVisible(layer.id, !layer.visible)} active={!layer.visible}>
        {layer.visible ? <Eye /> : <EyeOff />}
      </IconButton>
      <IconButton label={layer.locked ? "Unlock" : "Lock"} onClick={() => store().setLayerLocked(layer.id, !layer.locked)} active={layer.locked}>
        {layer.locked ? <Lock /> : <Unlock />}
      </IconButton>
      <span className="flex md:hidden md:group-hover:flex md:group-focus-within:flex">
        <IconButton label="Duplicate" onClick={() => store().duplicateLayers([layer.id])}>
          <Copy />
        </IconButton>
        {!layer.locked && (
          <IconButton label="Delete" onClick={() => store().removeLayers([layer.id])}>
            <Trash2 />
          </IconButton>
        )}
      </span>
    </li>
  );
}

export function LayersPanel() {
  const page = useEditorStore(selectActivePage);
  const selectedIds = useEditorStore((s) => s.selectedLayerIds);
  const [dragId, setDragId] = useState<string | null>(null);
  const [drop, setDrop] = useState<DropPosition | null>(null);

  if (!page) return null;
  if (page.layers.length === 0) {
    return <p className="px-4 py-6 text-center text-sm text-muted-foreground">No layers yet. Add text, shapes or images.</p>;
  }

  const stack = page.layers;
  const topFirst = [...stack].reverse();

  const select = (id: string, e: MouseEvent | KeyboardEvent) => {
    const { setSelection } = useEditorStore.getState();
    if (e.shiftKey || e.ctrlKey || e.metaKey) {
      setSelection(selectedIds.includes(id) ? selectedIds.filter((s) => s !== id) : [...selectedIds, id]);
    } else {
      setSelection([id]);
    }
  };

  const finishDrop = (targetId: string, place: "above" | "below") => {
    const from = stack.findIndex((l) => l.id === dragId);
    const target = stack.findIndex((l) => l.id === targetId);
    if (dragId && from >= 0 && target >= 0 && dragId !== targetId) {
      useEditorStore.getState().moveLayer(dragId, dropIndex(from, target, place));
    }
    setDragId(null);
    setDrop(null);
  };

  return (
    <div className="p-2">
      <p className="px-2 pb-2 text-xs text-muted-foreground">Top layer first. Drag to reorder, double-click a name to rename.</p>
      <ul role="listbox" aria-label="Layers" aria-multiselectable className="space-y-0.5" onDragEnd={() => setDrop(null)}>
        {topFirst.map((layer) => (
          <LayerRow
            key={layer.id}
            layer={layer}
            selected={selectedIds.includes(layer.id)}
            dropHint={drop?.id === layer.id ? drop.place : null}
            onSelect={(e) => select(layer.id, e)}
            onDragStart={(e) => {
              setDragId(layer.id);
              e.dataTransfer.effectAllowed = "move";
              e.dataTransfer.setData("text/plain", layer.id);
            }}
            onDragOver={(e) => {
              if (!dragId) return;
              e.preventDefault();
              const rect = e.currentTarget.getBoundingClientRect();
              setDrop({ id: layer.id, place: e.clientY < rect.top + rect.height / 2 ? "above" : "below" });
            }}
            onDrop={(e) => {
              e.preventDefault();
              if (drop) finishDrop(layer.id, drop.place);
            }}
          />
        ))}
      </ul>
    </div>
  );
}
