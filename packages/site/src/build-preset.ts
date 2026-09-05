// This site's values for everything @henrichsen.dev/plugins takes as
// configuration. Read by astro.config.mjs directly, and by the poster and
// diagram render stages through `loadBuildPreset` — those run before Astro
// and are pointed at this package by path.

import type { ColorConfig } from "@henrichsen.dev/plugins/vite";
import type { ContentCollection } from "@henrichsen.dev/plugins/content-scan";

// The palette every scene reads by name. `fallback` is the mocha value the
// runtime falls back to and the dark poster renders with; `light` is the
// latte value the light poster renders with. A live page resolves each name
// as a CSS custom property, so these two only stand in where computed styles
// are not available.
export const SITE_COLORS: ColorConfig[] = [
  { name: "--text", fallback: "#cdd6f4", light: "#4c4f69" },
  { name: "--subtext", fallback: "#a6adc8", light: "#6c6f85" },
  { name: "--surface", fallback: "#313244", light: "#ccd0da" },
  { name: "--crust", fallback: "#11111b", light: "#dce0e8" },
  { name: "--mantle", fallback: "#181825", light: "#e6e9ef" },
  { name: "--red", fallback: "#f38ba8", light: "#d20f39" },
  { name: "--peach", fallback: "#fab387", light: "#fe640b" },
  { name: "--yellow", fallback: "#f9e2af", light: "#df8e1d" },
  { name: "--green", fallback: "#a6e3a1", light: "#40a02b" },
  { name: "--blue", fallback: "#89b4fa", light: "#1e66f5" },
  { name: "--sky", fallback: "#89dceb", light: "#04a5e5" },
];

// The collection roots and extensions of the loader globs in
// src/content.config.ts (`**/[^_]*.mdx` for blog/guides/snippets/enchiridion/
// recipes, `**/[^_]*.md` for lecture). A collection missing here gets no
// posters and no diagrams.
export const CONTENT_COLLECTIONS: ContentCollection[] = [
  { base: "blog", extensions: [".mdx"] },
  { base: "guides", extensions: [".mdx"] },
  { base: "snippets", extensions: [".mdx"] },
  { base: "lecture", extensions: [".md"] },
  { base: "enchiridion", extensions: [".mdx"] },
  { base: "recipes", extensions: [".mdx"] },
];

// The two corpora (see src/util/contentRoot.ts). Every render stage walks
// BOTH, whichever one the build reads: the artifact stores are
// content-addressed and pruned against the scan, so a scan that saw only one
// root would prune the other's artifacts on every alternating build.
export const CONTENT_ROOT_SUBPATHS = ["src/content", "src/fixtures/content"];

// The mono face diagram labels are measured with, so text metrics match the
// page. Rewritten to `var(--dia-font)` in the stored artifact.
export const DIAGRAM_FONT_STACK = "'Ellograph CF', monospace";
