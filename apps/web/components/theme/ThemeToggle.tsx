"use client";

import { Moon, Sun } from "lucide-react";
import { Button } from "@/components/ui/button";
import { THEME_STORAGE_KEY } from "./themeScript";

export function ThemeToggle() {
  const toggle = () => {
    // Switch instantly: without this, elements with colour transitions briefly keep the old theme.
    const freeze = document.createElement("style");
    freeze.textContent = "*,*::before,*::after{transition:none!important}";
    document.head.appendChild(freeze);
    const isDark = document.documentElement.classList.toggle("dark");
    void window.getComputedStyle(document.body).color; // force a style recalc before re-enabling
    requestAnimationFrame(() => freeze.remove());
    try {
      localStorage.setItem(THEME_STORAGE_KEY, isDark ? "dark" : "light");
    } catch {
      // Storage may be unavailable (private mode); the toggle still works for this session.
    }
  };

  return (
    <Button variant="ghost" size="icon" onClick={toggle} aria-label="Toggle dark mode" title="Toggle theme">
      <Sun className="hidden dark:block" />
      <Moon className="dark:hidden" />
    </Button>
  );
}
