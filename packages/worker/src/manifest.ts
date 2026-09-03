import type { DraftManifest } from "./gate";
import { MANIFEST_PATH } from "./gate";

let memo: Promise<DraftManifest> | null = null;

/** Every build mode emits the manifest, so a missing one is the wrong build. */
async function read(assets: Fetcher, origin: string): Promise<DraftManifest> {
  const response = await assets.fetch(new URL(MANIFEST_PATH, origin));
  if (!response.ok) throw new Error(`draft manifest: ${response.status}`);
  return (await response.json()) as DraftManifest;
}

/**
 * Assets are immutable for the life of a deployment, so one read per isolate
 * is one read per version. Revocation lives in KV, not here.
 */
export function loadManifest(assets: Fetcher, origin: string): Promise<DraftManifest> {
  memo ??= read(assets, origin).catch((error: unknown) => {
    memo = null;
    throw error;
  });
  return memo;
}

export function forgetManifest(): void {
  memo = null;
}
