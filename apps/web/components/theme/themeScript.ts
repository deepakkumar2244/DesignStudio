export const THEME_STORAGE_KEY = "designstudio-theme";

/**
 * Runs before React hydrates (inlined in <head>) so the page never flashes the wrong theme.
 * Uses the saved choice, otherwise the OS preference.
 */
export const themeInitScript = `(function(){try{var t=localStorage.getItem("${THEME_STORAGE_KEY}");var d=t?t==="dark":window.matchMedia("(prefers-color-scheme: dark)").matches;document.documentElement.classList.toggle("dark",d);}catch(e){}})();`;
