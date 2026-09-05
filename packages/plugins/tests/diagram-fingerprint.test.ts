import { createHash } from "crypto";
import { readFileSync } from "fs";
import { dirname, join, resolve } from "path";
import { fileURLToPath } from "url";
import { describe, it, expect } from "vitest";
import { rendererFingerprintInputs } from "../scripts/render-diagrams";

const TESTS_DIR = dirname(fileURLToPath(import.meta.url));
const PLUGINS_ROOT = resolve(TESTS_DIR, "..");
const REPO_ROOT = resolve(PLUGINS_ROOT, "../..");

function fileDigest(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

// The store is committed and keyed by fence hash plus this fingerprint, so any
// input that can change a rendered path must be in it or stale SVGs survive.
describe("renderer fingerprint", () => {
  const inputs = rendererFingerprintInputs("'Ellograph CF', monospace");

  it("covers the font bytes labels are measured with", () => {
    expect(inputs.fontHashes).toEqual([
      fileDigest(join(REPO_ROOT, "fonts/woff/EllographCF-Regular.woff2")),
      fileDigest(join(REPO_ROOT, "fonts/woff/EllographCF-DemiBold.woff2")),
    ]);
  });

  it("covers the renderer's own driver, worker and theme code", () => {
    expect(inputs.driverHash).toBe(fileDigest(join(PLUGINS_ROOT, "scripts/render-diagrams.ts")));
    expect(inputs.workerHash).toBe(fileDigest(join(PLUGINS_ROOT, "scripts/diagram-worker.mjs")));
    expect(inputs.themeHash).toBe(fileDigest(join(PLUGINS_ROOT, "src/diagrams/theme.ts")));
  });

  it("pins the renderer versions", () => {
    expect(inputs.mermaid).toMatch(/^\d+\.\d+/);
    expect(inputs.playwright).toMatch(/^\d+\.\d+/);
  });
});
