// @ts-check
import { fileURLToPath } from "node:url";
import { defineConfig } from "astro/config";
import { sentryVitePlugin } from "@sentry/vite-plugin";
import mdx from "@astrojs/mdx";
import sitemap from "@astrojs/sitemap";
import rehypeSlug from "rehype-slug";
import rehypeAutolinkHeadings from "rehype-autolink-headings";
import { visit } from "unist-util-visit";
import remarkDirective from "remark-directive";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import pagefind from "astro-pagefind";
import { remarkMotionCanvas } from "@henrichsen.dev/plugins/remark";
import { viteMotionCanvasPlugin } from "@henrichsen.dev/plugins/vite";
import { scanRegistryBlocks } from "@henrichsen.dev/plugins/content-scan";
import { CONTENT_COLLECTIONS, SITE_COLORS } from "./src/build-preset";
import { rehypeTypeset } from "@henrichsen.dev/plugins/rehype";
import { rehypeNumberedBlocks } from "@henrichsen.dev/plugins/rehype-numbered-blocks";
import {
  remarkMarginFootnotes,
  remarkAdmonition,
  remarkQuoteAttribution,
  remarkFigure,
  remarkTableWrap,
  remarkDerivation,
  remarkSurface,
  remarkSurfaceAgain,
  MATH_ERROR_COLOR,
} from "@henrichsen.dev/plugins/remark-prose";
import { remarkWikilink, remarkTransclude } from "@henrichsen.dev/plugins/remark-garden";
import { remarkMermaid } from "@henrichsen.dev/plugins/remark-mermaid";
import { remarkMathFlag } from "./src/util/RemarkMathFlag.ts";
import {
  contentFrontmatter,
  draftRoutes,
  sectionResolver,
  wikilinkResolver,
} from "./src/util/contentIndex.ts";
import { gatesDrafts, listsDrafts } from "./src/util/draftMode.ts";
import { CACHE_DIR, CONTENT_DIR, OUT_DIR } from "./src/util/contentRoot.ts";
import { assertNoReservedRoutes } from "./src/draft/reservedRoutes.ts";
import { buildVocabulary } from "./src/search/vocabulary.ts";
import { SENTRY_RELEASE } from "./src/sentry/release.ts";
import { caretRight, chevronLeft, chevronRight } from "./src/icons/index.ts";
import { iconMarkup } from "./src/icons/markup.ts";
import { MC_ICONS } from "./src/icons/controls.ts";
import { formatDotDate } from "./src/util/formatDate.ts";
import {
  remarkStepwise,
  remarkResult,
  remarkTerminal,
  remarkTour,
  remarkCodeShell,
} from "@henrichsen.dev/code-shell";

// The heading row renders as flex ([#-anchor | text | fading rule]), and a
// flex container turns every text run and inline element (like `code`) into
// its own flex item — inter-word spaces collapse and the gap gets injected
// between them instead. Wrapping everything after the anchor in one span
// keeps the heading's content in normal inline flow.
/** @returns {(tree: import('hast').Root) => void} */
function rehypeHeadingTextSpan() {
  return (tree) => {
    visit(tree, "element", (/** @type {import('hast').Element} */ node) => {
      if (!/^h[1-6]$/.test(node.tagName)) return;
      const [first, ...rest] = node.children;
      if (!first || first.type !== "element" || rest.length === 0) return;
      const className = first.properties?.className;
      const classes = Array.isArray(className) ? className : [className];
      if (!classes.includes("heading-anchor")) return;
      node.children = [
        first,
        {
          type: "element",
          tagName: "span",
          properties: { className: ["heading-text"] },
          children: rest,
        },
      ];
    });
  };
}

const SEARCH_VOCABULARY_ID = "virtual:search-vocabulary";
const SEARCH_VOCABULARY_MODULE = `\0${SEARCH_VOCABULARY_ID}`;

// The overlay's filter hints and index stamp are content-derived, so they are
// baked into the overlay's own lazy chunk here instead of being shipped in the
// page or fetched at runtime.
/** @returns {import('vite').Plugin} */
function searchVocabularyPlugin() {
  let includeDrafts = listsDrafts();
  return {
    name: "search-vocabulary",
    configResolved(config) {
      includeDrafts ||= config.command === "serve";
    },
    resolveId(id) {
      return id === SEARCH_VOCABULARY_ID ? SEARCH_VOCABULARY_MODULE : undefined;
    },
    load(id) {
      if (id !== SEARCH_VOCABULARY_MODULE) return undefined;
      const vocabulary = buildVocabulary(contentFrontmatter(), includeDrafts);
      return `export default ${JSON.stringify(vocabulary)};`;
    },
  };
}

// Source maps exist for the upload and never for the reader: `hidden` leaves
// no sourceMappingURL comment behind, and `filesToDeleteAfterUpload` removes
// the maps themselves once the plugin is done with them (it runs that step
// whether or not the upload happened). Without a token the plugin is absent
// entirely, so a local or CI build emits no maps and no Sentry bytes.
const sentryAuthToken = process.env.SENTRY_AUTH_TOKEN;

// This site's referenceable-block vocabulary: every class an emitter in the
// pipeline puts on a figure's outermost element, with the mono label and
// anchor prefix its chip carries. First match wins, so order matters.
const FIGURE_KINDS = [
  { match: "prose-figure", label: "FIG", prefix: "fig", placement: "caption" },
  { match: "table-wrap", label: "TABLE", prefix: "table", placement: "wrap" },
  {
    match: "prose-diagram",
    label: "DIA",
    prefix: "dia",
    placement: "figure",
    caption: "prose-diagram__caption",
  },
  // Ahead of `mc-figure`: a scene with no duration is a picture, and it
  // takes a picture's ordinal rather than an animation's.
  {
    match: "mc-static-figure",
    label: "FIG",
    prefix: "fig",
    placement: "figure",
    caption: "mc-caption",
  },
  { match: "mc-figure", label: "ANIM", prefix: "anim", placement: "figure", caption: "mc-caption" },
  {
    match: "fiddle-figure",
    label: "FIDDLE",
    prefix: "fiddle",
    placement: "figure",
    caption: "fiddle-caption",
  },
  // Ahead of `code-shell`: a result frame's code pane and its output pane
  // are one referenceable unit, and a caption line between them would split
  // a joined plate in half.
  { match: "code-tour", label: "CODE", prefix: "code", placement: "wrap" },
  { match: "code-result", label: "CODE", prefix: "code", placement: "wrap" },
  { match: "code-shell", label: "CODE", prefix: "code", placement: "wrap" },
  { match: "terminal", label: "TERM", prefix: "term", placement: "wrap" },
  { match: "stepwise", label: "STEP", prefix: "step", placement: "wrap" },
  {
    match: "transclude",
    label: "REF",
    prefix: "ref",
    placement: "figure",
    caption: "transclude__caption",
  },
  { match: "katex-display", label: "EQ", prefix: "eq", placement: "wrap" },
  { match: "katex-error", label: "EQ", prefix: "eq", placement: "wrap", blockOnly: true },
];

// A build must fail on a poster or diagram the render stage did not produce;
// dev renders the placeholder instead. `bun run build` sets the flag.
const ARTIFACTS_REQUIRED =
  process.env.NODE_ENV === "production" ||
  process.env.MC_POSTERS_REQUIRED === "1" ||
  process.env.MC_DIAGRAMS_REQUIRED === "1";

/** @returns {import('vite').PluginOption[]} */
function sourceMapUploadPlugins() {
  if (!sentryAuthToken) return [];
  return [
    ...sentryVitePlugin({
      org: "hunter-henrichsen",
      project: "henrichsen-dev",
      authToken: sentryAuthToken,
      telemetry: false,
      release: { name: SENTRY_RELEASE, setCommits: false },
      sourcemaps: {
        assets: [`./${OUT_DIR}/**/*.js`, `./${OUT_DIR}/**/*.js.map`],
        filesToDeleteAfterUpload: [`./${OUT_DIR}/**/*.map`],
      },
      // A network step must never fail a build.
      errorHandler: (error) => {
        console.warn("[sentry] Source map upload skipped:", error.message);
      },
    }),
  ];
}

/** Routes a DRAFT_SERVE build renders but keeps out of every public surface. */
const gatedRoutes = new Set(gatesDrafts() ? draftRoutes() : []);

// The Worker's gate list. Every build mode emits it — a missing manifest is
// the Worker's signal that the build is the wrong one, and it fails closed.
/** @returns {import('astro').AstroIntegration} */
function draftManifestIntegration() {
  return {
    name: "draft-manifest",
    hooks: {
      "astro:config:setup": ({ injectRoute }) => {
        injectRoute({
          pattern: "/draft-manifest.json",
          entrypoint: "./src/draft/manifestRoute.ts",
        });
      },
      "astro:build:done": ({ pages }) => {
        assertNoReservedRoutes(pages.map((page) => `/${page.pathname}`));
      },
    },
  };
}

// https://astro.build/config
export default defineConfig({
  site: "https://henrichsen.dev",
  // A fixture build lands in its own directory, so `dist` — the only thing
  // deploys publish — never holds fixture content.
  outDir: `./${OUT_DIR}`,
  cacheDir: CACHE_DIR,
  build: {
    format: "file",
  },
  // The sandboxed fiddle iframe (opaque origin, no allow-same-origin) fetches
  // its vendor modules and frame.html from this origin — dev/preview need the
  // same Access-Control-Allow-Origin production already needs for that fetch to
  // resolve. Astro's own top-level `server.headers` (not `vite.server`/
  // `vite.preview`) is the one config both the dev server and the static
  // `astro preview` server actually read (the latter calls Vite's `preview()`
  // with `configFile: false`, so vite.* config in this file never reaches it).
  server: {
    headers: { "Access-Control-Allow-Origin": "*" },
    allowedHosts: ["oni"],
  },
  vite: {
    plugins: [
      viteMotionCanvasPlugin({
        colors: SITE_COLORS,
        // This corpus only: the registry becomes a client chunk, so seeding
        // the other root would ship scenes no page can reach.
        seedBlocks: () =>
          scanRegistryBlocks(
            fileURLToPath(new URL(`./${CONTENT_DIR}`, import.meta.url)),
            CONTENT_COLLECTIONS,
          ),
      }),
      searchVocabularyPlugin(),
      ...sourceMapUploadPlugins(),
    ],
    resolve: {
      // The fiddle's ts-worker needs the runtime typescript@5.9.3 hoisted at
      // the repo root; this package nests typescript@7 (tooling only, no
      // programmatic API). Without the alias, dev-mode dependency
      // optimization resolves the bare "typescript" import from here and
      // bundles 7.x into the worker, which the type-pack version assertion
      // rejects at init.
      alias: {
        typescript: fileURLToPath(
          new URL("../../node_modules/typescript/lib/typescript.js", import.meta.url),
        ),
      },
    },
    optimizeDeps: {
      // Only ever reached via the fiddle's dynamic import() chain (worker
      // construction, the editor chunk) — Vite's dev-time dependency scanner
      // doesn't crawl those the way it does static imports, so without this
      // the first fiddle activation on a fresh dev server triggers a
      // mid-session "new dependencies optimized" full reload per package.
      // Listing them lets Vite pre-bundle at startup instead.
      include: [
        "@canvas-commons/2d",
        "@canvas-commons/2d/jsx-runtime",
        "@babel/standalone",
        "@codemirror/state",
        "@codemirror/view",
        "@codemirror/language",
        "@codemirror/lang-javascript",
        "@codemirror/lint",
        "@codemirror/autocomplete",
        "@codemirror/commands",
        "typescript",
        "@typescript/vfs",
      ],
    },
    build: {
      sourcemap: sentryAuthToken ? "hidden" : false,
      rollupOptions: {
        output: {
          // Isolates the engine into its own chunk so its content hash only
          // changes when @canvas-commons itself changes — a site-only deploy
          // must not bust the reader's already-cached engine chunk.
          manualChunks(id) {
            if (id.includes("node_modules/@canvas-commons")) {
              return "canvas-commons";
            }
          },
        },
      },
    },
  },
  markdown: {
    syntaxHighlight: false,
    // Astro's own remark-smartypants (default: true) runs ahead of every
    // user remarkPlugin, converting `--`/quotes at the remark stage before
    // remarkQuoteAttribution ever sees a raw `--` to split on. rehypeTypeset
    // already reimplements the same smart-quotes/dashes pass at the rehype
    // stage (see packages/plugins/src/rehype-typeset.ts), so smartypants was
    // pure duplication regardless — this just makes that explicit.
    smartypants: false,
    remarkPlugins: [
      remarkDirective,
      // Early: a surface-tagged region is ordinary prose to everything
      // downstream, marked only by the comment pair around it.
      remarkSurface,
      remarkStepwise,
      remarkResult,
      // Before remarkCodeShell: a tour owns the fence it wraps, and
      // code-shell would otherwise render it as an ordinary plate.
      [
        remarkTour,
        {
          icons: {
            fold: iconMarkup(caretRight),
            prev: iconMarkup(chevronLeft),
            next: iconMarkup(chevronRight),
          },
        },
      ],
      remarkTerminal,
      remarkMarginFootnotes,
      remarkAdmonition,
      // Transclusion first: the prose a plate pulls in is parsed here, and
      // everything downstream (wikilinks included) then treats it as
      // ordinary content of this page.
      [remarkTransclude, { resolveSection: sectionResolver, formatDate: formatDotDate }],
      // Again: transclusion parses pulled prose after the first pass, so a
      // surface directive inside an embedded section is marked here.
      remarkSurfaceAgain,
      [remarkWikilink, { resolve: wikilinkResolver }],
      [
        remarkMotionCanvas,
        { icons: MC_ICONS, foldIcon: iconMarkup(caretRight), postersRequired: ARTIFACTS_REQUIRED },
      ],
      [remarkMermaid, { required: ARTIFACTS_REQUIRED }],
      [
        remarkCodeShell,
        {
          icons: { fold: iconMarkup(caretRight) },
          // Owned by remarkMotionCanvas, which runs earlier.
          reservedLangs: ["motion-canvas", "fiddle"],
          reservedMeta: ["motion-canvas", "fiddle"],
        },
      ],
      remarkQuoteAttribution,
      remarkFigure,
      remarkTableWrap,
      remarkMath,
      remarkMathFlag,
      // Must run after remarkMath (needs the `$$...$$` align block already
      // parsed into a `math` node to consume) and after remarkMathFlag (so
      // a derivation-only page's hasMath flag is captured from that node
      // before this plugin restructures/removes it — see
      // packages/site/tests/remarkMathFlag.test.ts).
      remarkDerivation,
    ],
    rehypePlugins: [
      rehypeSlug,
      [
        rehypeAutolinkHeadings,
        {
          behavior: "prepend",
          // One "#" per heading level (Worldsmythe's leading-## treatment):
          // ## for h2, ### for h3, and so on.
          /** @param {import('hast').Element} heading */
          content: (heading) => ({
            type: "text",
            value: "#".repeat(Number(heading.tagName.slice(1)) || 1),
          }),
          properties: {
            className: "heading-anchor",
          },
        },
      ],
      rehypeHeadingTextSpan,
      // rehype-katex must run before rehypeTypeset: it emits raw MathML/HTML
      // (annotation text, delimiters) inside .katex that must survive
      // byte-identical, and rehypeTypeset's exclusion list already skips
      // that subtree.
      //
      // rehype-katex already falls back to KaTeX's non-fatal render rather
      // than failing the build on unparseable LaTeX; `errorColor` is what
      // makes the resulting inline `style="color:…"` theme-aware, and it's
      // the same constant remark-derivation's per-cell fallback uses, so a
      // bad formula reads identically whether it lands in prose or inside
      // a derivation frame. `.katex-error` in global.css finishes the
      // treatment.
      [rehypeKatex, { errorColor: MATH_ERROR_COLOR }],
      [
        rehypeTypeset,
        {
          // A transclusion plate's chrome bands are labels; its body is prose
          // and stays in the pass.
          excludeClasses: ["transclude__head", "transclude__foot"],
          // Embed chrome from this site's own remark plugins, which must come
          // through byte-identical. `derivation__` covers the frame's chrome
          // (an authored uppercase id is a label, not small-caps prose) and
          // its cells (raw LaTeX, where a fallback quotes source KaTeX could
          // not parse).
          excludeClassPrefixes: ["code-shell", "fiddle", "mc-", "terminal", "derivation__"],
        },
      ],
      // Last: the number chips are chrome, and minting them downstream of
      // every typographic transform keeps quote-curling and small-caps out
      // of them by construction rather than by exclusion list.
      [rehypeNumberedBlocks, { kinds: FIGURE_KINDS }],
    ],
  },
  integrations: [
    mdx(),
    draftManifestIntegration(),
    sitemap({
      filter: (page) => {
        const path = new URL(page).pathname;
        // A lecture's deck is a second view of the notes page it points at
        // as canonical, so only the notes page belongs in the sitemap.
        if (path.endsWith("/slides")) return false;
        if (gatedRoutes.has(path.replace(/\/+$/, ""))) return false;
        return (
          path === "/" ||
          path === "/about" ||
          path === "/search" ||
          /^\/(blog|guide|lecture|snippets|enchiridion|recipes)(\/|$)/.test(path)
        );
      },
    }),
    pagefind(),
  ],
});
