"use client";

import { useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { findOp, setOp } from "@/lib/filters/adjustments";
import { IDENTITY_CURVE, curveFunction, isIdentityCurve, normalizeCurve } from "@/lib/filters/tone";
import type { CurveChannel, CurvePoint, CurvesAdjustment, ImageLayer } from "@/lib/schema/project";
import { CollapsibleSection, Segmented, editAdjustments } from "./shared";

const SIZE = 256;
const MIN_GAP = 0.02;
const CHANNELS: readonly { value: CurveChannel; label: string; color: string }[] = [
  { value: "rgb", label: "RGB", color: "hsl(var(--foreground))" },
  { value: "red", label: "Red", color: "#ef4444" },
  { value: "green", label: "Green", color: "#22c55e" },
  { value: "blue", label: "Blue", color: "#3b82f6" },
];

/** Original master-curve presets. */
const PRESETS: readonly { name: string; points: CurvePoint[] }[] = [
  { name: "Linear", points: [[0, 0], [1, 1]] },
  { name: "Soft contrast", points: [[0, 0], [0.25, 0.2], [0.75, 0.8], [1, 1]] },
  { name: "Punchy", points: [[0, 0], [0.25, 0.15], [0.75, 0.87], [1, 1]] },
  { name: "Faded", points: [[0, 0.12], [0.3, 0.3], [0.75, 0.78], [1, 0.95]] },
  { name: "Brighten", points: [[0, 0], [0.45, 0.58], [1, 1]] },
];

const emptyCurves = (): CurvesAdjustment => ({
  op: "curves",
  rgb: [...IDENTITY_CURVE],
  red: [...IDENTITY_CURVE],
  green: [...IDENTITY_CURVE],
  blue: [...IDENTITY_CURVE],
});

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const round3 = (v: number) => Math.round(v * 1000) / 1000;

export function CurvesSection({ layer }: { layer: ImageLayer }) {
  const [channel, setChannel] = useState<CurveChannel>("rgb");
  const [focused, setFocused] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const dragging = useRef<number | null>(null);

  const curves = findOp(layer.adjustments, "curves") ?? emptyCurves();
  const points = normalizeCurve(curves[channel]);
  // Pointer events can arrive before React re-renders with the last write, so drags read
  // the latest points from this ref instead of the render's `points`.
  const latest = useRef(points);
  latest.current = points;
  const active = !["rgb", "red", "green", "blue"].every((c) => isIdentityCurve(curves[c as CurveChannel]));
  const color = CHANNELS.find((c) => c.value === channel)?.color ?? "currentColor";

  const write = (next: CurvePoint[], label = "Curves") => {
    latest.current = normalizeCurve(next);
    editAdjustments(layer, `curves:${channel}`, label, (adjustments) => {
      const current = findOp(adjustments, "curves") ?? emptyCurves();
      const updated: CurvesAdjustment = { ...current, [channel]: next.map(([x, y]) => [round3(x), round3(y)] as CurvePoint) };
      // Keep the op even when the curve is a straight line again: a freshly added point sits on
      // the line, and dropping it would lose the point mid-drag. Straight curves cost nothing
      // (the pipeline ignores them); "Reset curves" removes the op.
      return setOp(adjustments, "curves", updated);
    });
  };

  const toCurve = (clientX: number, clientY: number): CurvePoint => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect) return [0, 0];
    return [(clientX - rect.left) / rect.width, 1 - (clientY - rect.top) / rect.height];
  };

  /** Moves point `i` to (x, y), keeping it between its neighbours. Dragging an inner point far outside removes it. */
  const movePoint = (i: number, x: number, y: number) => {
    const points = latest.current;
    const inner = i > 0 && i < points.length - 1;
    if (inner && (y < -0.15 || y > 1.15)) {
      dragging.current = null;
      write(points.filter((_, j) => j !== i));
      return;
    }
    const lo = i === 0 ? 0 : (points[i - 1]?.[0] ?? 0) + MIN_GAP;
    const hi = i === points.length - 1 ? 1 : (points[i + 1]?.[0] ?? 1) - MIN_GAP;
    const next = points.map((p, j) => (j === i ? ([Math.max(lo, Math.min(hi, x)), clamp01(y)] as CurvePoint) : p));
    write(next);
  };

  const onBackgroundDown = (e: PointerEvent<SVGSVGElement>) => {
    const points = latest.current;
    if (e.button !== 0 || points.length >= 16) return;
    const [x] = toCurve(e.clientX, e.clientY);
    if (points.some(([px]) => Math.abs(px - x) < MIN_GAP)) return;
    const y = curveFunction(points)(clamp01(x));
    const next = normalizeCurve([...points, [clamp01(x), y]]);
    write(next, "Add curve point");
    dragging.current = next.findIndex(([px]) => px === Math.round(clamp01(x) * 1e4) / 1e4);
    svgRef.current?.setPointerCapture(e.pointerId);
  };

  const onPointDown = (e: PointerEvent<SVGCircleElement>, i: number) => {
    e.stopPropagation();
    dragging.current = i;
    setFocused(i);
    svgRef.current?.setPointerCapture(e.pointerId);
  };

  const onMove = (e: PointerEvent<SVGSVGElement>) => {
    const i = dragging.current;
    if (i === null || i < 0) return;
    const [x, y] = toCurve(e.clientX, e.clientY);
    movePoint(i, x, y);
  };

  const onUp = (e: PointerEvent<SVGSVGElement>) => {
    dragging.current = null;
    if (svgRef.current?.hasPointerCapture(e.pointerId)) svgRef.current.releasePointerCapture(e.pointerId);
  };

  const onPointKey = (e: KeyboardEvent<SVGCircleElement>, i: number) => {
    const points = latest.current;
    const p = points[i];
    if (!p) return;
    const step = e.shiftKey ? 0.05 : 0.01;
    const moves: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, step],
      ArrowDown: [0, -step],
    };
    const move = moves[e.key];
    if (move) {
      e.preventDefault();
      movePoint(i, p[0] + move[0], p[1] + move[1]);
    } else if ((e.key === "Delete" || e.key === "Backspace") && i > 0 && i < points.length - 1) {
      e.preventDefault();
      write(points.filter((_, j) => j !== i), "Remove curve point");
      setFocused(null);
    }
  };

  const f = curveFunction(points);
  const path = Array.from({ length: 65 }, (_, k) => {
    const x = k / 64;
    return `${k === 0 ? "M" : "L"}${(x * SIZE).toFixed(1)},${((1 - f(x)) * SIZE).toFixed(1)}`;
  }).join(" ");

  return (
    <CollapsibleSection
      title="Curves"
      active={active}
      onReset={() => editAdjustments(layer, "curves-reset", "Reset curves", (a) => setOp(a, "curves", null))}
    >
      <Segmented label="Curve channel" value={channel} options={CHANNELS} onChange={setChannel} />
      <svg
        ref={svgRef}
        viewBox={`0 0 ${SIZE} ${SIZE}`}
        role="group"
        aria-label={`${CHANNELS.find((c) => c.value === channel)?.label ?? ""} curve editor. Click to add a point, drag points to shape the curve, drag a point off the graph or press Delete to remove it.`}
        className="aspect-square w-full touch-none select-none rounded-md border bg-muted/40"
        onPointerDown={onBackgroundDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
      >
        {[0.25, 0.5, 0.75].map((t) => (
          <g key={t} className="stroke-border" strokeWidth={1}>
            <line x1={t * SIZE} y1={0} x2={t * SIZE} y2={SIZE} />
            <line x1={0} y1={t * SIZE} x2={SIZE} y2={t * SIZE} />
          </g>
        ))}
        <line x1={0} y1={SIZE} x2={SIZE} y2={0} className="stroke-muted-foreground/40" strokeDasharray="4 4" />
        <path d={path} fill="none" stroke={color} strokeWidth={2} />
        {points.map(([x, y], i) => (
          <circle
            key={i}
            cx={x * SIZE}
            cy={(1 - y) * SIZE}
            r={focused === i ? 7 : 5.5}
            tabIndex={0}
            role="slider"
            aria-label={`Curve point ${i + 1}: input ${Math.round(x * 255)}, output ${Math.round(y * 255)}`}
            aria-valuenow={Math.round(y * 255)}
            aria-valuemin={0}
            aria-valuemax={255}
            fill="hsl(var(--background))"
            stroke={color}
            strokeWidth={2}
            className="cursor-grab focus:outline-none"
            onPointerDown={(e) => onPointDown(e, i)}
            onDoubleClick={() => i > 0 && i < points.length - 1 && write(points.filter((_, j) => j !== i), "Remove curve point")}
            onKeyDown={(e) => onPointKey(e, i)}
            onFocus={() => setFocused(i)}
            onBlur={() => setFocused(null)}
          />
        ))}
      </svg>
      <div className="flex flex-wrap gap-1">
        {PRESETS.map((p) => (
          <button
            key={p.name}
            type="button"
            onClick={() => write(p.points, `Curve: ${p.name}`)}
            className="rounded-full border px-2 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {p.name}
          </button>
        ))}
      </div>
      <p className="text-[11px] text-muted-foreground">Tip: select a point and use the arrow keys for fine moves.</p>
    </CollapsibleSection>
  );
}
