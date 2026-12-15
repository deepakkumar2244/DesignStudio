"use client";

import { Aperture, ImagePlus, Layers, Shapes, SlidersHorizontal, SlidersVertical, Sparkles, Type, WandSparkles, X, type LucideIcon } from "lucide-react";
import dynamic from "next/dynamic";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useEditorStore, type LeftTab } from "@/store/editorStore";
import { EditToolsPanel } from "./panels/EditToolsPanel";
import { ElementsPanel } from "./panels/ElementsPanel";
import { LayersPanel } from "./panels/LayersPanel";
import { TextPanel } from "./panels/TextPanel";
import { UploadsPanel } from "./panels/UploadsPanel";

// The photo tools are large; load them only when the Filters tab is opened.
const FiltersPanel = dynamic(() => import("./panels/FiltersPanel").then((m) => m.FiltersPanel), {
  ssr: false,
  loading: () => <p className="px-4 py-4 text-xs text-muted-foreground">Loading photo tools…</p>,
});

const AIStudioPanel = dynamic(() => import("./panels/AIStudioPanel").then((m) => m.AIStudioPanel), {
  ssr: false,
  loading: () => <p className="px-4 py-4 text-xs text-muted-foreground">Loading AI Tools…</p>,
});

interface TabDef {
  id: LeftTab;
  label: string;
  icon: LucideIcon;
  /** Heading of the open panel. */
  title: string;
}

const TABS: readonly TabDef[] = [
  { id: "edit", label: "Edit", icon: SlidersHorizontal, title: "Edit Tools" },
  { id: "adjust", label: "Adjust", icon: SlidersVertical, title: "Adjust" },
  { id: "effects", label: "Effects", icon: WandSparkles, title: "Effects" },
  { id: "filters", label: "Filters", icon: Aperture, title: "Filters" },
  { id: "ai", label: "AI Tools", icon: Sparkles, title: "AI Tools" },
  { id: "text", label: "Text", icon: Type, title: "Text" },
  { id: "elements", label: "Elements", icon: Shapes, title: "Elements" },
  { id: "uploads", label: "Uploads", icon: ImagePlus, title: "Uploads" },
  { id: "layers", label: "Layers", icon: Layers, title: "Layers" },
];

function TabContent({ tab }: { tab: LeftTab }) {
  switch (tab) {
    case "edit":
      return <EditToolsPanel />;
    case "adjust":
      return <FiltersPanel view="adjust" />;
    case "effects":
      return <FiltersPanel view="effects" />;
    case "elements":
      return <ElementsPanel />;
    case "text":
      return <TextPanel />;
    case "uploads":
      return <UploadsPanel />;
    case "layers":
      return <LayersPanel />;
    case "filters":
      return <FiltersPanel view="filters" />;
    case "ai":
      return <AIStudioPanel />;
  }
}

const DESKTOP_QUERY = "(min-width: 768px)";

function isDesktop(): boolean {
  return window.matchMedia(DESKTOP_QUERY).matches;
}

export function LeftPanel() {
  const leftTab = useEditorStore((s) => s.leftTab);
  const toggleLeftTab = useEditorStore((s) => s.toggleLeftTab);
  // Until the user picks a tab, the default tab is open on desktop only (pure CSS, so
  // phones render it closed from the very first paint, with no flash after hydration).
  const desktopOnly = useEditorStore((s) => s.leftTabSource === "default");
  const activeTab = TABS.find((t) => t.id === leftTab);

  return (
    <>
      <nav
        role="tablist"
        aria-orientation="vertical"
        aria-label="Editor tools"
        className="z-20 flex w-[72px] shrink-0 flex-col items-stretch gap-1 overflow-y-auto border-r bg-chrome p-1.5 [scrollbar-width:none]"
      >
        {TABS.map(({ id, label, icon: Icon }) => {
          const selected = leftTab === id;
          return (
            <button
              key={id}
              type="button"
              role="tab"
              id={`left-tab-${id}`}
              aria-selected={selected}
              aria-controls="left-tabpanel"
              onClick={() => toggleLeftTab(id, !desktopOnly || isDesktop())}
              className={cn(
                "flex shrink-0 flex-col items-center gap-1 rounded-lg px-1 py-2 text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                selected && !desktopOnly && "bg-violet-700 text-white shadow-sm dark:bg-violet-600",
                selected && desktopOnly && "text-muted-foreground md:bg-violet-700 md:text-white md:shadow-sm dark:md:bg-violet-600",
                !selected && "text-muted-foreground hover:bg-accent hover:text-foreground",

              )}
            >
              <Icon className="size-5" aria-hidden />
              {label}
            </button>
          );
        })}
      </nav>

      {activeTab && (
        <aside
          role="tabpanel"
          id="left-tabpanel"
          aria-labelledby={`left-tab-${activeTab.id}`}
          className={cn(
            "absolute inset-y-0 left-[72px] z-30 w-[min(18rem,calc(100vw-72px))] flex-col border-r bg-chrome shadow-xl md:static md:z-10 md:w-72 md:shadow-none",
            desktopOnly ? "hidden md:flex" : "flex",
          )}
        >
          <div className="flex h-12 shrink-0 items-center justify-between border-b px-4">
            <h2 className="text-[15px] font-semibold">{activeTab.title}</h2>
            <Button
              variant="ghost"
              size="icon"
              className="size-8"
              onClick={() => toggleLeftTab(activeTab.id)}
              aria-label="Close panel"
            >
              <X />
            </Button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            <TabContent tab={activeTab.id} />
          </div>
        </aside>
      )}
    </>
  );
}
