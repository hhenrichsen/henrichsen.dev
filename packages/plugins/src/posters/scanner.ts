import { readFileSync } from "fs";
import { visit } from "unist-util-visit";
import type { Code } from "mdast";
import { findContentFiles, preprocessTree } from "../content-scan";
import {
  isMotionCanvasBlock,
  isFiddleBlock,
  parseMeta,
  blockHash,
  blockId,
  getBlockLanguage,
  detectSlideUsage,
  posterVariantId,
} from "../remark-motion-canvas";
import type { MotionCanvasBlock } from "../types";

export { CONTENT_COLLECTIONS, findContentFiles, contentRoots } from "../content-scan";

export interface ScannedScene {
  block: MotionCanvasBlock;
  sourceFile: string;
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
    // Same registry identity the remark plugin gives the fence, so a scanned
    // block and a rendered one are the same entry.
    block.id = blockId(block);
    scenes.push({ block, sourceFile: filePath });
  });

  return scenes;
}

/**
 * Every fence in the content tree, keyed the way the registry keys them —
 * what `viteMotionCanvasPlugin`'s `seedBlocks` wants. Unlike `scanContent`
 * this dedups by registry identity, not by poster variant: two fences that
 * share a poster still need a scene entry each.
 */
export async function scanRegistryBlocks(
  contentRoot: string | readonly string[],
): Promise<MotionCanvasBlock[]> {
  const byKey = new Map<string, MotionCanvasBlock>();
  for (const file of findContentFiles(contentRoot)) {
    for (const { block } of await scanFile(file)) {
      if (block.id && !byKey.has(block.id)) byKey.set(block.id, block);
    }
  }
  return Array.from(byKey.values());
}

// Dedups by render-variant identity (scene hash + width/height/poster
// selector), not by source hash alone — the same scene code rendered at two
// dimensions or two poster frames is two distinct entries, both needed.
export async function scanContent(
  contentRoot: string | readonly string[],
): Promise<ScannedScene[]> {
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
