"use client";

import { Ellipsis, Search, Sparkles } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Menu, type MenuEntry } from "@/components/ui/menu";
import { TOOL_DIALOGS } from "@/lib/ai/toolDialogs";
import { AI_TOOLS } from "@/lib/ai/tools";
import { cn } from "@/lib/utils";
import { useWorkspaceStore } from "@/store/workspaceStore";
import { ACTIONS, runAction, useActionContext, type ActionContext, type ActionId } from "./editorActions";

const IMAGE_TOOLS: readonly (ActionId | "|")[] = ["crop", "|", "removeBg", "magicEraser", "expand"];
const LAYER_TOOLS: readonly (ActionId | "|")[] = ["resize", "rotate", "|", "duplicate", "lock", "remove"];

function ToolButton({ id, ctx, compact, pressed }: { id: ActionId; ctx: ActionContext; compact: boolean; pressed?: boolean }) {
  const action = ACTIONS[id];
  const Icon = action.icon;
  const blocked = action.blocked(ctx);
  return (
    <button
      type="button"
      onClick={() => runAction(id)}
      aria-disabled={blocked ? true : undefined}
      aria-pressed={pressed}
      title={blocked ?? `${action.label}: ${action.description}${action.shortcut ? ` (${action.shortcut})` : ""}`}
      aria-label={action.label}
      className={cn(
        "flex h-8 shrink-0 items-center gap-1.5 rounded-md px-2 text-[13px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        pressed ? "bg-primary text-primary-foreground shadow-sm" : "text-foreground/85 hover:bg-accent hover:text-foreground",
        blocked && "opacity-45",
      )}
    >
      <Icon className="size-4 shrink-0" aria-hidden />
      {!compact && <span className="whitespace-nowrap">{action.label}</span>}
    </button>
  );
}

const Divider = () => <div className="mx-1 h-5 w-px shrink-0 bg-border" aria-hidden />;

/** Row 3, above the canvas: the canvas tool and the tools for what is selected. */
export function ContextToolbar() {
  const ctx = useActionContext();
  const tool = useWorkspaceStore((s) => s.tool);
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(1200);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => e && setWidth(e.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const tools = ctx.image ? IMAGE_TOOLS : ctx.selection.length > 0 ? LAYER_TOOLS : [];
  const compact = width < (tools.length ? 560 : 360);

  const more: MenuEntry[] = ctx.image
    ? [
        { label: ACTIONS.resize.label, icon: <ACTIONS.resize.icon />, onSelect: () => runAction("resize") },
        { label: ACTIONS.rotate.label, icon: <ACTIONS.rotate.icon />, onSelect: () => runAction("rotate") },
        { label: ACTIONS.flip.label, icon: <ACTIONS.flip.icon />, onSelect: () => runAction("flip") },
        { label: ACTIONS.replace.label, icon: <ACTIONS.replace.icon />, onSelect: () => runAction("replace") },
        { label: ACTIONS.enhance.label, icon: <ACTIONS.enhance.icon />, onSelect: () => runAction("enhance") },
        { label: ACTIONS.aiFill.label, icon: <ACTIONS.aiFill.icon />, onSelect: () => runAction("aiFill") },
        { label: ACTIONS.rotateLeft.label, icon: <ACTIONS.rotateLeft.icon />, onSelect: () => runAction("rotateLeft") },
        { label: ACTIONS.flipVertical.label, icon: <ACTIONS.flipVertical.icon />, onSelect: () => runAction("flipVertical") },
        { label: ACTIONS.restoration.label, icon: <ACTIONS.restoration.icon />, onSelect: () => runAction("restoration") },
        { label: ACTIONS.upscale.label, icon: <ACTIONS.upscale.icon />, onSelect: () => runAction("upscale") },
        { label: ACTIONS.duplicate.label, icon: <ACTIONS.duplicate.icon />, hint: "Ctrl D", onSelect: () => runAction("duplicate") },
        { label: ACTIONS.remove.label, icon: <ACTIONS.remove.icon />, hint: "Del", onSelect: () => runAction("remove") },
        { heading: "More AI tools" },
        ...AI_TOOLS.filter((t) => t.status === "ready" && TOOL_DIALOGS[t.id] && !["bg-remove", "object-erase", "object-swap", "expand", "restore", "upscale"].includes(t.id)).map(
          (t): MenuEntry => ({
            label: t.name,
            icon: <Sparkles />,
            onSelect: () => ctx.image && useWorkspaceStore.getState().openDialog({ kind: "ai", toolId: t.id, layerId: ctx.image.id }),
          }),
        ),
      ]
    : [{ label: "Search all tools", icon: <Search />, hint: "Ctrl K", onSelect: () => useWorkspaceStore.getState().setCommandOpen(true) }];

  return (
    <div role="toolbar" aria-label="Canvas tools" className="relative z-20 flex shrink-0 items-center gap-1 border-b bg-chrome px-2 py-1">
      <div ref={ref} className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto [scrollbar-width:none]">
        <ToolButton id="select" ctx={ctx} compact={compact} pressed={tool === "select"} />
        <ToolButton id="hand" ctx={ctx} compact={compact} pressed={tool === "hand"} />
        {tools.length > 0 && <Divider />}
        {tools.map((id, i) => (id === "|" ? <Divider key={`d${i}`} /> : <ToolButton key={id} id={id} ctx={ctx} compact={compact} />))}
        {tools.length === 0 && <span className="ml-2 truncate text-xs text-muted-foreground">Add an image or select a layer to see its tools.</span>}
      </div>
      <Menu
          label="More tools"
          align="end"
          trigger={(p) => (
            <button
              type="button"
              aria-label="More tools"
              title="More tools"
              className="grid size-8 shrink-0 place-items-center rounded-md text-foreground/85 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              {...p}
            >
              <Ellipsis className="size-4" />
            </button>
          )}
          items={more}
        />
    </div>
  );
}
