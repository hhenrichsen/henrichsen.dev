import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { scanFile, scanContent } from "../src/posters/scanner";
import { SITE_CONTENT_COLLECTIONS } from "./helpers";

const SCENE_CODE = `export default makeScene2D(function* (view) {});`;
const FENCE = (meta = "") => `\`\`\`tsx motion-canvas${meta ? " " + meta : ""}\n${SCENE_CODE}\n\`\`\`\n`;

describe("scanFile", () => {
  it("addresses a scene the same in a CRLF file as in an LF file", async () => {
    const text = FENCE().replace(SCENE_CODE, `${SCENE_CODE}\n// second line`);
    const [lf] = await scanFile("test.mdx", text);
    const [crlf] = await scanFile("test.mdx", text.replace(/\n/g, "\r\n"));
    expect(crlf!.block.hash).toBe(lf!.block.hash);
  });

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

  // The site runs remarkTour ahead of remarkMotionCanvas, so a tour owns
  // every fence it wraps and the scan has to agree.
  it("does not collect a motion-canvas fence consumed by a :::tour directive", async () => {
    const text = [
      ":::tour",
      "```tsx motion-canvas",
      SCENE_CODE,
      "```",
      "",
      "1. `{1}` the only step",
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

    const scenes = await scanContent(root, SITE_CONTENT_COLLECTIONS);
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

    const scenes = await scanContent(root, SITE_CONTENT_COLLECTIONS);
    expect(scenes).toHaveLength(1);
    expect(scenes[0]!.sourceFile).toContain("notes.md");
  });

  it("dedups identical scene code at the same dimensions across files", async () => {
    root = mkdtempSync(join(tmpdir(), "mc-poster-scan-"));
    const blogDir = join(root, "blog");
    mkdirSync(blogDir, { recursive: true });
    writeFileSync(join(blogDir, "a.mdx"), FENCE());
    writeFileSync(join(blogDir, "b.mdx"), FENCE());

    const scenes = await scanContent(root, SITE_CONTENT_COLLECTIONS);
    expect(scenes).toHaveLength(1);
  });

  it("keeps identical scene code as two variants when dimensions differ", async () => {
    root = mkdtempSync(join(tmpdir(), "mc-poster-scan-"));
    const blogDir = join(root, "blog");
    mkdirSync(blogDir, { recursive: true });
    writeFileSync(join(blogDir, "a.mdx"), FENCE("width=800 height=600"));
    writeFileSync(join(blogDir, "b.mdx"), FENCE());

    const scenes = await scanContent(root, SITE_CONTENT_COLLECTIONS);
    expect(scenes).toHaveLength(2);
  });

  it("keeps identical scene code as two variants when the poster selector differs", async () => {
    root = mkdtempSync(join(tmpdir(), "mc-poster-scan-"));
    const blogDir = join(root, "blog");
    mkdirSync(blogDir, { recursive: true });
    writeFileSync(join(blogDir, "a.mdx"), FENCE("poster=2"));
    writeFileSync(join(blogDir, "b.mdx"), FENCE());

    const scenes = await scanContent(root, SITE_CONTENT_COLLECTIONS);
    expect(scenes).toHaveLength(2);
  });

  // The loader globs (`**/[^_]*.mdx`) constrain the filename only, so a post
  // under an underscore-prefixed directory is published and needs a poster.
  it("descends into underscore-prefixed directories", async () => {
    root = mkdtempSync(join(tmpdir(), "mc-poster-scan-"));
    const nested = join(root, "blog", "_drafts");
    mkdirSync(nested, { recursive: true });
    writeFileSync(join(nested, "post.mdx"), FENCE());

    const scenes = await scanContent(root, SITE_CONTENT_COLLECTIONS);
    expect(scenes).toHaveLength(1);
    expect(scenes[0]!.sourceFile).toContain("post.mdx");
  });
});

describe("draft handling", () => {
  const DRAFT = `---\ntitle: Draft\ndraft: true\n---\n\n${FENCE()}`;
  const PUBLISHED = `---\ntitle: Live\ndraft: false\n---\n\n${FENCE()}`;

  afterEach(() => {
    delete process.env.INCLUDE_DRAFTS;
  });

  it("scans a draft's scenes without INCLUDE_DRAFTS, matching a plain production build", async () => {
    delete process.env.INCLUDE_DRAFTS;
    expect(await scanFile("draft.mdx", DRAFT)).toHaveLength(1);
    expect(await scanFile("live.mdx", PUBLISHED)).toHaveLength(1);
  });

  it("scans a draft's scenes under INCLUDE_DRAFTS=1 too", async () => {
    process.env.INCLUDE_DRAFTS = "1";
    expect(await scanFile("draft.mdx", DRAFT)).toHaveLength(1);
  });
});
