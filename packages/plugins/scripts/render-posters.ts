import { createHash } from "crypto";
import { mkdirSync, existsSync, readFileSync, writeFileSync, rmSync, readdirSync } from "fs";
import { createRequire } from "module";
import { tmpdir } from "os";
import { dirname, join, relative, resolve } from "path";
import { fileURLToPath, pathToFileURL } from "url";
import { spawnSync } from "child_process";
import * as esbuild from "esbuild";
import sharp from "sharp";
import {
  posterSelector,
  DEFAULT_POSTER_FRACTION,
  posterVariantId,
} from "../src/remark-motion-canvas";
import { compileScene } from "../src/vite-motion-canvas";
import type { ColorConfig } from "../src/vite-motion-canvas";
import { createMotionCanvasRegistry } from "../src/registry";
import { scanContent } from "../src/posters/scanner";
import { contentRoots } from "../src/content-scan";
import { writeBuildManifest } from "../src/manifest-file";
import { POSTER_MANIFEST_VERSION } from "../src/types";
import type { MotionCanvasBlock, PosterManifestEntry } from "../src/types";
import type { PosterSpec } from "../src/posters/harness-entry";
import { loadBuildPreset, pruneUnreferenced, resolveSiteRoot, resolvedPackageVersion } from "./stage";

const require = createRequire(import.meta.url);

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const PLUGINS_ROOT = resolve(SCRIPT_DIR, "..");
const HARNESS_ENTRY_PATH = join(PLUGINS_ROOT, "src/posters/harness-entry.ts");
const WORKER_PATH = join(SCRIPT_DIR, "poster-worker.mjs");
const POSTER_FPS = 30;
const WORKER_TIMEOUT_MS = 120_000;
// Posters display at article width (~800px); 2x that covers retina, and webp
// beats the raw 1080p canvas PNG by roughly 4-5x for these flat-color frames.
const POSTER_MAX_WIDTH = 1600;
const POSTER_WEBP_QUALITY = 82;

// Identifies everything that can change a rendered pixel without changing
// scene source: the color palette baked into posters, the harness/worker
// code that drives the browser, the target frame rate, and the exact
// resolved versions (not semver ranges) of every package in the render path.
// Any change here invalidates every cached poster file.
function computeRendererFingerprint(siteColors: ColorConfig[]): string {
  const harnessSource = readFileSync(HARNESS_ENTRY_PATH, "utf8");
  const workerSource = readFileSync(WORKER_PATH, "utf8");
  const fingerprint = {
    siteColors: siteColors.map((c) => ({ name: c.name, fallback: c.fallback })),
    harnessHash: createHash("sha256").update(harnessSource).digest("hex"),
    workerHash: createHash("sha256").update(workerSource).digest("hex"),
    posterFps: POSTER_FPS,
    encode: {
      maxWidth: POSTER_MAX_WIDTH,
      format: "webp",
      quality: POSTER_WEBP_QUALITY,
    },
    versions: {
      core: resolvedPackageVersion("@canvas-commons/core"),
      two: resolvedPackageVersion("@canvas-commons/2d"),
      esbuild: resolvedPackageVersion("esbuild"),
      playwright: resolvedPackageVersion("playwright"),
      sharp: resolvedPackageVersion("sharp"),
    },
  };
  return createHash("sha256").update(JSON.stringify(fingerprint)).digest("hex").slice(0, 16);
}

interface PosterTheme {
  /** What separates this theme's poster address from another theme's. */
  id: string;
  colors: Record<string, string>;
}

function palette(
  siteColors: ColorConfig[],
  pick: (color: ColorConfig) => string,
): Record<string, string> {
  return Object.fromEntries(siteColors.map((color) => [color.name, pick(color)]));
}

// The dark palette already sits inside the renderer fingerprint, so its id
// is the bare name; the light palette rides in its own id instead.
function themesOf(siteColors: ColorConfig[]): { dark: PosterTheme; light: PosterTheme } {
  const light = palette(siteColors, (c) => c.light);
  const digest = createHash("sha256").update(JSON.stringify(light)).digest("hex").slice(0, 8);
  return {
    dark: { id: "mocha", colors: palette(siteColors, (c) => c.fallback) },
    light: { id: `latte-${digest}`, colors: light },
  };
}


function paramsHash(
  width: number,
  height: number,
  block: MotionCanvasBlock,
  rendererFingerprint: string,
  theme: PosterTheme,
): string {
  const input = JSON.stringify({
    width,
    height,
    theme: theme.id,
    posterFrame: posterSelector(block.poster),
    rendererFingerprint,
  });
  return createHash("sha256").update(input).digest("hex").slice(0, 16);
}

// Everything under public/ ships with the site, so stale fingerprints must
// not accumulate: keep only the manifest and the files it references (plus
// their metadata sidecars). Runs only after a fully successful render pass.
function prunePosterDir(outputDir: string, results: RenderResult[]): void {
  const referenced = new Set<string>(["manifest.json"]);
  for (const r of results) {
    for (const src of [r.entry.src, r.entry.lightSrc]) {
      const fileName = src?.split("/").pop();
      if (!fileName) continue;
      referenced.add(fileName);
      referenced.add(`${fileName}.meta.json`);
    }
  }
  pruneUnreferenced(outputDir, referenced, "render-posters");
}

function generatePosterColorsModule(theme: PosterTheme): string {
  const entries = Object.entries(theme.colors)
    .map(([name, value]) => `  "${name}": "${value}"`)
    .join(",\n");
  return `
import { Color, createSignal } from "@canvas-commons/core";

const colors = {
${entries}
};

export function getColors() {
  return Object.fromEntries(
    Object.entries(colors).map(([key, value]) => [key, createSignal(() => new Color(value))]),
  );
}
`;
}

async function buildHarnessBundle(sceneCode: string, theme: PosterTheme): Promise<string> {
  const colorsModule = generatePosterColorsModule(theme);

  const result = await esbuild.build({
    entryPoints: [HARNESS_ENTRY_PATH],
    bundle: true,
    write: false,
    format: "iife",
    platform: "browser",
    target: "es2022",
    absWorkingDir: PLUGINS_ROOT,
    logLevel: "silent",
    plugins: [
      {
        name: "poster-virtual-modules",
        setup(build) {
          build.onResolve({ filter: /^virtual:poster-scene$/ }, () => ({
            path: "virtual:poster-scene",
            namespace: "poster-virtual",
          }));
          build.onResolve({ filter: /^virtual:motion-canvas-colors$/ }, () => ({
            path: "virtual:motion-canvas-colors",
            namespace: "poster-virtual",
          }));
          build.onResolve({ filter: /^virtual:engine-version$/ }, () => ({
            path: "virtual:engine-version",
            namespace: "poster-virtual",
          }));
          build.onLoad(
            { filter: /^virtual:engine-version$/, namespace: "poster-virtual" },
            () => ({
              contents: `export const ENGINE_VERSION = ${JSON.stringify(
                resolvedPackageVersion("@canvas-commons/core"),
              )};`,
              loader: "js",
              resolveDir: PLUGINS_ROOT,
            }),
          );
          build.onLoad(
            { filter: /^virtual:poster-scene$/, namespace: "poster-virtual" },
            () => ({ contents: sceneCode, loader: "js", resolveDir: PLUGINS_ROOT }),
          );
          build.onLoad(
            { filter: /^virtual:motion-canvas-colors$/, namespace: "poster-virtual" },
            () => ({ contents: colorsModule, loader: "js", resolveDir: PLUGINS_ROOT }),
          );
        },
      },
    ],
  });

  const output = result.outputFiles[0];
  if (!output) throw new Error("esbuild produced no harness bundle output");
  return output.text;
}

class MissingChromiumError extends Error {}

// Shells out to plain Node rather than driving Playwright in-process: under
// this Bun runtime, Playwright's `--remote-debugging-pipe` transport to
// Chromium never completes its handshake (the browser process launches, but
// the CDP connection hangs indefinitely). Node's child_process doesn't hit
// this, so the actual browser automation happens in a Node subprocess.
interface RenderedPoster {
  png: Buffer;
  durationFrames: number;
  fps: number;
  slides: { name: string; time: number }[];
}

async function renderPosterPng(
  bundle: string,
  block: MotionCanvasBlock,
  width: number,
  height: number,
): Promise<RenderedPoster> {
  const tmpId = `mc-poster-${block.hash}-${process.pid}-${Date.now()}`;
  const bundlePath = join(tmpdir(), `${tmpId}.js`);
  const outputPath = join(tmpdir(), `${tmpId}.png`);
  const metaPath = `${outputPath}.meta.json`;
  writeFileSync(bundlePath, bundle);

  const spec: PosterSpec =
    block.poster !== undefined
      ? { kind: "seconds", value: block.poster }
      : { kind: "fraction", value: DEFAULT_POSTER_FRACTION };

  try {
    const result = spawnSync(
      "node",
      [
        WORKER_PATH,
        bundlePath,
        outputPath,
        JSON.stringify(spec),
        String(width),
        String(height),
        String(POSTER_FPS),
      ],
      { encoding: "utf8", timeout: WORKER_TIMEOUT_MS, killSignal: "SIGKILL" },
    );

    if (result.error) {
      const code = (result.error as NodeJS.ErrnoException).code;
      if (code === "ETIMEDOUT") {
        throw new Error(
          `poster worker timed out after ${WORKER_TIMEOUT_MS}ms rendering scene ${block.hash}`,
        );
      }
      throw result.error;
    }

    if (result.signal) {
      throw new Error(
        `poster worker for scene ${block.hash} was killed by signal ${result.signal} ` +
          `(likely a timeout after ${WORKER_TIMEOUT_MS}ms)`,
      );
    }

    if (result.status === 2 || /MISSING_CHROMIUM/.test(result.stderr ?? "")) {
      throw new MissingChromiumError(
        "Playwright Chromium is not installed. Run `bunx playwright install chromium`.",
      );
    }

    if (result.status !== 0) {
      throw new Error(
        (result.stderr || result.stdout || `poster worker exited with code ${result.status}`).trim(),
      );
    }

    const png = readFileSync(outputPath);
    const meta = JSON.parse(readFileSync(metaPath, "utf8")) as {
      durationFrames: number;
      fps: number;
      slides: { name: string; time: number }[];
    };
    return { png, ...meta };
  } finally {
    rmSync(bundlePath, { force: true });
    rmSync(outputPath, { force: true });
    rmSync(metaPath, { force: true });
  }
}

interface RenderResult {
  variantId: string;
  entry: PosterManifestEntry;
}

interface PosterMeta {
  durationFrames: number;
  fps: number;
  slides: { name: string; time: number }[];
}

interface PosterArtifact {
  fileName: string;
  meta: PosterMeta;
  fromCache: boolean;
}

/** One theme's poster file for one scene variant, rendered or reused. */
async function posterArtifact(
  block: MotionCanvasBlock,
  sceneCode: () => Promise<string>,
  width: number,
  height: number,
  theme: PosterTheme,
  rendererFingerprint: string,
  outputDir: string,
): Promise<PosterArtifact> {
  const fileName = `${block.hash}-${paramsHash(width, height, block, rendererFingerprint, theme)}.webp`;
  const outputPath = join(outputDir, fileName);
  const metaPath = `${outputPath}.meta.json`;

  if (existsSync(outputPath) && existsSync(metaPath)) {
    return {
      fileName,
      meta: JSON.parse(readFileSync(metaPath, "utf8")) as PosterMeta,
      fromCache: true,
    };
  }

  const bundle = await buildHarnessBundle(await sceneCode(), theme);
  const { png, durationFrames, fps, slides } = await renderPosterPng(
    bundle,
    block,
    width,
    height,
  );
  const webp = await sharp(png)
    .resize({ width: POSTER_MAX_WIDTH, withoutEnlargement: true })
    .webp({ quality: POSTER_WEBP_QUALITY })
    .toBuffer();
  const meta: PosterMeta = { durationFrames, fps, slides };
  writeFileSync(outputPath, webp);
  writeFileSync(metaPath, JSON.stringify(meta));
  return { fileName, meta, fromCache: false };
}

interface RenderFailure {
  hash: string;
  sourceFile: string;
  error: Error;
}

async function main(): Promise<void> {
  const siteRoot = resolveSiteRoot("render-posters");
  const preset = await loadBuildPreset(siteRoot);
  const scanRoots = contentRoots(siteRoot, preset.CONTENT_ROOT_SUBPATHS);
  const outputDir = resolve(siteRoot, "public/posters");
  const manifestPath = join(outputDir, "manifest.json");

  const themes = themesOf(preset.SITE_COLORS);
  const rendererFingerprint = computeRendererFingerprint(preset.SITE_COLORS);

  const scenes = await scanContent(scanRoots, preset.CONTENT_COLLECTIONS);
  console.log(`[render-posters] Found ${scenes.length} motion-canvas scene variant(s).`);

  mkdirSync(outputDir, { recursive: true });

  const registry = createMotionCanvasRegistry();
  const results: RenderResult[] = [];
  const failures: RenderFailure[] = [];
  let rendered = 0;
  let cached = 0;

  for (const { block, sourceFile } of scenes) {
    const width = block.width || 1920;
    const height = block.height || 1080;
    const variantId = posterVariantId(block.hash, width, height, block.poster);
    const relSource = relative(siteRoot, sourceFile);

    try {
      // Lazy: a fully cached variant never needs its scene compiled.
      let sceneCode: string | null = null;
      const compile = async (): Promise<string> =>
        (sceneCode ??= (await compileScene(block, PLUGINS_ROOT, registry)).code);
      const render = async (theme: PosterTheme): Promise<PosterArtifact> => {
        const artifact = await posterArtifact(
          block,
          compile,
          width,
          height,
          theme,
          rendererFingerprint,
          outputDir,
        );
        if (artifact.fromCache) cached++;
        else {
          rendered++;
          console.log(`[render-posters] Rendered ${artifact.fileName} (${relSource})`);
        }
        return artifact;
      };

      const dark = await render(themes.dark);
      // A scene that never advances is published as a picture, so it needs
      // one in each theme — nothing recolors it in the reader's browser.
      const light =
        dark.meta.durationFrames === 0 ? await render(themes.light) : null;

      results.push({
        variantId,
        entry: {
          src: `/posters/${dark.fileName}`,
          ...(light ? { lightSrc: `/posters/${light.fileName}` } : {}),
          width,
          height,
          ...dark.meta,
        },
      });
    } catch (error) {
      const err = error instanceof Error ? error : new Error(String(error));
      failures.push({ hash: block.hash, sourceFile: relSource, error: err });
      console.error(
        `[render-posters] Failed to render scene ${block.hash} (${relSource}): ${err.message}`,
      );
      if (err instanceof MissingChromiumError) {
        // No point retrying the rest — every scene needs the same browser.
        break;
      }
    }
  }

  const entries = Object.fromEntries(results.map((r) => [r.variantId, r.entry]));
  if (failures.length === 0) {
    writeBuildManifest(manifestPath, POSTER_MANIFEST_VERSION, entries);
    prunePosterDir(outputDir, results);
    console.log(`[render-posters] Done: ${rendered} rendered, ${cached} cached.`);
    return;
  }

  console.error(
    `[render-posters] ${failures.length} scene(s) failed to render — leaving the existing ` +
      `manifest untouched:\n` +
      failures.map((f) => `  - ${f.hash} (${f.sourceFile}): ${f.error.message}`).join("\n"),
  );
  process.exitCode = 1;
}

main().catch((error) => {
  console.error("[render-posters] Unhandled error:", error);
  process.exitCode = 1;
});
