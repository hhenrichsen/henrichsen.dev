import { writeBuildManifest, resolveManifestWrite } from "../manifest-file";
import type { PosterManifestEntry } from "../types";

export { resolveManifestWrite };

export function writeManifestAtomic(
  manifestPath: string,
  entries: Record<string, PosterManifestEntry>,
): void {
  writeBuildManifest(manifestPath, 2, entries);
}
