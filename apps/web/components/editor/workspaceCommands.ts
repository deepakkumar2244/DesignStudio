"use client";

import { createProject } from "@/lib/schema/project";
import { clearProjectLocal } from "@/lib/storage/localProject";
import { useEditorStore } from "@/store/editorStore";
import { useSaveStore } from "./useAutosave";

export function startNewDesign(): void {
  const ok = window.confirm("Start a new design? The current design in this browser will be replaced.");
  if (!ok) return;
  clearProjectLocal();
  useEditorStore.getState().loadProject(createProject());
  useSaveStore.setState({ status: "idle", message: null });
}

/** Full screen for the whole editor (Esc leaves it). */
export function toggleFullscreen(): void {
  if (document.fullscreenElement) void document.exitFullscreen();
  else void document.documentElement.requestFullscreen?.().catch(() => undefined);
}
