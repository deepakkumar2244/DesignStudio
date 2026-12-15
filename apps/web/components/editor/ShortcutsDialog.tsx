"use client";

import { X } from "lucide-react";
import { useEffect } from "react";
import { createPortal } from "react-dom";
import { Button } from "@/components/ui/button";
import { useWorkspaceStore } from "@/store/workspaceStore";

const GROUPS: readonly { title: string; keys: readonly [string, string][] }[] = [
  {
    title: "Tools",
    keys: [
      ["Search tools and commands", "Ctrl K"],
      ["Select", "V"],
      ["Move view (hand)", "H or hold Space"],
      ["Keyboard shortcuts", "?"],
    ],
  },
  {
    title: "Edit",
    keys: [
      ["Undo / Redo", "Ctrl Z / Ctrl Shift Z"],
      ["Copy / Cut / Paste", "Ctrl C / X / V"],
      ["Duplicate", "Ctrl D"],
      ["Delete", "Delete"],
      ["Group / Ungroup", "Ctrl G / Ctrl Shift G"],
      ["Select all", "Ctrl A"],
      ["Nudge (10 px with Shift)", "Arrow keys"],
      ["Save", "Ctrl S"],
    ],
  },
  {
    title: "View",
    keys: [
      ["Zoom in / out", "Ctrl + / Ctrl −"],
      ["Zoom with the mouse", "Ctrl scroll"],
      ["Zoom to fit", "Ctrl 0"],
      ["Deselect", "Esc"],
    ],
  },
];

export function ShortcutsDialog() {
  const open = useWorkspaceStore((s) => s.shortcutsOpen);
  const setOpen = useWorkspaceStore((s) => s.setShortcutsOpen);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, setOpen]);
  if (!open) return null;
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center" onClick={() => setOpen(false)}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="shortcuts-title"
        onClick={(e) => e.stopPropagation()}
        className="max-h-[90dvh] w-full max-w-xl overflow-y-auto rounded-t-xl border bg-background p-5 shadow-2xl sm:rounded-xl"
      >
        <div className="mb-3 flex items-center justify-between">
          <h2 id="shortcuts-title" className="text-lg font-semibold">
            Keyboard shortcuts
          </h2>
          <Button variant="ghost" size="icon" className="size-8" onClick={() => setOpen(false)} aria-label="Close">
            <X />
          </Button>
        </div>
        <div className="grid gap-5 sm:grid-cols-2">
          {GROUPS.map((g) => (
            <section key={g.title} className={g.title === "Edit" ? "sm:row-span-2" : undefined}>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{g.title}</h3>
              <dl className="space-y-1.5 text-sm">
                {g.keys.map(([label, keys]) => (
                  <div key={label} className="flex items-center justify-between gap-3">
                    <dt>{label}</dt>
                    <dd className="shrink-0 rounded border bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">{keys}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </div>
    </div>,
    document.body,
  );
}
