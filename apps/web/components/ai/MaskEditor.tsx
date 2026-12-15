"use client";

import { Brush, Eraser, FlipHorizontal2, Lasso, Loader2, MousePointerClick, RectangleHorizontal, ScanFace, Sparkles, Trash2, Wand2, type LucideIcon } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { Button } from "@/components/ui/button";
import {
  cloneMask,
  featherMask,
  fillPolygon,
  fillRect,
  growMask,
  invertMask,
  maskToOverlay,
  strokeBrush,
  type MaskBuffer,
  type Point,
} from "@/lib/ai/mask";
import { colorSelect, combineMasks, toLab, type PixelBuffer } from "@/lib/ai/magicWand";
import { readPixels } from "@/lib/ai/selection";
import { cn } from "@/lib/utils";

export type MaskTool = "brush" | "eraser" | "lasso" | "rect" | "wand" | "click";

const TOOLS: readonly { id: MaskTool; label: string; icon: LucideIcon }[] = [
  { id: "brush", label: "Brush", icon: Brush },
  { id: "eraser", label: "Eraser", icon: Eraser },
  { id: "lasso", label: "Lasso", icon: Lasso },
  { id: "rect", label: "Rectangle", icon: RectangleHorizontal },
  { id: "wand", label: "Color", icon: Wand2 },
  { id: "click", label: "Click", icon: MousePointerClick },
];

/** A click for the click-select model, in mask pixels; label 1 = add, 0 = remove. */
export type ClickPoint = [x: number, y: number, label: 0 | 1];

/** AI selection helpers the editor can offer; each resolves with a mask of the editor's mask size. */
export interface SmartSelect {
  subject?: (signal: AbortSignal) => Promise<MaskBuffer>;
  click?: (points: ClickPoint[], signal: AbortSignal) => Promise<MaskBuffer>;
  refine?: (mask: MaskBuffer, signal: AbortSignal) => Promise<MaskBuffer>;
}

const OVERLAY: readonly [number, number, number] = [236, 72, 153];
const MAX_UNDO = 30;

interface MaskEditorProps {
  imageSrc: string;
  mask: MaskBuffer;
  onChange: (mask: MaskBuffer) => void;
  /** Displayed size in CSS pixels; the mask has its own (working) resolution. */
  displayWidth: number;
  displayHeight: number;
  smart?: SmartSelect;
  initialTool?: MaskTool;
  /** Runs the subject selection once when the editor opens. */
  autoSubject?: boolean;
}

/**
 * Shared mask tools for every AI feature that needs a region: brush (size, hardness), eraser, lasso,
 * rectangle, invert, feather, grow/shrink and clear. Ctrl+Z undoes the last mask edit.
 */
export function MaskEditor({ imageSrc, mask, onChange, displayWidth, displayHeight, smart, initialTool = "brush", autoSubject = false }: MaskEditorProps) {
  const [tool, setTool] = useState<MaskTool>(initialTool);
  const [mode, setMode] = useState<"add" | "subtract">("add");
  const [tolerance, setTolerance] = useState(18);
  const [contiguous, setContiguous] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [smartError, setSmartError] = useState<string | null>(null);
  const [clicks, setClicks] = useState<ClickPoint[]>([]);
  const clickBase = useRef<MaskBuffer | null>(null);
  const pixels = useRef<{ px: PixelBuffer; lab: Float32Array } | null>(null);
  const abort = useRef<AbortController | null>(null);
  const [size, setSize] = useState(40);
  const [hardness, setHardness] = useState(0.7);
  const [feather, setFeather] = useState(4);
  const canvas = useRef<HTMLCanvasElement>(null);
  const work = useRef<MaskBuffer | null>(null);
  const last = useRef<Point | null>(null);
  const path = useRef<Point[]>([]);
  const start = useRef<Point | null>(null);
  const [preview, setPreview] = useState<{ points: Point[]; rect: { x: number; y: number; w: number; h: number } | null }>({ points: [], rect: null });
  /** Pointer position in display pixels, for the live brush-size cursor; null while off-canvas. */
  const [cursor, setCursor] = useState<Point | null>(null);
  const undoStack = useRef<MaskBuffer[]>([]);
  const scale = mask.width / displayWidth;

  const draw = (m: MaskBuffer) => {
    const ctx = canvas.current?.getContext("2d");
    if (!ctx) return;
    ctx.putImageData(new ImageData(maskToOverlay(m, OVERLAY, 0.55), m.width, m.height), 0, 0);
  };

  useEffect(() => draw(mask), [mask]);

  const pushUndo = (prev: MaskBuffer) => {
    undoStack.current.push(prev);
    if (undoStack.current.length > MAX_UNDO) undoStack.current.shift();
  };

  /** Any edit other than a click-select click ends the click session (next click starts a new object). */
  const commit = (next: MaskBuffer) => {
    pushUndo(mask);
    clickBase.current = null;
    setClicks([]);
    onChange(next);
  };

  useEffect(() => () => abort.current?.abort(), []);

  /** Runs an AI selection; only one at a time. */
  const runSmart = useCallback(async (label: string, fn: (signal: AbortSignal) => Promise<void>) => {
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    setBusy(label);
    setSmartError(null);
    try {
      await fn(controller.signal);
    } catch (e) {
      if (!controller.signal.aborted) setSmartError(e instanceof Error ? e.message : "Selection failed");
    } finally {
      if (abort.current === controller) setBusy(null);
    }
  }, []);

  const selectSubject = () => {
    const subject = smart?.subject;
    if (!subject) return;
    const before = mask;
    void runSmart("Finding the subject…", async (signal) => {
      const m = await subject(signal);
      pushUndo(before);
      clickBase.current = null;
      setClicks([]);
      onChange(combineMasks(before, m, mode === "add" ? "add" : "subtract"));
    });
  };

  const refineEdge = () => {
    const refine = smart?.refine;
    if (!refine) return;
    const before = mask;
    void runSmart("Refining the edge…", async (signal) => commit(await refine(before, signal)));
  };

  // Auto-select the subject once. If the effect is torn down before it finished (React's development
  // double-mount, or the service list refreshing), abort and allow the next run to start it again.
  const autoState = useRef<"idle" | "running" | "done">("idle");
  useEffect(() => {
    if (!autoSubject || !smart?.subject || autoState.current !== "idle") return;
    autoState.current = "running";
    const subject = smart.subject;
    const before = mask;
    void runSmart("Finding the subject…", async (signal) => {
      const m = await subject(signal);
      if (signal.aborted) return;
      autoState.current = "done";
      pushUndo(before);
      onChange(combineMasks(before, m, "add"));
    });
    return () => {
      if (autoState.current === "running") {
        abort.current?.abort();
        autoState.current = "idle";
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs when the editor opens (and again only if interrupted)
  }, [autoSubject, smart?.subject]);

  const wandAt = async (p: Point) => {
    if (!pixels.current || pixels.current.px.width !== mask.width) {
      const px = await readPixels(imageSrc, mask.width, mask.height);
      pixels.current = { px, lab: toLab(px) };
    }
    const sel = colorSelect(pixels.current.px, p.x, p.y, { tolerance, contiguous }, pixels.current.lab);
    commit(combineMasks(mask, sel, mode));
  };

  const clickAt = (p: Point) => {
    const click = smart?.click;
    if (!click) return;
    if (!clickBase.current) clickBase.current = mask;
    const base = clickBase.current;
    const next: ClickPoint[] = [...clicks, [p.x, p.y, mode === "add" ? 1 : 0]];
    setClicks(next);
    const before = mask;
    void runSmart("Selecting…", async (signal) => {
      const m = await click(next, signal);
      pushUndo(before);
      onChange(combineMasks(base, m, "add"));
    });
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && !e.shiftKey) {
        const prev = undoStack.current.pop();
        if (prev) {
          e.preventDefault();
          e.stopPropagation();
          onChange(prev);
        }
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onChange]);

  const toMask = (e: ReactPointerEvent): Point => {
    const rect = e.currentTarget.getBoundingClientRect();
    return { x: ((e.clientX - rect.left) / rect.width) * mask.width, y: ((e.clientY - rect.top) / rect.height) * mask.height };
  };

  const onDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    if (busy) return;
    const p = toMask(e);
    if (tool === "wand") {
      void wandAt(p);
      return;
    }
    if (tool === "click") {
      clickAt(p);
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    if (tool === "brush" || tool === "eraser") {
      work.current = cloneMask(mask);
      strokeBrush(work.current, p, p, (size / 2) * scale, hardness, tool === "brush" ? "paint" : "erase");
      last.current = p;
      draw(work.current);
    } else if (tool === "lasso") {
      path.current = [p];
      setPreview({ points: [p], rect: null });
    } else {
      start.current = p;
      setPreview({ points: [], rect: { x: p.x, y: p.y, w: 0, h: 0 } });
    }
  };

  const onMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    setCursor({ x: e.clientX - rect.left, y: e.clientY - rect.top });
    const p = toMask(e);
    if (work.current && last.current) {
      strokeBrush(work.current, last.current, p, (size / 2) * scale, hardness, tool === "brush" ? "paint" : "erase");
      last.current = p;
      draw(work.current);
    } else if (tool === "lasso" && path.current.length) {
      path.current.push(p);
      setPreview({ points: [...path.current], rect: null });
    } else if (tool === "rect" && start.current) {
      const s = start.current;
      setPreview({ points: [], rect: { x: Math.min(s.x, p.x), y: Math.min(s.y, p.y), w: Math.abs(p.x - s.x), h: Math.abs(p.y - s.y) } });
    }
  };

  const onUp = () => {
    if (work.current) {
      commit(work.current);
      work.current = null;
      last.current = null;
    } else if (tool === "lasso" && path.current.length >= 3) {
      const next = cloneMask(mask);
      fillPolygon(next, path.current, "paint");
      commit(next);
    } else if (tool === "rect" && preview.rect && preview.rect.w > 1 && preview.rect.h > 1) {
      const next = cloneMask(mask);
      fillRect(next, preview.rect.x, preview.rect.y, preview.rect.w, preview.rect.h, "paint");
      commit(next);
    }
    path.current = [];
    start.current = null;
    setPreview({ points: [], rect: null });
  };

  const k = 1 / scale;
  return (
    <div className="space-y-3">
      <div className="relative touch-none select-none overflow-hidden rounded-md" style={{ width: displayWidth, height: displayHeight }}>
        {/* eslint-disable-next-line @next/next/no-img-element -- local blob: URL of the original asset */}
        <img src={imageSrc} alt="" draggable={false} className="pointer-events-none absolute inset-0 size-full" />
        <canvas
          ref={canvas}
          width={mask.width}
          height={mask.height}
          aria-label="Mask: paint the area for the AI tool"
          data-testid="mask-canvas"
          className={cn("absolute inset-0 size-full", tool === "brush" || tool === "eraser" ? "cursor-none" : "cursor-cell")}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
          onPointerLeave={() => setCursor(null)}
        />
        <svg className="pointer-events-none absolute inset-0 size-full" viewBox={`0 0 ${displayWidth} ${displayHeight}`}>
          {preview.points.length > 1 && (
            <polyline
              points={preview.points.map((p) => `${p.x * k},${p.y * k}`).join(" ")}
              fill="rgba(236,72,153,0.2)"
              stroke="white"
              strokeDasharray="4 3"
            />
          )}
          {clicks.map(([x, y, label], i) => (
            <circle key={i} cx={x * k} cy={y * k} r={6} fill={label ? "#22c55e" : "#ef4444"} stroke="white" strokeWidth={2} />
          ))}
          {preview.rect && (
            <rect
              x={preview.rect.x * k}
              y={preview.rect.y * k}
              width={preview.rect.w * k}
              height={preview.rect.h * k}
              fill="rgba(236,72,153,0.2)"
              stroke="white"
              strokeDasharray="4 3"
            />
          )}
          {cursor && (tool === "brush" || tool === "eraser") && (
            <g data-testid="brush-cursor" stroke="white" fill="none">
              {/* Full brush size, in the same ring style as the retouch brushes. */}
              <circle cx={cursor.x} cy={cursor.y} r={size / 2} strokeWidth={1} style={{ filter: "drop-shadow(0 0 1px rgba(0,0,0,0.6))" }} />
              {/* Hard core, where hardness < 1: shows how soft the brush's edge will be. */}
              {hardness < 0.98 && <circle cx={cursor.x} cy={cursor.y} r={(size / 2) * hardness} strokeOpacity={0.6} strokeWidth={1} strokeDasharray="2 2" />}
            </g>
          )}
        </svg>
        {busy && (
          <div role="status" className="absolute inset-x-0 top-2 mx-auto flex w-fit items-center gap-2 rounded-full bg-black/70 px-3 py-1 text-xs">
            <Loader2 className="size-3.5 animate-spin" aria-hidden /> {busy}
          </div>
        )}
      </div>
      {smartError && (
        <p role="alert" className="rounded-md bg-red-500/15 px-3 py-1.5 text-xs text-red-200">
          {smartError}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-1" role="toolbar" aria-label="Mask tools">
        {smart?.subject && (
          <Button size="sm" variant="secondary" onClick={selectSubject} disabled={!!busy} title="Select the main subject">
            <ScanFace /> <span className="hidden sm:inline">Subject</span>
          </Button>
        )}
        {TOOLS.filter((t) => t.id !== "click" || smart?.click).map(({ id, label, icon: Icon }) => (
          <Button key={id} size="sm" variant={tool === id ? "default" : "secondary"} aria-pressed={tool === id} onClick={() => setTool(id)} title={label}>
            <Icon /> <span className="hidden sm:inline">{label}</span>
          </Button>
        ))}
        <span className="mx-1 h-6 w-px bg-white/20" aria-hidden />
        <Button size="sm" variant="secondary" onClick={() => commit(invertMask(mask))} title="Invert selection">
          <FlipHorizontal2 /> <span className="hidden sm:inline">Invert</span>
        </Button>
        <Button size="sm" variant="secondary" onClick={() => commit(growMask(mask, Math.max(1, Math.round(4 * scale))))} title="Grow selection">
          Grow
        </Button>
        <Button size="sm" variant="secondary" onClick={() => commit(growMask(mask, -Math.max(1, Math.round(4 * scale))))} title="Shrink selection">
          Shrink
        </Button>
        <Button size="sm" variant="secondary" onClick={() => commit(featherMask(mask, feather * scale))} title="Soften the edge">
          Feather
        </Button>
        {smart?.refine && (
          <Button size="sm" variant="secondary" onClick={refineEdge} disabled={!!busy} title="Snap the selection edge to the image">
            <Sparkles /> <span className="hidden sm:inline">Refine edge</span>
          </Button>
        )}
        <Button size="sm" variant="secondary" onClick={() => commit({ ...mask, data: new Uint8ClampedArray(mask.data.length) })} title="Clear mask">
          <Trash2 /> <span className="hidden sm:inline">Clear</span>
        </Button>
      </div>

      {(tool === "wand" || tool === "click" || smart?.subject) && (
        <div className="flex flex-wrap items-center gap-3 text-xs text-white/80">
          <div role="radiogroup" aria-label="Selection mode" className="flex gap-1">
            {(["add", "subtract"] as const).map((m) => (
              <Button key={m} size="sm" role="radio" aria-checked={mode === m} variant={mode === m ? "default" : "secondary"} onClick={() => setMode(m)}>
                {m === "add" ? "Add" : "Remove"}
              </Button>
            ))}
          </div>
          {tool === "wand" && (
            <>
              <label className="flex items-center gap-2">
                <span>Tolerance</span>
                <input type="range" min={1} max={80} value={tolerance} onChange={(e) => setTolerance(Number(e.target.value))} className="w-28 accent-pink-500" />
              </label>
              <label className="flex items-center gap-1.5">
                <input type="checkbox" checked={contiguous} onChange={(e) => setContiguous(e.target.checked)} className="accent-pink-500" />
                Connected only
              </label>
            </>
          )}
          {tool === "click" && (
            <span className="text-white/60">
              Click the object. {clicks.length > 0 ? "More clicks refine it; Remove mode excludes parts." : ""}
            </span>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 gap-2 text-xs text-white/80 sm:grid-cols-3">
        <label className="flex items-center gap-2">
          <span className="w-14 shrink-0">Size</span>
          <input type="range" min={4} max={200} value={size} onChange={(e) => setSize(Number(e.target.value))} className="w-full accent-pink-500" />
        </label>
        <label className="flex items-center gap-2">
          <span className="w-14 shrink-0">Hardness</span>
          <input type="range" min={0} max={100} value={Math.round(hardness * 100)} onChange={(e) => setHardness(Number(e.target.value) / 100)} className="w-full accent-pink-500" />
        </label>
        <label className="flex items-center gap-2">
          <span className="w-14 shrink-0">Feather</span>
          <input type="range" min={1} max={40} value={feather} onChange={(e) => setFeather(Number(e.target.value))} className="w-full accent-pink-500" />
        </label>
      </div>
    </div>
  );
}
