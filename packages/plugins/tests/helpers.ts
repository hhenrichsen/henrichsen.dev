import { unified } from "unified";
import type { PluggableList } from "unified";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import rehypeStringify from "rehype-stringify";
import type { MotionCanvasBlock } from "../src/types";

/**
 * A markdown→HTML renderer over `plugins`. Every remark plugin test wants the
 * same parse/rehype/stringify frame around whatever it is testing; only the
 * middle differs. `dangerousHtml` lets raw HTML nodes through both halves,
 * which the plugins that emit markup need.
 */
export function renderWith(
  plugins: PluggableList,
  dangerousHtml = false,
): (source: string) => Promise<string> {
  const options = dangerousHtml ? { allowDangerousHtml: true } : undefined;
  const processor = unified()
    .use(remarkParse)
    .use(plugins)
    .use(remarkRehype, options)
    .use(rehypeStringify, options);
  return async (source) => String(await processor.process(source));
}
import type { FigureKind } from "../src/rehype-numbered-blocks";
import type { ColorConfig } from "../src/vite-motion-canvas";
import type { ContentCollection } from "../src/content-scan";

/** The content layout the site preset supplies (site/src/build-preset.ts). */
export const SITE_CONTENT_COLLECTIONS: ContentCollection[] = [
  { base: "blog", extensions: [".mdx"] },
  { base: "guides", extensions: [".mdx"] },
  { base: "snippets", extensions: [".mdx"] },
  { base: "lecture", extensions: [".md"] },
  { base: "enchiridion", extensions: [".mdx"] },
  { base: "recipes", extensions: [".mdx"] },
];

/** The palette the site preset supplies (site/src/motion-canvas/site-colors.ts). */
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

/** The figure vocabulary the site preset supplies (astro.config.mjs). */
export const SITE_FIGURE_KINDS: FigureKind[] = [
  { match: "prose-figure", label: "FIG", prefix: "fig", placement: "caption" },
  { match: "table-wrap", label: "TABLE", prefix: "table", placement: "wrap" },
  {
    match: "prose-diagram",
    label: "DIA",
    prefix: "dia",
    placement: "figure",
    caption: "prose-diagram__caption",
  },
  {
    match: "mc-static-figure",
    label: "FIG",
    prefix: "fig",
    placement: "figure",
    caption: "mc-caption",
  },
  { match: "mc-figure", label: "ANIM", prefix: "anim", placement: "figure", caption: "mc-caption" },
  {
    match: "fiddle-figure",
    label: "FIDDLE",
    prefix: "fiddle",
    placement: "figure",
    caption: "fiddle-caption",
  },
  { match: "code-tour", label: "CODE", prefix: "code", placement: "wrap" },
  { match: "code-result", label: "CODE", prefix: "code", placement: "wrap" },
  { match: "code-shell", label: "CODE", prefix: "code", placement: "wrap" },
  { match: "terminal", label: "TERM", prefix: "term", placement: "wrap" },
  { match: "stepwise", label: "STEP", prefix: "step", placement: "wrap" },
  {
    match: "transclude",
    label: "REF",
    prefix: "ref",
    placement: "figure",
    caption: "transclude__caption",
  },
  { match: "katex-display", label: "EQ", prefix: "eq", placement: "wrap" },
  { match: "katex-error", label: "EQ", prefix: "eq", placement: "wrap", blockOnly: true },
];

export function makeBlock(
  overrides: Partial<MotionCanvasBlock> = {},
): MotionCanvasBlock {
  return {
    hash: "abc123",
    code: "export default makeScene2D(function* (view) {});",
    ...overrides,
  };
}
