"use client";

import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignHorizontalDistributeCenter,
  AlignStartHorizontal,
  AlignStartVertical,
  AlignVerticalDistributeCenter,
  ArrowDown,
  ArrowUp,
  BringToFront,
  Copy,
  Group,
  SendToBack,
  Trash2,
  Ungroup,
  type LucideIcon,
} from "lucide-react";
import type { AlignMode } from "@/lib/schema/align";
import type { Layer } from "@/lib/schema/project";
import { useEditorStore } from "@/store/editorStore";
import { PanelSection } from "../PanelSection";

function ActionButton({ label, icon: Icon, onClick, disabled }: { label: string; icon: LucideIcon; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      disabled={disabled}
      className="grid h-8 place-items-center rounded-md border transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-40 [&_svg]:size-4"
    >
      <Icon />
    </button>
  );
}

const ALIGN: readonly { mode: AlignMode; label: string; icon: LucideIcon }[] = [
  { mode: "left", label: "Align left", icon: AlignStartVertical },
  { mode: "center", label: "Align centre", icon: AlignCenterVertical },
  { mode: "right", label: "Align right", icon: AlignEndVertical },
  { mode: "top", label: "Align top", icon: AlignStartHorizontal },
  { mode: "middle", label: "Align middle", icon: AlignCenterHorizontal },
  { mode: "bottom", label: "Align bottom", icon: AlignEndHorizontal },
];

/** Align, distribute, order, group and duplicate for the current selection. */
export function ArrangeSection({ layers }: { layers: Layer[] }) {
  const store = useEditorStore.getState;
  const ids = layers.map((l) => l.id);
  const single = layers.length === 1;
  const hasGroup = layers.some((l) => l.type === "group");
  const allLocked = layers.every((l) => l.locked);

  return (
    <PanelSection title={single ? "Align to page" : "Align"}>
      <div className="grid grid-cols-6 gap-1">
        {ALIGN.map(({ mode, label, icon }) => (
          <ActionButton key={mode} label={label} icon={icon} disabled={allLocked} onClick={() => store().alignLayers(ids, mode)} />
        ))}
      </div>
      {layers.length >= 3 && (
        <div className="grid grid-cols-2 gap-1">
          <ActionButton
            label="Distribute horizontally"
            icon={AlignHorizontalDistributeCenter}
            onClick={() => store().distributeLayers(ids, "horizontal")}
          />
          <ActionButton
            label="Distribute vertically"
            icon={AlignVerticalDistributeCenter}
            onClick={() => store().distributeLayers(ids, "vertical")}
          />
        </div>
      )}
      <div className="grid grid-cols-4 gap-1">
        <ActionButton label="Bring to front" icon={BringToFront} onClick={() => store().arrangeLayers(ids, "front")} />
        <ActionButton label="Bring forward" icon={ArrowUp} onClick={() => store().arrangeLayers(ids, "forward")} />
        <ActionButton label="Send backward" icon={ArrowDown} onClick={() => store().arrangeLayers(ids, "backward")} />
        <ActionButton label="Send to back" icon={SendToBack} onClick={() => store().arrangeLayers(ids, "back")} />
      </div>
      <div className="grid grid-cols-4 gap-1">
        <ActionButton label="Group (Ctrl+G)" icon={Group} disabled={layers.length < 2} onClick={() => store().groupLayers(ids)} />
        <ActionButton label="Ungroup (Ctrl+Shift+G)" icon={Ungroup} disabled={!hasGroup} onClick={() => store().ungroupLayers(ids)} />
        <ActionButton label="Duplicate (Ctrl+D)" icon={Copy} onClick={() => store().duplicateLayers(ids)} />
        <ActionButton label="Delete (Del)" icon={Trash2} disabled={allLocked} onClick={() => store().removeLayers(ids)} />
      </div>
    </PanelSection>
  );
}
