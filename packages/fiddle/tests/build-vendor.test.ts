import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { spawnSync } from "child_process";
import type { FiddleVendorManifest } from "../src/manifest";

const SCRIPT_PATH = join(__dirname, "..", "scripts", "build-vendor.ts");

function runBuildVendor(siteRoot: string): void {
  const result = spawnSync("bun", ["run", SCRIPT_PATH, siteRoot], {
    encoding: "utf8",
    timeout: 120_000,
  });
  if (result.status !== 0) {
    throw new Error(
      `build-vendor exited ${result.status}\nstdout: ${result.stdout}\nstderr: ${result.stderr}`,
    );
  }
}

describe("build-vendor", () => {
  let siteRoot: string;

  beforeAll(() => {
    siteRoot = mkdtempSync(join(tmpdir(), "fiddle-vendor-"));
    runBuildVendor(siteRoot);
  }, 120_000);

  afterAll(() => {
    if (siteRoot) rmSync(siteRoot, { recursive: true, force: true });
  });

  it("writes a manifest whose import map and frame URL point at emitted files", () => {
    const manifestPath = join(siteRoot, "public/fiddle/manifest.json");
    expect(existsSync(manifestPath)).toBe(true);
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as FiddleVendorManifest;

    expect(manifest.frameUrl).toMatch(new RegExp(`^/fiddle/${manifest.hash}/frame\\.html$`));
    const frameDiskPath = join(siteRoot, "public", manifest.frameUrl);
    expect(existsSync(frameDiskPath)).toBe(true);

    for (const [specifier, url] of Object.entries(manifest.importMap.imports)) {
      expect(url.startsWith(`/fiddle/${manifest.hash}/`)).toBe(true);
      const diskPath = join(siteRoot, "public", url);
      expect(existsSync(diskPath), `${specifier} -> ${url} should exist on disk`).toBe(true);
    }

    const harnessDiskPath = join(siteRoot, "public", manifest.harnessUrl);
    expect(existsSync(harnessDiskPath)).toBe(true);
  });

  it("emits a frame.html containing the import map and a harness script tag", () => {
    const manifestPath = join(siteRoot, "public/fiddle/manifest.json");
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as FiddleVendorManifest;
    const frameHtml = readFileSync(join(siteRoot, "public", manifest.frameUrl), "utf8");

    expect(frameHtml).toContain('<script type="importmap">');
    for (const specifier of Object.keys(manifest.importMap.imports)) {
      expect(frameHtml).toContain(specifier);
    }
    expect(frameHtml).toContain(manifest.harnessUrl);
  });

  it(
    "produces a byte-identical hash on a second run against the same inputs",
    () => {
      const manifestPath = join(siteRoot, "public/fiddle/manifest.json");
      const firstManifest = JSON.parse(readFileSync(manifestPath, "utf8")) as FiddleVendorManifest;

      runBuildVendor(siteRoot);

      const secondManifest = JSON.parse(readFileSync(manifestPath, "utf8")) as FiddleVendorManifest;
      expect(secondManifest.hash).toBe(firstManifest.hash);
    },
    120_000,
  );
});
