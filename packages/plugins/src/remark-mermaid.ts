import type { Code, Root } from "mdast";
import type { Node } from "unist";
import type { Plugin } from "unified";
import { readFileSync } from "fs";
import { join, resolve } from "path";
import { readManifest, readManifestCached } from "./manifest-file";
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
  /** A diagram missing its artifact throws. Off by default. */
  required?: boolean;
  classNames?: Partial<DiagramClassNames>;
}

export const DIAGRAM_STORE_SUBPATH = "src/generated/diagrams";

export function defaultStoreDir(): string {
  return resolve(process.cwd(), DIAGRAM_STORE_SUBPATH);
}

export function loadDiagramManifest(manifestPath: string): DiagramManifest | null {
  return readManifest<DiagramManifest>(manifestPath, "remark-mermaid");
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
  const required = options.required ?? false;
  const classNames = { ...DIAGRAM_CLASSES, ...options.classNames };
  const readArtifact =
    options.readArtifact ?? ((fileName: string) => readFileSync(join(storeDir, fileName), "utf8"));

  return (tree, file) => {
    const manifest =
      options.manifest !== undefined
        ? options.manifest
        : readManifestCached<DiagramManifest>(manifestPath, "remark-mermaid");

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
