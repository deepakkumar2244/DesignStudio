"use client";

import { Cpu, ExternalLink, FlaskConical, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { TIER_LABELS } from "@/lib/ai/types";
import { TOOL_DIALOGS } from "@/lib/ai/toolDialogs";
import { AI_TOOLS, TOOL_GROUPS, type AITool } from "@/lib/ai/tools";
import type { ImageLayer } from "@/lib/schema/project";
import { cn } from "@/lib/utils";
import { useAIStore } from "@/store/aiStore";
import { useWorkspaceStore } from "@/store/workspaceStore";
import { selectActivePage, useEditorStore } from "@/store/editorStore";
import { Button } from "@/components/ui/button";
import { DesktopModelsDialog } from "@/components/ai/DesktopModels";

const DESKTOP = process.env.NEXT_PUBLIC_DESIGNSTUDIO_DESKTOP === "1";
import { AIToolDialog } from "../AIToolDialog";
import { PanelSection } from "../PanelSection";

function useSelectedImage(): ImageLayer | null {
  return useEditorStore((s) => {
    if (s.selectedLayerIds.length !== 1) return null;
    const layer = selectActivePage(s)?.layers.find((l) => l.id === s.selectedLayerIds[0]);
    return layer?.type === "image" ? layer : null;
  });
}

function ServerStatus() {
  const server = useAIStore((s) => s.server);
  const refresh = useAIStore((s) => s.refreshServer);
  const label =
    server.status === "online" ? "AI service online" : server.status === "offline" ? "AI service offline" : "Checking AI service…";
  return (
    <div className="flex items-center justify-between gap-2 text-xs">
      <span className="flex items-center gap-1.5">
        <span
          aria-hidden
          className={cn(
            "size-2 rounded-full",
            server.status === "online" ? "bg-emerald-500" : server.status === "offline" ? "bg-amber-500" : "bg-muted-foreground",
          )}
        />
        {label}
      </span>
      <Button variant="ghost" size="icon" className="size-7" onClick={() => void refresh()} aria-label="Check again">
        <RefreshCw className={cn(server.status === "checking" && "animate-spin")} />
      </Button>
    </div>
  );
}

function ToolCard({ tool, canOpen, onOpen }: { tool: AITool; canOpen: boolean; onOpen: () => void }) {
  const ready = tool.status === "ready";
  const body = (
    <>
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-medium">{tool.name}</span>
        {!ready && (
          <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">Soon · {tool.batch}</span>
        )}
      </div>
      <p className="mt-0.5 text-xs text-muted-foreground">{tool.description}</p>
      <div className="mt-1.5 flex flex-wrap gap-1">
        {tool.tiers.map((t) => (
          <span key={t} className="rounded-full border px-1.5 py-px text-[10px] text-muted-foreground">
            {TIER_LABELS[t]}
          </span>
        ))}
      </div>
    </>
  );
  if (!ready) {
    return (
      <li className="rounded-md border border-dashed px-3 py-2 opacity-60" title={`Not available yet: coming in batch ${tool.batch}`}>
        {body}
      </li>
    );
  }
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        disabled={!canOpen}
        title={canOpen ? tool.description : "Select an image layer first"}
        className="w-full rounded-md border px-3 py-2 text-left transition-colors hover:border-primary hover:bg-accent disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:border-border disabled:hover:bg-transparent"
      >
        {body}
      </button>
    </li>
  );
}

/** Development-only end-to-end check of the AI framework (mask → server job → progress → result layer). */
function PipelineTest({ layer }: { layer: ImageLayer | null }) {
  const server = useAIStore((s) => s.server);
  const [open, setOpen] = useState(false);
  const mock = server.status === "online" ? server.pipelines.find((p) => p.task === "mock") : undefined;
  if (!mock) return null;
  return (
    <PanelSection title="Developer">
      <Button variant="outline" size="sm" className="w-full" disabled={!layer} onClick={() => setOpen(true)}>
        <FlaskConical /> Test AI pipeline (mock)
      </Button>
      {!layer && <p className="text-xs text-muted-foreground">Select an image layer first.</p>}
      {open && layer && (
        <AIToolDialog
          layer={layer}
          task="mock"
          title="AI pipeline test (mock result)"
          tiers={mock.tiers.map((t) => ({ tier: t.tier, available: t.available }))}
          mask="optional"
          params={{ steps: 8, delay: 0.15 }}
          resultLabel="AI test"
          onClose={() => setOpen(false)}
        />
      )}
    </PanelSection>
  );
}

export function AIStudioPanel() {
  const [modelsOpen, setModelsOpen] = useState(false);
  const layer = useSelectedImage();
  const refreshServer = useAIStore((s) => s.refreshServer);
  const openDialog = useWorkspaceStore((s) => s.openDialog);

  useEffect(() => {
    void refreshServer();
  }, [refreshServer]);

  return (
    <div>
      <div className="space-y-2 border-b px-4 py-3">
        <p className="text-xs text-muted-foreground">
          Every AI tool runs on your device or on our own server with open models. No paid AI services.
        </p>
        <ServerStatus />
        {DESKTOP ? (
          <Button size="sm" variant="outline" onClick={() => setModelsOpen(true)}>
            <Cpu aria-hidden /> AI models on this device
          </Button>
        ) : (
          <a href="/settings/ai-models" target="_blank" rel="noreferrer" className="flex items-center gap-1.5 text-xs font-medium text-primary underline-offset-4 hover:underline">
            <Cpu className="size-3.5" aria-hidden /> AI models on this device <ExternalLink className="size-3" aria-hidden />
          </a>
        )}
        {modelsOpen && <DesktopModelsDialog onClose={() => setModelsOpen(false)} />}
      </div>
      <p role="note" className="mx-4 mt-3 rounded-md border bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
        {layer ? "Pick a tool for the selected image." : "Select an image layer on the canvas, then pick a tool."} Dashed cards are coming in a later batch.
      </p>
      {process.env.NODE_ENV !== "production" && <PipelineTest layer={layer} />}
      {TOOL_GROUPS.map((group) => (
        <PanelSection key={group.id} title={group.label}>
          <ul className="space-y-1.5">
            {AI_TOOLS.filter((t) => t.group === group.id).map((tool) => (
              <ToolCard key={tool.id} tool={tool} canOpen={!!layer && !!TOOL_DIALOGS[tool.id]} onOpen={() => layer && openDialog({ kind: "ai", toolId: tool.id, layerId: layer.id })} />
            ))}
          </ul>
        </PanelSection>
      ))}
    </div>
  );
}
