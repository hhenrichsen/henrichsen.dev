import type { Code } from "mdast";
import { scanFenceFile, scanFences } from "../content-scan";
import type { ContentCollection, FenceScan, ScannedFence } from "../content-scan";
import {
  isMotionCanvasBlock,
  isFiddleBlock,
  posterVariantId,
  toMotionCanvasBlock,
} from "../remark-motion-canvas";
import type { MotionCanvasBlock } from "../types";

export { findContentFiles, contentRoots } from "../content-scan";
export type { ContentCollection } from "../content-scan";

export type ScannedScene = ScannedFence<MotionCanvasBlock>;

const SCENE_FENCES: FenceScan<MotionCanvasBlock> = {
  match: (node: Code) => isMotionCanvasBlock(node) || isFiddleBlock(node),
  toBlock: (node, sourceFile) => toMotionCanvasBlock(node, { sourceFile, defaultAutoplay: false }),
};

export function scanFile(filePath: string, text?: string): Promise<ScannedScene[]> {
  return scanFenceFile(SCENE_FENCES, filePath, text);
}

/**
 * Every fence in the content tree, keyed the way the registry keys them —
 * what `viteMotionCanvasPlugin`'s `seedBlocks` wants. Unlike `scanContent`
 * this dedups by registry identity, not by poster variant: two fences that
 * share a poster still need a scene entry each.
 */
export async function scanRegistryBlocks(
  contentRoot: string | readonly string[],
  collections: readonly ContentCollection[],
): Promise<MotionCanvasBlock[]> {
  const found = await scanFences(SCENE_FENCES, contentRoot, collections, (block) => block.id);
  return found.map(({ block }) => block);
}

// Dedups by render-variant identity (scene hash + width/height/poster
// selector), not by source hash alone — the same scene code rendered at two
// dimensions or two poster frames is two distinct entries, both needed.
export function scanContent(
  contentRoot: string | readonly string[],
  collections: readonly ContentCollection[],
): Promise<ScannedScene[]> {
  return scanFences(SCENE_FENCES, contentRoot, collections, (block) =>
    posterVariantId(block.hash, block.width || 1920, block.height || 1080, block.poster),
  );
}
