import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { writeBuildManifest, resolveManifestWrite } from "../src/manifest-file";
import { POSTER_MANIFEST_VERSION } from "../src/types";
import type { PosterManifest } from "../src/types";

describe("writeBuildManifest", () => {
  let root: string;

  afterEach(() => {
    if (root) rmSync(root, { recursive: true, force: true });
  });

  it("writes a manifest readable as valid JSON", () => {
    root = mkdtempSync(join(tmpdir(), "mc-manifest-"));
    const manifestPath = join(root, "posters", "manifest.json");
    writeBuildManifest(manifestPath, POSTER_MANIFEST_VERSION, {
      "abc:1920x1080:f0.2": {
        src: "/posters/abc.png",
        width: 1920,
        height: 1080,
        durationFrames: 90,
        fps: 30,
        slides: [],
      },
    });

    const written = JSON.parse(readFileSync(manifestPath, "utf8")) as PosterManifest;
    expect(written.version).toBe(2);
    expect(written.entries["abc:1920x1080:f0.2"]?.src).toBe("/posters/abc.png");
  });

  it("leaves no temp file behind after a successful write", () => {
    root = mkdtempSync(join(tmpdir(), "mc-manifest-"));
    const manifestPath = join(root, "manifest.json");
    writeBuildManifest(manifestPath, POSTER_MANIFEST_VERSION, {});

    const remaining = readdirSync(root);
    expect(remaining).toEqual(["manifest.json"]);
  });

  it("leaves no temp file behind when the write fails", () => {
    root = mkdtempSync(join(tmpdir(), "mc-manifest-"));
    const outDir = join(root, "posters");
    const manifestPath = join(outDir, "manifest.json");

    // A directory where the manifest itself belongs: the write lands, the
    // rename over a directory does not.
    mkdirSync(manifestPath, { recursive: true });

    expect(() => writeBuildManifest(manifestPath, POSTER_MANIFEST_VERSION, {})).toThrow();
    expect(readdirSync(outDir)).toEqual(["manifest.json"]);
  });
});

describe("resolveManifestWrite", () => {
  it("returns the entries to write when there are no failures", () => {
    const entries = {
      a: { src: "/posters/a.png", width: 100, height: 100, durationFrames: 90, fps: 30, slides: [] },
    };
    expect(resolveManifestWrite(entries, 0)).toBe(entries);
  });

  it("returns null when there are failures", () => {
    const entries = {
      a: { src: "/posters/a.png", width: 100, height: 100, durationFrames: 90, fps: 30, slides: [] },
    };
    expect(resolveManifestWrite(entries, 1)).toBeNull();
  });
});

describe("atomic manifest on simulated failure", () => {
  let root: string;

  afterEach(() => {
    if (root) rmSync(root, { recursive: true, force: true });
  });

  it("leaves a previously written manifest untouched when this run has failures", () => {
    root = mkdtempSync(join(tmpdir(), "mc-manifest-"));
    mkdirSync(join(root, "posters"), { recursive: true });
    const manifestPath = join(root, "posters", "manifest.json");

    writeBuildManifest(manifestPath, POSTER_MANIFEST_VERSION, {
      "good:1920x1080:f0.2": {
        src: "/posters/good.png",
        width: 1920,
        height: 1080,
        durationFrames: 90,
        fps: 30,
        slides: [],
      },
    });
    const before = readFileSync(manifestPath, "utf8");

    const newEntries = {
      "good:1920x1080:f0.2": {
        src: "/posters/good.png",
        width: 1920,
        height: 1080,
        durationFrames: 90,
        fps: 30,
        slides: [],
      },
    };
    const outcome = resolveManifestWrite(newEntries, 1);
    expect(outcome).toBeNull();
    if (outcome) writeBuildManifest(manifestPath, POSTER_MANIFEST_VERSION, outcome);

    const after = readFileSync(manifestPath, "utf8");
    expect(after).toBe(before);
  });
});
