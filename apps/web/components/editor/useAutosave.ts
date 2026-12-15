"use client";

import { useEffect } from "react";
import { create } from "zustand";
import { SaveError, saveProjectLocal } from "@/lib/storage/localProject";
import { useEditorStore } from "@/store/editorStore";

export type SaveStatus = "idle" | "saving" | "saved" | "error";

interface SaveState {
  status: SaveStatus;
  message: string | null;
  /** When the design was last saved (ms), for "Saved just now". */
  savedAt?: number;
}

/** Save status for the top bar (UI state, not part of the design). */
export const useSaveStore = create<SaveState>()(() => ({ status: "idle", message: null }));

const AUTOSAVE_DELAY_MS = 800;
let timer: ReturnType<typeof setTimeout> | undefined;

/** Saves the current design immediately (Ctrl+S). */
export function saveNow(): void {
  clearTimeout(timer);
  const { project } = useEditorStore.getState();
  if (!project) return;
  try {
    saveProjectLocal(project);
    useSaveStore.setState({ status: "saved", message: null, savedAt: Date.now() });
  } catch (error) {
    useSaveStore.setState({
      status: "error",
      message: error instanceof SaveError ? error.message : "The design could not be saved.",
    });
  }
}

/** Saves to this browser shortly after every change to the design. */
export function useAutosave(): void {
  useEffect(() => {
    const unsubscribe = useEditorStore.subscribe((state, prev) => {
      if (!state.project || state.project === prev.project || !prev.project) return;
      useSaveStore.setState({ status: "saving", message: null });
      clearTimeout(timer);
      timer = setTimeout(saveNow, AUTOSAVE_DELAY_MS);
    });
    const flush = () => {
      if (useSaveStore.getState().status === "saving") saveNow();
    };
    window.addEventListener("beforeunload", flush);
    return () => {
      unsubscribe();
      window.removeEventListener("beforeunload", flush);
      flush();
    };
  }, []);
}
