"use client";

import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import { Button } from "@/components/ui/button";
import { cropImageLayer, dragCrop, fitAspect, fullCrop, type CropHandle } from "@/lib/schema/crop";
import type { ImageLayer, Rect } from "@/lib/schema/project";
import { cn } from "@/lib/utils";
import { useEditorStore } from "@/store/editorStore";

const ASPECTS: readonly { label: string; value: number | null }[] = [
  { label: "Free", value: null },
  { label: "1:1", value: 1 },
  { label: "4:5", value: 4 / 5 },
  { label: "16:9", value: 16 / 9 },
  { label: "9:16", value: 9 / 16 },
  { label: "3:2", value: 3 / 2 },
];

const HANDLES: readonly { handle: CropHandle; className: string }[] = [
  { handle: "nw", className: "-left-1.5 -top-1.5 cursor-nwse-resize" },
  { handle: "ne", className: "-right-1.5 -top-1.5 cursor-nesw-resize" },
  { handle: "sw", className: "-bottom-1.5 -left-1.5 cursor-nesw-resize" },
  { handle: "se", className: "-bottom-1.5 -right-1.5 cursor-nwse-resize" },
  { handle: "n", className: "-top-1.5 left-1/2 -translate-x-1/2 cursor-ns-resize" },
  { handle: "s", className: "-bottom-1.5 left-1/2 -translate-x-1/2 cursor-ns-resize" },
  { handle: "w", className: "-left-1.5 top-1/2 -translate-y-1/2 cursor-ew-resize" },
  { handle: "e", className: "-right-1.5 top-1/2 -translate-y-1/2 cursor-ew-resize" },
];

interface CropDialogProps {
  layer: ImageLayer;
  onClose: () => void;
}

/** Non-destructive crop: edits `props.crop` only; the original image is never changed. */
export function CropDialog({ layer, onClose }: CropDialogProps) {
  const { naturalWidth: nw, naturalHeight: nh, src } = layer.props;
  const [crop, setCrop] = useState<Rect>(layer.props.crop ?? fullCrop(layer));
  const [aspect, setAspect] = useState<number | null>(null);
  const drag = useRef<{ handle: CropHandle; x: number; y: number; start: Rect } | null>(null);
  const [scale, setScale] = useState(1);

  useEffect(() => {
    const fit = () => setScale(Math.min((window.innerWidth * 0.86) / nw, (window.innerHeight * 0.62) / nh));
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [nw, nh]);

  const apply = () => {
    useEditorStore.getState().updateLayers([layer.id], (l) => (l.type === "image" ? cropImageLayer(l, crop) : l), "Crop");
    onClose();
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const startDrag = (handle: CropHandle) => (e: ReactPointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    (e.target as Element).setPointerCapture?.(e.pointerId);
    drag.current = { handle, x: e.clientX, y: e.clientY, start: crop };
  };
  const onMove = (e: ReactPointerEvent) => {
    const d = drag.current;
    if (!d) return;
    setCrop(dragCrop(d.start, d.handle, (e.clientX - d.x) / scale, (e.clientY - d.y) / scale, aspect, nw, nh));
  };
  const endDrag = () => {
    drag.current = null;
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Crop image"
      className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-4 bg-black/80 p-4"
      onPointerMove={onMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
    >
      <div className="relative touch-none select-none overflow-hidden" style={{ width: nw * scale, height: nh * scale }}>
        {/* eslint-disable-next-line @next/next/no-img-element -- local blob: URL of the original asset */}
        <img src={src} alt="" draggable={false} className="pointer-events-none size-full" />
        <div
          data-testid="crop-box"
          onPointerDown={startDrag("move")}
          className="absolute cursor-move border-2 border-white shadow-[0_0_0_9999px_rgba(0,0,0,0.55)]"
          style={{ left: crop.x * scale, top: crop.y * scale, width: crop.width * scale, height: crop.height * scale }}
        >
          <div className="pointer-events-none absolute inset-0 grid grid-cols-3 grid-rows-3">
            {Array.from({ length: 9 }, (_, i) => (
              <span key={i} className="border border-white/30" />
            ))}
          </div>
          {HANDLES.map(({ handle, className }) => (
            <span
              key={handle}
              data-handle={handle}
              onPointerDown={startDrag(handle)}
              className={cn("absolute size-3 rounded-sm border border-slate-900 bg-white", className)}
            />
          ))}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-center gap-1" role="group" aria-label="Aspect ratio">
        {ASPECTS.map(({ label, value }) => (
          <Button
            key={label}
            size="sm"
            variant={aspect === value ? "default" : "secondary"}
            onClick={() => {
              setAspect(value);
              if (value) setCrop((c) => fitAspect(c, value, nw, nh));
            }}
          >
            {label}
          </Button>
        ))}
      </div>
      <p className="text-xs text-white/70">
        {Math.round(crop.width)} × {Math.round(crop.height)} px · the original image is kept unchanged
      </p>
      <div className="flex gap-2">
        <Button variant="secondary" onClick={() => setCrop(fullCrop(layer))}>
          Reset
        </Button>
        <Button variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button onClick={apply}>Apply crop</Button>
      </div>
    </div>,
    document.body,
  );
}
