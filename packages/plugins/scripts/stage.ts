// The shape every render stage shares: read the site root, resolve the exact
// installed version of a package in the render path, and drop anything the
// new manifest no longer names.

import { createRequire } from "module";
import { readdirSync, readFileSync, rmSync } from "fs";
import { join, resolve } from "path";
import { pathToFileURL } from "url";
import type { ColorConfig } from "../src/vite-motion-canvas";
import type { ContentCollection } from "../src/content-scan";

const require = createRequire(import.meta.url);

/** Everything a render stage takes from the site it was pointed at. */
export interface BuildPreset {
  SITE_COLORS: ColorConfig[];
  CONTENT_COLLECTIONS: ContentCollection[];
  CONTENT_ROOT_SUBPATHS: string[];
  DIAGRAM_FONT_STACK: string;
}

// These stages run before Astro, so they cannot go through its module graph
// — they load the consumer's preset by path from the site root they were
// given. `src/build-preset.ts` is the contract.
export async function loadBuildPreset(siteRoot: string): Promise<BuildPreset> {
  const path = join(siteRoot, "src/build-preset.ts");
  return (await import(pathToFileURL(path).href)) as BuildPreset;
}

export function resolveSiteRoot(label: string): string {
  const root = process.argv[2];
  if (!root) {
    console.error(
      `[${label}] No site root provided. Pass it as the first argument ` +
        `(e.g. \`bun scripts/${label}.ts packages/site\`).`,
    );
    process.exit(1);
  }
  return resolve(root);
}

/** The exact installed version, not the semver range a package.json asks for. */
export function resolvedPackageVersion(pkgName: string): string {
  const pkgJson = JSON.parse(
    readFileSync(require.resolve(`${pkgName}/package.json`), "utf8"),
  ) as { version: string };
  return pkgJson.version;
}

export function pruneUnreferenced(dir: string, referenced: Set<string>, label: string): void {
  for (const name of readdirSync(dir)) {
    if (referenced.has(name)) continue;
    rmSync(join(dir, name));
    console.log(`[${label}] Pruned stale ${name}`);
  }
}
