"use client";

import Link from "next/link";
import { CircleHelp, Download, Search, Sparkles } from "lucide-react";
import { ThemeToggle } from "@/components/theme/ThemeToggle";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useEditorStore } from "@/store/editorStore";
import { useWorkspaceStore } from "@/store/workspaceStore";

/** Row 1: brand, navigation, search (Ctrl+K), help, theme and Export. */
export function AppHeader() {
  const engineReady = useEditorStore((s) => s.engine !== null && s.project !== null);
  const aiOpen = useEditorStore((s) => s.leftTab === "ai" && s.leftTabSource === "user");
  const setCommandOpen = useWorkspaceStore((s) => s.setCommandOpen);
  const setShortcutsOpen = useWorkspaceStore((s) => s.setShortcutsOpen);
  const setExportOpen = useWorkspaceStore((s) => s.setExportOpen);

  return (
    <header className="flex h-12 shrink-0 items-center gap-1 border-b bg-chrome px-2 sm:gap-2 sm:px-3">
      <Link
        href="/"
        className="flex shrink-0 items-center gap-2 rounded-md px-1 py-1 font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        aria-label="DesignStudio home"
      >
        <span className="grid size-8 place-items-center rounded-lg bg-gradient-to-br from-violet-500 to-indigo-600 text-sm font-bold text-white shadow-sm">D</span>
        <span className="hidden text-[15px] md:inline">DesignStudio</span>
      </Link>

      <nav aria-label="Main" className="ml-2 hidden items-center gap-1 lg:flex">
        <Link href="/" className="rounded-md px-2.5 py-1.5 text-sm text-muted-foreground hover:bg-accent hover:text-foreground">
          Home
        </Link>
        <button
          type="button"
          onClick={() => setCommandOpen(true)}
          className="rounded-md px-2.5 py-1.5 text-sm text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          Tools
        </button>
        <button
          type="button"
          aria-pressed={aiOpen}
          onClick={() => useEditorStore.setState({ leftTab: aiOpen ? null : "ai", leftTabSource: "user" })}
          className={cn(
            "flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-sm transition-colors",
            aiOpen ? "border-primary/60 bg-primary/10 text-primary" : "border-transparent text-muted-foreground hover:bg-accent hover:text-foreground",
          )}
        >
          <Sparkles className="size-4" aria-hidden /> AI Tools
        </button>
      </nav>

      <div className="flex min-w-0 flex-1 justify-center px-1">
        <button
          type="button"
          onClick={() => setCommandOpen(true)}
          className="flex h-9 w-full max-w-md items-center gap-2 rounded-lg border bg-background/60 px-3 text-sm text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-label="Search tools and commands (Ctrl+K)"
          data-testid="command-search"
        >
          <Search className="size-4 shrink-0" aria-hidden />
          <span className="truncate">
            <span className="sm:hidden">Search</span>
            <span className="hidden sm:inline">Search tools, panels, commands…</span>
          </span>
          <kbd className="ml-auto hidden shrink-0 rounded border bg-muted px-1.5 py-0.5 font-sans text-[11px] sm:block">Ctrl K</kbd>
        </button>
      </div>

      <Button variant="ghost" size="icon" className="hidden sm:inline-flex" onClick={() => setShortcutsOpen(true)} aria-label="Keyboard shortcuts" title="Keyboard shortcuts (?)">
        <CircleHelp />
      </Button>
      <ThemeToggle />
      <Button size="sm" className="gap-2 shadow-sm" disabled={!engineReady} onClick={() => setExportOpen(true)} aria-label="Export">
        <Download />
        <span className="hidden sm:inline">Export</span>
      </Button>
    </header>
  );
}
