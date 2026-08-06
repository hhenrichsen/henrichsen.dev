// Shared test setup mirroring ts-worker.ts's real init(): a type pack built
// by the real emit function, loaded into a virtual TS environment with both
// rootPaths (vendor package entries) AND ambientPaths (stub globals like
// `Callback`) registered as script roots — the same two registration calls
// init() makes, so a gap here would silently diverge from what ships.
import { resolve } from "path";
import ts from "typescript";
import { createSystem, createVirtualTypeScriptEnvironment } from "@typescript/vfs";
import { buildTypePack, type TypePack } from "../../scripts/type-pack";

export const FIDDLE_ROOT = resolve(__dirname, "..", "..");

export const CANVAS_COMMONS_ROOTS = [
  { specifier: "@canvas-commons/core" },
  { specifier: "@canvas-commons/2d" },
  { specifier: "@canvas-commons/2d/jsx-runtime" },
];

export interface TestTsEnv {
  pack: TypePack;
  env: ReturnType<typeof createVirtualTypeScriptEnvironment>;
}

export function buildTestEnv(rootSpecifiers = CANVAS_COMMONS_ROOTS): TestTsEnv {
  const pack = buildTypePack(FIDDLE_ROOT, rootSpecifiers);
  const fsMap = new Map<string, string>();
  for (const file of pack.files) fsMap.set(file.path, file.text);
  const system = createSystem(fsMap);
  const env = createVirtualTypeScriptEnvironment(system, [], ts, pack.compilerOptions as ts.CompilerOptions);
  for (const rootPath of pack.rootPaths) {
    const text = fsMap.get(rootPath);
    if (text !== undefined) env.createFile(rootPath, text);
  }
  for (const ambientPath of pack.ambientPaths) {
    const text = fsMap.get(ambientPath);
    if (text !== undefined) env.createFile(ambientPath, text);
  }
  return { pack, env };
}
