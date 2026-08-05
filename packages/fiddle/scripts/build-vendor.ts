import { createHash } from "crypto";
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from "fs";
import { createRequire } from "module";
import { dirname, join, resolve } from "path";
import { fileURLToPath } from "url";
import { build } from "vite";
import type { OutputAsset, OutputChunk, RollupOutput } from "rollup";
import type { FiddleImportMap, FiddleVendorManifest } from "../src/manifest";

const require = createRequire(import.meta.url);
const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const FIDDLE_ROOT = resolve(SCRIPT_DIR, "..");
const HARNESS_ENTRY_NAME = "harness";

export interface VendorPackage {
  specifier: string;
  entryName: string;
}

// The resolved entry modules of core/2d/jsx-runtime, not wrapper modules —
// `export * from` re-exports drop default exports, which the fiddle's JSX
// runtime needs.
export const CORE_VENDOR_PACKAGES: VendorPackage[] = [
  { specifier: "@canvas-commons/core", entryName: "canvas-commons-core" },
  { specifier: "@canvas-commons/2d", entryName: "canvas-commons-2d" },
  { specifier: "@canvas-commons/2d/jsx-runtime", entryName: "canvas-commons-2d-jsx-runtime" },
];

// Local component-library packages join here as the fiddle grows beyond
// canvas-commons; no other plumbing is needed to add one.
export const EXTRA_VENDOR_PACKAGES: VendorPackage[] = [];

function resolveSiteRoot(): string {
  const argRoot = process.argv[2];
  const envRoot = process.env.FIDDLE_SITE_ROOT;
  const root = argRoot || envRoot;
  if (!root) {
    console.error(
      "[build-vendor] No site root provided. Pass it as the first argument or set " +
        "FIDDLE_SITE_ROOT (e.g. `bun scripts/build-vendor.ts packages/site`).",
    );
    process.exit(1);
  }
  return resolve(root);
}

function resolveEntry(specifier: string): string {
  return require.resolve(specifier);
}

function collectModuleIds(output: (OutputChunk | OutputAsset)[]): string[] {
  const ids: string[] = [];
  for (const item of output) {
    if (item.type === "chunk") ids.push(...item.moduleIds);
  }
  return ids;
}

// Every module a rollup build touches belongs to exactly one output chunk,
// but two *different physical installs* of the same package (a hoisting
// mismatch, a nested node_modules) would still show up as two distinct
// directories under this marker — that's what this catches.
function assertSingleInstance(moduleIds: string[], packageName: string): void {
  const marker = `/node_modules/${packageName}/`;
  const roots = new Set<string>();
  for (const id of moduleIds) {
    const normalized = id.replace(/\\/g, "/");
    const index = normalized.indexOf(marker);
    if (index === -1) continue;
    roots.add(normalized.slice(0, index + marker.length));
  }
  if (roots.size > 1) {
    throw new Error(
      `[build-vendor] Multiple copies of ${packageName} resolved into the vendor bundle: ${[...roots].join(", ")}`,
    );
  }
}

// The frame template participates in the hash (in placeholder form, since
// the real frame references the hash itself): frame.html ships under the
// year-cached hash URL, so a template-only change must mint a new one.
function computeContentHash(
  output: (OutputChunk | OutputAsset)[],
  frameTemplate: string,
): string {
  const hasher = createHash("sha256");
  const sorted = [...output].sort((a, b) => a.fileName.localeCompare(b.fileName));
  for (const item of sorted) {
    hasher.update(item.fileName);
    hasher.update("\0");
    hasher.update(item.type === "chunk" ? item.code : Buffer.from(item.source));
    hasher.update("\0");
  }
  hasher.update(frameTemplate);
  return hasher.digest("hex").slice(0, 16);
}

function findEntryFileName(
  output: (OutputChunk | OutputAsset)[],
  absoluteEntryPath: string,
): string {
  const target = absoluteEntryPath.replace(/\\/g, "/");
  for (const item of output) {
    if (item.type !== "chunk" || !item.facadeModuleId) continue;
    if (item.facadeModuleId.replace(/\\/g, "/") === target) return item.fileName;
  }
  throw new Error(`[build-vendor] Could not find emitted chunk for entry ${absoluteEntryPath}`);
}

function buildImportMap(
  output: (OutputChunk | OutputAsset)[],
  vendorPackages: VendorPackage[],
  hash: string,
): FiddleImportMap {
  const imports: Record<string, string> = {};
  for (const pkg of vendorPackages) {
    const fileName = findEntryFileName(output, resolveEntry(pkg.specifier));
    imports[pkg.specifier] = `/fiddle/${hash}/${fileName}`;
  }
  return { imports };
}

function renderFrameHtml(importMap: FiddleImportMap, harnessFileName: string, hash: string): string {
  return `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <script type="importmap">${JSON.stringify(importMap)}</script>
  </head>
  <body>
    <script type="module" src="/fiddle/${hash}/${harnessFileName}"></script>
  </body>
</html>
`;
}

function writeManifestAtomic(manifestPath: string, manifest: FiddleVendorManifest): void {
  mkdirSync(dirname(manifestPath), { recursive: true });
  const tmpPath = `${manifestPath}.${process.pid}.tmp`;
  writeFileSync(tmpPath, JSON.stringify(manifest, null, 2) + "\n");
  renameSync(tmpPath, manifestPath);
}

// Every hash directory not referenced by the manifest is a stale vendor
// build (a previous pin, a previous harness edit) and must not ship.
function pruneStaleDirs(outputDir: string, currentHash: string): void {
  if (!existsSync(outputDir)) return;
  for (const name of readdirSync(outputDir)) {
    if (name === currentHash || name === "manifest.json") continue;
    rmSync(join(outputDir, name), { recursive: true, force: true });
  }
}

async function main(): Promise<void> {
  const siteRoot = resolveSiteRoot();
  const outputDir = resolve(siteRoot, "public/fiddle");
  const manifestPath = join(outputDir, "manifest.json");

  const vendorPackages = [...CORE_VENDOR_PACKAGES, ...EXTRA_VENDOR_PACKAGES];
  const entries: Record<string, string> = {};
  for (const pkg of vendorPackages) {
    entries[pkg.entryName] = resolveEntry(pkg.specifier);
  }
  const harnessEntry = resolve(FIDDLE_ROOT, "src/harness.ts");
  entries[HARNESS_ENTRY_NAME] = harnessEntry;

  mkdirSync(outputDir, { recursive: true });
  const tmpDir = join(outputDir, `.tmp-${process.pid}-${Date.now()}`);

  const result = (await build({
    root: FIDDLE_ROOT,
    logLevel: "warn",
    configFile: false,
    build: {
      outDir: tmpDir,
      emptyOutDir: true,
      write: true,
      target: "es2022",
      rollupOptions: {
        input: entries,
        preserveEntrySignatures: "strict",
        output: {
          format: "es",
          entryFileNames: "[name]-[hash].js",
          chunkFileNames: "chunk-[hash].js",
          assetFileNames: "asset-[name]-[hash][extname]",
        },
      },
    },
    resolve: {
      dedupe: ["@canvas-commons/core", "@canvas-commons/2d"],
    },
  })) as RollupOutput;

  const { output } = result;
  assertSingleInstance(collectModuleIds(output), "@canvas-commons/core");
  assertSingleInstance(collectModuleIds(output), "@canvas-commons/2d");

  const harnessFileName = findEntryFileName(output, harnessEntry);
  const HASH_PLACEHOLDER = "__FIDDLE_HASH__";
  const frameTemplate = renderFrameHtml(
    buildImportMap(output, vendorPackages, HASH_PLACEHOLDER),
    harnessFileName,
    HASH_PLACEHOLDER,
  );
  const hash = computeContentHash(output, frameTemplate);
  const finalDir = join(outputDir, hash);

  if (existsSync(finalDir)) {
    rmSync(tmpDir, { recursive: true, force: true });
  } else {
    renameSync(tmpDir, finalDir);
  }

  const importMap = buildImportMap(output, vendorPackages, hash);
  writeFileSync(join(finalDir, "frame.html"), renderFrameHtml(importMap, harnessFileName, hash));

  const manifest: FiddleVendorManifest = {
    hash,
    frameUrl: `/fiddle/${hash}/frame.html`,
    harnessUrl: `/fiddle/${hash}/${harnessFileName}`,
    importMap,
  };
  writeManifestAtomic(manifestPath, manifest);
  pruneStaleDirs(outputDir, hash);

  console.log(
    `[build-vendor] Wrote manifest for hash ${hash} (${Object.keys(importMap.imports).length} import(s)).`,
  );
}

main().catch((error) => {
  console.error("[build-vendor] Unhandled error:", error);
  process.exitCode = 1;
});
