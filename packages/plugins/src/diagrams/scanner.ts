import { scanFenceFile, scanFences } from "../content-scan";
import type { FenceScan, ScannedFence } from "../content-scan";
import { isMermaidBlock, toDiagramBlock } from "./block";
import type { DiagramBlock } from "./block";

export type ScannedDiagram = ScannedFence<DiagramBlock>;

const DIAGRAM_FENCES: FenceScan<DiagramBlock> = {
  match: isMermaidBlock,
  toBlock: toDiagramBlock,
};

export function scanFile(filePath: string, text?: string): Promise<ScannedDiagram[]> {
  return scanFenceFile(DIAGRAM_FENCES, filePath, text);
}

// Dedups by content address: one artifact serves every occurrence of the same
// diagram source, whatever its fence meta says.
export function scanContent(contentRoot: string | readonly string[]): Promise<ScannedDiagram[]> {
  return scanFences(DIAGRAM_FENCES, contentRoot, (block) => block.hash);
}
