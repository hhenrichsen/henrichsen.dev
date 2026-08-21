import { describe, it, expect } from "vitest";
import { unified } from "unified";
import remarkParse from "remark-parse";
import { VFile } from "vfile";
import type { Root } from "mdast";
import { remarkMotionCanvas, blockId } from "../src/remark-motion-canvas";
import { blockKey, createMotionCanvasRegistry } from "../src/registry";
import { generateRegistryModule } from "../src/vite-motion-canvas";
import { makeBlock } from "./helpers";

const SCENE_CODE = `export default makeScene2D(function* (view) {});`;

function run(doc: string, path = "test.mdx") {
  const registry = createMotionCanvasRegistry();
  const processor = unified()
    .use(remarkParse)
    .use(remarkMotionCanvas, { registry, posterManifest: null });
  const file = new VFile({ path, value: doc });
  const tree = processor.parse(file) as Root;
  processor.runSync(tree, file);
  return { registry, tree };
}

function fence(meta: string): string {
  return ["```tsx " + meta, SCENE_CODE, "```", ""].join("\n");
}

describe("blockId — variant identity", () => {
  it("keeps the source hash as the prefix", () => {
    const block = makeBlock({ hash: "abc123" });
    expect(blockId(block).startsWith("abc123-")).toBe(true);
  });

  it("differs for the same source at different sizes", () => {
    const a = makeBlock({ width: 800, height: 600 });
    const b = makeBlock({ width: 400, height: 300 });
    expect(blockId(a)).not.toBe(blockId(b));
  });

  it("differs for the same source at different poster frames", () => {
    expect(blockId(makeBlock({ poster: 1 }))).not.toBe(blockId(makeBlock({ poster: 2 })));
  });

  it("differs for the same source with different titles, captions, or autoplay", () => {
    const base = blockId(makeBlock());
    expect(blockId(makeBlock({ title: "A" }))).not.toBe(base);
    expect(blockId(makeBlock({ caption: "A" }))).not.toBe(base);
    expect(blockId(makeBlock({ autoplay: true }))).not.toBe(base);
  });

  it("is stable for identical meta", () => {
    expect(blockId(makeBlock({ width: 800, title: "A" }))).toBe(
      blockId(makeBlock({ width: 800, title: "A" })),
    );
  });

  it("falls back to the source hash for blocks registered without an id", () => {
    expect(blockKey(makeBlock({ hash: "fixture-abc123" }))).toBe("fixture-abc123");
  });
});

describe("two same-source, different-size fences", () => {
  const doc = fence("motion-canvas width=800 height=600") + fence("motion-canvas width=400 height=300");

  it("registers both independently instead of one overwriting the other", () => {
    const blocks = run(doc).registry.getBlocks();
    expect(blocks).toHaveLength(2);
    expect(new Set(blocks.map((b) => b.hash)).size).toBe(1);
    expect(new Set(blocks.map(blockKey)).size).toBe(2);
  });

  it("resolves each variant to its own dimensions through the registry", () => {
    const { registry } = run(doc);
    const [first, second] = registry.getBlocks();
    expect(registry.getBlock(blockKey(first!))?.width).toBe(first!.width);
    expect(registry.getBlock(blockKey(second!))?.width).toBe(second!.width);
    expect(first!.width).not.toBe(second!.width);
  });

  it("emits one registry-module entry and scene module per variant", () => {
    const { registry } = run(doc);
    const code = generateRegistryModule(registry.getBlocks());
    for (const block of registry.getBlocks()) {
      expect(code).toContain(`["${blockKey(block)}"`);
      expect(code).toContain(`virtual:motion-canvas-scene/${blockKey(block)}`);
    }
  });
});

describe("per-source registry invalidation", () => {
  it("drops a source's old entries when the file is re-processed", () => {
    const registry = createMotionCanvasRegistry();
    const render = (doc: string) => {
      const processor = unified()
        .use(remarkParse)
        .use(remarkMotionCanvas, { registry, posterManifest: null });
      const file = new VFile({ path: "post.mdx", value: doc });
      processor.runSync(processor.parse(file) as Root, file);
    };

    render(fence("motion-canvas width=800 height=600"));
    expect(registry.getBlocks()).toHaveLength(1);

    render(fence("motion-canvas width=400 height=300"));
    expect(registry.getBlocks()).toHaveLength(1);
    expect(registry.getBlocks()[0]!.width).toBe(400);

    render("no fences here\n");
    expect(registry.getBlocks()).toHaveLength(0);
  });

  it("leaves other sources' entries alone", () => {
    const registry = createMotionCanvasRegistry();
    const render = (doc: string, path: string) => {
      const processor = unified()
        .use(remarkParse)
        .use(remarkMotionCanvas, { registry, posterManifest: null });
      const file = new VFile({ path, value: doc });
      processor.runSync(processor.parse(file) as Root, file);
    };

    render(fence("motion-canvas width=800 height=600"), "a.mdx");
    render(fence("motion-canvas width=400 height=300"), "b.mdx");
    expect(registry.getBlocks()).toHaveLength(2);

    render("nothing\n", "a.mdx");
    expect(registry.getBlocks().map((b) => b.sourceFile)).toEqual(["b.mdx"]);
  });
});
