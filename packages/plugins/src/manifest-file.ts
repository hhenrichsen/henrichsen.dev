import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "fs";
import { dirname } from "path";

export interface BuildManifest<E> {
  version: number;
  entries: Record<string, E>;
}

// Writes the manifest by writing to a sibling temp file and renaming it into
// place, so a concurrent reader (the dev server, another build) never
// observes a partially written file.
export function writeBuildManifest<E>(
  manifestPath: string,
  version: number,
  entries: Record<string, E>,
): void {
  mkdirSync(dirname(manifestPath), { recursive: true });
  const manifest: BuildManifest<E> = { version, entries };
  const tmpPath = `${manifestPath}.${process.pid}.tmp`;
  try {
    writeFileSync(tmpPath, JSON.stringify(manifest, null, 2) + "\n");
    renameSync(tmpPath, manifestPath);
  } finally {
    // A failed write must not leave its temp file behind for the render
    // stage's prune pass to trip over. A successful rename already moved it;
    // force makes that a no-op.
    rmSync(tmpPath, { force: true });
  }
}

export function isEnoent(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === "ENOENT"
  );
}

/** A missing manifest is `null`; any other read or parse failure throws. */
export function readManifest<M>(manifestPath: string, label: string): M | null {
  try {
    return JSON.parse(readFileSync(manifestPath, "utf8")) as M;
  } catch (error) {
    if (isEnoent(error)) return null;
    throw new Error(`[${label}] Failed to read manifest at ${manifestPath}: ${String(error)}`);
  }
}

interface CacheEntry<M> {
  mtimeMs: number;
  manifest: M | null;
}

const manifestCache = new Map<string, CacheEntry<unknown>>();

// Keyed on mtime, not cached once: a render stage rewrites the manifest while
// the dev server still holds a built plugin pipeline, and entries rendered
// mid-session must show up.
export function readManifestCached<M>(manifestPath: string, label: string): M | null {
  const key = `${label}\0${manifestPath}`;

  let mtimeMs: number;
  try {
    mtimeMs = statSync(manifestPath).mtimeMs;
  } catch (error) {
    if (!isEnoent(error)) throw error;
    manifestCache.delete(key);
    return null;
  }

  const cached = manifestCache.get(key);
  if (cached && cached.mtimeMs === mtimeMs) return cached.manifest as M | null;

  const manifest = readManifest<M>(manifestPath, label);
  manifestCache.set(key, { mtimeMs, manifest });
  return manifest;
}
