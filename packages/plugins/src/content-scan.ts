import { existsSync, readdirSync, readFileSync, statSync } from "fs";
import { join, resolve } from "path";
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkDirective from "remark-directive";
import { visit } from "unist-util-visit";
import type { Code, Root } from "mdast";
import { VFile } from "vfile";
import {
  remarkStepwise,
  remarkResult,
  remarkTerminal,
  remarkTour,
} from "@henrichsen.dev/code-shell";

// What a pre-Astro render stage has to walk to match what the content layer
// loads. Shared by every stage that renders fences ahead of the build.

interface ContentCollection {
  base: string;
  extensions: string[];
}

// The collection roots and extensions of the loader globs in
// packages/site/src/content.config.ts (`**/[^_]*.mdx` for blog/guides/
// snippets, `**/[^_]*.md` for lecture). Kept in sync by hand — the site
// package can't be imported from here.
export const CONTENT_COLLECTIONS: ContentCollection[] = [
  { base: "blog", extensions: [".mdx"] },
  { base: "guides", extensions: [".mdx"] },
  { base: "snippets", extensions: [".mdx"] },
  { base: "lecture", extensions: [".md"] },
  { base: "enchiridion", extensions: [".mdx"] },
  { base: "recipes", extensions: [".mdx"] },
];

// The loader globs constrain only the FILENAME's first character — `**/`
// traverses underscore-prefixed directories like any other, so a post
// under `_drafts/` is published and needs its artifacts.
function findFiles(dir: string, extensions: string[]): string[] {
  if (!existsSync(dir)) return [];
  const results: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      results.push(...findFiles(full, extensions));
    } else if (!entry.startsWith("_") && extensions.some((ext) => entry.endsWith(ext))) {
      results.push(full);
    }
  }
  return results;
}

// The site's two corpora (see packages/site/src/util/contentRoot.ts). Every
// render stage walks BOTH, whichever one the build reads: the artifact stores
// are content-addressed and pruned against the scan, so a scan that saw only
// one root would prune the other's artifacts on every alternating build.
export const CONTENT_ROOT_SUBPATHS = ["src/content", "src/fixtures/content"] as const;

/** Every corpus root under a site package, in scan order. */
export function contentRoots(siteRoot: string): string[] {
  return CONTENT_ROOT_SUBPATHS.map((subpath) => resolve(siteRoot, subpath)).filter((dir) =>
    existsSync(dir),
  );
}

// Parity target: every file Astro's content layer loads, drafts included. The
// remark pipeline runs over all of them, and every fence it sees needs its
// artifact.
export function findContentFiles(contentRoot: string | readonly string[]): string[] {
  const roots = typeof contentRoot === "string" ? [contentRoot] : contentRoot;
  return roots.flatMap((root) =>
    CONTENT_COLLECTIONS.flatMap((collection) =>
      findFiles(join(root, collection.base), collection.extensions),
    ),
  );
}

// Runs every remark plugin the site build runs ahead of the fence-owning
// ones (see packages/site/astro.config.mjs), so a fence a container has
// already consumed — each replaces its directive with a raw html node — is
// not scanned again as a standalone block. The site reports a malformed
// container once, on its own pass.
export async function preprocessTree(text: string, filePath: string): Promise<Root> {
  const processor = unified()
    .use(remarkParse)
    .use(remarkDirective)
    .use(remarkStepwise)
    .use(remarkResult)
    .use(remarkTour, { onWarning: () => undefined })
    .use(remarkTerminal);
  const file = new VFile({ path: filePath, value: text });
  const tree = processor.parse(file) as Root;
  return (await processor.run(tree, file)) as Root;
}

export interface ScannedFence<B> {
  block: B;
  sourceFile: string;
}

export interface FenceScan<B> {
  /** Whether this fence is one of ours. */
  match: (node: Code) => boolean;
  toBlock: (node: Code, sourceFile: string) => B;
}

export async function scanFenceFile<B>(
  scan: FenceScan<B>,
  filePath: string,
  text: string = readFileSync(filePath, "utf8"),
): Promise<ScannedFence<B>[]> {
  const tree = await preprocessTree(text, filePath);
  const found: ScannedFence<B>[] = [];
  visit(tree, "code", (node: Code) => {
    if (!scan.match(node)) return;
    found.push({ block: scan.toBlock(node, filePath), sourceFile: filePath });
  });
  return found;
}

/** Every matching fence under `contentRoot`, first occurrence per `keyOf`. */
export async function scanFences<B>(
  scan: FenceScan<B>,
  contentRoot: string | readonly string[],
  keyOf: (block: B) => string | undefined,
): Promise<ScannedFence<B>[]> {
  const byKey = new Map<string, ScannedFence<B>>();
  for (const file of findContentFiles(contentRoot)) {
    for (const found of await scanFenceFile(scan, file)) {
      const key = keyOf(found.block);
      if (key !== undefined && !byKey.has(key)) byKey.set(key, found);
    }
  }
  return Array.from(byKey.values());
}
