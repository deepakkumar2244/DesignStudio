"use client";

import { useEffect } from "react";
import { useEditorStore } from "@/store/editorStore";
import { useWorkspaceStore } from "@/store/workspaceStore";
import { addFilesToPage } from "./addFiles";
import { saveNow } from "./useAutosave";

/** True when the key press belongs to a text field, so editor shortcuts must not fire. */
export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  if (target.tagName === "TEXTAREA" || target.tagName === "SELECT") return true;
  if (target instanceof HTMLInputElement) {
    return !["button", "checkbox", "radio", "range", "color", "file", "submit", "reset"].includes(target.type);
  }
  return false;
}

/** True while a modal dialog (export, crop) is open. */
function dialogOpen(): boolean {
  return document.querySelector('[role="dialog"][aria-modal="true"]') !== null;
}

const ARROWS: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

/**
 * Global editor shortcuts (CLAUDE.md): Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y, Ctrl+C / X / V / D,
 * Delete, arrow-key nudge (Shift = 10 px), Ctrl+G / Ctrl+Shift+G, Ctrl+A, Esc, Ctrl+S; workspace:
 * Ctrl+K search tools, V select, H hand, ? shortcuts, Ctrl+0 fit, Ctrl+= / Ctrl+- zoom.
 * Space+drag pan and Ctrl+scroll zoom live in the canvas engine.
 */
export function useEditorShortcuts(): void {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      // Ctrl+S always saves (and never opens the browser's "save page" dialog).
      if (mod && e.key.toLowerCase() === "s") {
        e.preventDefault();
        saveNow();
        return;
      }
      if (mod && e.key.toLowerCase() === "k" && !dialogOpen()) {
        e.preventDefault();
        const ws = useWorkspaceStore.getState();
        ws.setCommandOpen(!ws.commandOpen);
        return;
      }
      if (e.defaultPrevented || isTypingTarget(e.target) || dialogOpen()) return;
      const key = e.key.toLowerCase();
      const store = useEditorStore.getState();
      const ids = store.selectedLayerIds;

      if (!mod && !e.altKey) {
        if (key === "v") return useWorkspaceStore.getState().setTool("select");
        if (key === "h") return useWorkspaceStore.getState().setTool("hand");
        if (e.key === "?") return useWorkspaceStore.getState().setShortcutsOpen(true);
      }
      if (mod && (e.key === "0" || e.key === "=" || e.key === "+" || e.key === "-")) {
        e.preventDefault();
        if (e.key === "0") store.zoomToFit();
        else if (e.key === "-") store.zoomOut();
        else store.zoomIn();
        return;
      }

      if (mod && key === "z") {
        e.preventDefault();
        if (e.shiftKey) store.redo();
        else store.undo();
        return;
      }
      if (mod && key === "y") {
        e.preventDefault();
        store.redo();
        return;
      }
      if (mod && key === "g") {
        e.preventDefault();
        if (e.shiftKey) store.ungroupLayers(ids);
        else store.groupLayers(ids);
        return;
      }
      if (mod && key === "d") {
        e.preventDefault();
        store.duplicateLayers(ids);
        return;
      }
      if (mod && key === "c" && ids.length > 0) {
        e.preventDefault();
        store.copyLayers(ids);
        return;
      }
      if (mod && key === "x" && ids.length > 0) {
        e.preventDefault();
        store.cutLayers(ids);
        return;
      }
      if (mod && key === "a") {
        e.preventDefault();
        store.selectAll();
        return;
      }
      if (e.key === "Escape" && ids.length > 0) {
        store.setSelection([]);
        return;
      }
      if ((e.key === "Delete" || e.key === "Backspace") && !mod && ids.length > 0) {
        e.preventDefault();
        store.removeLayers(ids);
        return;
      }
      const arrow = ARROWS[e.key];
      if (arrow && !mod && ids.length > 0) {
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        store.nudgeLayers(ids, arrow[0] * step, arrow[1] * step);
      }
    };

    // Paste: images from the system clipboard become image layers; otherwise paste copied layers.
    const onPaste = (e: ClipboardEvent) => {
      if (isTypingTarget(e.target) || dialogOpen()) return;
      const files = Array.from(e.clipboardData?.files ?? []);
      if (files.length > 0) {
        e.preventDefault();
        void addFilesToPage(files);
        return;
      }
      const store = useEditorStore.getState();
      if (store.clipboard.length > 0) {
        e.preventDefault();
        store.pasteLayers();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("paste", onPaste);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("paste", onPaste);
    };
  }, []);
}
