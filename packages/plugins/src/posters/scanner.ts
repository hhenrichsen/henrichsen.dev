import { existsSync, readFileSync, readdirSync, statSync } from "fs";
import { join } from "path";
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkDirective from "remark-directive";
import { visit } from "unist-util-visit";
import type { Root, Code } from "mdast";
import { VFile } from "vfile";
import { remarkStepwise, remarkResult, remarkTerminal } from "@henrichsen.dev/code-shell";
import {
  isMotionCanvasBlock,
  isFiddleBlock,
  parseMeta,
  blockHash,
  getBlockLanguage,
  detectSlideUsage,
  posterVariantId,
} from "../remark-motion-canvas";
import type { MotionCanvasBlock } from "../types";

export interface ScannedScene {
  block: MotionCanvasBlock;
  sourceFile: string;
}

interface ContentCollection {
  base: string;
  extensions: string[];
}

// The collection roots and extensions of the loader globs in
// packages/site/src/content.config.ts (`**/[^_]*.mdx` for blog/guides/
// snippets, `**/[^_]*.md` for lecture). Kept in sync by hand — the site
// package can't be imported from here.
export const CONTENT_COLLECTIONS: ContentCollection[] = [
  { base: "blog", extensions: [".mdx"] },
  { base: "guides", extensions: [".mdx"] },
  { base: "snippets", extensions: [".mdx"] },
  { base: "lecture", extensions: [".md"] },
];

// The loader globs constrain only the FILENAME's first character — `**/`
// traverses underscore-prefixed directories like any other, so a post
// under `_drafts/` is published and needs a poster.
function findFiles(dir: string, extensions: string[]): string[] {
  if (!existsSync(dir)) return [];
  const results: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      results.push(...findFiles(full, extensions));
    } else if (!entry.startsWith("_") && extensions.some((ext) => entry.endsWith(ext))) {
      results.push(full);
    }
  }
  return results;
}

// Parity target: every file Astro's content layer loads, drafts included. The
// remark pipeline runs over all of them, and every scene it sees needs a poster.
export function findContentFiles(contentRoot: string): string[] {
  return CONTENT_COLLECTIONS.flatMap((collection) =>
    findFiles(join(contentRoot, collection.base), collection.extensions),
  );
}

// Runs the same pre-motion-canvas remark stack the site build runs
// (remark-directive -> remarkStepwise -> remarkResult -> remarkTerminal)
// before collecting fences, so a scene fence consumed by a `:::stepwise`
// container (which replaces the directive with a raw html node) is not
// double-counted as a standalone scene.
async function preprocessTree(text: string, filePath: string): Promise<Root> {
  const processor = unified()
    .use(remarkParse)
    .use(remarkDirective)
    .use(remarkStepwise)
    .use(remarkResult)
    .use(remarkTerminal);
  const file = new VFile({ path: filePath, value: text });
  const tree = processor.parse(file) as Root;
  return (await processor.run(tree, file)) as Root;
}

export async function scanFile(
  filePath: string,
  text: string = readFileSync(filePath, "utf8"),
): Promise<ScannedScene[]> {
  const tree = await preprocessTree(text, filePath);
  const scenes: ScannedScene[] = [];

  visit(tree, "code", (node: Code) => {
    const isFiddle = isFiddleBlock(node);
    if (!isMotionCanvasBlock(node) && !isFiddle) return;
    const code = node.value;
    const hash = blockHash(code, isFiddle ? "fiddle" : "motion-canvas");
    const meta = parseMeta(node.meta);
    const block: MotionCanvasBlock = {
      hash,
      code,
      lang: isFiddle ? "tsx" : getBlockLanguage(node),
      title: meta.title,
      caption: meta.caption,
      autoplay: meta.autoplay ?? false,
      width: meta.width,
      height: meta.height,
      sourceFile: filePath,
      hasSlides: isFiddle ? false : detectSlideUsage(code),
      poster: meta.poster,
      kind: isFiddle ? "fiddle" : "motion-canvas",
    };
    scenes.push({ block, sourceFile: filePath });
  });

  return scenes;
}

// Dedups by render-variant identity (scene hash + width/height/poster
// selector), not by source hash alone — the same scene code rendered at two
// dimensions or two poster frames is two distinct entries, both needed.
export async function scanContent(contentRoot: string): Promise<ScannedScene[]> {
  const files = findContentFiles(contentRoot);
  const byVariant = new Map<string, ScannedScene>();
  for (const file of files) {
    for (const scene of await scanFile(file)) {
      const width = scene.block.width || 1920;
      const height = scene.block.height || 1080;
      const variantId = posterVariantId(scene.block.hash, width, height, scene.block.poster);
      if (!byVariant.has(variantId)) {
        byVariant.set(variantId, scene);
      }
    }
  }
  return Array.from(byVariant.values());
}
