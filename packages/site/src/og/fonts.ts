import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

export interface OgFont {
  name: string;
  data: Buffer;
  weight: 400 | 600;
  style: "normal";
}

// `import.meta.resolve` isn't supported by Vite's dev-mode module runner
// (only in the real Node ESM the production build runs under) — `require.resolve`
// via `createRequire` uses Node's own CJS resolution algorithm instead, which
// works in both.
const require = createRequire(import.meta.url);

function loadFont(specifier: string, name: string, weight: 400 | 600): OgFont {
  return { name, data: readFileSync(require.resolve(specifier)), weight, style: "normal" };
}

let cached: OgFont[] | null = null;

/**
 * OG cards can't embed the licensed site fonts (Addington CF / Ellograph CF)
 * in build tooling, so they use the mockup family's OFL originals instead —
 * @fontsource ships them as .woff, which satori can parse directly (unlike
 * .woff2).
 */
export function loadOgFonts(): OgFont[] {
  if (cached) return cached;
  cached = [
    loadFont(
      "@fontsource/source-serif-4/files/source-serif-4-latin-400-normal.woff",
      "Source Serif 4",
      400,
    ),
    loadFont(
      "@fontsource/source-serif-4/files/source-serif-4-latin-600-normal.woff",
      "Source Serif 4",
      600,
    ),
    loadFont(
      "@fontsource/spline-sans-mono/files/spline-sans-mono-latin-400-normal.woff",
      "Spline Sans Mono",
      400,
    ),
    loadFont(
      "@fontsource/spline-sans-mono/files/spline-sans-mono-latin-600-normal.woff",
      "Spline Sans Mono",
      600,
    ),
  ];
  return cached;
}
