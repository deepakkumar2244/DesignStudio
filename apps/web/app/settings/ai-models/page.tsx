import type { Metadata } from "next";
import Link from "next/link";
import { AIModelsManager } from "@/components/ai/AIModelsManager";
import { ThemeToggle } from "@/components/theme/ThemeToggle";
import { DesktopModels } from "@/components/ai/DesktopModels";

const DESKTOP = process.env.NEXT_PUBLIC_DESIGNSTUDIO_DESKTOP === "1";

export const metadata: Metadata = {
  title: "AI models · DesignStudio",
};

export default function AIModelsPage() {
  return (
    <main className="mx-auto max-w-5xl space-y-6 px-4 py-8">
      <header className="flex items-start justify-between gap-4">
        <div className="space-y-1">
          <Link href="/editor/new" className="text-xs text-muted-foreground underline-offset-4 hover:underline">
            ← Back to the editor
          </Link>
          <h1 className="text-2xl font-semibold tracking-tight">AI models</h1>
          <p className="max-w-2xl text-sm text-muted-foreground">
            {DESKTOP ? "Download models once and use the tools offline. Your images stay on this PC." :
              "Open models we run ourselves: in your browser or on our own AI service. Each is downloaded once. Only licenses that allow commercial use are listed."}
          </p>
        </div>
        <ThemeToggle />
      </header>
      {DESKTOP ? <DesktopModels /> : <AIModelsManager />}
    </main>
  );
}
