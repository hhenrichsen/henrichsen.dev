import { createHash } from "crypto";
import { mkdirSync, existsSync, readFileSync, writeFileSync, rmSync, readdirSync } from "fs";
import { createRequire } from "module";
import { tmpdir } from "os";
import { dirname, join, relative, resolve } from "path";
import { fileURLToPath } from "url";
import { spawnSync } from "child_process";
import * as esbuild from "esbuild";
import sharp from "sharp";
import {
  posterSelector,
  DEFAULT_POSTER_FRACTION,
  posterVariantId,
} from "../src/remark-motion-canvas";
import { compileScene, SITE_COLORS } from "../src/vite-motion-canvas";
import { createMotionCanvasRegistry } from "../src/registry";
import { scanContent } from "../src/posters/scanner";
import { contentRoots } from "../src/content-scan";
import { writeManifestAtomic, resolveManifestWrite } from "../src/posters/manifest";
import type { MotionCanvasBlock, PosterManifestEntry } from "../src/types";
import type { PosterSpec } from "../src/posters/harness-entry";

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

function resolveSiteRoot(): string {
  const argRoot = process.argv[2];
  const envRoot = process.env.MC_SITE_ROOT;
  const root = argRoot || envRoot;
  if (!root) {
    console.error(
      "[render-posters] No site root provided. Pass it as the first argument or set " +
        "MC_SITE_ROOT (e.g. `bun scripts/render-posters.ts packages/site`).",
    );
    process.exit(1);
  }
  return resolve(root);
}

function resolvedPackageVersion(pkgName: string): string {
  const pkgJsonPath = require.resolve(`${pkgName}/package.json`);
  const pkgJson = JSON.parse(readFileSync(pkgJsonPath, "utf8")) as { version: string };
  return pkgJson.version;
}

// Identifies everything that can change a rendered pixel without changing
// scene source: the color palette baked into posters, the harness/worker
// code that drives the browser, the target frame rate, and the exact
// resolved versions (not semver ranges) of every package in the render path.
// Any change here invalidates every cached poster file.
function computeRendererFingerprint(): string {
  const harnessSource = readFileSync(HARNESS_ENTRY_PATH, "utf8");
  const workerSource = readFileSync(WORKER_PATH, "utf8");
  const fingerprint = {
    siteColors: SITE_COLORS.map((c) => ({ name: c.name, fallback: c.fallback })),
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

function paramsHash(
  width: number,
  height: number,
  block: MotionCanvasBlock,
  rendererFingerprint: string,
): string {
  const input = JSON.stringify({
    width,
    height,
    theme: "mocha",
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
    const fileName = r.entry.src.split("/").pop();
    if (!fileName) continue;
    referenced.add(fileName);
    referenced.add(`${fileName}.meta.json`);
  }
  for (const name of readdirSync(outputDir)) {
    if (!referenced.has(name)) {
      rmSync(join(outputDir, name));
      console.log(`[render-posters] Pruned stale ${name}`);
    }
  }
}

function generatePosterColorsModule(): string {
  const entries = SITE_COLORS.map((c) => `  "${c.name}": "${c.fallback}"`).join(",\n");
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

async function buildHarnessBundle(sceneCode: string): Promise<string> {
  const colorsModule = generatePosterColorsModule();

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

interface RenderFailure {
  hash: string;
  sourceFile: string;
  error: Error;
}

async function main(): Promise<void> {
  const siteRoot = resolveSiteRoot();
  const scanRoots = contentRoots(siteRoot);
  const outputDir = resolve(siteRoot, "public/posters");
  const manifestPath = join(outputDir, "manifest.json");

  const rendererFingerprint = computeRendererFingerprint();

  const scenes = await scanContent(scanRoots);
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
    const hash = paramsHash(width, height, block, rendererFingerprint);
    const fileName = `${block.hash}-${hash}.webp`;
    const outputPath = join(outputDir, fileName);
    const relSource = relative(siteRoot, sourceFile);

    const persistentMetaPath = `${outputPath}.meta.json`;

    if (existsSync(outputPath) && existsSync(persistentMetaPath)) {
      cached++;
      const meta = JSON.parse(readFileSync(persistentMetaPath, "utf8")) as {
        durationFrames: number;
        fps: number;
        slides: { name: string; time: number }[];
      };
      results.push({
        variantId,
        entry: { src: `/posters/${fileName}`, width, height, ...meta },
      });
      continue;
    }

    try {
      const compiled = await compileScene(block, PLUGINS_ROOT, registry);
      const bundle = await buildHarnessBundle(compiled.code);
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
      writeFileSync(outputPath, webp);
      writeFileSync(
        persistentMetaPath,
        JSON.stringify({ durationFrames, fps, slides }),
      );
      rendered++;
      results.push({
        variantId,
        entry: { src: `/posters/${fileName}`, width, height, durationFrames, fps, slides },
      });
      console.log(`[render-posters] Rendered ${fileName} (${relSource})`);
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
  const writeOutcome = resolveManifestWrite(entries, failures.length);

  if (writeOutcome) {
    writeManifestAtomic(manifestPath, writeOutcome);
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
