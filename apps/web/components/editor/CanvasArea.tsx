"use client";

import { useEffect, useRef, useState, type DragEvent } from "react";
import { addFilesToPage } from "./addFiles";
import { Rulers } from "./Rulers";
import { SelectionToolbar } from "./SelectionToolbar";
import { bindEngineToStore, createEngineEvents } from "@/lib/engine/bindEngine";
import { loadCanvasEngine } from "@/lib/engine/CanvasEngine";
import { useEditorStore } from "@/store/editorStore";
import { useWorkspaceStore } from "@/store/workspaceStore";

type Status = "loading" | "ready" | "error";

/**
 * Hosts the canvas engine. Fabric is imported on the client only (dynamic import),
 * so it never runs during server rendering.
 */
export function CanvasArea() {
  const containerRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const setViewport = useEditorStore((s) => s.setViewport);
  const [status, setStatus] = useState<Status>("loading");
  const showRulers = useEditorStore((s) => s.showRulers);
  const [dropping, setDropping] = useState(false);
  const [dropMessage, setDropMessage] = useState<string | null>(null);
  const handTool = useWorkspaceStore((s) => s.tool === "hand");
  const engine = useEditorStore((s) => s.engine);

  useEffect(() => {
    engine?.setHandTool(handTool);
  }, [engine, handTool]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const { width, height } = entry.contentRect;
      setViewport({ width: Math.floor(width), height: Math.floor(height) });
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [setViewport]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let cancelled = false;
    let teardown: (() => void) | null = null;

    loadCanvasEngine(host, createEngineEvents(useEditorStore))
      .then((engine) => {
        if (cancelled) {
          engine.dispose();
          return;
        }
        const unbind = bindEngineToStore(engine, useEditorStore);
        useEditorStore.getState().setEngine(engine);
        teardown = () => {
          unbind();
          useEditorStore.getState().setEngine(null);
          engine.dispose();
        };
        setStatus("ready");
      })
      .catch((error: unknown) => {
        console.error("Failed to start the canvas engine", error);
        if (!cancelled) setStatus("error");
      });

    return () => {
      cancelled = true;
      teardown?.();
    };
  }, []);

  const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer.types).includes("Files");

  const onDrop = (e: DragEvent) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    setDropping(false);
    const rect = e.currentTarget.getBoundingClientRect();
    const { zoom, pan } = useEditorStore.getState();
    const at = { x: (e.clientX - rect.left - pan.x) / zoom, y: (e.clientY - rect.top - pan.y) / zoom };
    void addFilesToPage(Array.from(e.dataTransfer.files), at).then(({ messages }) => {
      if (messages.length > 0) setDropMessage(messages.join(" "));
    });
  };

  return (
    <div
      ref={containerRef}
      className="relative min-h-0 flex-1 overflow-hidden bg-canvas-backdrop"
      data-testid="canvas-area"
      data-engine-status={status}
      onDragOver={(e) => {
        if (!hasFiles(e) || status !== "ready") return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
        setDropping(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropping(false);
      }}
      onDrop={onDrop}
    >
      <div ref={hostRef} className="absolute inset-0 touch-none" />
      {showRulers && status === "ready" && <Rulers />}
      {status === "ready" && <SelectionToolbar />}
      {dropping && (
        <div className="pointer-events-none absolute inset-2 grid place-items-center rounded-lg border-2 border-dashed border-primary bg-primary/5 text-sm font-medium text-primary">
          Drop images or SVGs to add them
        </div>
      )}
      {dropMessage && (
        <button
          type="button"
          onClick={() => setDropMessage(null)}
          role="alert"
          className="absolute bottom-3 left-1/2 max-w-[90%] -translate-x-1/2 rounded-md bg-destructive px-3 py-2 text-xs text-destructive-foreground shadow"
        >
          {dropMessage} (click to dismiss)
        </button>
      )}
      {status !== "ready" && (
        <p className="pointer-events-none absolute inset-0 grid place-items-center text-sm text-muted-foreground">
          {status === "loading" ? "Loading canvas…" : "The canvas could not start. Reload the page to try again."}
        </p>
      )}
    </div>
  );
}
