import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { scanFile, scanContent } from "../src/diagrams/scanner";
import { SITE_CONTENT_COLLECTIONS } from "./helpers";

const FENCE = (body: string, meta = "") =>
  `\`\`\`mermaid${meta ? " " + meta : ""}\n${body}\n\`\`\`\n`;

describe("scanFile", () => {
  it("addresses a diagram the same in a CRLF file as in an LF file", async () => {
    const text = FENCE("flowchart LR\n a-->b");
    const [lf] = await scanFile("test.mdx", text);
    const [crlf] = await scanFile("test.mdx", text.replace(/\n/g, "\r\n"));
    expect(crlf!.block.hash).toBe(lf!.block.hash);
  });

  it("collects a mermaid fence with its meta", async () => {
    const found = await scanFile("test.mdx", FENCE("flowchart LR\n a-->b", 'title="T"'));
    expect(found).toHaveLength(1);
    expect(found[0]!.block.title).toBe("T");
    expect(found[0]!.block.source).toBe("flowchart LR\n a-->b");
  });

  it("does not double-count a fence a stepwise container consumed", async () => {
    const source = `:::stepwise\n${FENCE("flowchart LR\n a-->b")}:::\n`;
    const standalone = await scanFile("test.mdx", FENCE("flowchart LR\n a-->b"));
    const wrapped = await scanFile("test.mdx", source);
    expect(standalone).toHaveLength(1);
    expect(wrapped.length).toBeLessThanOrEqual(1);
  });
});

describe("scanContent", () => {
  let root: string;

  afterEach(() => {
    if (root) rmSync(root, { recursive: true, force: true });
  });

  it("walks drafts and lecture markdown, and dedups by content address", async () => {
    root = mkdtempSync(join(tmpdir(), "mc-diagrams-"));
    mkdirSync(join(root, "blog/_drafts"), { recursive: true });
    mkdirSync(join(root, "lecture"), { recursive: true });
    writeFileSync(join(root, "blog/_drafts/a.mdx"), FENCE("flowchart LR\n a-->b"));
    writeFileSync(join(root, "lecture/b.md"), FENCE("flowchart LR\n a-->b"));
    writeFileSync(join(root, "lecture/c.md"), FENCE("flowchart TD\n x-->y"));

    const found = await scanContent(root, SITE_CONTENT_COLLECTIONS);
    expect(found).toHaveLength(2);
  });

  it("skips an underscore-prefixed file, the way the content loader does", async () => {
    root = mkdtempSync(join(tmpdir(), "mc-diagrams-"));
    mkdirSync(join(root, "blog"), { recursive: true });
    writeFileSync(join(root, "blog/_partial.mdx"), FENCE("flowchart LR\n a-->b"));

    expect(await scanContent(root, SITE_CONTENT_COLLECTIONS)).toHaveLength(0);
  });
});
