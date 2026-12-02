import type { Root, Code } from "mdast";
import type { Node } from "unist";
import type { Plugin } from "unified";
import { visit } from "unist-util-visit";
import { createHash } from "crypto";
import { resolve } from "path";
import { readManifest, readManifestCached } from "./manifest-file";
import { withLfEndings } from "./line-endings";
import { resolveLanguage, stripMetaFlag, tokenizeMeta } from "@henrichsen.dev/code-shell";
import type {
  MotionCanvasBlock,
  PosterManifest,
  PosterManifestEntry,
  PosterManifestSlide,
} from "./types";
import {
  MC_CLASS,
  MC_CONTROL,
  MC_FIRST_SEGMENT_LABEL,
  segmentBounds,
  segmentFlex,
  timeReadout,
  controlMarkup,
} from "./mc-controls";
import type { McGlyphControl, McIcons } from "./mc-controls";
import type { MotionCanvasRegistry } from "./registry";
import { blockKey } from "./registry";
import { shape, textLeaf } from "./hast-shape";
import {
  registerMotionCanvasBlocks,
  replaceMotionCanvasBlocksForSource,
} from "./registry";
import { createFiddleNode } from "./fiddle-node";
import { controlButton, createExtraControls, createStaticPlayerControls } from "./player-chrome";

export { createFiddleNode };
import type {
  MdxJsxAttribute,
  MdxJsxFlowElement,
  MdxJsxHtmlNode,
  MdxJsxTextNode,
} from "./mdx-jsx";

export interface MotionCanvasOptions {
  defaultAutoplay?: boolean;
  verbose?: boolean;
  registry?: MotionCanvasRegistry;
  // Resolved relative to the site's cwd at build time when unset. Tests
  // inject a fixture path here instead of touching the real public dir.
  posterManifestPath?: string;
  // Bypasses the filesystem entirely — set (including to `null`) to control
  // manifest lookup deterministically in tests.
  posterManifest?: PosterManifest | null;
  // A scene missing a poster throws instead of silently rendering without
  // one. Off by default.
  postersRequired?: boolean;
  /**
   * Icon markup per control, from the site. Without it a control falls back
   * to its text glyph — this package ships no icons of its own.
   */
  icons?: McIcons;
  /** The fold caret on the fiddle output drawer. Defaults to its glyph. */
  foldIcon?: string;
}

export interface ParsedMeta {
  title?: string;
  caption?: string;
  autoplay?: boolean;
  width?: number;
  height?: number;
  poster?: number;
}

function defaultManifestPath(): string {
  return resolve(process.cwd(), "public/posters/manifest.json");
}

export function loadPosterManifest(manifestPath: string): PosterManifest | null {
  return readManifest<PosterManifest>(manifestPath, "remark-motion-canvas");
}

export function generateHash(content: string): string {
  return createHash("sha256").update(content).digest("hex").slice(0, 16);
}

// Motion-canvas hashes stay unprefixed, so every existing poster keeps its
// content address; a fiddle prefix keeps identical source under both kinds
// from colliding.
export function blockHash(code: string, kind: "motion-canvas" | "fiddle"): string {
  return generateHash(kind === "fiddle" ? `fiddle:${code}` : code);
}

// Registry identity for one fence: its source hash plus the meta that
// reaches the runtime, since two fences can share source and differ in size,
// poster frame, autoplay, title or caption. Poster files address by `hash` +
// posterVariantId instead.
export function blockId(block: MotionCanvasBlock): string {
  const variant = JSON.stringify([
    block.title ?? null,
    block.caption ?? null,
    block.autoplay ?? false,
    block.width ?? 0,
    block.height ?? 0,
    block.poster ?? null,
  ]);
  return `${block.hash}-${generateHash(variant).slice(0, 8)}`;
}

// Strips block/line comments and string/template literals so a plain regex
// can check for an actual beginSlide() call without matching the word inside
// a comment or a string. Not a real parser — good enough for detecting
// intent in scene source, not for validating syntax.
const STRIP_COMMENTS_AND_STRINGS =
  /\/\*[\s\S]*?\*\/|\/\/.*$|`(?:\\.|[^`\\])*`|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"/gm;
const BEGIN_SLIDE_CALL = /\bbeginSlide\s*\(/;

export function detectSlideUsage(code: string): boolean {
  const stripped = code.replace(STRIP_COMMENTS_AND_STRINGS, "");
  return BEGIN_SLIDE_CALL.test(stripped);
}

// One tokenizer pass, shared with code-shell: quoted values are consumed
// before any flag scanning, so `title="a fiddle demo"` can't classify the
// fence as a fiddle and `caption="poster=1"` can't reach the poster parser.
export function parseMeta(meta: string | null | undefined): ParsedMeta {
  if (!meta) return {};

  const { values, flags } = tokenizeMeta(meta);
  const result: ParsedMeta = {};

  const title = values.get("title");
  if (title) result.title = title;

  const caption = values.get("caption");
  if (caption) result.caption = caption;

  const width = values.get("width");
  if (width !== undefined && /^\d+$/.test(width)) result.width = parseInt(width, 10);

  const height = values.get("height");
  if (height !== undefined && /^\d+$/.test(height)) result.height = parseInt(height, 10);

  if (flags.includes("autoplay")) result.autoplay = true;

  const poster = values.get("poster");
  if (poster !== undefined) {
    const value = Number(poster);
    if (!Number.isFinite(value) || value < 0) {
      throw new Error(
        `[remark-motion-canvas] Invalid poster="${poster}": must be a finite number >= 0.`,
      );
    }
    result.poster = value;
  }

  return result;
}

/**
 * The one place a fence becomes a block. The scanner and the plugin must
 * agree field for field, or a scanned poster and a rendered player address
 * different content.
 */
export function toMotionCanvasBlock(
  node: Code,
  options: { sourceFile: string | undefined; defaultAutoplay: boolean },
): MotionCanvasBlock {
  const isFiddle = isFiddleBlock(node);
  const code = withLfEndings(node.value);
  const meta = parseMeta(node.meta);
  const block: MotionCanvasBlock = {
    hash: blockHash(code, isFiddle ? "fiddle" : "motion-canvas"),
    code,
    lang: isFiddle ? "tsx" : getBlockLanguage(node),
    title: meta.title,
    caption: meta.caption,
    autoplay: meta.autoplay ?? options.defaultAutoplay,
    width: meta.width,
    height: meta.height,
    sourceFile: options.sourceFile,
    // Fiddles have no slide chrome — the poster harness always renders
    // them as a single scene regardless of beginSlide() usage.
    hasSlides: isFiddle ? false : detectSlideUsage(code),
    poster: meta.poster,
    kind: isFiddle ? "fiddle" : "motion-canvas",
  };
  block.id = blockId(block);
  return block;
}

// Encodes the poster frame *selection* rather than a resolved frame index —
// the target frame depends on scene duration, which is only known once the
// scene has actually run in the browser. This keeps content addressing
// static and cache-lookup-before-render possible.
export const DEFAULT_POSTER_FRACTION = 0.2;

export function posterSelector(poster: number | undefined): string {
  return poster !== undefined ? `s${poster}` : `f${DEFAULT_POSTER_FRACTION}`;
}

// Identifies a poster's manifest entry: the same scene code rendered at
// different dimensions or a different poster frame is a distinct variant,
// not a cache collision. Both the renderer and this plugin compute it the
// same way so a render and a lookup always agree.
export function posterVariantId(
  hash: string,
  width: number,
  height: number,
  poster: number | undefined,
): string {
  return `${hash}:${width}x${height}:${posterSelector(poster)}`;
}

interface StaticSegment {
  start: number;
  end: number;
  slideName: string | null;
}

function computeStaticSegments(
  slides: PosterManifestSlide[],
  fps: number,
  durationFrames: number,
): StaticSegment[] {
  return segmentBounds(
    slides.map((slide) => slide.time),
    fps,
    durationFrames,
  ).map(({ start, end, wait }) => ({
    start,
    end,
    slideName: wait < 0 ? null : slides[wait]!.name,
  }));
}


// Static, pre-hydration player chrome for a slide scene. Mirrors the
// structure McSlideControls builds at runtime (prev/next mc-ctrl-btn,
// mc-progress-bar of mc-segment > mc-segment-rail > mc-segment-fill,
// mc-label-row of mc-segment-label) using the same segment math the runtime
// uses once it hydrates, so segment count/names/order match exactly.
function createStaticSlideControls(
  entry: PosterManifestEntry | null,
  icons: McIcons | undefined,
): MdxJsxFlowElement {
  const durationFrames = entry?.durationFrames ?? 0;
  const fps = entry?.fps ?? 30;
  const segments = computeStaticSegments(entry?.slides ?? [], fps, durationFrames);

  const segmentNodes: MdxJsxFlowElement[] = segments.map((seg, index) => {
    const attributes: MdxJsxAttribute[] = [
      {
        type: "mdxJsxAttribute",
        name: "class",
        value:
          index === 0
            ? `${MC_CLASS.segment} ${MC_CLASS.segmentActive}`
            : MC_CLASS.segment,
      },
      {
        type: "mdxJsxAttribute",
        name: "style",
        value: `flex: ${segmentFlex(seg)}`,
      },
    ];
    if (seg.slideName) {
      attributes.push({ type: "mdxJsxAttribute", name: "title", value: seg.slideName });
    }
    return {
      type: "mdxJsxFlowElement",
      name: "div",
      attributes,
      children: [
        {
          type: "mdxJsxFlowElement",
          name: "div",
          attributes: [
            { type: "mdxJsxAttribute", name: "class", value: MC_CLASS.segmentRail },
          ],
          children: [
            {
              type: "mdxJsxFlowElement",
              name: "div",
              attributes: [
                { type: "mdxJsxAttribute", name: "class", value: MC_CLASS.segmentFill },
                {
                  type: "mdxJsxAttribute",
                  name: "style",
                  value: "transform: scaleX(0)",
                },
              ],
              children: [],
            },
          ],
        },
      ],
    };
  });

  const hasLabels = segments.some((s) => s.slideName !== null);
  const progressWrapperChildren: MdxJsxFlowElement[] = [
    {
      type: "mdxJsxFlowElement",
      name: "div",
      attributes: [
        { type: "mdxJsxAttribute", name: "class", value: MC_CLASS.progressBar },
      ],
      children: segmentNodes,
    },
  ];
  if (hasLabels) {
    progressWrapperChildren.push({
      type: "mdxJsxFlowElement",
      name: "div",
      attributes: [{ type: "mdxJsxAttribute", name: "class", value: MC_CLASS.labelRow }],
      children: segments.map((seg, index) => ({
        type: "mdxJsxFlowElement",
        name: "span",
        attributes: [
          { type: "mdxJsxAttribute", name: "class", value: MC_CLASS.segmentLabel },
          {
            type: "mdxJsxAttribute",
            name: "style",
            value: `flex: ${segmentFlex(seg)}`,
          },
        ],
        children: [
          {
            type: "text",
            value: index === 0 ? MC_FIRST_SEGMENT_LABEL : (seg.slideName ?? ""),
          },
        ],
      })),
    });
  }

  return {
    type: "mdxJsxFlowElement",
    name: "div",
    attributes: [
      { type: "mdxJsxAttribute", name: "class", value: MC_CLASS.controls },
      { type: "mdxJsxAttribute", name: "data-mc-static", value: "true" },
    ],
    children: [
      controlButton(MC_CLASS.button, "previous", icons, true),
      {
        type: "mdxJsxFlowElement",
        name: "div",
        attributes: [
          { type: "mdxJsxAttribute", name: "class", value: MC_CLASS.progressWrapper },
        ],
        children: progressWrapperChildren,
      },
      controlButton(MC_CLASS.button, "next", icons, segments.length <= 1),
      {
        type: "mdxJsxFlowElement",
        name: "span",
        attributes: [{ type: "mdxJsxAttribute", name: "class", value: MC_CLASS.time }],
        children: [{ type: "text", value: timeReadout(0, durationFrames, fps) }],
      },
      ...createExtraControls(icons),
    ],
  };
}

function createControlsNode(
  block: MotionCanvasBlock,
  poster: PosterManifestEntry | null,
  icons: McIcons | undefined,
): MdxJsxFlowElement {
  return block.hasSlides
    ? createStaticSlideControls(poster, icons)
    : createStaticPlayerControls(poster, icons);
}

// A standalone player has no header, so fullscreen rides the control bar
// as one more square button. Wired up by BaseLayout.astro's page-chrome
// click delegate rather than the lazy motion-canvas runtime chunk, so it
// works pre-activation.
function createFullscreenButton(icons: McIcons | undefined): MdxJsxFlowElement {
  const button = controlButton(
    `${MC_CLASS.button} mc-frame__fullscreen`,
    "fullscreen",
    icons,
  );
  button.attributes.push({
    type: "mdxJsxAttribute",
    name: "aria-pressed",
    value: "false",
  });
  return button;
}

// The wrapper exists because activation REPLACES `.mc-controls` wholesale
// — a fullscreen button inside that row wouldn't survive the swap.
function createControlBar(
  block: MotionCanvasBlock,
  poster: PosterManifestEntry | null,
  icons: McIcons | undefined,
): MdxJsxFlowElement {
  return {
    type: "mdxJsxFlowElement",
    name: "div",
    attributes: [{ type: "mdxJsxAttribute", name: "class", value: "mc-controlbar" }],
    children: [createControlsNode(block, poster, icons), createFullscreenButton(icons)],
  };
}

// The letterboxed media box: a poster occupies it before activation, a
// canvas after. The outer box gets a definite size from
// `--mc-ar`/`--mc-ar-decimal` since a standalone player has no sibling
// pane to derive a flex height from.
function createPlayerCanvasBox(
  block: MotionCanvasBlock,
  poster: PosterManifestEntry | null,
): MdxJsxFlowElement {
  const mediaChildren: MdxJsxFlowElement["children"] = [];

  if (poster) {
    mediaChildren.push({
      type: "mdxJsxFlowElement",
      name: "img",
      attributes: [
        { type: "mdxJsxAttribute", name: "class", value: "mc-poster" },
        { type: "mdxJsxAttribute", name: "src", value: poster.src },
        {
          type: "mdxJsxAttribute",
          name: "alt",
          value: block.title ?? block.caption ?? "",
        },
        { type: "mdxJsxAttribute", name: "width", value: String(poster.width) },
        { type: "mdxJsxAttribute", name: "height", value: String(poster.height) },
        { type: "mdxJsxAttribute", name: "loading", value: "lazy" },
        { type: "mdxJsxAttribute", name: "decoding", value: "async" },
      ],
      children: [],
    });
  }

  return {
    type: "mdxJsxFlowElement",
    name: "div",
    attributes: [{ type: "mdxJsxAttribute", name: "class", value: "mc-canvas-box" }],
    children: [
      {
        type: "mdxJsxFlowElement",
        name: "div",
        attributes: [{ type: "mdxJsxAttribute", name: "class", value: "mc-canvas-media" }],
        children: mediaChildren,
      },
    ],
  };
}

/**
 * The player figure as shaped mdast, for a plain-markdown source. Astro's
 * `.md` pipeline carries no handler for JSX nodes; raw HTML would survive
 * it, but only as an opaque blob until rehype-raw runs — which Astro does
 * after the site's own rehype plugins, so the numbering pass would never
 * see the figure or its caption. Shaped nodes reach rehype as elements.
 */
export function playerShape(
  node: MdxJsxFlowElement | MdxJsxTextNode | MdxJsxHtmlNode,
): Node {
  if (node.type === "text") return textLeaf(node.value);
  // An injected icon is already markup; `.md` carries it through as raw
  // HTML rather than shaping it, so the SVG reaches the page as authored.
  if (node.type === "html") return node as unknown as Node;
  const properties: Record<string, unknown> = {};
  for (const attribute of node.attributes) {
    if (attribute.value === null) {
      properties[attribute.name] = true;
    } else if (attribute.name === "class") {
      properties.className = attribute.value.split(/\s+/).filter(Boolean);
    } else {
      properties[attribute.name] = attribute.value;
    }
  }
  const children = node.children
    .filter(
      (child): child is MdxJsxFlowElement | MdxJsxTextNode | MdxJsxHtmlNode =>
        child.type !== "code",
    )
    .map(playerShape);
  return shape(node.name, properties, children);
}

/**
 * A scene that never advances. Its poster is the whole picture, so the
 * figure ships as a still and the engine is never asked for.
 */
export function isStaticScene(poster: PosterManifestEntry | null): boolean {
  return poster !== null && poster.durationFrames === 0;
}

function stillImage(
  block: MotionCanvasBlock,
  poster: PosterManifestEntry,
  src: string,
  themeClass: string,
): MdxJsxFlowElement {
  return {
    type: "mdxJsxFlowElement",
    name: "img",
    attributes: [
      { type: "mdxJsxAttribute", name: "class", value: `mc-still ${themeClass}` },
      { type: "mdxJsxAttribute", name: "src", value: src },
      {
        type: "mdxJsxAttribute",
        name: "alt",
        value: block.title ?? block.caption ?? "",
      },
      { type: "mdxJsxAttribute", name: "width", value: String(poster.width) },
      { type: "mdxJsxAttribute", name: "height", value: String(poster.height) },
      { type: "mdxJsxAttribute", name: "loading", value: "lazy" },
      { type: "mdxJsxAttribute", name: "decoding", value: "async" },
    ],
    children: [],
  };
}

/**
 * The still figure: the same letterboxed box a player uses, with both theme
 * renderings stacked in it and no controls. CSS alone picks the one the
 * active theme wants, so the picture is right without scripts.
 */
export function createStaticFigureNode(
  block: MotionCanvasBlock,
  poster: PosterManifestEntry,
): MdxJsxFlowElement {
  const w = block.width || 1920;
  const h = block.height || 1080;
  const arDecimal = (w / h).toFixed(6);

  const attributes: MdxJsxAttribute[] = [
    { type: "mdxJsxAttribute", name: "class", value: "mc-static-figure" },
    {
      type: "mdxJsxAttribute",
      name: "style",
      value: `--mc-ar: ${w} / ${h}; --mc-ar-decimal: ${arDecimal}`,
    },
  ];

  if (block.title) {
    attributes.push({ type: "mdxJsxAttribute", name: "data-title", value: block.title });
  }

  const stills: MdxJsxFlowElement[] = [
    stillImage(block, poster, poster.src, "mc-still--dark"),
  ];
  if (poster.lightSrc) {
    stills.push(stillImage(block, poster, poster.lightSrc, "mc-still--light"));
  }

  const frame: MdxJsxFlowElement = {
    type: "mdxJsxFlowElement",
    name: "div",
    attributes: [{ type: "mdxJsxAttribute", name: "class", value: "mc-frame" }],
    children: [
      {
        type: "mdxJsxFlowElement",
        name: "div",
        attributes: [{ type: "mdxJsxAttribute", name: "class", value: "mc-body" }],
        children: [
          {
            type: "mdxJsxFlowElement",
            name: "div",
            attributes: [{ type: "mdxJsxAttribute", name: "class", value: "mc-canvas-box" }],
            children: [
              {
                type: "mdxJsxFlowElement",
                name: "div",
                attributes: [
                  { type: "mdxJsxAttribute", name: "class", value: "mc-canvas-media" },
                ],
                children: stills,
              },
            ],
          },
        ],
      },
    ],
  };

  const children: MdxJsxFlowElement["children"] = [frame];

  if (block.caption) {
    children.push({
      type: "mdxJsxFlowElement",
      name: "figcaption",
      attributes: [{ type: "mdxJsxAttribute", name: "class", value: "mc-caption" }],
      children: [{ type: "text", value: block.caption }],
    });
  }

  return { type: "mdxJsxFlowElement", name: "figure", attributes, children };
}

export function createPlayerNode(
  block: MotionCanvasBlock,
  poster?: PosterManifestEntry | null,
  icons?: McIcons,
): MdxJsxFlowElement {
  const w = block.width || 1920;
  const h = block.height || 1080;
  const posterEntry = poster ?? null;
  const arDecimal = (w / h).toFixed(6);

  const attributes: MdxJsxAttribute[] = [
    {
      type: "mdxJsxAttribute",
      name: "class",
      value: "mc-figure",
    },
    {
      type: "mdxJsxAttribute",
      name: "data-motion-canvas",
      value: blockKey(block),
    },
    {
      type: "mdxJsxAttribute",
      name: "style",
      value: `--mc-ar: ${w} / ${h}; --mc-ar-decimal: ${arDecimal}`,
    },
  ];

  if (block.title) {
    attributes.push({
      type: "mdxJsxAttribute",
      name: "data-title",
      value: block.title,
    });
  }

  if (block.caption) {
    attributes.push({
      type: "mdxJsxAttribute",
      name: "data-caption",
      value: block.caption,
    });
  }

  if (block.autoplay) {
    attributes.push({
      type: "mdxJsxAttribute",
      name: "data-autoplay",
      value: "true",
    });
  }

  // One step per beginSlide(), read off the poster manifest so a deck can
  // size its within-slide steps before the engine chunk loads.
  if (block.hasSlides && posterEntry && posterEntry.slides.length > 0) {
    attributes.push({
      type: "mdxJsxAttribute",
      name: "data-mc-steps",
      value: String(posterEntry.slides.length),
    });
  }

  if (block.width) {
    attributes.push({
      type: "mdxJsxAttribute",
      name: "data-width",
      value: String(block.width),
    });
  }

  if (block.height) {
    attributes.push({
      type: "mdxJsxAttribute",
      name: "data-height",
      value: String(block.height),
    });
  }

  const frame: MdxJsxFlowElement = {
    type: "mdxJsxFlowElement",
    name: "div",
    attributes: [{ type: "mdxJsxAttribute", name: "class", value: "mc-frame" }],
    children: [
      {
        type: "mdxJsxFlowElement",
        name: "div",
        attributes: [{ type: "mdxJsxAttribute", name: "class", value: "mc-body" }],
        children: [createPlayerCanvasBox(block, posterEntry)],
      },
      createControlBar(block, posterEntry, icons),
    ],
  };

  const children: MdxJsxFlowElement["children"] = [frame];

  if (block.caption) {
    children.push({
      type: "mdxJsxFlowElement",
      name: "figcaption",
      attributes: [
        {
          type: "mdxJsxAttribute",
          name: "class",
          value: "mc-caption",
        },
      ],
      children: [{ type: "text", value: block.caption }],
    });
  }

  return {
    type: "mdxJsxFlowElement",
    name: "figure",
    attributes,
    children,
  };
}


export function isMotionCanvasBlock(node: Code): boolean {
  if (node.lang === "motion-canvas") {
    return true;
  }
  return tokenizeMeta(node.meta).flags.includes("motion-canvas");
}

// A fiddle fence is always ```tsx fiddle``` — lang stays the real language
// (so an unmodified fence still highlights correctly wherever it lands) and
// the "fiddle" meta keyword is the activation marker, stripped back off
// before the source reaches code-shell.
export function isFiddleBlock(node: Code): boolean {
  if ((node.lang ?? "").toLowerCase() !== "tsx") return false;
  return tokenizeMeta(node.meta).flags.includes("fiddle");
}

function stripFiddleKeyword(meta: string | null | undefined): string | null {
  return stripMetaFlag(meta, "fiddle");
}

export function getBlockLanguage(node: Code): string {
  if (node.lang && node.lang !== "motion-canvas") {
    return node.lang;
  }
  return "tsx";
}

export const remarkMotionCanvas: Plugin<[MotionCanvasOptions?], Root> = (
  options = {},
) => {
  const defaultAutoplay = options.defaultAutoplay ?? false;
  const verbose = options.verbose ?? false;
  const postersRequired = options.postersRequired ?? false;
  const manifestPath = options.posterManifestPath ?? defaultManifestPath();

  return (tree, file) => {
    const manifest =
      options.posterManifest !== undefined
        ? options.posterManifest
        : readManifestCached<PosterManifest>(manifestPath, "remark-motion-canvas");

    const blocks: Array<{
      node: Code;
      index: number;
      parent: { children: unknown[] };
    }> = [];

    visit(tree, "code", (node: Code, index, parent) => {
      if (
        (isMotionCanvasBlock(node) || isFiddleBlock(node)) &&
        index !== undefined &&
        parent
      ) {
        blocks.push({ node, index, parent });
      }
    });

    const extractedBlocks: MotionCanvasBlock[] = [];

    for (let i = blocks.length - 1; i >= 0; i--) {
      const { node, index, parent } = blocks[i]!;
      const block = toMotionCanvasBlock(node, { sourceFile: file.path, defaultAutoplay });
      const hash = block.hash;

      const variantId = posterVariantId(
        hash,
        block.width || 1920,
        block.height || 1080,
        block.poster,
      );
      const posterEntry = manifest?.entries[variantId] ?? null;
      if (!posterEntry && postersRequired) {
        throw new Error(
          `[remark-motion-canvas] Missing poster for scene ${hash} (source: ${
            file.path ?? "unknown"
          }). Run \`bun run posters\` before building in production.`,
        );
      }

      extractedBlocks.push(block);
      if (block.kind === "fiddle") {
        const codeNode: Code = {
          type: "code",
          lang: "tsx",
          meta: stripFiddleKeyword(node.meta),
          value: block.code,
        };
        parent.children[index] = createFiddleNode(block, codeNode, posterEntry, options.icons, options.foldIcon);
      } else {
        const figure =
          posterEntry && isStaticScene(posterEntry)
            ? createStaticFigureNode(block, posterEntry)
            : createPlayerNode(block, posterEntry, options.icons);
        parent.children[index] =
          file.path && !file.path.endsWith(".mdx")
            ? (playerShape(figure) as typeof figure)
            : figure;
      }
    }

    // Replace-by-source rather than plain registration, and unconditionally:
    // a file whose last fence was just deleted has to drop its old entries
    // too, and that file produces no blocks at all.
    if (file.path) {
      if (options.registry) {
        options.registry.replaceBlocksForSource(file.path, extractedBlocks);
      } else {
        replaceMotionCanvasBlocksForSource(file.path, extractedBlocks);
      }
    } else if (extractedBlocks.length > 0) {
      if (options.registry) {
        options.registry.registerBlocks(extractedBlocks);
      } else {
        registerMotionCanvasBlocks(extractedBlocks);
      }
    }

    if (extractedBlocks.length > 0) {
      if (verbose) {
        console.log(
          `[remark-motion-canvas] Found ${extractedBlocks.length} motion-canvas block(s) in ${file.path || "unknown"}`,
        );
      }
    }
  };
};
