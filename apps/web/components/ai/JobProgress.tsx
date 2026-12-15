"use client";

import { Loader2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { AIJob } from "@/store/aiStore";

interface JobProgressProps {
  job: AIJob;
  onCancel: () => void;
}

/** Progress bar with the current step and a cancel button. */
export function JobProgress({ job, onCancel }: JobProgressProps) {
  const pct = Math.round(job.progress * 100);
  const running = job.status === "queued" || job.status === "running";
  return (
    <div className="space-y-2" aria-live="polite">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="flex items-center gap-1.5 text-muted-foreground">
          {running && <Loader2 className="size-3.5 animate-spin" aria-hidden />}
          {job.status === "queued" ? "Waiting for a free worker…" : job.message || "Working…"}
        </span>
        <span className="tabular-nums text-muted-foreground">{pct}%</span>
      </div>
      <div
        role="progressbar"
        aria-label="AI progress"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        className="h-1.5 overflow-hidden rounded-full bg-muted"
      >
        <div className="h-full rounded-full bg-primary transition-[width] duration-200" style={{ width: `${pct}%` }} />
      </div>
      {running && (
        <Button variant="outline" size="sm" className="w-full" onClick={onCancel}>
          <X /> Cancel
        </Button>
      )}
    </div>
  );
}
