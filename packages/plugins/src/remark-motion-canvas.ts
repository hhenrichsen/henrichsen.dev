import type { Root, Code } from "mdast";
import type { Plugin } from "unified";
import { visit } from "unist-util-visit";
import { createHash } from "crypto";
import { readFileSync, statSync } from "fs";
import { resolve } from "path";
import type { MotionCanvasBlock, PosterManifest, PosterManifestEntry } from "./types";
import type { MotionCanvasRegistry } from "./registry";
import { registerMotionCanvasBlocks } from "./vite-motion-canvas";

interface MdxJsxAttribute {
  type: "mdxJsxAttribute";
  name: string;
  value: string | null;
}

interface MdxJsxTextNode {
  type: "text";
  value: string;
}

interface MdxJsxFlowElement {
  type: "mdxJsxFlowElement";
  name: string;
  attributes: MdxJsxAttribute[];
  children: Array<MdxJsxFlowElement | MdxJsxTextNode>;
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

// Reloads the manifest only when its mtime has changed, instead of caching it
// once at plugin construction. In dev, `bun run posters` regenerates the
// manifest after the Astro dev server has already built its remark plugin
// pipeline once — without this, poster entries rendered mid-session would
// never show up until the dev server restarted.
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

export function parseMeta(meta: string | null | undefined): ParsedMeta {
  if (!meta) return {};

  const result: ParsedMeta = {};

  const titleMatch = meta.match(/title=["']([^"']+)["']/);
  if (titleMatch) {
    result.title = titleMatch[1];
  }

  const captionMatch = meta.match(/caption=["']([^"']+)["']/);
  if (captionMatch) {
    result.caption = captionMatch[1];
  }

  const widthMatch = meta.match(/\bwidth=(\d+)/);
  if (widthMatch) {
    result.width = parseInt(widthMatch[1]!, 10);
  }

  const heightMatch = meta.match(/\bheight=(\d+)/);
  if (heightMatch) {
    result.height = parseInt(heightMatch[1]!, 10);
  }

  if (/\bautoplay\b/.test(meta)) {
    result.autoplay = true;
  }

  const posterMatch = meta.match(/\bposter=(\S+)/);
  if (posterMatch) {
    const raw = posterMatch[1]!;
    const value = Number(raw);
    if (!Number.isFinite(value) || value < 0) {
      throw new Error(
        `[remark-motion-canvas] Invalid poster="${raw}": must be a finite number >= 0.`,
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

export function createPlayerNode(
  block: MotionCanvasBlock,
  poster?: PosterManifestEntry | null,
): MdxJsxFlowElement {
  const w = block.width || 1920;
  const h = block.height || 1080;

  const attributes: MdxJsxAttribute[] = [
    {
      type: "mdxJsxAttribute",
      name: "class",
      value: "motion-canvas-container",
    },
    {
      type: "mdxJsxAttribute",
      name: "data-motion-canvas",
      value: block.hash,
    },
    {
      type: "mdxJsxAttribute",
      name: "style",
      value: `--mc-ar: ${w} / ${h}`,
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

  const children: MdxJsxFlowElement["children"] = [];

  children.push({
    type: "mdxJsxFlowElement",
    name: "button",
    attributes: [
      { type: "mdxJsxAttribute", name: "class", value: "mc-activate" },
      { type: "mdxJsxAttribute", name: "type", value: "button" },
      { type: "mdxJsxAttribute", name: "aria-label", value: "Play animation" },
    ],
    children: [{ type: "text", value: "▶" }],
  });

  if (poster) {
    children.push({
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
        {
          type: "mdxJsxAttribute",
          name: "width",
          value: String(poster.width),
        },
        {
          type: "mdxJsxAttribute",
          name: "height",
          value: String(poster.height),
        },
        { type: "mdxJsxAttribute", name: "loading", value: "lazy" },
        { type: "mdxJsxAttribute", name: "decoding", value: "async" },
      ],
      children: [],
    });
  }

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
  if (node.meta && /(?:^|\s)motion-canvas(?:\s|$)/.test(node.meta)) {
    return true;
  }
  return false;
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
      if (isMotionCanvasBlock(node) && index !== undefined && parent) {
        blocks.push({ node, index, parent });
      }
    });

    const extractedBlocks: MotionCanvasBlock[] = [];

    for (let i = blocks.length - 1; i >= 0; i--) {
      const { node, index, parent } = blocks[i]!;
      const code = node.value;
      const hash = generateHash(code);
      const metaOptions = parseMeta(node.meta);

      const block: MotionCanvasBlock = {
        hash,
        code,
        lang: getBlockLanguage(node),
        title: metaOptions.title,
        caption: metaOptions.caption,
        autoplay: metaOptions.autoplay ?? defaultAutoplay,
        width: metaOptions.width,
        height: metaOptions.height,
        sourceFile: file.path,
        hasSlides: detectSlideUsage(code),
        poster: metaOptions.poster,
      };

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
      parent.children[index] = createPlayerNode(block, posterEntry);
    }

    if (extractedBlocks.length > 0) {
      if (options.registry) {
        options.registry.registerBlocks(extractedBlocks);
      } else {
        registerMotionCanvasBlocks(extractedBlocks);
      }
      if (verbose) {
        console.log(
          `[remark-motion-canvas] Found ${extractedBlocks.length} motion-canvas block(s) in ${file.path || "unknown"}`,
        );
      }
    }
  };
};
