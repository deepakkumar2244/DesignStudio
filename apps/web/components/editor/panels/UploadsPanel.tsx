"use client";

import { FileCode2, Upload } from "lucide-react";
import { useRef, useState, type DragEvent } from "react";
import { Button } from "@/components/ui/button";
import { ACCEPTED_IMAGE_TYPES } from "@/lib/assets/imageUpload";
import { createImageLayer } from "@/lib/schema/factories";
import { cn } from "@/lib/utils";
import { selectActivePage, useEditorStore } from "@/store/editorStore";
import { useUploadsStore } from "@/store/uploadsStore";
import { addFilesToPage } from "../addFiles";
import { PanelSection } from "../PanelSection";

type Message = { kind: "info" | "error"; text: string };

export function UploadsPanel() {
  const ready = useEditorStore((s) => s.engine !== null && s.project !== null);
  const uploads = useUploadsStore((s) => s.items);
  const imageInput = useRef<HTMLInputElement>(null);
  const svgInput = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [message, setMessage] = useState<Message | null>(null);

  const add = async (files: File[]) => {
    if (files.length === 0) return;
    setBusy(true);
    setMessage(null);
    const { added, messages } = await addFilesToPage(files);
    setBusy(false);
    if (messages.length > 0) setMessage({ kind: added === 0 ? "error" : "info", text: messages.join(" ") });
    else setMessage({ kind: "info", text: added === 1 ? "Added to the page." : `${added} files added to the page.` });
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    void add(Array.from(e.dataTransfer.files));
  };

  const reAdd = (index: number) => {
    const state = useEditorStore.getState();
    const page = selectActivePage(state);
    const source = uploads[index];
    if (page && source) state.addLayer(createImageLayer(source, page));
  };

  return (
    <>
      <PanelSection title="Images">
        <input
          ref={imageInput}
          type="file"
          multiple
          accept={ACCEPTED_IMAGE_TYPES.join(",")}
          className="hidden"
          data-testid="image-input"
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            e.target.value = "";
            void add(files);
          }}
        />
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
          className={cn(
            "flex flex-col items-center gap-3 rounded-lg border-2 border-dashed px-4 py-6 text-center transition-colors",
            dragging && "border-primary bg-primary/5",
          )}
        >
          <Upload className="size-8 text-muted-foreground" aria-hidden />
          <p className="text-sm text-muted-foreground">Drag images here, or onto the canvas</p>
          <Button size="sm" disabled={!ready || busy} onClick={() => imageInput.current?.click()}>
            {busy ? "Adding…" : "Upload images"}
          </Button>
          <p className="text-[11px] text-muted-foreground">PNG, JPG, WebP, GIF, AVIF, BMP · up to 25 MB</p>
        </div>
        {message && (
          <p
            role={message.kind === "error" ? "alert" : "status"}
            className={
              message.kind === "error"
                ? "rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive"
                : "rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground"
            }
          >
            {message.text}
          </p>
        )}
        {uploads.length > 0 && (
          <div className="grid grid-cols-3 gap-2" aria-label="Your uploads">
            {uploads.map((item, i) => (
              <button
                key={item.assetId}
                type="button"
                title={`Add ${item.name ?? "image"} again`}
                onClick={() => reAdd(i)}
                className="aspect-square overflow-hidden rounded-md border bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {/* eslint-disable-next-line @next/next/no-img-element -- local blob: URLs cannot use next/image */}
                <img src={item.src} alt={item.name ?? "Uploaded image"} className="size-full object-cover" />
              </button>
            ))}
          </div>
        )}
      </PanelSection>
      <PanelSection title="SVG">
        <input
          ref={svgInput}
          type="file"
          accept=".svg,image/svg+xml"
          className="hidden"
          data-testid="svg-input"
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            e.target.value = "";
            void add(files);
          }}
        />
        <Button variant="secondary" className="w-full gap-2" disabled={!ready || busy} onClick={() => svgInput.current?.click()}>
          <FileCode2 />
          Import SVG
        </Button>
        <p className="text-xs text-muted-foreground">Shapes become editable vector paths. Text inside the SVG is skipped.</p>
      </PanelSection>
    </>
  );
}
