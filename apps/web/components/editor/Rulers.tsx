"use client";

import { useEffect, useRef } from "react";
import { rulerStep } from "@/lib/engine/snapping";
import { useEditorStore } from "@/store/editorStore";

export const RULER_SIZE = 20;

function drawRuler(canvas: HTMLCanvasElement, horizontal: boolean, zoom: number, offset: number, length: number): void {
  const dpr = window.devicePixelRatio || 1;
  const w = horizontal ? length : RULER_SIZE;
  const h = horizontal ? RULER_SIZE : length;
  canvas.width = Math.max(1, Math.round(w * dpr));
  canvas.height = Math.max(1, Math.round(h * dpr));
  canvas.style.width = `${w}px`;
  canvas.style.height = `${h}px`;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  const color = getComputedStyle(canvas).color;
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 1;
  ctx.font = "9px ui-sans-serif, system-ui, sans-serif";

  const step = rulerStep(zoom);
  const minor = step / 5;
  // Screen position s ↔ page coordinate p:  s = p * zoom + offset.
  const startPage = Math.floor(-offset / zoom / minor) * minor;
  const endPage = (length - offset) / zoom;
  ctx.beginPath();
  for (let p = startPage; p <= endPage; p += minor) {
    const s = Math.round(p * zoom + offset) + 0.5;
    const major = Math.abs(p / step - Math.round(p / step)) < 1e-6;
    const tick = major ? RULER_SIZE : RULER_SIZE * 0.3;
    if (horizontal) {
      ctx.moveTo(s, RULER_SIZE);
      ctx.lineTo(s, RULER_SIZE - tick);
    } else {
      ctx.moveTo(RULER_SIZE, s);
      ctx.lineTo(RULER_SIZE - tick, s);
    }
    if (major) {
      const label = String(Math.round(p));
      if (horizontal) ctx.fillText(label, s + 3, 9);
      else {
        ctx.save();
        ctx.translate(9, s - 3);
        ctx.rotate(-Math.PI / 2);
        ctx.fillText(label, 0, 0);
        ctx.restore();
      }
    }
  }
  ctx.stroke();
}

/** Top and left rulers in page units; they follow zoom and pan. */
export function Rulers() {
  const top = useRef<HTMLCanvasElement>(null);
  const left = useRef<HTMLCanvasElement>(null);
  const zoom = useEditorStore((s) => s.zoom);
  const pan = useEditorStore((s) => s.pan);
  const viewport = useEditorStore((s) => s.viewport);

  useEffect(() => {
    if (top.current) drawRuler(top.current, true, zoom, pan.x - RULER_SIZE, viewport.width - RULER_SIZE);
    if (left.current) drawRuler(left.current, false, zoom, pan.y - RULER_SIZE, viewport.height - RULER_SIZE);
  }, [zoom, pan, viewport]);

  return (
    <div className="pointer-events-none absolute inset-0 z-10 text-muted-foreground" aria-hidden data-testid="rulers">
      <div className="absolute left-0 top-0 border-b border-r bg-background" style={{ width: RULER_SIZE, height: RULER_SIZE }} />
      <canvas ref={top} className="absolute top-0 border-b bg-background/95" style={{ left: RULER_SIZE }} />
      <canvas ref={left} className="absolute left-0 border-r bg-background/95" style={{ top: RULER_SIZE }} />
    </div>
  );
}
