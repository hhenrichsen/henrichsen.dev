import { describe, it, expect } from "vitest";
import { unified } from "unified";
import remarkParse from "remark-parse";
import { VFile } from "vfile";
import type { Root } from "mdast";
import { remarkMotionCanvas, generateHash, posterVariantId } from "../src/remark-motion-canvas";
import { createMotionCanvasRegistry } from "../src/registry";
import type { PosterManifest, PosterManifestEntry } from "../src/types";

const SCENE_CODE = `export default makeScene2D(function* (view) {});`;
const HASH = generateHash(SCENE_CODE);
const FENCE = `\`\`\`tsx motion-canvas caption="A still"\n${SCENE_CODE}\n\`\`\`\n`;
const VARIANT_ID = posterVariantId(HASH, 1920, 1080, undefined);

interface JsxNode {
  type: string;
  name: string;
  attributes: { name: string; value: string | null }[];
  children: JsxNode[];
}

function process(entry: PosterManifestEntry): JsxNode {
  const manifest: PosterManifest = { version: 2, entries: { [VARIANT_ID]: entry } };
  const processor = unified()
    .use(remarkParse)
    .use(remarkMotionCanvas, {
      registry: createMotionCanvasRegistry(),
      posterManifest: manifest,
    });
  const file = new VFile({ path: "test.mdx", value: FENCE });
  const tree = processor.parse(file) as Root;
  processor.runSync(tree, file);
  return tree.children[0] as unknown as JsxNode;
}

function classOf(node: JsxNode): string {
  return node.attributes.find((a) => a.name === "class")?.value ?? "";
}

function collect(node: JsxNode, name: string, found: JsxNode[] = []): JsxNode[] {
  if (node.name === name) found.push(node);
  for (const child of node.children ?? []) {
    if (child && typeof child === "object" && "name" in child) collect(child, name, found);
  }
  return found;
}

const STILL: PosterManifestEntry = {
  src: "/posters/dark.webp",
  lightSrc: "/posters/light.webp",
  width: 1920,
  height: 1080,
  durationFrames: 0,
  fps: 30,
  slides: [],
};

describe("a zero-duration scene renders as a figure", () => {
  it("emits the still plate with no activation hook and no controls", () => {
    const figure = process(STILL);
    expect(figure.name).toBe("figure");
    expect(classOf(figure)).toBe("mc-static-figure");
    expect(figure.attributes.find((a) => a.name === "data-motion-canvas")).toBeUndefined();
    expect(collect(figure, "button")).toHaveLength(0);
    expect(collect(figure, "div").map(classOf)).not.toContain("mc-controlbar");
  });

  it("carries one still per theme, both sized so neither shifts the box", () => {
    const stills = collect(process(STILL), "img");
    expect(stills.map(classOf)).toEqual([
      "mc-still mc-still--dark",
      "mc-still mc-still--light",
    ]);
    expect(stills.map((s) => s.attributes.find((a) => a.name === "src")?.value)).toEqual([
      "/posters/dark.webp",
      "/posters/light.webp",
    ]);
    for (const still of stills) {
      expect(still.attributes.find((a) => a.name === "width")?.value).toBe("1920");
      expect(still.attributes.find((a) => a.name === "height")?.value).toBe("1080");
    }
  });

  it("keeps the caption on the figure's own line", () => {
    const caption = collect(process(STILL), "figcaption")[0];
    expect(classOf(caption!)).toBe("mc-caption");
  });

  it("falls back to the one still it has when the theme twin is missing", () => {
    const stills = collect(process({ ...STILL, lightSrc: undefined }), "img");
    expect(stills.map(classOf)).toEqual(["mc-still mc-still--dark"]);
  });

  it("leaves a scene that does advance as a player", () => {
    const figure = process({ ...STILL, lightSrc: undefined, durationFrames: 90 });
    expect(classOf(figure)).toBe("mc-figure");
    expect(figure.attributes.find((a) => a.name === "data-motion-canvas")).toBeDefined();
  });
});
