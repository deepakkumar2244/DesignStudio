"use client";

import { cn } from "@/lib/utils";
import { TIER_HINTS, TIER_LABELS, type Tier } from "@/lib/ai/types";

export interface TierOption {
  tier: Tier;
  available: boolean;
  /** Why it is unavailable (e.g. "Download LaMa (93 MB) first"). */
  reason?: string;
}

interface TierPickerProps {
  options: readonly TierOption[];
  value: Tier;
  onChange: (tier: Tier) => void;
}

/** Fast / Best / AI Generate. Tiers whose model is not downloaded are shown greyed out with the reason. */
export function TierPicker({ options, value, onChange }: TierPickerProps) {
  const current = options.find((o) => o.tier === value);
  return (
    <div className="space-y-1.5">
      <div role="radiogroup" aria-label="Quality" className="grid auto-cols-fr grid-flow-col gap-1 rounded-md bg-muted p-1">
        {options.map((o) => (
          <button
            key={o.tier}
            type="button"
            role="radio"
            aria-checked={value === o.tier}
            disabled={!o.available}
            title={o.available ? TIER_HINTS[o.tier] : o.reason}
            onClick={() => onChange(o.tier)}
            className={cn(
              "rounded px-2 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              value === o.tier ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
              !o.available && "cursor-not-allowed opacity-50 hover:text-muted-foreground",
            )}
          >
            {TIER_LABELS[o.tier]}
          </button>
        ))}
      </div>
      <p className="text-[11px] text-muted-foreground">{current?.available === false ? current.reason : TIER_HINTS[value]}</p>
    </div>
  );
}
