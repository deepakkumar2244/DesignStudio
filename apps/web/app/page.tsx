import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { ThemeToggle } from "@/components/theme/ThemeToggle";

export default function HomePage() {
  return (
    <main className="relative flex min-h-screen flex-col items-center justify-center gap-6 p-8 text-center">
      <div className="absolute right-4 top-4">
        <ThemeToggle />
      </div>
      <h1 className="text-4xl font-semibold tracking-tight">DesignStudio</h1>
      <p className="text-muted-foreground">Design and photo editing in your browser.</p>
      <Link href="/editor/new" className={buttonVariants()}>
        Open editor
      </Link>
    </main>
  );
}
