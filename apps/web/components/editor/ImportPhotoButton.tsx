"use client";

import { ImagePlus } from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { ACCEPTED_IMAGE_TYPES } from "@/lib/assets/imageUpload";
import { useEditorStore } from "@/store/editorStore";
import { useWorkspaceStore } from "@/store/workspaceStore";
import { addFilesToPage } from "./addFiles";

export function ImportPhotoButton({ label, showText, className, variant = "default" }: {
  label: string;
  showText?: string;
  className?: string;
  variant?: "default" | "ghost";
}) {
  const ready = useEditorStore((s) => s.engine !== null && s.project !== null);
  const notice = useWorkspaceStore((s) => s.setNotice);
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  return (
    <>
      <input ref={input} type="file" hidden multiple accept={ACCEPTED_IMAGE_TYPES.join(",")} aria-label={`${label} files`}
        onChange={async (event) => {
          const files = Array.from(event.currentTarget.files ?? []);
          event.currentTarget.value = "";
          if (!files.length || busy) return;
          setBusy(true);
          try {
            const { added, messages } = await addFilesToPage(files);
            if (messages.length) notice(messages.join(" "));
            else if (added) notice(added === 1 ? "Image added to the canvas" : `${added} images added to the canvas`);
          } catch {
            notice("These images could not be added.");
          } finally {
            setBusy(false);
          }
        }} />
      <Button variant={variant} size="sm" disabled={!ready || busy} onClick={() => input.current?.click()}
        aria-label={label} title={label} aria-busy={busy} className={className}>
        <ImagePlus aria-hidden /><span className={showText}>{busy ? "Importing..." : label}</span>
      </Button>
    </>
  );
}
