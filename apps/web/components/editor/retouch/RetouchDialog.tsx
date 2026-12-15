"use client";

import { Check, Crosshair, Minus, Plus, Redo2, Scan, Undo2, X } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import { Button } from "@/components/ui/button";
import { addResultLayer } from "@/lib/ai/layerImage";
import { loadImage } from "@/lib/assets/loadImage";
import {
  HealStroke,
  PaintStroke,
  applyTilePatches,
  boxBlur,
  capturePatches,
  type PaintOp,
  type PixelImage,
  type Rect,
  type TilePatch,
} from "@/lib/retouch/brush";
import type { ImageLayer } from "@/lib/schema/project";
import { cn } from "@/lib/utils";
import type { RetouchToolId } from "@/store/workspaceStore";
import { RETOUCH_TOOLS, retouchTool } from "./retouchTools";

interface Props {
  tool: RetouchToolId;
  layer: ImageLayer;
  onClose: () => void;
}

interface Point {
  x: number;
  y: number;
}

const MIN_ZOOM = 0.05;
const MAX_ZOOM = 4;

function Slider({ label, value, min, max, step, onChange, format }: { label: string; value: number; min: number; max: number; step: number; onChange: (v: number) => void; format: (v: number) => string }) {
  return (
    <label className="flex min-w-[9rem] flex-1 flex-col gap-1 text-xs text-white/70">
      <span className="flex justify-between">
        {label} <span className="tabular-nums text-white">{format(value)}</span>
      </span>
      <input type="range" aria-label={label} min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} className="accent-violet-400" />
    </label>
  );
}

/**
 * Brush retouching (clone, heal, dodge, burn, saturation, sharpen) on the full-resolution picture.
 * The result is added as a new layer above the original, which is never changed.
 */
export function RetouchDialog({ tool: initialTool, layer, onClose }: Props) {
  const [toolId, setToolId] = useState<RetouchToolId>(initialTool);
  const tool = retouchTool(toolId);
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const imgRef = useRef<PixelImage | null>(null);
  const imageDataRef = useRef<ImageData | null>(null);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [radius, setRadius] = useState(20);
  const [hardness, setHardness] = useState(tool.defaultHardness);
  const [strength, setStrength] = useState(tool.defaultStrength);
  const [less, setLess] = useState(false);
  const [source, setSource] = useState<Point | null>(null);
  const [pickingSource, setPickingSource] = useState(false);
  const [cursor, setCursor] = useState<Point | null>(null);
  const [undo, setUndo] = useState<TilePatch[][]>([]);
  const [redo, setRedo] = useState<TilePatch[][]>([]);
  const [busy, setBusy] = useState(false);
  const stroke = useRef<{ s: PaintStroke | HealStroke; last: Point; offset: Point | null } | null>(null);
  const blurred = useRef<{ data: Uint8ClampedArray; version: number } | null>(null);
  const version = useRef(0);

  // Tool defaults when switching tools.
  useEffect(() => {
    setHardness(tool.defaultHardness);
    setStrength(tool.defaultStrength);
    setPickingSource(false);
  }, [tool]);

  const fit = useCallback(() => {
    const stage = stageRef.current;
    if (!stage || !size) return;
    const z = Math.min((stage.clientWidth - 32) / size.width, (stage.clientHeight - 32) / size.height, 1);
    setZoom(Math.max(MIN_ZOOM, z));
  }, [size]);

  // Load the original picture at full resolution.
  useEffect(() => {
    let cancelled = false;
    loadImage(layer.props.src)
      .then((img) => {
        if (cancelled) return;
        const canvas = canvasRef.current;
        const ctx = canvas?.getContext("2d", { willReadFrequently: true });
        if (!canvas || !ctx) return;
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        ctx.drawImage(img, 0, 0);
        const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
        imageDataRef.current = data;
        imgRef.current = { width: data.width, height: data.height, data: data.data };
        if (overlayRef.current) {
          overlayRef.current.width = data.width;
          overlayRef.current.height = data.height;
        }
        setRadius(Math.max(6, Math.round(Math.max(data.width, data.height) / 60)));
        setSize({ width: data.width, height: data.height });
      })
      .catch(() => !cancelled && setError("This image could not be opened for retouching."));
    return () => {
      cancelled = true;
    };
  }, [layer.props.src]);

  useLayoutEffect(() => {
    fit();
  }, [fit]);

  const flush = (r: Rect | null) => {
    const ctx = canvasRef.current?.getContext("2d");
    const data = imageDataRef.current;
    if (!ctx || !data || !r) return;
    ctx.putImageData(data, 0, 0, r.x, r.y, r.width, r.height);
  };

  const toImage = (e: ReactPointerEvent | PointerEvent): Point | null => {
    const canvas = canvasRef.current;
    if (!canvas || !size) return null;
    const rect = canvas.getBoundingClientRect();
    return { x: ((e.clientX - rect.left) / rect.width) * size.width, y: ((e.clientY - rect.top) / rect.height) * size.height };
  };

  const brush = { radius, hardness, strength };

  const startStroke = (p: Point) => {
    const img = imgRef.current;
    if (!img) return;
    if (toolId === "heal") {
      stroke.current = { s: new HealStroke(img, brush), last: p, offset: null };
    } else {
      let op: PaintOp;
      if (toolId === "clone") {
        if (!source) return;
        // Aligned clone: the source keeps its distance from the brush for the whole stroke.
        op = { kind: "clone", dx: source.x - p.x, dy: source.y - p.y };
      } else if (toolId === "sharpen") {
        if (!blurred.current || blurred.current.version !== version.current) blurred.current = { data: boxBlur(img, 1, 2), version: version.current };
        op = { kind: "sharpen", blurred: blurred.current.data };
      } else if (toolId === "sponge") {
        op = { kind: less ? "desaturate" : "saturate" };
      } else {
        op = { kind: toolId };
      }
      stroke.current = { s: new PaintStroke(img, op, brush), last: p, offset: op.kind === "clone" ? { x: op.dx, y: op.dy } : null };
    }
    paintTo(p, true);
  };

  const drawHealMark = (from: Point, to: Point) => {
    const ctx = overlayRef.current?.getContext("2d");
    if (!ctx) return;
    ctx.strokeStyle = "rgba(244, 63, 94, 0.55)";
    ctx.lineCap = "round";
    ctx.lineWidth = radius * 2;
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    ctx.lineTo(to.x, to.y);
    ctx.stroke();
  };

  const paintTo = (p: Point, first = false) => {
    const current = stroke.current;
    if (!current) return;
    const r = first ? current.s.dab(p.x, p.y) : current.s.line(current.last.x, current.last.y, p.x, p.y);
    if (current.s instanceof HealStroke) drawHealMark(first ? p : current.last, p);
    else flush(r);
    current.last = p;
  };

  const endStroke = () => {
    const current = stroke.current;
    stroke.current = null;
    if (!current) return;
    if (current.s instanceof HealStroke) {
      flush(current.s.finish());
      const ctx = overlayRef.current?.getContext("2d");
      if (ctx && size) ctx.clearRect(0, 0, size.width, size.height);
    }
    const patches = current.s.patches();
    if (patches.length === 0) return;
    version.current += 1;
    setUndo((u) => [...u, patches]);
    setRedo([]);
  };

  const step = (from: TilePatch[][], to: TilePatch[][], setFrom: (v: TilePatch[][]) => void, setTo: (v: TilePatch[][]) => void) => {
    const img = imgRef.current;
    const last = from[from.length - 1];
    if (!img || !last) return;
    const now = capturePatches(img, last);
    flush(applyTilePatches(img, last));
    version.current += 1;
    setFrom(from.slice(0, -1));
    setTo([...to, now]);
  };
  const doUndo = () => step(undo, redo, setUndo, setRedo);
  const doRedo = () => step(redo, undo, setRedo, setUndo);

  const close = useCallback(() => {
    if (busy) return;
    if (undo.length > 0 && !window.confirm("Discard your retouch edits?")) return;
    onClose();
  }, [busy, undo.length, onClose]);

  const apply = () => {
    const canvas = canvasRef.current;
    if (!canvas || undo.length === 0) return;
    setBusy(true);
    canvas.toBlob((blob) => {
      if (!blob) {
        setBusy(false);
        setError("The result could not be saved.");
        return;
      }
      addResultLayer(layer, blob, "retouched")
        .then(() => onClose())
        .catch(() => {
          setBusy(false);
          setError("The result could not be added as a layer.");
        });
    }, "image/png");
  };

  // Keys: Esc, Ctrl+Z / Ctrl+Shift+Z, [ and ] for the brush size.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (e.key === "Escape") close();
      else if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) doRedo();
        else doUndo();
      } else if (e.key === "[") setRadius((r) => Math.max(1, Math.round(r / 1.2)));
      else if (e.key === "]") setRadius((r) => Math.min(1000, Math.round(r * 1.2) + 1));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const maxRadius = size ? Math.max(20, Math.round(Math.max(size.width, size.height) / 6)) : 200;
  const needsSource = toolId === "clone" && !source;
  const shownSource = stroke.current?.offset && cursor ? { x: cursor.x + stroke.current.offset.x, y: cursor.y + stroke.current.offset.y } : source;

  return createPortal(
    <div role="dialog" aria-modal="true" aria-label={`Retouch: ${tool.label}`} className="fixed inset-0 z-50 flex flex-col bg-zinc-950 text-white">
      <div className="flex flex-wrap items-center gap-2 border-b border-white/10 px-3 py-2">
        <h2 className="mr-2 text-sm font-semibold">Retouch</h2>
        <div role="radiogroup" aria-label="Retouch tool" className="flex flex-wrap gap-1">
          {RETOUCH_TOOLS.map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                role="radio"
                aria-checked={t.id === toolId}
                onClick={() => setToolId(t.id)}
                title={t.description}
                className={cn(
                  "flex h-8 items-center gap-1.5 rounded-md px-2.5 text-xs transition-colors",
                  t.id === toolId ? "bg-violet-500 text-white" : "text-white/75 hover:bg-white/10 hover:text-white",
                )}
              >
                <Icon className="size-3.5" aria-hidden /> {t.label}
              </button>
            );
          })}
        </div>
        <div className="flex-1" />
        <Button variant="ghost" size="icon" className="size-8 text-white hover:bg-white/10 hover:text-white" onClick={doUndo} disabled={undo.length === 0} aria-label="Undo stroke" title="Undo (Ctrl+Z)">
          <Undo2 />
        </Button>
        <Button variant="ghost" size="icon" className="size-8 text-white hover:bg-white/10 hover:text-white" onClick={doRedo} disabled={redo.length === 0} aria-label="Redo stroke" title="Redo (Ctrl+Shift+Z)">
          <Redo2 />
        </Button>
        <Button variant="ghost" size="icon" className="size-8 text-white hover:bg-white/10 hover:text-white" onClick={close} aria-label="Close" disabled={busy}>
          <X />
        </Button>
      </div>

      <div
        ref={stageRef}
        className="relative min-h-0 flex-1 overflow-auto bg-[repeating-conic-gradient(#ffffff0d_0%_25%,transparent_0%_50%)] bg-[length:20px_20px]"
        onWheel={(e) => {
          if (!e.ctrlKey && !e.metaKey) return;
          e.preventDefault();
          setZoom((z) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z * (e.deltaY < 0 ? 1.15 : 1 / 1.15))));
        }}
      >
        <div className="flex min-h-full min-w-full items-center justify-center p-4" style={{ width: size ? size.width * zoom + 32 : undefined }}>
          <div className="relative shrink-0 shadow-2xl" style={size ? { width: size.width * zoom, height: size.height * zoom } : undefined}>
            <canvas
              ref={canvasRef}
              data-testid="retouch-canvas"
              className={cn("block size-full touch-none", toolId === "clone" && (needsSource || pickingSource) ? "cursor-crosshair" : "cursor-none")}
              onPointerDown={(e) => {
                if (e.button !== 0 || busy) return;
                const p = toImage(e);
                if (!p) return;
                if (toolId === "clone" && (e.altKey || pickingSource || needsSource)) {
                  setSource(p);
                  setPickingSource(false);
                  return;
                }
                e.currentTarget.setPointerCapture(e.pointerId);
                startStroke(p);
              }}
              onPointerMove={(e) => {
                const p = toImage(e);
                setCursor(p);
                if (p && stroke.current) paintTo(p);
              }}
              onPointerUp={endStroke}
              onPointerCancel={endStroke}
              onPointerLeave={() => !stroke.current && setCursor(null)}
            />
            <canvas ref={overlayRef} className="pointer-events-none absolute inset-0 size-full" aria-hidden />
            {cursor && !(toolId === "clone" && (needsSource || pickingSource)) && (
              <div
                className="pointer-events-none absolute rounded-full border border-white shadow-[0_0_0_1px_rgba(0,0,0,0.6)]"
                style={{ left: cursor.x * zoom - radius * zoom, top: cursor.y * zoom - radius * zoom, width: radius * 2 * zoom, height: radius * 2 * zoom }}
                aria-hidden
              />
            )}
            {toolId === "clone" && shownSource && (
              <Crosshair
                className="pointer-events-none absolute size-6 -translate-x-1/2 -translate-y-1/2 text-white drop-shadow-[0_0_2px_rgba(0,0,0,0.9)]"
                style={{ left: shownSource.x * zoom, top: shownSource.y * zoom }}
                aria-hidden
              />
            )}
          </div>
        </div>
        {!size && !error && <p className="absolute inset-0 grid place-items-center text-sm text-white/70">Opening the full-size image…</p>}
        {error && (
          <p role="alert" className="absolute inset-x-0 top-4 mx-auto w-fit rounded-md bg-red-600 px-3 py-2 text-sm">
            {error}
          </p>
        )}
      </div>

      <div className="border-t border-white/10 px-3 py-2.5">
        <p className="mb-2 text-xs text-white/70" aria-live="polite">
          {toolId === "clone" && needsSource ? "Click where to copy from first (Alt+click to change it later)." : tool.hint} Keys: [ and ] change the brush size.
        </p>
        <div className="flex flex-wrap items-end gap-x-5 gap-y-3">
          <Slider label="Brush size" value={Math.min(radius, maxRadius)} min={1} max={maxRadius} step={1} onChange={setRadius} format={(v) => `${v * 2} px`} />
          <Slider label="Hardness" value={hardness} min={0} max={1} step={0.05} onChange={setHardness} format={(v) => `${Math.round(v * 100)}%`} />
          {toolId !== "heal" && <Slider label="Strength" value={strength} min={0.05} max={1} step={0.05} onChange={setStrength} format={(v) => `${Math.round(v * 100)}%`} />}
          {toolId === "sponge" && (
            <div role="radiogroup" aria-label="Saturation" className="flex rounded-md bg-white/10 p-0.5 text-xs">
              {(["More", "Less"] as const).map((m) => (
                <button key={m} type="button" role="radio" aria-checked={(m === "Less") === less} onClick={() => setLess(m === "Less")} className={cn("rounded px-3 py-1.5", (m === "Less") === less && "bg-white text-zinc-900")}>
                  {m}
                </button>
              ))}
            </div>
          )}
          {toolId === "clone" && (
            <Button size="sm" variant="secondary" className="h-8" aria-pressed={pickingSource} onClick={() => setPickingSource((v) => !v)}>
              <Crosshair /> {source ? "Change source" : "Pick source"}
            </Button>
          )}
          <div className="flex items-center gap-1" role="group" aria-label="Zoom">
            <Button variant="ghost" size="icon" className="size-8 text-white hover:bg-white/10 hover:text-white" onClick={() => setZoom((z) => Math.max(MIN_ZOOM, z / 1.25))} aria-label="Zoom out">
              <Minus />
            </Button>
            <span className="w-12 text-center text-xs tabular-nums">{Math.round(zoom * 100)}%</span>
            <Button variant="ghost" size="icon" className="size-8 text-white hover:bg-white/10 hover:text-white" onClick={() => setZoom((z) => Math.min(MAX_ZOOM, z * 1.25))} aria-label="Zoom in">
              <Plus />
            </Button>
            <Button variant="ghost" size="icon" className="size-8 text-white hover:bg-white/10 hover:text-white" onClick={fit} aria-label="Fit to screen" title="Fit">
              <Scan />
            </Button>
          </div>
          <div className="ml-auto flex gap-2">
            <Button variant="ghost" className="text-white hover:bg-white/10 hover:text-white" onClick={close} disabled={busy}>
              Cancel
            </Button>
            <Button onClick={apply} disabled={busy || undo.length === 0} className="bg-violet-500 text-white hover:bg-violet-400">
              <Check /> {busy ? "Adding…" : "Add as new layer"}
            </Button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
