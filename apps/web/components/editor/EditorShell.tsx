"use client";

import Link from "next/link";
import { useEffect } from "react";
import { buttonVariants } from "@/components/ui/button";
import { createProject } from "@/lib/schema/project";
import { loadProjectLocal, rehydrateAssets } from "@/lib/storage/localProject";
import { useEditorStore } from "@/store/editorStore";
import { useWorkspaceStore } from "@/store/workspaceStore";
import { BottomBar } from "./BottomBar";
import { CanvasArea } from "./CanvasArea";
import { ContextToolbar } from "./ContextToolbar";
import { LeftPanel } from "./LeftPanel";
import { RightPanel } from "./RightPanel";
import { TopBar } from "./TopBar";
import { WorkspaceDialogs } from "./WorkspaceDialogs";
import { useAutosave, useSaveStore } from "./useAutosave";
import { useEditorShortcuts } from "./useEditorShortcuts";

interface EditorShellProps {
  projectId: string;
}

export function EditorShell({ projectId }: EditorShellProps) {
  const loadProject = useEditorStore((s) => s.loadProject);
  const focus = useWorkspaceStore((s) => s.focusMode);
  const isNew = projectId === "new";
  useEditorShortcuts();
  useAutosave();

  useEffect(() => {
    if (!isNew) return;
    let cancelled = false;
    // Until cloud save exists (Phase 2), the editor reopens the design saved in this browser.
    const draft = loadProjectLocal();
    if (!draft) {
      loadProject(createProject());
      return;
    }
    void rehydrateAssets(draft)
      .catch(() => draft)
      .then((project) => {
        if (cancelled) return;
        loadProject(project);
        useSaveStore.setState({ status: "saved", message: null });
      });
    return () => {
      cancelled = true;
    };
  }, [isNew, loadProject]);

  if (!isNew) {
    return (
      <main className="flex h-dvh flex-col items-center justify-center gap-4 p-8 text-center">
        <h1 className="text-xl font-semibold">Saved designs can&apos;t be opened yet</h1>
        <p className="max-w-md text-muted-foreground">Opening saved designs needs cloud save, which comes in Phase 2.</p>
        <Link href="/editor/new" className={buttonVariants()}>
          Start a new design
        </Link>
      </main>
    );
  }

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-background" data-testid="editor">
      <TopBar />
      <div className="relative flex min-h-0 flex-1">
        <div className={focus ? "hidden" : "contents"}><LeftPanel /></div>
        <main className="flex min-w-0 flex-1 flex-col">
          <ContextToolbar />
          <CanvasArea />
          <BottomBar />
        </main>
        <div className={focus ? "hidden" : "contents"}><RightPanel /></div>
      </div>
      <WorkspaceDialogs />
    </div>
  );
}
