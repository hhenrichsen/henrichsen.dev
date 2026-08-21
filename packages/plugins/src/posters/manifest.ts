import { mkdirSync, renameSync, rmSync, writeFileSync } from "fs";
import { dirname } from "path";
import type { PosterManifest, PosterManifestEntry } from "../types";

// Writes the manifest by writing to a sibling temp file and renaming it into
// place, so a concurrent reader (the dev server, another build) never
// observes a partially written file.
export function writeManifestAtomic(
  manifestPath: string,
  entries: Record<string, PosterManifestEntry>,
): void {
  mkdirSync(dirname(manifestPath), { recursive: true });
  const manifest: PosterManifest = { version: 2, entries };
  const tmpPath = `${manifestPath}.${process.pid}.tmp`;
  try {
    writeFileSync(tmpPath, JSON.stringify(manifest, null, 2) + "\n");
    renameSync(tmpPath, manifestPath);
  } finally {
    // Everything under public/ ships with the site, so a failed write must
    // not leave its temp file behind for prunePosterDir to trip over. A
    // successful rename already moved it; force makes that a no-op.
    rmSync(tmpPath, { force: true });
  }
}

// A run with any failures must not touch the existing manifest — a partial
// rebuild would otherwise drop poster entries for scenes that rendered fine
// in a previous run but simply weren't touched (or failed) this time.
// Returns the entries to write, or null when the run should leave the
// manifest untouched.
export function resolveManifestWrite(
  entries: Record<string, PosterManifestEntry>,
  failureCount: number,
): Record<string, PosterManifestEntry> | null {
  return failureCount === 0 ? entries : null;
}
