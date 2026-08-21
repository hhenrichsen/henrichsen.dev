import type { ViteDevServer } from "vite";
import type { MotionCanvasBlock } from "./types";

const VIRTUAL_REGISTRY_ID = "virtual:motion-canvas-registry";
const RESOLVED_REGISTRY_ID = "\0" + VIRTUAL_REGISTRY_ID;

/** A block's registry key: its variant id when the producer computed one, its source hash otherwise. */
export function blockKey(block: MotionCanvasBlock): string {
  return block.id ?? block.hash;
}

export class MotionCanvasRegistry {
  private blockRegistry = new Map<string, MotionCanvasBlock>();
  private compiledSceneCache = new Map<string, { code: string; map: string }>();
  private devServer: ViteDevServer | null = null;

  registerBlocks(blocks: MotionCanvasBlock[]): void {
    for (const block of blocks) {
      this.blockRegistry.set(blockKey(block), block);
    }
    if (this.devServer) {
      const mod =
        this.devServer.moduleGraph.getModuleById(RESOLVED_REGISTRY_ID);
      if (mod) {
        this.devServer.moduleGraph.invalidateModule(mod);
      }
    }
  }

  // Registration is additive, so without this a dev session accumulates every
  // key a file ever produced: editing a fence's source or meta registers a new
  // key and leaves the old one resolvable, and deleting a fence leaves its key
  // behind entirely. Re-registering a source replaces its whole set.
  replaceBlocksForSource(sourceFile: string, blocks: MotionCanvasBlock[]): void {
    for (const [key, block] of this.blockRegistry) {
      if (block.sourceFile === sourceFile) this.blockRegistry.delete(key);
    }
    this.registerBlocks(blocks);
  }

  getBlocks(): MotionCanvasBlock[] {
    return Array.from(this.blockRegistry.values());
  }

  getBlock(hash: string): MotionCanvasBlock | undefined {
    return this.blockRegistry.get(hash);
  }

  getCachedScene(hash: string): { code: string; map: string } | undefined {
    return this.compiledSceneCache.get(hash);
  }

  cacheScene(hash: string, compiled: { code: string; map: string }): void {
    this.compiledSceneCache.set(hash, compiled);
  }

  clearCompiledScenes(): void {
    this.compiledSceneCache.clear();
  }

  setDevServer(server: ViteDevServer): void {
    this.devServer = server;
  }

  clear(): void {
    this.blockRegistry.clear();
    this.compiledSceneCache.clear();
    this.devServer = null;
  }
}

export function createMotionCanvasRegistry(): MotionCanvasRegistry {
  return new MotionCanvasRegistry();
}

export const defaultRegistry = new MotionCanvasRegistry();
