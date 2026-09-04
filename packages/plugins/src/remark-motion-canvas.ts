import type { Root, Code } from "mdast";
import type { Node } from "unist";
import type { Plugin } from "unified";
import { visit } from "unist-util-visit";
import { createHash } from "crypto";
import { readFileSync, statSync } from "fs";
import { resolve } from "path";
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

interface MdxJsxAttribute {
  type: "mdxJsxAttribute";
  name: string;
  value: string | null;
}

interface MdxJsxTextNode {
  type: "text";
  value: string;
}

/** Raw markup a control carries — the site's injected icon. */
interface MdxJsxHtmlNode {
  type: "html";
  value: string;
}

interface MdxJsxFlowElement {
  type: "mdxJsxFlowElement";
  name: string;
  attributes: MdxJsxAttribute[];
  // A raw mdast `code` node is a legal child: it's how a fiddle figure hands
  // its static view off to code-shell, which runs later in the same remark
  // pipeline and replaces it in place.
  children: Array<MdxJsxFlowElement | MdxJsxTextNode | MdxJsxHtmlNode | Code>;
}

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
  // Defaults to production builds (or MC_POSTERS_REQUIRED=1): a scene
  // missing a poster throws instead of silently rendering without one.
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

function isEnoent(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === "ENOENT"
  );
}

export function loadPosterManifest(manifestPath: string): PosterManifest | null {
  try {
    const raw = readFileSync(manifestPath, "utf8");
    return JSON.parse(raw) as PosterManifest;
  } catch (error) {
    if (isEnoent(error)) return null;
    throw new Error(
      `[remark-motion-canvas] Failed to read poster manifest at ${manifestPath}: ${String(error)}`,
    );
  }
}

interface ManifestCacheEntry {
  mtimeMs: number;
  manifest: PosterManifest | null;
}

const manifestCache = new Map<string, ManifestCacheEntry>();

// Keyed on mtime, not cached once: `bun run posters` rewrites the manifest
// while the dev server holds a built plugin pipeline.
function loadPosterManifestCached(manifestPath: string): PosterManifest | null {
  let mtimeMs: number;
  try {
    mtimeMs = statSync(manifestPath).mtimeMs;
  } catch (error) {
    if (!isEnoent(error)) throw error;
    manifestCache.delete(manifestPath);
    return null;
  }

  const cached = manifestCache.get(manifestPath);
  if (cached && cached.mtimeMs === mtimeMs) return cached.manifest;

  const manifest = loadPosterManifest(manifestPath);
  manifestCache.set(manifestPath, { mtimeMs, manifest });
  return manifest;
}

function postersRequiredByDefault(): boolean {
  return (
    process.env.NODE_ENV === "production" || process.env.MC_POSTERS_REQUIRED === "1"
  );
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

function controlButton(
  className: string,
  control: McGlyphControl,
  icons: McIcons | undefined,
  disabled = false,
): MdxJsxFlowElement {
  const markup = controlMarkup(control, icons);
  return {
    type: "mdxJsxFlowElement",
    name: "button",
    attributes: [
      { type: "mdxJsxAttribute", name: "class", value: className },
      { type: "mdxJsxAttribute", name: "type", value: "button" },
      ...(disabled
        ? [{ type: "mdxJsxAttribute" as const, name: "disabled", value: null }]
        : []),
      { type: "mdxJsxAttribute", name: "aria-label", value: MC_CONTROL[control].label },
    ],
    children: [
      markup.startsWith("<")
        ? { type: "html", value: markup }
        : { type: "text", value: markup },
    ],
  };
}

// Restart and speed close every control row. They are hidden wherever the
// player is inline (global.css) and revealed only by the deck's fullscreen
// animation overlay, so both renderings share one control implementation.
function createExtraControls(icons: McIcons | undefined): MdxJsxFlowElement[] {
  const extra = `${MC_CLASS.button} ${MC_CLASS.extra}`;
  return [
    controlButton(`${extra} ${MC_CLASS.restart}`, "restart", icons),
    {
      type: "mdxJsxFlowElement",
      name: "button",
      attributes: [
        { type: "mdxJsxAttribute", name: "class", value: `${extra} ${MC_CLASS.speed}` },
        { type: "mdxJsxAttribute", name: "type", value: "button" },
        { type: "mdxJsxAttribute", name: "aria-label", value: MC_CONTROL.speed.label },
      ],
      children: [{ type: "text", value: MC_CONTROL.speed.glyph }],
    },
  ];
}

// Static, pre-hydration player chrome for a non-slide scene. Mirrors the
// structure McPlayerControls builds at runtime (mc-ctrl-btn play button,
// mc-scrub-wrapper > mc-scrub-track > mc-scrub-fill, mc-time label) so
// global.css styles both identically and activation can swap one for the
// other with no layout jump.
function createStaticPlayerControls(
  entry: PosterManifestEntry | null,
  icons: McIcons | undefined,
): MdxJsxFlowElement {
  const durationFrames = entry?.durationFrames ?? 0;
  const fps = entry?.fps ?? 30;

  return {
    type: "mdxJsxFlowElement",
    name: "div",
    attributes: [
      { type: "mdxJsxAttribute", name: "class", value: MC_CLASS.controls },
      { type: "mdxJsxAttribute", name: "data-mc-static", value: "true" },
    ],
    children: [
      controlButton(
        `${MC_CLASS.button} ${MC_CLASS.play}`,
        "play",
        icons,
      ),
      {
        type: "mdxJsxFlowElement",
        name: "div",
        attributes: [
          { type: "mdxJsxAttribute", name: "class", value: MC_CLASS.scrubWrapper },
        ],
        children: [
          {
            type: "mdxJsxFlowElement",
            name: "div",
            attributes: [
              { type: "mdxJsxAttribute", name: "class", value: MC_CLASS.scrubTrack },
              { type: "mdxJsxAttribute", name: "role", value: "slider" },
              {
                type: "mdxJsxAttribute",
                name: "aria-label",
                value: MC_CONTROL.seek.label,
              },
              { type: "mdxJsxAttribute", name: "aria-valuemin", value: "0" },
              {
                type: "mdxJsxAttribute",
                name: "aria-valuemax",
                value: String(durationFrames),
              },
              { type: "mdxJsxAttribute", name: "aria-valuenow", value: "0" },
            ],
            children: [
              {
                type: "mdxJsxFlowElement",
                name: "div",
                attributes: [
                  { type: "mdxJsxAttribute", name: "class", value: MC_CLASS.scrubFill },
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
      },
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

// The animation pane's own floor in the resizable split, and the default
// the static grid (and a resizer double-click reset) uses. There is no
// fixed ceiling: the pane takes whatever the split's measured width leaves
// once the code column keeps its own floor.
const FIDDLE_ANIM_MIN_WIDTH = 180;
const FIDDLE_ANIM_DEFAULT_WIDTH = 296;

// The console's floor and default. It only resizes in workspace fullscreen,
// where the frame owns the viewport height and the split gives up whatever
// the console takes; the flow layout keeps its fixed strip.
const FIDDLE_CONSOLE_MIN_HEIGHT = 80;
const FIDDLE_CONSOLE_DEFAULT_HEIGHT = 180;

interface FiddleResizer {
  className: string;
  orientation: "vertical" | "horizontal";
  label: string;
  // The custom property this resizer writes, the ancestor it writes it on,
  // and the descendant whose current size seeds a drag.
  property: string;
  owner: string;
  measure: string;
  // The element whose measured size both sides share, and the custom
  // property on it holding what the other side keeps. Ceiling = that
  // measured size, less the reserve and the resizer's own track.
  space: string;
  reserve: string;
  min: number;
  fallback: number;
}

// A window-splitter (ARIA separator pattern: a focusable role="separator",
// not a button). Every bound and selector the drag/keyboard handlers need
// rides on the node itself, so BaseLayout.astro's page-chrome delegate
// stays axis-agnostic and holds no copy of these numbers. The node only has
// to exist and be reachable pre-activation, same as the fullscreen and copy
// chips.
//
// The static aria-value* triple describes the un-scripted widget, which
// cannot move at all: min, max and now are all the rendered default. The
// delegate measures the real range and rewrites min/max on page load, on
// viewport resize and on fullscreen change.
function createFiddleResizer(spec: FiddleResizer): MdxJsxFlowElement {
  return {
    type: "mdxJsxFlowElement",
    name: "div",
    attributes: [
      {
        type: "mdxJsxAttribute",
        name: "class",
        value: `fiddle-resizer ${spec.className}`,
      },
      { type: "mdxJsxAttribute", name: "role", value: "separator" },
      { type: "mdxJsxAttribute", name: "aria-orientation", value: spec.orientation },
      { type: "mdxJsxAttribute", name: "aria-label", value: spec.label },
      { type: "mdxJsxAttribute", name: "aria-valuemin", value: String(spec.fallback) },
      { type: "mdxJsxAttribute", name: "aria-valuemax", value: String(spec.fallback) },
      { type: "mdxJsxAttribute", name: "aria-valuenow", value: String(spec.fallback) },
      { type: "mdxJsxAttribute", name: "data-resize-var", value: spec.property },
      { type: "mdxJsxAttribute", name: "data-resize-owner", value: spec.owner },
      { type: "mdxJsxAttribute", name: "data-resize-measure", value: spec.measure },
      { type: "mdxJsxAttribute", name: "data-resize-space", value: spec.space },
      { type: "mdxJsxAttribute", name: "data-resize-reserve", value: spec.reserve },
      { type: "mdxJsxAttribute", name: "data-resize-min", value: String(spec.min) },
      { type: "mdxJsxAttribute", name: "data-resize-default", value: String(spec.fallback) },
      { type: "mdxJsxAttribute", name: "tabindex", value: "0" },
    ],
    children: [],
  };
}

function createFiddlePaneDivider(): MdxJsxFlowElement {
  return createFiddleResizer({
    className: "fiddle-divider",
    orientation: "vertical",
    label: "Resize code and preview panes",
    property: "--fiddle-anim-width",
    owner: ".fiddle-split",
    measure: ".fiddle-pane-animation",
    space: ".fiddle-split",
    reserve: "--fiddle-code-min",
    min: FIDDLE_ANIM_MIN_WIDTH,
    fallback: FIDDLE_ANIM_DEFAULT_WIDTH,
  });
}

function createFiddleConsoleDivider(): MdxJsxFlowElement {
  return createFiddleResizer({
    className: "fiddle-console-divider",
    orientation: "horizontal",
    label: "Resize console",
    property: "--fiddle-console-height",
    owner: ".fiddle-drawer",
    measure: ".fiddle-drawer__body",
    space: ".fiddle-frame",
    reserve: "--fiddle-console-reserve",
    min: FIDDLE_CONSOLE_MIN_HEIGHT,
    fallback: FIDDLE_CONSOLE_DEFAULT_HEIGHT,
  });
}

// A pane-visibility toggle chip. Pressed means the pane is on screen, so
// both chips ship pressed. `data-collapse-target` names the pane;
// BaseLayout's delegate reads it to flip `.fiddle-split`'s `data-collapsed`
// (only one pane can be collapsed at a time).
function createFiddleCollapseChip(
  target: "code" | "animation",
  label: string,
): MdxJsxFlowElement {
  return {
    type: "mdxJsxFlowElement",
    name: "button",
    attributes: [
      { type: "mdxJsxAttribute", name: "class", value: "fiddle-collapse" },
      { type: "mdxJsxAttribute", name: "type", value: "button" },
      { type: "mdxJsxAttribute", name: "data-collapse-target", value: target },
      { type: "mdxJsxAttribute", name: "aria-pressed", value: "true" },
      { type: "mdxJsxAttribute", name: "aria-label", value: `Show ${label} pane` },
    ],
    children: [{ type: "text", value: label }],
  };
}

// The fiddle frame's shared header: window-dot chrome tag, filename,
// language badge, and copy/run/reset. Built once here rather than per-pane
// since it spans both the code and animation panes, reusing code-shell's
// own bar classes instead of forking a parallel set.
function createFiddleFrameHeader(block: MotionCanvasBlock): MdxJsxFlowElement {
  const language = resolveLanguage("typescript");
  const filename = block.title ?? "fiddle.tsx";

  return {
    type: "mdxJsxFlowElement",
    name: "header",
    attributes: [
      { type: "mdxJsxAttribute", name: "class", value: "code-shell__bar fiddle-frame__bar" },
    ],
    children: [
      {
        type: "mdxJsxFlowElement",
        name: "span",
        attributes: [{ type: "mdxJsxAttribute", name: "class", value: "code-shell__tag" }],
        children: [{ type: "text", value: language.name }],
      },
      {
        type: "mdxJsxFlowElement",
        name: "span",
        attributes: [{ type: "mdxJsxAttribute", name: "class", value: "code-shell__title" }],
        children: [{ type: "text", value: filename }],
      },
      {
        type: "mdxJsxFlowElement",
        name: "span",
        attributes: [
          { type: "mdxJsxAttribute", name: "class", value: "code-shell__rule" },
          { type: "mdxJsxAttribute", name: "aria-hidden", value: "true" },
        ],
        children: [],
      },
      {
        type: "mdxJsxFlowElement",
        name: "button",
        attributes: [
          { type: "mdxJsxAttribute", name: "class", value: "fiddle-copy" },
          { type: "mdxJsxAttribute", name: "type", value: "button" },
        ],
        children: [{ type: "text", value: "Copy" }],
      },
      {
        type: "mdxJsxFlowElement",
        name: "button",
        attributes: [
          { type: "mdxJsxAttribute", name: "class", value: "fiddle-run" },
          { type: "mdxJsxAttribute", name: "type", value: "button" },
          // Enabled from the start: Run is one of the broad activation
          // surfaces (BaseLayout delegates its pre-activation click into
          // activate-then-compile), not just a post-activation control.
        ],
        children: [{ type: "text", value: "Run" }],
      },
      {
        type: "mdxJsxFlowElement",
        name: "button",
        attributes: [
          { type: "mdxJsxAttribute", name: "class", value: "fiddle-reset" },
          { type: "mdxJsxAttribute", name: "type", value: "button" },
          { type: "mdxJsxAttribute", name: "disabled", value: null },
        ],
        children: [{ type: "text", value: "Reset" }],
      },
      createFiddleCollapseChip("code", "Code"),
      createFiddleCollapseChip("animation", "Preview"),
      createFiddleFullscreenChip(),
    ],
  };
}

// The animation pane's centered, letterboxed box: the poster occupies it
// before activation, a canvas-hosting iframe after. No overlay button of its
// own — the box itself (and the code pane, and the real play/run buttons)
// are the broad activation surface BaseLayout delegates clicks from.
function createFiddleCanvasBox(
  block: MotionCanvasBlock,
  poster: PosterManifestEntry | null,
): MdxJsxFlowElement {
  const mediaChildren: MdxJsxFlowElement["children"] = [];

  if (poster) {
    mediaChildren.push({
      type: "mdxJsxFlowElement",
      name: "img",
      attributes: [
        { type: "mdxJsxAttribute", name: "class", value: "mc-poster fiddle-poster" },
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
    attributes: [{ type: "mdxJsxAttribute", name: "class", value: "fiddle-canvas-box" }],
    children: [
      {
        type: "mdxJsxFlowElement",
        name: "div",
        attributes: [{ type: "mdxJsxAttribute", name: "class", value: "fiddle-canvas-media" }],
        children: mediaChildren,
      },
    ],
  };
}

// The fiddle fullscreens the whole frame and reuses `.mc-frame__fullscreen`
// (one delegate and one set of CSS serve the standalone player and the
// fiddle alike). A reader who wants the preview alone collapses the code
// pane with its own chip.
function createFiddleFullscreenChip(): MdxJsxFlowElement {
  return {
    type: "mdxJsxFlowElement",
    name: "button",
    attributes: [
      { type: "mdxJsxAttribute", name: "class", value: "mc-frame__fullscreen" },
      { type: "mdxJsxAttribute", name: "type", value: "button" },
      { type: "mdxJsxAttribute", name: "aria-pressed", value: "false" },
      { type: "mdxJsxAttribute", name: "data-fullscreen-target", value: ".fiddle-frame" },
    ],
    children: [{ type: "text", value: "Fullscreen" }],
  };
}

// The output drawer's header strip ships collapsed and empty in the static
// markup — activation only ever appends lines and flips data-open, it
// never builds this chrome, so the strip can't shift when JS takes over.
function createFiddleDrawer(block: MotionCanvasBlock, foldIcon: string): MdxJsxFlowElement {
  const bodyId = `fiddle-drawer-${blockKey(block)}`;
  return {
    type: "mdxJsxFlowElement",
    name: "div",
    attributes: [
      { type: "mdxJsxAttribute", name: "class", value: "fiddle-drawer" },
      { type: "mdxJsxAttribute", name: "data-open", value: "false" },
    ],
    children: [
      createFiddleConsoleDivider(),
      {
        type: "mdxJsxFlowElement",
        name: "div",
        attributes: [{ type: "mdxJsxAttribute", name: "class", value: "fiddle-drawer__header" }],
        children: [
          {
            type: "mdxJsxFlowElement",
            name: "span",
            attributes: [
              { type: "mdxJsxAttribute", name: "class", value: "fiddle-drawer__dot" },
              { type: "mdxJsxAttribute", name: "aria-hidden", value: "true" },
            ],
            children: [],
          },
          {
            type: "mdxJsxFlowElement",
            name: "span",
            attributes: [{ type: "mdxJsxAttribute", name: "class", value: "fiddle-drawer__label" }],
            children: [{ type: "text", value: "OUTPUT · 0 LINES" }],
          },
          {
            type: "mdxJsxFlowElement",
            name: "button",
            attributes: [
              { type: "mdxJsxAttribute", name: "class", value: "fiddle-drawer__toggle" },
              { type: "mdxJsxAttribute", name: "type", value: "button" },
              { type: "mdxJsxAttribute", name: "aria-expanded", value: "false" },
              { type: "mdxJsxAttribute", name: "aria-controls", value: bodyId },
            ],
            children: [
              foldIcon.startsWith("<")
                ? { type: "html", value: foldIcon }
                : { type: "text", value: foldIcon },
              {
                type: "mdxJsxFlowElement",
                name: "span",
                attributes: [
                  {
                    type: "mdxJsxAttribute",
                    name: "class",
                    value: "fiddle-drawer__toggle-label",
                  },
                ],
                children: [{ type: "text", value: "Expand" }],
              },
            ],
          },
        ],
      },
      {
        type: "mdxJsxFlowElement",
        name: "div",
        attributes: [
          { type: "mdxJsxAttribute", name: "class", value: "fiddle-drawer__wrap" },
          // Collapsed by default: `inert` pulls the (currently empty, but
          // not always) body out of the tab order and the a11y tree — a
          // 0fr grid row alone still leaves its content focusable/announced.
          // CodeFold.astro's toggle keeps this in sync with data-open.
          { type: "mdxJsxAttribute", name: "inert", value: null },
        ],
        children: [
          {
            type: "mdxJsxFlowElement",
            name: "div",
            attributes: [
              // Carries the 0fr collapse so the body inside it can hold
              // constant padding — a grid row can't shrink below its item's
              // padding box.
              { type: "mdxJsxAttribute", name: "class", value: "fiddle-drawer__clip" },
            ],
            children: [
              {
                type: "mdxJsxFlowElement",
                name: "div",
                attributes: [
                  { type: "mdxJsxAttribute", name: "class", value: "fiddle-drawer__body" },
                  { type: "mdxJsxAttribute", name: "id", value: bodyId },
                  { type: "mdxJsxAttribute", name: "role", value: "log" },
                ],
                children: [],
              },
            ],
          },
        ],
      },
    ],
  };
}

// Renders the fiddle figure's final frame up front: one header spanning
// both panes, a code pane holding the fence source, and an animation pane
// holding the letterboxed poster box plus static player controls.
// Activation swaps pane *contents* in place; the frame, header, and drawer
// persist across activation untouched.
export function createFiddleNode(
  block: MotionCanvasBlock,
  codeNode: Code,
  poster?: PosterManifestEntry | null,
  icons?: McIcons,
  foldIcon?: string,
): MdxJsxFlowElement {
  const w = block.width || 1920;
  const h = block.height || 1080;
  const posterEntry = poster ?? null;
  // `--fiddle-ar` drives the `aspect-ratio` property (which needs "w / h"
  // syntax); `--fiddle-ar-decimal` is the same ratio as a bare number, for
  // the container-query letterbox math in global.css (`calc()` can multiply
  // a length by a number, not by an aspect-ratio pair).
  const arDecimal = (w / h).toFixed(6);

  const attributes: MdxJsxAttribute[] = [
    { type: "mdxJsxAttribute", name: "class", value: "fiddle-figure" },
    { type: "mdxJsxAttribute", name: "data-fiddle", value: "true" },
    { type: "mdxJsxAttribute", name: "data-scene-hash", value: blockKey(block) },
    // The harness renders at this size (fiddle-runtime forwards it via the
    // host's configure message) — without it every scene renders at the
    // 1920x1080 default and non-16:9 fences stretch to fit their box. Always
    // the resolved size, defaults included, so there is exactly one pair of
    // these attributes whether or not the fence declared dimensions.
    { type: "mdxJsxAttribute", name: "data-width", value: String(w) },
    { type: "mdxJsxAttribute", name: "data-height", value: String(h) },
    {
      type: "mdxJsxAttribute",
      name: "style",
      value: `--fiddle-ar: ${w} / ${h}; --fiddle-ar-decimal: ${arDecimal}`,
    },
  ];

  if (block.title) {
    attributes.push({ type: "mdxJsxAttribute", name: "data-title", value: block.title });
  }

  const frame: MdxJsxFlowElement = {
    type: "mdxJsxFlowElement",
    name: "div",
    attributes: [
      { type: "mdxJsxAttribute", name: "class", value: "fiddle-frame" },
      { type: "mdxJsxAttribute", name: "data-fiddle-frame", value: "true" },
      {
        type: "mdxJsxAttribute",
        name: "style",
        value: `--lang-color:${resolveLanguage("typescript").color}`,
      },
    ],
    children: [
      createFiddleFrameHeader(block),
      {
        type: "mdxJsxFlowElement",
        name: "div",
        attributes: [
          { type: "mdxJsxAttribute", name: "class", value: "fiddle-split" },
          { type: "mdxJsxAttribute", name: "data-collapsed", value: "none" },
        ],
        children: [
          {
            type: "mdxJsxFlowElement",
            name: "div",
            attributes: [
              { type: "mdxJsxAttribute", name: "class", value: "fiddle-pane fiddle-pane-code" },
            ],
            children: [codeNode],
          },
          createFiddlePaneDivider(),
          {
            type: "mdxJsxFlowElement",
            name: "div",
            attributes: [
              {
                type: "mdxJsxAttribute",
                name: "class",
                value: "fiddle-pane fiddle-pane-animation",
              },
            ],
            children: [
              createFiddleCanvasBox(block, posterEntry),
              createStaticPlayerControls(posterEntry, icons),
            ],
          },
        ],
      },
      createFiddleDrawer(block, foldIcon ?? "▸"),
    ],
  };

  const children: MdxJsxFlowElement["children"] = [frame];

  if (block.caption) {
    children.push({
      type: "mdxJsxFlowElement",
      name: "figcaption",
      attributes: [{ type: "mdxJsxAttribute", name: "class", value: "fiddle-caption" }],
      children: [{ type: "text", value: block.caption }],
    });
  }

  return { type: "mdxJsxFlowElement", name: "figure", attributes, children };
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
  const postersRequired = options.postersRequired ?? postersRequiredByDefault();
  const manifestPath = options.posterManifestPath ?? defaultManifestPath();

  return (tree, file) => {
    const manifest =
      options.posterManifest !== undefined
        ? options.posterManifest
        : loadPosterManifestCached(manifestPath);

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
      const isFiddle = isFiddleBlock(node);
      const code = node.value;
      const hash = blockHash(code, isFiddle ? "fiddle" : "motion-canvas");
      const metaOptions = parseMeta(node.meta);

      const block: MotionCanvasBlock = {
        hash,
        code,
        lang: isFiddle ? "tsx" : getBlockLanguage(node),
        title: metaOptions.title,
        caption: metaOptions.caption,
        autoplay: metaOptions.autoplay ?? defaultAutoplay,
        width: metaOptions.width,
        height: metaOptions.height,
        sourceFile: file.path,
        // Fiddles have no slide chrome — the poster harness always renders
        // them as a single scene regardless of beginSlide() usage.
        hasSlides: isFiddle ? false : detectSlideUsage(code),
        poster: metaOptions.poster,
        kind: isFiddle ? "fiddle" : "motion-canvas",
      };
      block.id = blockId(block);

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
      if (isFiddle) {
        const codeNode: Code = {
          type: "code",
          lang: "tsx",
          meta: stripFiddleKeyword(node.meta),
          value: code,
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
