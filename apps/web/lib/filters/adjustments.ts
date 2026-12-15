/** Helpers to edit a layer's non-destructive adjustment stack. */
import type { Adjustment, AdjustmentOp, BasicAdjustmentOp } from "@/lib/schema/project";

export type AdjustmentOf<K extends AdjustmentOp> = Extract<Adjustment, { op: K }>;

export function basicValue(adjustments: readonly Adjustment[], op: BasicAdjustmentOp): number {
  for (let i = adjustments.length - 1; i >= 0; i--) {
    const a = adjustments[i];
    if (a && a.op === op) return a.value;
  }
  return 0;
}

export function presetOf(adjustments: readonly Adjustment[]): { presetId: string; intensity: number } | null {
  for (let i = adjustments.length - 1; i >= 0; i--) {
    const a = adjustments[i];
    if (a && a.op === "preset") return { presetId: a.presetId, intensity: a.intensity };
  }
  return null;
}

/** Sets one basic adjustment (value −1..1). A value of 0 removes it, keeping the stack minimal. */
export function setBasic(adjustments: readonly Adjustment[], op: BasicAdjustmentOp, value: number): Adjustment[] {
  const clamped = Math.max(-1, Math.min(1, value));
  const rest = adjustments.filter((a) => a.op !== op);
  return clamped === 0 ? rest : [...rest, { op, value: clamped }];
}

/** Sets or clears the preset (only one at a time). */
export function setPreset(adjustments: readonly Adjustment[], presetId: string | null, intensity = 1): Adjustment[] {
  const rest = adjustments.filter((a) => a.op !== "preset");
  return presetId ? [...rest, { op: "preset", presetId, intensity: Math.max(0, Math.min(1, intensity)) }] : rest;
}

/** The last adjustment with this op (the one that takes effect), if any. */
export function findOp<K extends AdjustmentOp>(adjustments: readonly Adjustment[], op: K): AdjustmentOf<K> | null {
  for (let i = adjustments.length - 1; i >= 0; i--) {
    const a = adjustments[i];
    if (a && a.op === op) return a as AdjustmentOf<K>;
  }
  return null;
}

/** Replaces (or, with `null`, removes) the adjustment with this op. */
export function setOp<K extends AdjustmentOp>(adjustments: readonly Adjustment[], op: K, value: AdjustmentOf<K> | null): Adjustment[] {
  const rest = adjustments.filter((a) => a.op !== op);
  return value ? [...rest, value] : rest;
}

/** Removes several ops at once (e.g. "reset this section"). */
export function removeOps(adjustments: readonly Adjustment[], ops: readonly AdjustmentOp[]): Adjustment[] {
  return adjustments.filter((a) => !ops.includes(a.op));
}

/** True when any op in `ops` is present. */
export function hasAnyOp(adjustments: readonly Adjustment[], ops: readonly AdjustmentOp[]): boolean {
  return adjustments.some((a) => ops.includes(a.op));
}
