import { createHash } from "crypto";
import type { Code } from "mdast";
import { tokenizeMeta } from "@henrichsen.dev/code-shell";
import { withLfEndings } from "../line-endings";

export interface DiagramMeta {
  title?: string;
  caption?: string;
}

export interface DiagramBlock extends DiagramMeta {
  /** Content address of the fence source. Keys the artifact manifest. */
  hash: string;
  source: string;
}

export interface DiagramManifestEntry {
  /** Artifact file name, relative to the diagram store. */
  src: string;
}

export interface DiagramManifest {
  version: number;
  entries: Record<string, DiagramManifestEntry>;
}

export const DIAGRAM_MANIFEST_VERSION = 1;

export function isMermaidBlock(node: Code): boolean {
  return node.lang === "mermaid";
}

export function diagramHash(source: string): string {
  return createHash("sha256").update(`mermaid:${source}`).digest("hex").slice(0, 16);
}

// One tokenizer pass, shared with code-shell: quoted values are consumed
// before any flag scanning, so `title="a b"` survives whole.
export function parseDiagramMeta(meta: string | null | undefined): DiagramMeta {
  if (!meta) return {};
  const { values } = tokenizeMeta(meta);
  const result: DiagramMeta = {};
  const title = values.get("title");
  if (title) result.title = title;
  const caption = values.get("caption");
  if (caption) result.caption = caption;
  return result;
}

export function toDiagramBlock(node: Code): DiagramBlock {
  const source = withLfEndings(node.value);
  return {
    hash: diagramHash(source),
    source,
    ...parseDiagramMeta(node.meta),
  };
}
