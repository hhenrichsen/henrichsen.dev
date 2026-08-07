import { describe, it, expect } from "vitest";
import { unified } from "unified";
import remarkParse from "remark-parse";
import { VFile } from "vfile";
import type { Root } from "mdast";
import { remarkMotionCanvas, generateHash, posterVariantId } from "../src/remark-motion-canvas";
import { createMotionCanvasRegistry } from "../src/registry";
import type { PosterManifest } from "../src/types";

const SCENE_CODE = `export default makeScene2D(function* (view) {});`;
const HASH = generateHash(SCENE_CODE);
const FENCE = `\`\`\`tsx motion-canvas\n${SCENE_CODE}\n\`\`\`\n`;
const VARIANT_ID = posterVariantId(HASH, 1920, 1080, undefined);

interface MdxImgLike {
  type: "mdxJsxFlowElement";
  name: string;
  attributes: { name: string; value: string | null }[];
  children: unknown[];
}

function process(
  manifest: PosterManifest | null,
  extraOptions: { postersRequired?: boolean } = {},
): Root {
  const registry = createMotionCanvasRegistry();
  const processor = unified()
    .use(remarkParse)
    .use(remarkMotionCanvas, {
      registry,
      posterManifest: manifest,
      ...extraOptions,
    });
  const file = new VFile({ path: "test.mdx", value: FENCE });
  const tree = processor.parse(file) as Root;
  processor.runSync(tree, file);
  return tree;
}

function figureOf(tree: Root): MdxImgLike {
  return tree.children[0] as unknown as MdxImgLike;
}

// The poster img now lives inside the letterboxed media box
// (mc-frame > mc-body > mc-canvas-box > mc-canvas-media > img), not as a
// direct figure child, so these tests search descendants instead of
// figure.children directly.
function findImg(node: MdxImgLike): MdxImgLike | undefined {
  if (node.name === "img") return node;
  for (const child of node.children) {
    if (!child || typeof child !== "object" || !("name" in child)) continue;
    const found = findImg(child as MdxImgLike);
    if (found) return found;
  }
  return undefined;
}

describe("remark-motion-canvas poster manifest", () => {
  it("emits no poster img when the manifest is null (dev mode)", () => {
    const tree = process(null);
    const figure = figureOf(tree);
    expect(findImg(figure)).toBeUndefined();
  });

  it("emits no poster img when the manifest has no matching entry (dev mode)", () => {
    const tree = process({ version: 1, entries: {} });
    const figure = figureOf(tree);
    expect(findImg(figure)).toBeUndefined();
  });

  it("emits a poster img when the manifest has a matching entry", () => {
    const manifest: PosterManifest = {
      version: 1,
      entries: {
        [VARIANT_ID]: {
          src: "/posters/x.png",
          width: 1920,
          height: 1080,
          durationFrames: 90,
          fps: 30,
          slides: [],
        },
      },
    };
    const tree = process(manifest);
    const figure = figureOf(tree);
    const img = findImg(figure);
    expect(img).toBeDefined();
    expect(img?.attributes.find((a) => a.name === "src")?.value).toBe("/posters/x.png");
  });

  it("does not emit a poster img when the manifest only has an entry for a different variant", () => {
    const manifest: PosterManifest = {
      version: 1,
      entries: {
        [posterVariantId(HASH, 800, 600, undefined)]: {
          src: "/posters/x.png",
          width: 800,
          height: 600,
          durationFrames: 90,
          fps: 30,
          slides: [],
        },
      },
    };
    const tree = process(manifest);
    const figure = figureOf(tree);
    expect(findImg(figure)).toBeUndefined();
  });

  it("throws with the scene hash and source file when posters are required and missing", () => {
    expect(() => process(null, { postersRequired: true })).toThrow(
      new RegExp(`${HASH}.*test\\.mdx|test\\.mdx.*${HASH}`, "s"),
    );
  });

  it("does not throw when posters are required and the manifest has a matching entry", () => {
    const manifest: PosterManifest = {
      version: 1,
      entries: {
        [VARIANT_ID]: {
          src: "/posters/x.png",
          width: 1920,
          height: 1080,
          durationFrames: 90,
          fps: 30,
          slides: [],
        },
      },
    };
    expect(() => process(manifest, { postersRequired: true })).not.toThrow();
  });
});
