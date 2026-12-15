/** Smart-guide snapping, engine-independent (page coordinates). */
import type { Bounds } from "@/lib/schema/geometry";

export interface Guide {
  orientation: "vertical" | "horizontal";
  /** x for vertical guides, y for horizontal guides. */
  position: number;
  from: number;
  to: number;
}

export interface SnapResult {
  dx: number;
  dy: number;
  guides: Guide[];
}

const xs = (b: Bounds) => [b.left, (b.left + b.right) / 2, b.right];
const ys = (b: Bounds) => [b.top, (b.top + b.bottom) / 2, b.bottom];

interface Match {
  delta: number;
  position: number;
  target: Bounds;
}

function bestMatch(moving: number[], targets: readonly Bounds[], pick: (b: Bounds) => number[], threshold: number): Match | null {
  let best: Match | null = null;
  for (const target of targets) {
    for (const t of pick(target)) {
      for (const m of moving) {
        const delta = t - m;
        if (Math.abs(delta) <= threshold && (!best || Math.abs(delta) < Math.abs(best.delta))) {
          best = { delta, position: t, target };
        }
      }
    }
  }
  return best;
}

/**
 * Snaps `moving` to the edges and centres of `targets` (other layers and the page)
 * when they are within `threshold`. Returns the correction and the guides to draw.
 */
export function computeSnap(moving: Bounds, targets: readonly Bounds[], threshold: number): SnapResult {
  const vx = bestMatch(xs(moving), targets, xs, threshold);
  const hy = bestMatch(ys(moving), targets, ys, threshold);
  const dx = vx?.delta ?? 0;
  const dy = hy?.delta ?? 0;
  const snapped: Bounds = { left: moving.left + dx, right: moving.right + dx, top: moving.top + dy, bottom: moving.bottom + dy };
  const guides: Guide[] = [];
  if (vx) {
    guides.push({
      orientation: "vertical",
      position: vx.position,
      from: Math.min(snapped.top, vx.target.top),
      to: Math.max(snapped.bottom, vx.target.bottom),
    });
  }
  if (hy) {
    guides.push({
      orientation: "horizontal",
      position: hy.position,
      from: Math.min(snapped.left, hy.target.left),
      to: Math.max(snapped.right, hy.target.right),
    });
  }
  return { dx, dy, guides };
}

/** A "nice" ruler step (1, 2, 5 × 10ⁿ) so labelled ticks are at least `minPx` apart on screen. */
export function rulerStep(zoom: number, minPx = 50): number {
  const raw = minPx / zoom;
  const power = 10 ** Math.floor(Math.log10(raw));
  for (const m of [1, 2, 5, 10]) if (m * power >= raw) return m * power;
  return 10 * power;
}
