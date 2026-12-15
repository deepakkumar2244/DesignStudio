"use client";

import { useEditorStore } from "@/store/editorStore";

/** On phones the left panel covers the canvas; close it after adding something so the result is visible. */
export function closeLeftPanelOnPhone(): void {
  if (typeof window === "undefined" || window.matchMedia("(min-width: 768px)").matches) return;
  useEditorStore.setState({ leftTab: null, leftTabSource: "user" });
}
