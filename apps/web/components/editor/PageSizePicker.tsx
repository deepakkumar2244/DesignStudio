"use client";

import { ChevronDown } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MAX_PAGE_SIZE } from "@/lib/schema/project";
import { cn } from "@/lib/utils";
import { selectActivePage, useEditorStore } from "@/store/editorStore";

const PRESETS: readonly { group: string; sizes: readonly [string, number, number][] }[] = [
  {
    group: "Social",
    sizes: [
      ["Square post", 1080, 1080],
      ["Portrait post", 1080, 1350],
      ["Story / Reel", 1080, 1920],
      ["Video thumbnail", 1280, 720],
      ["Wide banner", 1500, 500],
    ],
  },
  {
    group: "Screen",
    sizes: [
      ["Full HD", 1920, 1080],
      ["Presentation 4:3", 1024, 768],
      ["Phone wallpaper", 1170, 2532],
    ],
  },
  {
    group: "Print (300 dpi)",
    sizes: [
      ["A4", 2480, 3508],
      ["A5", 1748, 2480],
      ["US Letter", 2550, 3300],
      ["Business card", 1050, 600],
    ],
  },
];

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));

/** "1:1", "16:9" for simple ratios, otherwise nothing. */
export function ratioLabel(w: number, h: number): string | null {
  const g = gcd(w, h);
  const [a, b] = [w / g, h / g];
  if (a <= 32 && b <= 32) return `${a}:${b}`;
  for (const [x, y] of [
    [16, 9],
    [9, 16],
    [4, 3],
    [3, 4],
    [3, 2],
    [2, 3],
    [4, 5],
    [5, 4],
  ] as const) {
    if (Math.abs(w / h - x / y) < 0.01) return `${x}:${y}`;
  }
  return null;
}

export function PageSizePicker({ className }: { className?: string }) {
  const page = useEditorStore(selectActivePage);
  const resizePage = useEditorStore((s) => s.resizePage);
  const [open, setOpen] = useState(false);
  const [w, setW] = useState("");
  const [h, setH] = useState("");
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open || !page) return;
    setW(String(page.width));
    setH(String(page.height));
    const onDown = (e: PointerEvent) => !root.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
    // Only when opening: the fields keep what the user types while open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!page) return null;
  const ratio = ratioLabel(page.width, page.height);
  const cw = Number(w);
  const ch = Number(h);
  const valid = Number.isInteger(cw) && Number.isInteger(ch) && cw >= 1 && ch >= 1 && cw <= MAX_PAGE_SIZE && ch <= MAX_PAGE_SIZE;
  const apply = (width: number, height: number) => {
    resizePage(width, height);
    setOpen(false);
  };

  return (
    <div ref={root} className={cn("relative", className)}>
      <Button
        variant="outline"
        size="sm"
        className="h-8 gap-1.5 px-2.5 font-normal tabular-nums"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        title="Page size"
        data-testid="page-size"
      >
        {page.width} × {page.height}
        {ratio && <span className="text-muted-foreground">({ratio})</span>}
        <ChevronDown className="size-3.5 text-muted-foreground" />
      </Button>
      {open && (
        <div role="dialog" aria-label="Page size" className="absolute left-1/2 top-full z-50 mt-1 w-72 -translate-x-1/2 rounded-lg border bg-popover p-2 text-popover-foreground shadow-xl">
          <div className="max-h-[50vh] overflow-y-auto">
            {PRESETS.map((g) => (
              <div key={g.group}>
                <div className="px-2 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{g.group}</div>
                {g.sizes.map(([name, pw, ph]) => {
                  const current = pw === page.width && ph === page.height;
                  return (
                    <button
                      key={name}
                      type="button"
                      onClick={() => apply(pw, ph)}
                      aria-current={current || undefined}
                      className={cn("flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent", current && "font-medium text-primary")}
                    >
                      <span>{name}</span>
                      <span className="text-xs tabular-nums text-muted-foreground">
                        {pw} × {ph}
                      </span>
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
          <form
            className="mt-2 border-t px-1 pt-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (valid) apply(cw, ch);
            }}
          >
            <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Custom (px)</div>
            <div className="flex items-center gap-1.5">
              <Input aria-label="Page width" inputMode="numeric" value={w} onChange={(e) => setW(e.target.value)} className="h-8" />
              <span className="text-muted-foreground">×</span>
              <Input aria-label="Page height" inputMode="numeric" value={h} onChange={(e) => setH(e.target.value)} className="h-8" />
              <Button type="submit" size="sm" className="h-8" disabled={!valid}>
                Apply
              </Button>
            </div>
            <p className="mt-1.5 text-[11px] text-muted-foreground">The design stays centred. Undo with Ctrl+Z.</p>
          </form>
        </div>
      )}
    </div>
  );
}
