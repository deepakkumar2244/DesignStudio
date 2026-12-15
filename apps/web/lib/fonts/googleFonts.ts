/**
 * Curated Google Fonts, all under the SIL Open Font License (OFL).
 * `bold`: the family has a 700 weight. `italic`: it has italic 400 and 700.
 * Missing styles are synthesised by the browser.
 */
export interface FontInfo {
  family: string;
  category: "sans-serif" | "serif" | "display" | "handwriting";
  bold: boolean;
  italic: boolean;
}

export const DEFAULT_FONT = "Inter";

export const GOOGLE_FONTS: readonly FontInfo[] = [
  { family: "Inter", category: "sans-serif", bold: true, italic: false },
  { family: "Poppins", category: "sans-serif", bold: true, italic: true },
  { family: "Montserrat", category: "sans-serif", bold: true, italic: true },
  { family: "Lato", category: "sans-serif", bold: true, italic: true },
  { family: "Open Sans", category: "sans-serif", bold: true, italic: true },
  { family: "Raleway", category: "sans-serif", bold: true, italic: true },
  { family: "Nunito", category: "sans-serif", bold: true, italic: true },
  { family: "Rubik", category: "sans-serif", bold: true, italic: true },
  { family: "Work Sans", category: "sans-serif", bold: true, italic: true },
  { family: "DM Sans", category: "sans-serif", bold: true, italic: true },
  { family: "Josefin Sans", category: "sans-serif", bold: true, italic: true },
  { family: "Space Grotesk", category: "sans-serif", bold: true, italic: false },
  { family: "Quicksand", category: "sans-serif", bold: true, italic: false },
  { family: "Comfortaa", category: "sans-serif", bold: true, italic: false },
  { family: "Oswald", category: "sans-serif", bold: true, italic: false },
  { family: "Teko", category: "sans-serif", bold: true, italic: false },
  { family: "Hind", category: "sans-serif", bold: true, italic: false },
  { family: "Mukta", category: "sans-serif", bold: true, italic: false },
  { family: "Noto Sans Devanagari", category: "sans-serif", bold: true, italic: false },
  { family: "Baloo 2", category: "display", bold: true, italic: false },
  { family: "Playfair Display", category: "serif", bold: true, italic: true },
  { family: "Merriweather", category: "serif", bold: true, italic: true },
  { family: "EB Garamond", category: "serif", bold: true, italic: true },
  { family: "Bitter", category: "serif", bold: true, italic: true },
  { family: "Libre Baskerville", category: "serif", bold: true, italic: false },
  { family: "Cinzel", category: "serif", bold: true, italic: false },
  { family: "Bebas Neue", category: "display", bold: false, italic: false },
  { family: "Anton", category: "display", bold: false, italic: false },
  { family: "Archivo Black", category: "display", bold: false, italic: false },
  { family: "Abril Fatface", category: "display", bold: false, italic: false },
  { family: "Righteous", category: "display", bold: false, italic: false },
  { family: "Lobster", category: "display", bold: false, italic: false },
  { family: "Pacifico", category: "handwriting", bold: false, italic: false },
  { family: "Dancing Script", category: "handwriting", bold: true, italic: false },
  { family: "Caveat", category: "handwriting", bold: true, italic: false },
  { family: "Permanent Marker", category: "handwriting", bold: false, italic: false },
];

export function findFont(family: string): FontInfo | undefined {
  return GOOGLE_FONTS.find((f) => f.family === family);
}

/** Google Fonts CSS2 URL for one family, requesting only styles that exist. */
export function googleFontCssUrl(font: FontInfo): string {
  const family = font.family.replace(/ /g, "+");
  let axes = "";
  if (font.bold && font.italic) axes = ":ital,wght@0,400;0,700;1,400;1,700";
  else if (font.bold) axes = ":wght@400;700";
  return `https://fonts.googleapis.com/css2?family=${family}${axes}&display=swap`;
}

const requested = new Map<string, Promise<void>>();

/**
 * Loads a curated Google Font (stylesheet + font files). Resolves when the font can be used,
 * or quietly when it cannot (offline, unknown family): text then falls back to a system font.
 */
export function loadGoogleFont(family: string): Promise<void> {
  // No FontFaceSet (server, tests): web fonts cannot be loaded or waited for here.
  if (typeof document === "undefined" || !document.fonts) return Promise.resolve();
  const font = findFont(family);
  if (!font) return Promise.resolve();
  const existing = requested.get(family);
  if (existing) return existing;

  const promise = new Promise<void>((resolve) => {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = googleFontCssUrl(font);
    link.onload = () => {
      const fonts = document.fonts;
      if (!fonts) return resolve();
      const loads = [`400 16px "${family}"`, ...(font.bold ? [`700 16px "${family}"`] : [])].map((spec) =>
        fonts.load(spec).catch(() => []),
      );
      void Promise.all(loads).then(() => resolve());
    };
    link.onerror = () => resolve();
    // Never block (e.g. exports) for long on a slow or blocked font server.
    setTimeout(resolve, 8000);
    document.head.appendChild(link);
  });
  requested.set(family, promise);
  return promise;
}
