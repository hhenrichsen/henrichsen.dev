import type { Plugin, ResolvedConfig } from "vite";
import { transformWithEsbuild } from "vite";
import type { MotionCanvasBlock } from "./types";
import { blockKey, defaultRegistry, getRegisteredBlocks } from "./registry";
import type { MotionCanvasRegistry } from "./registry";

const VIRTUAL_REGISTRY_ID = "virtual:motion-canvas-registry";
const RESOLVED_REGISTRY_ID = "\0" + VIRTUAL_REGISTRY_ID;
const VIRTUAL_COLORS_ID = "virtual:motion-canvas-colors";
const RESOLVED_COLORS_ID = "\0" + VIRTUAL_COLORS_ID;
const VIRTUAL_COLOR_CONFIG_ID = "virtual:motion-canvas-color-config";
const RESOLVED_COLOR_CONFIG_ID = "\0" + VIRTUAL_COLOR_CONFIG_ID;
const VIRTUAL_FIDDLE_SOURCE_PREFIX = "virtual:fiddle-source/";
const RESOLVED_FIDDLE_SOURCE_PREFIX = "\0" + VIRTUAL_FIDDLE_SOURCE_PREFIX;

// Re-exported here because every caller reaches the registry through the
// Vite plugin; they live in registry.ts so the remark plugin can register
// blocks without importing this module.
export {
  registerMotionCanvasBlocks,
  replaceMotionCanvasBlocksForSource,
  getRegisteredBlocks,
} from "./registry";

export function clearRegistry(): void {
  defaultRegistry.clear();
}

export interface ColorConfig {
  name: string;
  cssVar: string;
  /** Mocha: the runtime fallback and the default poster palette. */
  fallback: string;
  /** Latte: the light-theme poster of a static scene. */
  light: string;
}

// Wraps a colors record so accessing an unregistered color name throws a
// descriptive error instead of yielding `undefined` into scene code — which
// otherwise surfaces deep in recalculation as an opaque "yield* (intermediate
// value) is not iterable". Embedded verbatim (via .toString()) into the
// generated `virtual:motion-canvas-colors` module, so this is the actual code
// that runs in scenes, not just a reference implementation.
export function wrapWithMissingKeyGuard<T extends Record<string, unknown>>(
  colors: T,
): T {
  return new Proxy(colors, {
    get(target, prop, receiver) {
      if (typeof prop === "string" && !(prop in target)) {
        throw new Error(
          `Unknown color "${prop}". Available colors: ${Object.keys(target).join(", ")}`,
        );
      }
      return Reflect.get(target, prop, receiver);
    },
  });
}

export const SITE_COLORS: ColorConfig[] = [
  { name: "--text", cssVar: "--text", fallback: "#cdd6f4", light: "#4c4f69" },
  { name: "--subtext", cssVar: "--subtext", fallback: "#a6adc8", light: "#6c6f85" },
  { name: "--surface", cssVar: "--surface", fallback: "#313244", light: "#ccd0da" },
  { name: "--crust", cssVar: "--crust", fallback: "#11111b", light: "#dce0e8" },
  { name: "--mantle", cssVar: "--mantle", fallback: "#181825", light: "#e6e9ef" },
  { name: "--red", cssVar: "--red", fallback: "#f38ba8", light: "#d20f39" },
  { name: "--peach", cssVar: "--peach", fallback: "#fab387", light: "#fe640b" },
  { name: "--yellow", cssVar: "--yellow", fallback: "#f9e2af", light: "#df8e1d" },
  { name: "--green", cssVar: "--green", fallback: "#a6e3a1", light: "#40a02b" },
  { name: "--blue", cssVar: "--blue", fallback: "#89b4fa", light: "#1e66f5" },
  { name: "--sky", cssVar: "--sky", fallback: "#89dceb", light: "#04a5e5" },
];

export function generateRegistryModule(
  blocks?: MotionCanvasBlock[],
): string {
  const resolvedBlocks = blocks ?? getRegisteredBlocks();

  if (resolvedBlocks.length === 0) {
    return `
const animations = new Map();

export async function getAnimation(hash) { return null; }
export async function getFiddleSource(hash) { return null; }
export function hasAnimation(hash) { return animations.has(hash); }
export function getAllHashes() { return Array.from(animations.keys()); }
`;
  }

  const entries = resolvedBlocks
    .map(
      (block) => `  ["${blockKey(block)}", {
    load: () => import("virtual:motion-canvas-scene/${blockKey(block)}"),
    ${
      block.kind === "fiddle"
        ? `loadSource: () => import("${VIRTUAL_FIDDLE_SOURCE_PREFIX}${blockKey(block)}"),`
        : ""
    }
    title: ${JSON.stringify(block.title || "")},
    caption: ${JSON.stringify(block.caption || "")},
    autoplay: ${block.autoplay ?? false},
    width: ${block.width ?? 0},
    height: ${block.height ?? 0},
    hasSlides: ${block.hasSlides ?? false},
    kind: ${JSON.stringify(block.kind ?? "motion-canvas")},
  }]`,
    )
    .join(",\n");

  return `
const animations = new Map([
${entries}
]);

export async function getAnimation(hash) {
  const entry = animations.get(hash);
  if (!entry) return null;

  const module = await entry.load();
  return {
    scene: module.default,
    title: entry.title,
    caption: entry.caption,
    autoplay: entry.autoplay,
    width: entry.width,
    height: entry.height,
    hasSlides: entry.hasSlides,
    kind: entry.kind,
  };
}

// Fiddle-kind entries only: the original fence source, imported lazily so it
// never reaches an eagerly-loaded chunk. Null for motion-canvas entries and
// unknown hashes alike — callers gate on \`kind\` first.
export async function getFiddleSource(hash) {
  const entry = animations.get(hash);
  if (!entry || entry.kind !== "fiddle") return null;
  const module = await entry.loadSource();
  return module.default;
}

export function hasAnimation(hash) {
  return animations.has(hash);
}

export function getAllHashes() {
  return Array.from(animations.keys());
}
`;
}

export function generateColorsModule(colors: ColorConfig[]): string {
  const defaultColorsObj = colors
    .map((c) => `  "${c.name}": "${c.fallback}"`)
    .join(",\n");

  const cssVarMapping = colors
    .map(
      (c) =>
        `  { name: "${c.name}", cssVar: "${c.cssVar}", fallback: "${c.fallback}" }`,
    )
    .join(",\n");

  return `
import { Color, createSignal, useScene } from "@canvas-commons/core";

export const defaultColors = {
${defaultColorsObj}
};

export const colorConfig = [
${cssVarMapping}
];

export function getStaticColors() {
  return { ...defaultColors };
}

${wrapWithMissingKeyGuard.toString()}

export function getColors() {
  try {
    const scene = useScene();
    const variables = scene.variables;
    if (variables) {
      const colors = {};
      colorConfig.forEach(({ name, fallback }) => {
        try {
          const value = variables.get(name, fallback);
          colors[name] = createSignal(() => new Color(value()));
        } catch {
          colors[name] = createSignal(() => new Color(fallback));
        }
      });
      return wrapWithMissingKeyGuard(colors);
    }
  } catch {}

  return wrapWithMissingKeyGuard(
    Object.fromEntries(
      Object.entries(defaultColors).map(([key, value]) => [
        key,
        createSignal(() => new Color(value)),
      ])
    )
  );
}
`;
}

export function generateColorConfigModule(colors: ColorConfig[]): string {
  const defaultColorsObj = colors
    .map((c) => `  "${c.name}": "${c.fallback}"`)
    .join(",\n");

  const cssVarMapping = colors
    .map(
      (c) =>
        `  { name: "${c.name}", cssVar: "${c.cssVar}", fallback: "${c.fallback}" }`,
    )
    .join(",\n");

  return `
export const defaultColors = {
${defaultColorsObj}
};

export const colorConfig = [
${cssVarMapping}
];
`;
}

export function generateSceneModule(block: MotionCanvasBlock): string {
  const code = block.code.replace(
    /from\s+["'](?:@\/motion-canvas\/colors|(?:\.\.?\/)*colors)["']/g,
    'from "virtual:motion-canvas-colors"',
  );

  return `${code}\n`;
}

export function validateCompiledOutput(
  code: string,
  block: MotionCanvasBlock,
): void {
  const selfRefPattern = /const\s+(\w+)\s*=\s*yield\s+\1\s*\(/g;
  const match = selfRefPattern.exec(code);
  if (match) {
    throw new Error(
      `[vite-motion-canvas] Self-referential variable "${match[1]}" in scene ${block.hash} ` +
        `(${block.sourceFile ?? "unknown"}). A local variable shadows an imported function — rename it.`,
    );
  }
}

export async function compileScene(
  block: MotionCanvasBlock,
  configRoot: string,
  registry: MotionCanvasRegistry = defaultRegistry,
): Promise<{ code: string; map: string }> {
  const cached = registry.getCachedScene(block.hash);
  if (cached) return cached;

  const sceneCode = generateSceneModule(block);
  const fakePath = `${configRoot}/src/motion-canvas/scene-${block.hash}.tsx`;
  const result = await transformWithEsbuild(sceneCode, fakePath, {
    loader: "tsx",
    jsx: "automatic",
    jsxImportSource: "@canvas-commons/2d",
    tsconfigRaw: {
      compilerOptions: {
        jsx: "react-jsx",
        jsxImportSource: "@canvas-commons/2d",
        // Fiddle scenes (and any future motion-canvas one) can declare
        // canvas-commons components with legacy `@signal`/`@initial`
        // decorators on `declare` fields — esbuild only emits its
        // decorator helpers with this on, matching the compiler.ts
        // Babel path's `proposal-decorators` (version: "legacy") output.
        experimentalDecorators: true,
      },
    },
  });

  validateCompiledOutput(result.code, block);

  const compiled = { code: result.code, map: result.map };
  registry.cacheScene(block.hash, compiled);
  return compiled;
}


export interface ViteMotionCanvasOptions {
  verbose?: boolean;
  registry?: MotionCanvasRegistry;
  /**
   * Blocks to register before the client bundle asks for the registry module.
   *
   * MDX reaches remark through Vite, so an `.mdx` fence registers itself in
   * time. Plain markdown is rendered by Astro after the bundle is written, so
   * a `.md` fence would otherwise never become a scene chunk and its player
   * could only ever show its poster. The site hands the poster renderer's own
   * scan to this, so both stages see one set of blocks; the later remark pass
   * replaces each file's entry with an identical one.
   */
  seedBlocks?: () => Promise<MotionCanvasBlock[]>;
}

export function viteMotionCanvasPlugin(
  options: ViteMotionCanvasOptions = {},
): Plugin {
  let config: ResolvedConfig;
  const verbose = options.verbose ?? false;
  const registry = options.registry ?? defaultRegistry;

  return {
    name: "vite-motion-canvas",

    configResolved(resolvedConfig) {
      config = resolvedConfig;
    },

    configureServer(server) {
      registry.setDevServer(server);
    },

    resolveId(id) {
      if (id === VIRTUAL_REGISTRY_ID) {
        return RESOLVED_REGISTRY_ID;
      }

      if (id === VIRTUAL_COLORS_ID) {
        return RESOLVED_COLORS_ID;
      }

      if (id === VIRTUAL_COLOR_CONFIG_ID) {
        return RESOLVED_COLOR_CONFIG_ID;
      }

      if (id.startsWith("virtual:motion-canvas-scene/")) {
        const hash = id.replace("virtual:motion-canvas-scene/", "");
        return `\0virtual:motion-canvas-scene/${hash}.tsx`;
      }

      if (id.startsWith(VIRTUAL_FIDDLE_SOURCE_PREFIX)) {
        const hash = id.slice(VIRTUAL_FIDDLE_SOURCE_PREFIX.length);
        return `${RESOLVED_FIDDLE_SOURCE_PREFIX}${hash}`;
      }

      return null;
    },

    async load(id) {
      if (id === RESOLVED_REGISTRY_ID) {
        return generateRegistryModule(registry.getBlocks());
      }

      if (id === RESOLVED_COLORS_ID) {
        return generateColorsModule(SITE_COLORS);
      }

      if (id === RESOLVED_COLOR_CONFIG_ID) {
        return generateColorConfigModule(SITE_COLORS);
      }

      if (
        id.startsWith("\0virtual:motion-canvas-scene/") &&
        id.endsWith(".tsx")
      ) {
        const hash = id
          .replace("\0virtual:motion-canvas-scene/", "")
          .replace(".tsx", "");
        const block = registry.getBlock(hash);

        if (block) {
          return await compileScene(block, config.root, registry);
        }

        console.warn(`[vite-motion-canvas] Scene not found: ${hash}`);
        return `export default null;\n`;
      }

      if (id.startsWith(RESOLVED_FIDDLE_SOURCE_PREFIX)) {
        const hash = id.slice(RESOLVED_FIDDLE_SOURCE_PREFIX.length);
        const block = registry.getBlock(hash);
        return `export default ${JSON.stringify(block?.code ?? "")};\n`;
      }

      return null;
    },

    async buildStart() {
      for (const block of (await options.seedBlocks?.()) ?? []) {
        if (!registry.getBlock(blockKey(block))) registry.registerBlocks([block]);
      }
      const blocks = registry.getBlocks();
      if (blocks.length > 0) {
        if (verbose) {
          console.log(
            `[vite-motion-canvas] ${blocks.length} animation(s) registered`,
          );
        }
        for (const block of blocks) {
          await compileScene(block, config.root, registry);
        }
      }
    },

    handleHotUpdate({ file, server }) {
      if (file.endsWith(".mdx")) {
        registry.clearCompiledScenes();

        const registryModule =
          server.moduleGraph.getModuleById(RESOLVED_REGISTRY_ID);
        if (registryModule) {
          server.moduleGraph.invalidateModule(registryModule);
        }
      }
    },
  };
}
