import { compileFiddle } from "./compiler";
import type { CompileResult } from "./compiler";

export interface WorkerCompileRequest {
  type: "compile";
  generation: number;
  source: string;
  extraSpecifiers: string[];
}

export interface WorkerCompileResponse {
  type: "compiled";
  generation: number;
  result: CompileResult;
}

// Minimal structural typing for the dedicated worker global scope. Avoids
// pulling in the "webworker" lib, which declares `self` incompatibly with
// the "DOM" lib that host.ts and harness.ts need — both libs can't coexist
// in one tsconfig, so this file only types the surface it actually uses.
interface WorkerScope {
  postMessage(message: WorkerCompileResponse): void;
  onmessage: ((event: { data: WorkerCompileRequest }) => void) | null;
}

declare const self: WorkerScope;

self.onmessage = (event) => {
  const request = event.data;
  const result = compileFiddle(request.source, {
    extraSpecifiers: request.extraSpecifiers,
  });
  self.postMessage({ type: "compiled", generation: request.generation, result });
};
