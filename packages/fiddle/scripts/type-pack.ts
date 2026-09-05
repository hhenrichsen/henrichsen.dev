// Builds the fiddle's TypeScript type pack: a self-contained closure of
// declaration files (canvas-commons' own d.ts plus every external type it
// transitively references) that the browser-side ts-worker loads instead of
// a real node_modules tree. Two upstream problems make a naive "copy the
// d.ts and its imports" walk insufficient, against the pinned
// typescript@5.9.3 resolver:
//   - @canvas-commons/core references a bare global `Callback` that only
//     ambient-declares in core/project.d.ts; copying project.d.ts wholesale
//     drags in `/// <reference types="vite/client" />`, which this pack has
//     no use for and can't resolve.
//   - core imports `chroma-js`, but the installed @types/chroma-js@2.4.4
//     lacks `ColorFormat`, which core's `Color.mix` signature references.
// Both are patched with a small ambient stub instead of the real upstream
// file. Every other external (@codemirror/language, @lezer/common,
// mathjax-full, roughjs) resolves cleanly against the real installed
// packages and is copied as-is.
import { createRequire } from "module";
import { existsSync, readFileSync, readdirSync } from "fs";
import { dirname, join, relative } from "path";
import ts from "typescript";

export interface TypePackFile {
  path: string;
  text: string;
}

export interface TypePack {
  tsVersion: string;
  compilerOptions: Record<string, unknown>;
  files: TypePackFile[];
  libFileNames: string[];
  // The vendor packages' resolved entry d.ts virtual paths — the ts-worker
  // registers these as LanguageServiceHost script roots (in addition to each
  // fiddle's own doc) so `includeCompletionsForModuleExports` can offer
  // symbols from a package the fiddle hasn't imported yet.
  rootPaths: string[];
  // Ambient stub files (the `Callback` global) that no import ever pulls
  // in — nothing references them by specifier, so unlike `rootPaths` they
  // only ever load if the worker registers them as script roots directly.
  // Without that registration these declarations are present in the pack's
  // `files` but never actually parsed into the Program, and a diagnostic
  // that depends on them (e.g. `chain(123)`'s parameter type) never fires.
  ambientPaths: string[];
}

const require = createRequire(import.meta.url);

// Resolved from the fiddle package's own node_modules closure (walking up
// from this file, never from `process.cwd()` or the workspace root's
// hoisted copy directly): the copy this build reads from must be pinned
// exactly to the copy the ts-worker later bundles, since a duplicate-instance
// mismatch between them (e.g. the root's typescript@7 tooling copy)
// resolves differently and silently produces the wrong closure. Both sides
// resolve `typescript` the same way, from the same package.json.
type ResolvedTypeScript = { ts: typeof import("typescript"); dir: string };

const typeScriptByRoot = new Map<string, ResolvedTypeScript>();

function resolveFiddleTypeScript(fiddleRoot: string): ResolvedTypeScript {
  const cached = typeScriptByRoot.get(fiddleRoot);
  if (cached) return cached;
  const result = loadFiddleTypeScript(fiddleRoot);
  typeScriptByRoot.set(fiddleRoot, result);
  return result;
}

function loadFiddleTypeScript(fiddleRoot: string): ResolvedTypeScript {
  const fiddleRequire = createRequire(join(fiddleRoot, "package.json"));
  const pkgJsonPath = fiddleRequire.resolve("typescript/package.json");
  const dir = dirname(pkgJsonPath);
  const pkg = JSON.parse(readFileSync(pkgJsonPath, "utf8")) as { main: string; version: string };
  const mod = fiddleRequire(join(dir, pkg.main)) as typeof import("typescript");
  if (mod.version !== "5.9.3") {
    throw new Error(
      `[type-pack] Expected typescript@5.9.3 resolved from packages/fiddle, got ${mod.version} at ${dir}. ` +
        `typescript@7 (hoisted for site tooling) has no programmatic Program/LanguageService API and must ` +
        `never be the copy the vendor build or the worker bundles.`,
    );
  }
  return { ts: mod, dir };
}

const NODE_MODULES_MARKER = "/node_modules/";

function toVirtualPath(realAbsPath: string): string {
  const normalized = realAbsPath.replace(/\\/g, "/");
  const index = normalized.indexOf(NODE_MODULES_MARKER);
  if (index === -1) {
    throw new Error(`[type-pack] Resolved file outside any node_modules: ${realAbsPath}`);
  }
  return normalized.slice(index);
}

function packageNameFromVirtualPath(virtualPath: string): string {
  const rest = virtualPath.slice(NODE_MODULES_MARKER.length);
  const parts = rest.split("/");
  return parts[0].startsWith("@") ? `${parts[0]}/${parts[1]}` : parts[0];
}

const CHROMA_STUB_VIRTUAL_PATH = "/node_modules/chroma-js/index.d.ts";
const CHROMA_STUB_PKG_PATH = "/node_modules/chroma-js/package.json";

// Stands in for chroma-js's upstream types (via @types/chroma-js), which
// export a `chroma` value merged with a namespace but omit `ColorFormat` —
// referenced by @canvas-commons/core's `Color.mix`. Shaped as the same
// `export =`-plus-namespace-merge pattern the real types use so
// `import chroma from "chroma-js"` still resolves `chroma.ColorFormat` and
// `chroma.InterpolationMode` as types.
const CHROMA_STUB_DTS = `// Ambient stand-in for chroma-js's upstream types: the installed
// @types/chroma-js@2.4.4 omits ColorFormat, which
// @canvas-commons/core's Color.mix references. Only the surface
// canvas-commons actually touches is declared.
declare function chroma(...args: unknown[]): chroma.Color;
declare namespace chroma {
  type ColorFormat = string;
  type InterpolationMode =
    | "rgb"
    | "hsl"
    | "hsv"
    | "hsi"
    | "lab"
    | "oklab"
    | "lch"
    | "oklch"
    | "hcl"
    | "lrgb";
  interface Color {
    [key: string]: unknown;
  }
}
export = chroma;
`;

const CALLBACK_STUB_VIRTUAL_PATH = "/lib.fiddle-globals.d.ts";

// Stands in for @canvas-commons/core/project.d.ts's ambient `Callback`
// global (the only piece of that file core's own d.ts actually needs) —
// copying project.d.ts wholesale would drag in `/// <reference
// types="vite/client" />`, unresolvable and irrelevant here.
const CALLBACK_STUB_DTS = `declare type Callback = (...args: any[]) => void;\n`;

interface WalkContext {
  ts: typeof import("typescript");
  files: Map<string, string>;
  visitedPackages: Set<string>;
  queue: string[];
  seen: Set<string>;
}

function readReal(realAbsPath: string): string {
  return readFileSync(realAbsPath, "utf8");
}

function copyPackageJsonIfNeeded(ctx: WalkContext, realAbsPath: string): void {
  const virtualPath = toVirtualPath(realAbsPath);
  const packageName = packageNameFromVirtualPath(virtualPath);
  if (ctx.visitedPackages.has(packageName)) return;
  ctx.visitedPackages.add(packageName);

  const marker = `${NODE_MODULES_MARKER}${packageName}/`;
  const normalized = realAbsPath.replace(/\\/g, "/");
  const markerIndex = normalized.indexOf(marker);
  if (markerIndex === -1) return;
  const packageRootReal = normalized.slice(0, markerIndex + marker.length);
  const pkgJsonReal = join(packageRootReal, "package.json").replace(/\\/g, "/");
  if (!existsSync(pkgJsonReal)) return;
  const virtualPkgJsonPath = `${NODE_MODULES_MARKER}${packageName}/package.json`;
  if (ctx.files.has(virtualPkgJsonPath)) return;
  ctx.files.set(virtualPkgJsonPath, readReal(pkgJsonReal));
}

function enqueue(ctx: WalkContext, realAbsPath: string): void {
  const key = realAbsPath.replace(/\\/g, "/");
  if (ctx.seen.has(key)) return;
  ctx.seen.add(key);
  ctx.queue.push(key);
}

// Resolves one import/reference specifier from `containingFile` against the
// real installed node_modules tree (this is a Node-side build script — it
// has real disk access, so there is no need for a virtual System here; the
// virtual layout only matters to the browser-side worker that consumes
// types.json).
function resolveSpecifier(
  ctx: WalkContext,
  specifier: string,
  containingRealFile: string,
  compilerOptions: ts.CompilerOptions,
): string | null {
  if (specifier === "chroma-js") return null; // handled by the ambient stub
  const resolved = ctx.ts.resolveModuleName(
    specifier,
    containingRealFile,
    compilerOptions,
    ctx.ts.sys,
  );
  const resolvedFileName = resolved.resolvedModule?.resolvedFileName;
  if (!resolvedFileName) return null;
  return resolvedFileName.replace(/\\/g, "/");
}

function walkFile(ctx: WalkContext, realAbsPath: string, compilerOptions: ts.CompilerOptions): void {
  const text = readReal(realAbsPath);
  const virtualPath = toVirtualPath(realAbsPath);
  ctx.files.set(virtualPath, text);
  copyPackageJsonIfNeeded(ctx, realAbsPath);

  const info = ctx.ts.preProcessFile(text, /* readImportFiles */ true, /* detectJsImports */ false);

  for (const imp of info.importedFiles) {
    if (imp.fileName === "chroma-js") continue;
    const resolved = resolveSpecifier(ctx, imp.fileName, realAbsPath, compilerOptions);
    if (!resolved) {
      throw new Error(
        `[type-pack] Could not resolve "${imp.fileName}" imported from ${realAbsPath}. ` +
          `Every import in the type-pack closure must resolve — add a stub or fix the root set.`,
      );
    }
    enqueue(ctx, resolved);
  }

  for (const ref of info.referencedFiles) {
    const dir = dirname(realAbsPath);
    const resolved = join(dir, ref.fileName).replace(/\\/g, "/");
    if (!existsSync(resolved)) {
      throw new Error(`[type-pack] Unresolved /// <reference path> "${ref.fileName}" in ${realAbsPath}`);
    }
    enqueue(ctx, resolved);
  }

  if (info.libReferenceDirectives.length > 0) {
    throw new Error(
      `[type-pack] ${realAbsPath} has an unexpected /// <reference lib="..."/> directive ` +
        `(${info.libReferenceDirectives.map((l) => l.fileName).join(", ")}); lib closure is built separately.`,
    );
  }
  if (info.typeReferenceDirectives.length > 0) {
    for (const typeRef of info.typeReferenceDirectives) {
      const resolved = ctx.ts.resolveTypeReferenceDirective(
        typeRef.fileName,
        realAbsPath,
        compilerOptions,
        ctx.ts.sys,
      );
      const resolvedFileName = resolved.resolvedTypeReferenceDirective?.resolvedFileName;
      if (!resolvedFileName) {
        throw new Error(
          `[type-pack] Could not resolve /// <reference types="${typeRef.fileName}" /> in ${realAbsPath}`,
        );
      }
      enqueue(ctx, resolvedFileName.replace(/\\/g, "/"));
    }
  }
}

// Real vendor-package entry d.ts files (not the aliased specifiers) — see
// build-vendor.ts's CORE_VENDOR_PACKAGES for why these must be the resolved
// entry modules, not wrapper re-exports.
export interface TypePackRoot {
  specifier: string;
  realEntryPath: string;
}

// Node's own `require.resolve` follows the package.json "main"/"default"
// condition — the compiled *runtime* entry, not its declarations. TS's own
// module resolver (with the same Bundler settings the pack itself uses)
// is what actually respects the "types" condition, so root resolution has
// to go through it rather than createRequire.
export function resolveTypesEntry(
  fiddleRoot: string,
  specifier: string,
  compilerOptions: ts.CompilerOptions,
): string {
  const { ts: tsLib } = resolveFiddleTypeScript(fiddleRoot);
  const fakeContainingFile = join(fiddleRoot, "__type-pack-root__.ts").replace(/\\/g, "/");
  const resolved = tsLib.resolveModuleName(specifier, fakeContainingFile, compilerOptions, tsLib.sys);
  const resolvedFileName = resolved.resolvedModule?.resolvedFileName;
  if (!resolvedFileName || !resolvedFileName.endsWith(".d.ts")) {
    throw new Error(
      `[type-pack] Could not resolve a .d.ts entry for "${specifier}" (got ${resolvedFileName ?? "nothing"}). ` +
        `require.resolve() finds the runtime entry; this needs the types entry.`,
    );
  }
  return resolvedFileName.replace(/\\/g, "/");
}

export function typePackCompilerOptions(fiddleRoot: string): ts.CompilerOptions {
  const { ts: tsLib } = resolveFiddleTypeScript(fiddleRoot);
  const converted = tsLib.convertCompilerOptionsFromJson(BASE_COMPILER_OPTIONS_JSON, fiddleRoot);
  if (converted.errors.length > 0) {
    throw new Error(
      `[type-pack] Invalid compilerOptions: ${converted.errors.map((e) => e.messageText).join("; ")}`,
    );
  }
  return converted.options;
}

const BASE_COMPILER_OPTIONS_JSON = {
  target: "ES2022",
  lib: ["ES2022", "DOM", "DOM.Iterable"],
  module: "Preserve",
  moduleResolution: "Bundler",
  jsx: "react-jsx",
  jsxImportSource: "@canvas-commons/2d",
  experimentalDecorators: true,
  useDefineForClassFields: false,
  strict: false,
  skipLibCheck: true,
  types: [],
  noEmit: true,
  moduleDetection: "force",
};

function buildLibClosure(
  tsLib: typeof import("typescript"),
  tsDir: string,
): { files: TypePackFile[]; libFileNames: string[] } {
  const libDir = join(tsDir, "lib").replace(/\\/g, "/");
  const files = new Map<string, string>();
  const seen = new Set<string>();
  // Exactly the three libs BASE_COMPILER_OPTIONS_JSON's `lib` array
  // requests, not a superset — validateClosure's reachability check treats
  // an emitted-but-unrequested lib file as an error, and DOM.AsyncIterable
  // (a real but separate opt-in lib TS doesn't chain-reference from
  // lib.dom.d.ts) is not one of the three.
  const queue: string[] = ["lib.es2022.d.ts", "lib.dom.d.ts", "lib.dom.iterable.d.ts"];
  const libFileNames: string[] = [];

  while (queue.length > 0) {
    const name = queue.shift() as string;
    if (seen.has(name)) continue;
    seen.add(name);
    const realPath = join(libDir, name).replace(/\\/g, "/");
    if (!existsSync(realPath)) continue; // a referenced lib file that doesn't exist on every TS version
    const text = readFileSync(realPath, "utf8");
    files.set(`/${name}`, text);
    libFileNames.push(name);

    const info = tsLib.preProcessFile(text, false, false);
    for (const ref of info.libReferenceDirectives) {
      queue.push(`lib.${ref.fileName}.d.ts`);
    }
    for (const ref of info.referencedFiles) {
      queue.push(ref.fileName);
    }
  }

  return { files: [...files].map(([path, text]) => ({ path, text })), libFileNames };
}

/**
 * Builds the type pack closure from the pinned typescript@5.9.3 resolved
 * from `fiddleRoot`, starting at `roots` (canvas-commons' real entry d.ts
 * files) and following every module import and `/// <reference>` directive
 * it finds. Fails hard (throws) on any specifier it cannot resolve — a
 * silent gap here is a completion or diagnostic that silently degrades in
 * the browser instead.
 */
export function buildTypePack(fiddleRoot: string, rootSpecifiers: { specifier: string }[]): TypePack {
  const { ts: tsLib, dir: tsDir } = resolveFiddleTypeScript(fiddleRoot);
  const compilerOptions = typePackCompilerOptions(fiddleRoot);

  const roots: TypePackRoot[] = rootSpecifiers.map((r) => ({
    specifier: r.specifier,
    realEntryPath: resolveTypesEntry(fiddleRoot, r.specifier, compilerOptions),
  }));

  const ctx: WalkContext = {
    ts: tsLib,
    files: new Map(),
    visitedPackages: new Set(),
    queue: [],
    seen: new Set(),
  };

  for (const root of roots) {
    enqueue(ctx, root.realEntryPath.replace(/\\/g, "/"));
    ctx.visitedPackages.add(packageNameFromVirtualPath(toVirtualPath(root.realEntryPath)));
  }

  while (ctx.queue.length > 0) {
    const next = ctx.queue.shift() as string;
    walkFile(ctx, next, compilerOptions);
  }

  // Ambient stubs — added after the walk so they always win over anything
  // the walk itself would have tried (and failed) to pull in.
  ctx.files.set(CHROMA_STUB_VIRTUAL_PATH, CHROMA_STUB_DTS);
  ctx.files.set(CHROMA_STUB_PKG_PATH, JSON.stringify({ name: "chroma-js", types: "index.d.ts" }, null, 2));
  ctx.files.set(CALLBACK_STUB_VIRTUAL_PATH, CALLBACK_STUB_DTS);

  // Minimal package.json + a `paths` entry per vendor root, so bundler-mode
  // resolution and TS's auto-import machinery both see a real package
  // rather than a bag of loose files. `paths` also lets an
  // `@motion-canvas/*`-flavored import (the alias compiler.ts accepts)
  // resolve to the same canvas-commons declarations without a second copy.
  const paths: Record<string, string[]> = {};
  for (const root of roots) {
    const virtualEntry = toVirtualPath(root.realEntryPath);
    const packageName = packageNameFromVirtualPath(virtualEntry);
    const pkgJsonVirtual = `${NODE_MODULES_MARKER}${packageName}/package.json`;
    if (!ctx.files.has(pkgJsonVirtual)) {
      const relTypes = relative(`/node_modules/${packageName}`, virtualEntry).replace(/\\/g, "/");
      ctx.files.set(pkgJsonVirtual, JSON.stringify({ name: packageName, types: relTypes }, null, 2));
    }
    paths[root.specifier] = [virtualEntry];
    const motionCanvasAlias = root.specifier.replace("@canvas-commons/", "@motion-canvas/");
    if (motionCanvasAlias !== root.specifier) paths[motionCanvasAlias] = [virtualEntry];
  }
  (compilerOptions as ts.CompilerOptions).paths = {
    ...(compilerOptions.paths ?? {}),
    ...paths,
  };
  (compilerOptions as { paths?: Record<string, string[]> } & Record<string, unknown>).baseUrl = "/";

  const { files: libFiles, libFileNames } = buildLibClosure(tsLib, tsDir);
  for (const lib of libFiles) ctx.files.set(lib.path, lib.text);

  const files: TypePackFile[] = [...ctx.files]
    .map(([path, text]) => ({ path, text }))
    .sort((a, b) => a.path.localeCompare(b.path));

  const ambientPaths = [CALLBACK_STUB_VIRTUAL_PATH];

  // Validate hard: a Program built from exactly this closure (no real disk,
  // no ambient node_modules fallback), WITH lib checking enabled (unlike the
  // runtime `compilerOptions.skipLibCheck: true` this pack ships), must
  // type-check the roots with zero "cannot find module" / "cannot find
  // name" errors — the failure mode this whole builder exists to prevent.
  // `skipLibCheck` stays off in the runtime options (semantic-checking every
  // .d.ts the worker loads on each request would be needless per-fiddle
  // cost); it's off HERE, once, at build time instead, which is where an
  // ambient-declaration gap (an unregistered stub, a missing lib file)
  // needs to surface.
  validateClosure(tsLib, files, compilerOptions, roots, ambientPaths, libFileNames);

  return {
    tsVersion: tsLib.version,
    compilerOptions: compilerOptions as unknown as Record<string, unknown>,
    files,
    libFileNames,
    rootPaths: roots.map((r) => toVirtualPath(r.realEntryPath)),
    ambientPaths,
  };
}

function validateClosure(
  tsLib: typeof import("typescript"),
  files: TypePackFile[],
  compilerOptions: ts.CompilerOptions,
  roots: TypePackRoot[],
  ambientPaths: string[],
  libFileNames: string[],
): void {
  const fileMap = new Map(files.map((f) => [f.path, f.text]));
  const rootPaths = [...roots.map((r) => toVirtualPath(r.realEntryPath)), ...ambientPaths];
  // Build-time only — the runtime pack keeps skipLibCheck:true (checking
  // every vendored .d.ts on each worker request would be wasted per-fiddle
  // cost). Checking here is what catches an ambient stub that's present in
  // `files` but never actually registered as a script root: with
  // skipLibCheck on, an unreachable declaration file simply never gets
  // parsed into the Program and its absence is silent.
  const validationOptions: ts.CompilerOptions = { ...compilerOptions, skipLibCheck: false };

  const host: ts.CompilerHost = {
    getSourceFile: (fileName) => {
      const text = fileMap.get(fileName);
      if (text === undefined) return undefined;
      return tsLib.createSourceFile(fileName, text, ts.ScriptTarget.ES2022, true);
    },
    getDefaultLibFileName: () => "/lib.es2022.d.ts",
    writeFile: () => {},
    getCurrentDirectory: () => "/",
    getCanonicalFileName: (f) => f,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => "\n",
    fileExists: (fileName) => fileMap.has(fileName),
    readFile: (fileName) => fileMap.get(fileName),
    resolveModuleNames: (moduleNames, containingFile) =>
      moduleNames.map((name) => {
        if (compilerOptions.paths?.[name]) {
          const target = compilerOptions.paths[name][0];
          if (fileMap.has(target)) return { resolvedFileName: target, extension: ts.Extension.Dts };
        }
        const containingDir = dirname(containingFile);
        if (name.startsWith(".")) {
          const joined = join(containingDir, name).replace(/\\/g, "/");
          for (const candidate of [joined, `${joined}.d.ts`, joined.replace(/\.js$/, ".d.ts")]) {
            if (fileMap.has(candidate)) return { resolvedFileName: candidate, extension: ts.Extension.Dts };
          }
          return undefined;
        }
        const pkgMatch = name.match(/^(@[^/]+\/[^/]+|[^/]+)(\/.*)?$/);
        if (!pkgMatch) return undefined;
        const [, pkgName, subpath] = pkgMatch;
        if (subpath) {
          const direct = `/node_modules/${pkgName}${subpath}`;
          for (const candidate of [direct, `${direct}.d.ts`, direct.replace(/\.js$/, ".d.ts")]) {
            if (fileMap.has(candidate)) return { resolvedFileName: candidate, extension: ts.Extension.Dts };
          }
        }
        const pkgJson = fileMap.get(`/node_modules/${pkgName}/package.json`);
        if (pkgJson) {
          const parsed = JSON.parse(pkgJson) as { types?: string };
          if (parsed.types) {
            const resolved = join(`/node_modules/${pkgName}`, parsed.types).replace(/\\/g, "/");
            if (fileMap.has(resolved)) return { resolvedFileName: resolved, extension: ts.Extension.Dts };
          }
        }
        return undefined;
      }),
  };

  const program = tsLib.createProgram({
    rootNames: rootPaths,
    options: validationOptions,
    host,
  });

  const allSourceFiles = program.getSourceFiles();
  const diagnostics = [...program.getSyntacticDiagnostics(), ...program.getGlobalDiagnostics()];
  const semanticErrors = allSourceFiles.flatMap((sf) => [...program.getSemanticDiagnostics(sf)]);
  const all = [...diagnostics, ...semanticErrors].filter(
    (d) => d.category === tsLib.DiagnosticCategory.Error,
  );
  if (all.length > 0) {
    const formatted = all
      .map((d) => tsLib.flattenDiagnosticMessageText(d.messageText, "\n"))
      .join("\n---\n");
    throw new Error(`[type-pack] Closure does not type-check cleanly:\n${formatted}`);
  }

  // Every emitted declaration file must actually be part of the Program —
  // an entry that's present in `files` (so it ships to the browser) but
  // unreached from any root is either dead weight or, worse, a stub with
  // correct content and zero effect (the ambient `Callback` global has
  // exactly this shape: nothing imports it by specifier, so it only loads
  // if a root registers it directly).
  const reachable = new Set(allSourceFiles.map((sf) => sf.fileName));
  const unreachable = files
    .map((f) => f.path)
    .filter((path) => path.endsWith(".d.ts") && !reachable.has(path));
  if (unreachable.length > 0) {
    throw new Error(
      `[type-pack] ${unreachable.length} declaration file(s) are in the pack but unreachable from any root ` +
        `(not imported, not in rootPaths/ambientPaths): ${unreachable.slice(0, 10).join(", ")}` +
        `${unreachable.length > 10 ? ", ..." : ""}`,
    );
  }
}
