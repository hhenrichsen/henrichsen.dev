import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { scanFile, scanContent } from "../src/posters/scanner";

const SCENE_CODE = `export default makeScene2D(function* (view) {});`;
const FENCE = (meta = "") => `\`\`\`tsx motion-canvas${meta ? " " + meta : ""}\n${SCENE_CODE}\n\`\`\`\n`;

describe("scanFile", () => {
  it("collects a top-level motion-canvas fence", async () => {
    const scenes = await scanFile("test.mdx", FENCE());
    expect(scenes).toHaveLength(1);
  });

  it("does not collect a motion-canvas fence consumed by a :::stepwise directive", async () => {
    const text = [
      ":::stepwise",
      "```js",
      "const state = {};",
      "```",
      "```tsx motion-canvas",
      SCENE_CODE,
      "```",
      ":::",
      "",
    ].join("\n");
    const scenes = await scanFile("test.mdx", text);
    expect(scenes).toHaveLength(0);
  });

  it("still collects a motion-canvas fence outside any directive", async () => {
    const text = [
      ":::stepwise",
      "```js",
      "const state = {};",
      "```",
      "```js",
      "doSomething();",
      "```",
      ":::",
      "",
      FENCE(),
    ].join("\n");
    const scenes = await scanFile("test.mdx", text);
    expect(scenes).toHaveLength(1);
  });
});

describe("scanFile fiddle fences", () => {
  it("collects a top-level fiddle fence", async () => {
    const text = `\`\`\`tsx fiddle\n${SCENE_CODE}\n\`\`\`\n`;
    const scenes = await scanFile("test.mdx", text);
    expect(scenes).toHaveLength(1);
    expect(scenes[0]!.block.kind).toBe("fiddle");
  });

  it("marks a motion-canvas fence with kind: motion-canvas", async () => {
    const scenes = await scanFile("test.mdx", FENCE());
    expect(scenes[0]!.block.kind).toBe("motion-canvas");
  });
});

describe("scanContent", () => {
  let root: string;

  afterEach(() => {
    if (root) rmSync(root, { recursive: true, force: true });
  });

  it("skips underscore-prefixed files", async () => {
    root = mkdtempSync(join(tmpdir(), "mc-poster-scan-"));
    const blogDir = join(root, "blog");
    mkdirSync(blogDir, { recursive: true });
    writeFileSync(join(blogDir, "_draft.mdx"), FENCE());
    writeFileSync(join(blogDir, "published.mdx"), FENCE());

    const scenes = await scanContent(root);
    expect(scenes).toHaveLength(1);
    expect(scenes[0]!.sourceFile).toContain("published.mdx");
  });

  it("only scans .mdx under blog/guides/snippets and .md under lecture", async () => {
    root = mkdtempSync(join(tmpdir(), "mc-poster-scan-"));
    const blogDir = join(root, "blog");
    const lectureDir = join(root, "lecture");
    mkdirSync(blogDir, { recursive: true });
    mkdirSync(lectureDir, { recursive: true });
    writeFileSync(join(blogDir, "post.md"), FENCE());
    writeFileSync(join(lectureDir, "notes.md"), FENCE());
    writeFileSync(join(lectureDir, "other.mdx"), FENCE());

    const scenes = await scanContent(root);
    expect(scenes).toHaveLength(1);
    expect(scenes[0]!.sourceFile).toContain("notes.md");
  });

  it("dedups identical scene code at the same dimensions across files", async () => {
    root = mkdtempSync(join(tmpdir(), "mc-poster-scan-"));
    const blogDir = join(root, "blog");
    mkdirSync(blogDir, { recursive: true });
    writeFileSync(join(blogDir, "a.mdx"), FENCE());
    writeFileSync(join(blogDir, "b.mdx"), FENCE());

    const scenes = await scanContent(root);
    expect(scenes).toHaveLength(1);
  });

  it("keeps identical scene code as two variants when dimensions differ", async () => {
    root = mkdtempSync(join(tmpdir(), "mc-poster-scan-"));
    const blogDir = join(root, "blog");
    mkdirSync(blogDir, { recursive: true });
    writeFileSync(join(blogDir, "a.mdx"), FENCE("width=800 height=600"));
    writeFileSync(join(blogDir, "b.mdx"), FENCE());

    const scenes = await scanContent(root);
    expect(scenes).toHaveLength(2);
  });

  it("keeps identical scene code as two variants when the poster selector differs", async () => {
    root = mkdtempSync(join(tmpdir(), "mc-poster-scan-"));
    const blogDir = join(root, "blog");
    mkdirSync(blogDir, { recursive: true });
    writeFileSync(join(blogDir, "a.mdx"), FENCE("poster=2"));
    writeFileSync(join(blogDir, "b.mdx"), FENCE());

    const scenes = await scanContent(root);
    expect(scenes).toHaveLength(2);
  });
});
