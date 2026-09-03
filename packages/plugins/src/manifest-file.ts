import { mkdirSync, renameSync, rmSync, writeFileSync } from "fs";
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

// A run with any failures must not touch the existing manifest — a partial
// rebuild would otherwise drop entries for inputs that rendered fine in a
// previous run but simply weren't touched (or failed) this time. Returns the
// entries to write, or null when the run should leave the manifest untouched.
export function resolveManifestWrite<E>(
  entries: Record<string, E>,
  failureCount: number,
): Record<string, E> | null {
  return failureCount === 0 ? entries : null;
}
