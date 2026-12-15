"use client";

import { useEffect } from "react";
import { TOOL_DIALOGS } from "@/lib/ai/toolDialogs";
import { AI_TOOLS } from "@/lib/ai/tools";
import type { ImageLayer } from "@/lib/schema/project";
import { useAIStore } from "@/store/aiStore";
import { AIToolDialog } from "./AIToolDialog";

/** The AI dialog for one ready tool, with the tiers the AI service offers right now. */
export function OpenAITool({ toolId, layer, onClose }: { toolId: string; layer: ImageLayer; onClose: () => void }) {
  const server = useAIStore((s) => s.server);
  const refreshServer = useAIStore((s) => s.refreshServer);
  useEffect(() => {
    // Opened from the toolbar or Ctrl+K, the AI panel may never have checked the service.
    if (server.status === "unknown") void refreshServer();
  }, [server.status, refreshServer]);

  const config = TOOL_DIALOGS[toolId];
  if (!config) return null;
  const pipeline = server.status === "online" ? server.pipelines.find((p) => p.task === config.task) : undefined;
  const tool = AI_TOOLS.find((t) => t.id === toolId);
  const tiers = (pipeline?.tiers ?? (tool?.tiers ?? []).map((t) => ({ tier: t, available: false }))).map((t) => ({ tier: t.tier, available: t.available }));
  return (
    <AIToolDialog
      layer={layer}
      task={config.task}
      title={config.title}
      tiers={tiers}
      mask={config.mask}
      maskHint={config.maskHint}
      controls={config.controls}
      local={config.local}
      refine={config.refine}
      initialTool={config.initialTool}
      autoSubject={config.autoSubject}
      resultLabel={config.resultLabel}
      onClose={onClose}
    />
  );
}
