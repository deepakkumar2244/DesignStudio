"use client";

import { X } from "lucide-react";
import dynamic from "next/dynamic";
import { useEffect } from "react";
import { selectActivePage, useEditorStore } from "@/store/editorStore";
import { useWorkspaceStore } from "@/store/workspaceStore";
import { CommandPalette } from "./CommandPalette";
import { CropDialog } from "./CropDialog";
import { ShortcutsDialog } from "./ShortcutsDialog";

// Large dialogs load when first opened.
const ExportDialog = dynamic(() => import("./ExportDialog").then((m) => m.ExportDialog), { ssr: false });
const OpenAITool = dynamic(() => import("./OpenAITool").then((m) => m.OpenAITool), { ssr: false });
const RetouchDialog = dynamic(() => import("./retouch/RetouchDialog").then((m) => m.RetouchDialog), { ssr: false });

function Notice() {
  const notice = useWorkspaceStore((s) => s.notice);
  const setNotice = useWorkspaceStore((s) => s.setNotice);
  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(null), 3500);
    return () => window.clearTimeout(t);
  }, [notice, setNotice]);
  if (!notice) return null;
  return (
    <div
      role="status"
      className="fixed bottom-16 left-1/2 z-[60] flex max-w-[92vw] -translate-x-1/2 items-center gap-2 rounded-lg bg-foreground px-3 py-2 text-sm text-background shadow-lg"
    >
      {notice}
      <button type="button" onClick={() => setNotice(null)} aria-label="Dismiss" className="rounded p-0.5 opacity-70 hover:opacity-100">
        <X className="size-3.5" />
      </button>
    </div>
  );
}

/** Dialogs that tools anywhere in the workspace can open (toolbar, Edit panel, Ctrl+K). */
export function WorkspaceDialogs() {
  const dialog = useWorkspaceStore((s) => s.dialog);
  const closeDialog = useWorkspaceStore((s) => s.closeDialog);
  const exportOpen = useWorkspaceStore((s) => s.exportOpen);
  const setExportOpen = useWorkspaceStore((s) => s.setExportOpen);
  const layer = useEditorStore((s) => (dialog ? selectActivePage(s)?.layers.find((l) => l.id === dialog.layerId) : undefined));
  const image = layer?.type === "image" ? layer : null;

  // The layer was deleted (or undone away) while its dialog was open.
  useEffect(() => {
    if (dialog && !image) closeDialog();
  }, [dialog, image, closeDialog]);

  return (
    <>
      {dialog?.kind === "ai" && image && <OpenAITool toolId={dialog.toolId} layer={image} onClose={closeDialog} />}
      {dialog?.kind === "crop" && image && <CropDialog layer={image} onClose={closeDialog} />}
      {dialog?.kind === "retouch" && image && <RetouchDialog tool={dialog.tool} layer={image} onClose={closeDialog} />}
      {exportOpen && <ExportDialog onClose={() => setExportOpen(false)} />}
      <CommandPalette />
      <ShortcutsDialog />
      <Notice />
    </>
  );
}
