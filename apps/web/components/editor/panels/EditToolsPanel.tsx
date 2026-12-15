"use client";

import { ImageUp, MousePointerClick, Sparkles, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import type { ImageLayer } from "@/lib/schema/project";
import { cn } from "@/lib/utils";
import { selectActivePage, useEditorStore } from "@/store/editorStore";
import { useWorkspaceStore } from "@/store/workspaceStore";
import { ACTIONS, runAction, useActionContext, type ActionId } from "../editorActions";
import { RETOUCH_TOOLS } from "../retouch/retouchTools";
import { ImportPhotoButton } from "../ImportPhotoButton";

const POPULAR: readonly ActionId[] = ["removeBg", "magicEraser", "expand"];
const IMAGE: readonly ActionId[] = ["crop", "resize", "rotate", "flip", "enhance", "replace", "restoration", "upscale", "aiFill"];

function Tile({ label, icon: Icon, title, blocked, onClick }: { label: string; icon: LucideIcon; title: string; blocked: string | null; onClick: () => void }) {
  return (
    <li>
      <button
        type="button"
        onClick={onClick}
        aria-disabled={blocked ? true : undefined}
        title={blocked ?? title}
        className={cn(
          "group flex aspect-square w-full flex-col items-center justify-center gap-2 rounded-xl border bg-card px-1 text-center text-xs transition-all",
          "hover:-translate-y-px hover:border-primary/50 hover:bg-primary/5 hover:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          blocked && "opacity-50 hover:translate-y-0 hover:border-border hover:bg-card hover:shadow-none",
        )}
      >
        <Icon className="size-6 text-foreground/80 transition-colors group-hover:text-primary" strokeWidth={1.6} aria-hidden />
        <span className="leading-tight">{label}</span>
      </button>
    </li>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-b px-4 py-4 last:border-b-0">
      <h3 className="mb-3 text-sm font-semibold">{title}</h3>
      <ul className="grid grid-cols-3 gap-2">{children}</ul>
    </section>
  );
}

/** Shown when no single image is selected: how to get one. */
function SelectHint() {
  const page = useEditorStore(selectActivePage);
  const setSelection = useEditorStore((s) => s.setSelection);
  const images = page?.layers.filter((l): l is ImageLayer => l.type === "image") ?? [];
  const last = images[images.length - 1];
  return (
    <div className="m-3.5 flex flex-col items-start gap-3 rounded-2xl border border-violet-200 bg-violet-50/70 p-4 dark:border-violet-400/25 dark:bg-violet-500/10">
      <span className="grid size-10 place-items-center rounded-xl bg-violet-100 text-violet-700 dark:bg-violet-400/20 dark:text-violet-200">
        {last ? <MousePointerClick className="size-5" aria-hidden /> : <ImageUp className="size-5" aria-hidden />}
      </span>
      <div><h3 className="text-sm font-semibold">{last ? "Choose an image layer" : "Start with an image"}</h3><p className="mt-1 text-xs leading-relaxed text-muted-foreground">{last ? "Select an image on the canvas to bring up its editing tools." : "Choose a photo or drop it onto the canvas. You can also add text and shapes from the sidebar."}</p></div>
      {last ? (
        <Button size="sm" variant="secondary" onClick={() => setSelection([last.id])}>
          Select the {images.length > 1 ? "top " : ""}image
        </Button>
      ) : (
        <ImportPhotoButton label="Choose an image" className="w-full gap-2 bg-violet-700 text-white hover:bg-violet-600 dark:bg-violet-600 dark:hover:bg-violet-500" />
      )}
    </div>
  );
}

/** Left panel "Edit": the everyday photo tools as big tiles. */
export function EditToolsPanel() {
  const ctx = useActionContext();
  const openDialog = useWorkspaceStore((s) => s.openDialog);
  const action = (id: ActionId) => {
    const a = ACTIONS[id];
    return <Tile key={id} label={a.label} icon={a.icon} title={a.description} blocked={a.blocked(ctx)} onClick={() => runAction(id)} />;
  };
  return (
    <div data-testid="edit-tools">
      {!ctx.image && <SelectHint />}
      {!ctx.image ? (
        <div className="mx-4 mb-4 space-y-2 text-xs text-muted-foreground">
          <p className="flex items-center gap-2 font-medium text-foreground"><Sparkles className="size-4 text-violet-600 dark:text-violet-300" aria-hidden /> Try local AI edits</p>
          <p>Remove a background, erase an object, or extend a photo after selecting an image.</p>
        </div>
      ) : <>
      <div className="px-4 pt-3 text-[11px] text-muted-foreground">EDITING <span className="font-medium text-foreground">{ctx.image.name}</span></div>
      <Group title="Quick AI edits">{POPULAR.map(action)}</Group>
      <Group title="Photo tools">{IMAGE.map(action)}</Group>
      <Group title="Retouch">
        {RETOUCH_TOOLS.map((t) => (
          <Tile
            key={t.id}
            label={t.label}
            icon={t.icon}
            title={t.description}
            blocked={ctx.image ? null : "Select one image first"}
            onClick={() => (ctx.image ? openDialog({ kind: "retouch", tool: t.id, layerId: ctx.image.id }) : useWorkspaceStore.getState().setNotice("Select one image first"))}
          />
        ))}
      </Group>
      </>}
    </div>
  );
}
