import type { Code, Root } from "mdast";
import type { Node } from "unist";
import type { Plugin } from "unified";
import { readFileSync, statSync } from "fs";
import { join, resolve } from "path";
import { visit } from "unist-util-visit";
import { shape, shapedText } from "./hast-shape";
import { isMermaidBlock, toDiagramBlock } from "./diagrams/block";
import type { DiagramBlock, DiagramManifest } from "./diagrams/block";
import { addAccessibleLabels, applyIdPrefix } from "./diagrams/theme";

export interface DiagramClassNames {
  figure: string;
  canvas: string;
  caption: string;
}

export const DIAGRAM_CLASSES: DiagramClassNames = {
  figure: "prose-diagram",
  canvas: "prose-diagram__canvas",
  caption: "prose-diagram__caption",
};

export interface MermaidOptions {
  /** Artifact store the render stage wrote. Defaults to `<cwd>/src/generated/diagrams`. */
  storeDir?: string;
  /** Bypasses the filesystem — set (including to `null`) to control lookup in tests. */
  manifest?: DiagramManifest | null;
  /** Reads one artifact by file name. Defaults to reading from `storeDir`. */
  readArtifact?: (fileName: string) => string;
  /** Defaults to production builds (or `MC_DIAGRAMS_REQUIRED=1`). */
  required?: boolean;
  classNames?: Partial<DiagramClassNames>;
}

export const DIAGRAM_STORE_SUBPATH = "src/generated/diagrams";

export function defaultStoreDir(): string {
  return resolve(process.cwd(), DIAGRAM_STORE_SUBPATH);
}

function isEnoent(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === "ENOENT"
  );
}

export function loadDiagramManifest(manifestPath: string): DiagramManifest | null {
  try {
    return JSON.parse(readFileSync(manifestPath, "utf8")) as DiagramManifest;
  } catch (error) {
    if (isEnoent(error)) return null;
    throw new Error(
      `[remark-mermaid] Failed to read diagram manifest at ${manifestPath}: ${String(error)}`,
    );
  }
}

interface ManifestCacheEntry {
  mtimeMs: number;
  manifest: DiagramManifest | null;
}

const manifestCache = new Map<string, ManifestCacheEntry>();

// Reloads only when the manifest's mtime changes: in dev, `bun run diagrams`
// regenerates it after the Astro dev server has already built its remark
// pipeline once, and entries rendered mid-session must still show up.
function loadDiagramManifestCached(manifestPath: string): DiagramManifest | null {
  let mtimeMs: number;
  try {
    mtimeMs = statSync(manifestPath).mtimeMs;
  } catch (error) {
    if (!isEnoent(error)) throw error;
    manifestCache.delete(manifestPath);
    return null;
  }

  const cached = manifestCache.get(manifestPath);
  if (cached && cached.mtimeMs === mtimeMs) return cached.manifest;

  const manifest = loadDiagramManifest(manifestPath);
  manifestCache.set(manifestPath, { mtimeMs, manifest });
  return manifest;
}

function requiredByDefault(): boolean {
  return process.env.NODE_ENV === "production" || process.env.MC_DIAGRAMS_REQUIRED === "1";
}

/** Unique per occurrence, so two copies of one diagram on a page keep separate ids. */
export function idPrefix(hash: string, occurrence: number): string {
  return `d${hash.slice(0, 8)}-${occurrence}-`;
}

export function diagramFigure(
  block: DiagramBlock,
  svg: string,
  classNames: DiagramClassNames,
): Node {
  const children: Node[] = [
    shape("div", { className: [classNames.canvas], dataPagefindIgnore: true }, [
      { type: "html", value: svg } as Node,
    ]),
  ];
  if (block.caption) {
    children.push(shapedText("figcaption", { className: [classNames.caption] }, block.caption));
  }
  return shape("figure", { className: [classNames.figure] }, children);
}

/**
 * Inlines the build stage's cached SVG for every ```mermaid fence. Inline
 * rather than `<img>`: an external SVG cannot read the page's CSS variables,
 * and the whole theme rides on them.
 */
export const remarkMermaid: Plugin<[MermaidOptions?], Root> = (options = {}) => {
  const storeDir = options.storeDir ?? defaultStoreDir();
  const manifestPath = join(storeDir, "manifest.json");
  const required = options.required ?? requiredByDefault();
  const classNames = { ...DIAGRAM_CLASSES, ...options.classNames };
  const readArtifact =
    options.readArtifact ?? ((fileName: string) => readFileSync(join(storeDir, fileName), "utf8"));

  return (tree, file) => {
    const manifest =
      options.manifest !== undefined ? options.manifest : loadDiagramManifestCached(manifestPath);

    const matches: Array<{ node: Code; index: number; parent: { children: unknown[] } }> = [];
    visit(tree, "code", (node: Code, index, parent) => {
      if (isMermaidBlock(node) && index !== undefined && parent) {
        matches.push({ node, index, parent: parent as { children: unknown[] } });
      }
    });

    let occurrence = 0;
    for (const { node, index, parent } of matches) {
      const block = toDiagramBlock(node);
      const entry = manifest?.entries[block.hash];
      if (!entry) {
        if (!required) continue;
        throw new Error(
          `[remark-mermaid] Missing diagram artifact for ${block.hash} (source: ${
            file.path ?? "unknown"
          }). Run \`bun run diagrams\` before building in production.`,
        );
      }
      const labelled = addAccessibleLabels(readArtifact(entry.src), {
        title: block.title,
        description: block.caption,
      });
      const svg = applyIdPrefix(labelled, idPrefix(block.hash, occurrence++));
      parent.children[index] = diagramFigure(block, svg, classNames);
    }
  };
};

export default remarkMermaid;
