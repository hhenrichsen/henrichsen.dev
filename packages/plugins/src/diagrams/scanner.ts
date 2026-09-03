import { readFileSync } from "fs";
import { visit } from "unist-util-visit";
import type { Code } from "mdast";
import { findContentFiles, preprocessTree } from "../content-scan";
import { isMermaidBlock, toDiagramBlock } from "./block";
import type { DiagramBlock } from "./block";

export interface ScannedDiagram {
  block: DiagramBlock;
  sourceFile: string;
}

export async function scanFile(
  filePath: string,
  text: string = readFileSync(filePath, "utf8"),
): Promise<ScannedDiagram[]> {
  const tree = await preprocessTree(text, filePath);
  const diagrams: ScannedDiagram[] = [];
  visit(tree, "code", (node: Code) => {
    if (!isMermaidBlock(node)) return;
    diagrams.push({ block: toDiagramBlock(node), sourceFile: filePath });
  });
  return diagrams;
}

// Dedups by content address: one artifact serves every occurrence of the same
// diagram source, whatever its fence meta says.
export async function scanContent(
  contentRoot: string | readonly string[],
): Promise<ScannedDiagram[]> {
  const byHash = new Map<string, ScannedDiagram>();
  for (const file of findContentFiles(contentRoot)) {
    for (const diagram of await scanFile(file)) {
      if (!byHash.has(diagram.block.hash)) byHash.set(diagram.block.hash, diagram);
    }
  }
  return Array.from(byHash.values());
}
