"use client";

import Link from "next/link";
import { Check, Download, FilePlus2, Focus, Keyboard, Menu as MenuIcon, PanelRight, Pencil, Redo2, Search, Undo2 } from "lucide-react";
import { useRef, useState } from "react";
import { ThemeToggle } from "@/components/theme/ThemeToggle";
import { Button } from "@/components/ui/button";
import { Menu } from "@/components/ui/menu";
import { cn } from "@/lib/utils";
import { useEditorStore } from "@/store/editorStore";
import { useWorkspaceStore } from "@/store/workspaceStore";
import { ImportPhotoButton } from "./ImportPhotoButton";
import { useSaveStore } from "./useAutosave";
import { startNewDesign } from "./workspaceCommands";

function DocumentTitle() {
  const name = useEditorStore((s) => s.project?.name ?? "");
  const rename = useEditorStore((s) => s.renameProject);
  const status = useSaveStore((s) => s.status);
  const message = useSaveStore((s) => s.message);
  const [editing, setEditing] = useState(false);
  const cancel = useRef(false);
  return (
    <div className="flex min-w-0 flex-1 items-center gap-1.5 sm:max-w-64">
      {editing ? (
        <input
          autoFocus
          defaultValue={name}
          aria-label="Design name"
          maxLength={120}
          onFocus={(e) => e.currentTarget.select()}
          className="h-8 min-w-0 w-full rounded-md border bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          onKeyDown={(e) => {
            if (e.key === "Escape") { cancel.current = true; e.currentTarget.blur(); }
            if (e.key === "Enter") e.currentTarget.blur();
          }}
          onBlur={(e) => {
            if (!cancel.current) rename(e.currentTarget.value);
            cancel.current = false;
            setEditing(false);
          }}
        />
      ) : (
        <button type="button" onClick={() => setEditing(true)} title="Rename design"
          className="flex min-w-0 items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-sm font-semibold hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <span className="truncate" data-testid="file-name">{name}</span>
          <Pencil className="hidden size-3 shrink-0 text-muted-foreground md:block" aria-hidden />
        </button>
      )}
      <span aria-live="polite" data-testid="save-status" title={message ?? "Saved on this device"}
        className={cn("hidden shrink-0 items-center gap-1 text-[11px] lg:flex", status === "error" ? "text-destructive" : "text-muted-foreground")}>
        {status === "saving" && "Saving..."}
        {status === "saved" && <><Check className="size-3 text-emerald-600 dark:text-emerald-400" aria-hidden /> Saved</>}
        {status === "error" && "Not saved"}
      </span>
    </div>
  );
}

export function TopBar() {
  const engineReady = useEditorStore((s) => s.engine !== null && s.project !== null);
  const rightOpen = useEditorStore((s) => s.rightPanelOpen);
  const setRightOpen = useEditorStore((s) => s.setRightPanelOpen);
  const canUndo = useEditorStore((s) => s.canUndo);
  const canRedo = useEditorStore((s) => s.canRedo);
  const undoLabel = useEditorStore((s) => s.undoLabel);
  const redoLabel = useEditorStore((s) => s.redoLabel);
  const undo = useEditorStore((s) => s.undo);
  const redo = useEditorStore((s) => s.redo);
  const focus = useWorkspaceStore((s) => s.focusMode);
  const setFocus = useWorkspaceStore((s) => s.setFocusMode);
  const collapsed = useWorkspaceStore((s) => s.propertiesCollapsed);
  const setCollapsed = useWorkspaceStore((s) => s.setPropertiesCollapsed);
  const search = useWorkspaceStore((s) => s.setCommandOpen);
  const help = useWorkspaceStore((s) => s.setShortcutsOpen);
  const exportFile = useWorkspaceStore((s) => s.setExportOpen);

  return (
    <header className="z-40 flex min-h-14 shrink-0 items-center gap-1 border-b bg-chrome px-2 sm:gap-1.5 sm:px-3">
      <Link href="/" aria-label="DesignStudio home" title="DesignStudio"
        className="mr-0.5 grid size-8 shrink-0 place-items-center rounded-[10px] bg-gradient-to-br from-violet-600 to-indigo-600 text-sm font-black text-white shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">D</Link>
      <Menu label="File menu" align="start"
        trigger={(props) => <Button variant="ghost" size="icon" className="size-8 shrink-0" aria-label="File menu" title="File menu" {...props}><MenuIcon /></Button>}
        items={[
          { label: "New design", icon: <FilePlus2 />, onSelect: startNewDesign },
          { label: "Keyboard shortcuts", icon: <Keyboard />, hint: "?", onSelect: () => help(true) },
          { label: focus ? "Exit focus mode" : "Focus mode", icon: <Focus />, onSelect: () => setFocus(!focus) },
        ]}
      />
      <DocumentTitle />
      <div className="flex shrink-0 items-center rounded-md border bg-background/50" role="group" aria-label="History">
        <Button variant="ghost" size="icon" className="size-7 sm:size-8" disabled={!canUndo} onClick={undo} aria-label="Undo (Ctrl+Z)" title={undoLabel ? `Undo ${undoLabel}` : "Undo (Ctrl+Z)"}><Undo2 /></Button>
        <Button variant="ghost" size="icon" className="size-7 sm:size-8" disabled={!canRedo} onClick={redo} aria-label="Redo (Ctrl+Shift+Z)" title={redoLabel ? `Redo ${redoLabel}` : "Redo (Ctrl+Shift+Z)"}><Redo2 /></Button>
      </div>
      <div className="flex min-w-0 flex-1 justify-center sm:px-1 lg:px-4">
        <Button variant="ghost" title="Search tools (Ctrl+K)" aria-label="Search tools and commands (Ctrl+K)" onClick={() => search(true)}
          className="h-8 w-full max-w-80 min-w-8 justify-center gap-2 rounded-lg px-1.5 text-muted-foreground md:justify-start md:border md:bg-background md:px-3">
          <Search className="shrink-0" /><span className="hidden truncate md:block">Find a tool...</span>
          <kbd className="ml-auto hidden shrink-0 rounded border bg-muted px-1.5 py-0.5 text-[10px] lg:block">Ctrl K</kbd>
        </Button>
      </div>
      <div className="flex shrink-0 items-center gap-0.5 sm:gap-1">
        <ImportPhotoButton label="Import image" showText="hidden xl:inline" variant="ghost" className="h-8 px-1.5 sm:px-2" />
        <Button variant="ghost" size="icon" className="hidden size-8 sm:inline-flex" aria-pressed={focus} aria-label="Focus mode" title={focus ? "Restore panels" : "Focus mode"} onClick={() => setFocus(!focus)}><Focus /></Button>
        <Button variant="ghost" size="icon" className="hidden size-8 lg:inline-flex" disabled={focus} aria-label="Toggle properties panel" aria-pressed={!collapsed} title="Properties" onClick={() => setCollapsed(!collapsed)}><PanelRight /></Button>
        <Button variant="ghost" size="icon" className="size-8 lg:hidden" disabled={focus} aria-label="Toggle properties panel" aria-pressed={rightOpen} title="Properties" onClick={() => setRightOpen(!rightOpen)}><PanelRight /></Button>
        <div className="hidden sm:block"><ThemeToggle /></div>
        <Button size="sm" disabled={!engineReady} onClick={() => exportFile(true)} aria-label="Export"
          className="h-8 gap-1.5 bg-violet-700 px-2.5 text-white shadow-sm hover:bg-violet-600 dark:bg-violet-600 dark:hover:bg-violet-500">
          <Download /><span className="hidden min-[430px]:inline">Export</span>
        </Button>
      </div>
    </header>
  );
}
