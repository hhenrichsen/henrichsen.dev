// @ts-check
import { defineConfig } from "astro/config";
import mdx from "@astrojs/mdx";
import sitemap from "@astrojs/sitemap";
import rehypeSlug from "rehype-slug";
import rehypeAutolinkHeadings from "rehype-autolink-headings";
import remarkDirective from "remark-directive";
import pagefind from "astro-pagefind";
import { remarkMotionCanvas } from "@henrichsen.dev/plugins/remark";
import { viteMotionCanvasPlugin } from "@henrichsen.dev/plugins/vite";
import {
  remarkStepwise,
  remarkResult,
  remarkTerminal,
  remarkCodeShell,
} from "@henrichsen.dev/code-shell";

// https://astro.build/config
export default defineConfig({
  site: "https://henrichsen.dev",
  build: {
    format: "file",
  },
  vite: {
    plugins: [viteMotionCanvasPlugin()],
    build: {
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
    remarkPlugins: [
      remarkDirective,
      remarkStepwise,
      remarkResult,
      remarkTerminal,
      remarkMotionCanvas,
      remarkCodeShell,
    ],
    rehypePlugins: [
      rehypeSlug,
      [
        rehypeAutolinkHeadings,
        {
          behavior: "append",
          content: {
            type: "text",
            value: "#",
          },
          properties: {
            className: "heading-anchor",
          },
        },
      ],
    ],
  },
  integrations: [
    mdx(),
    sitemap({
      filter: (page) => {
        const path = new URL(page).pathname;
        return (
          path === "/" ||
          path === "/search" ||
          /^\/(blog|guide|lecture|snippets)(\/|$)/.test(path)
        );
      },
    }),
    pagefind(),
  ],
});
