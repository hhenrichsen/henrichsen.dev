import { describe, it, expect } from "vitest";
import { unified } from "unified";
import remarkParse from "remark-parse";
import { VFile } from "vfile";
import type { Root } from "mdast";
import { remarkMotionCanvas, blockHash } from "../src/remark-motion-canvas";
import { blockKey, createMotionCanvasRegistry } from "../src/registry";
import { generateRegistryModule } from "../src/vite-motion-canvas";

const SCENE_CODE = `export default makeScene2D(function* (view) {});`;
const DOC = [
  "```tsx motion-canvas",
  SCENE_CODE,
  "```",
  "",
  "```tsx fiddle",
  SCENE_CODE,
  "```",
  "",
].join("\n");

function extract() {
  const registry = createMotionCanvasRegistry();
  const processor = unified()
    .use(remarkParse)
    .use(remarkMotionCanvas, { registry, posterManifest: null });
  const file = new VFile({ path: "test.mdx", value: DOC });
  const tree = processor.parse(file) as Root;
  processor.runSync(tree, file);
  return registry;
}

describe("identical source under both kinds", () => {
  it("blockHash produces distinct hashes for the same code across kinds", () => {
    expect(blockHash(SCENE_CODE, "motion-canvas")).not.toBe(
      blockHash(SCENE_CODE, "fiddle"),
    );
  });

  it("registers two independent blocks instead of colliding on one", () => {
    const registry = extract();
    const blocks = registry.getBlocks();
    expect(blocks).toHaveLength(2);
    const hashes = new Set(blocks.map((b) => b.hash));
    expect(hashes.size).toBe(2);
  });

  it("the registry module exposes both kinds, and loadSource resolves only the fiddle one", () => {
    const registry = extract();
    const code = generateRegistryModule(registry.getBlocks());
    const mcBlock = registry.getBlocks().find((b) => b.kind === "motion-canvas")!;
    const fiddleBlock = registry.getBlocks().find((b) => b.kind === "fiddle")!;

    expect(code).toContain(`"${blockKey(mcBlock)}"`);
    expect(code).toContain(`"${blockKey(fiddleBlock)}"`);
    expect(code).toContain(
      `loadSource: () => import("virtual:fiddle-source/${blockKey(fiddleBlock)}")`,
    );
    expect(code).not.toContain(
      `loadSource: () => import("virtual:fiddle-source/${blockKey(mcBlock)}")`,
    );
  });
});
