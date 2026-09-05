import type { Code } from "mdast";
import { resolveLanguage } from "@henrichsen.dev/code-shell";
import type { McIcons } from "./mc-controls";
import { createStaticPlayerControls } from "./player-chrome";
import { blockKey } from "./registry";
import type { MdxJsxAttribute, MdxJsxFlowElement } from "./mdx-jsx";
import type { MotionCanvasBlock, PosterManifestEntry } from "./types";
// The animation pane's own floor in the resizable split, and the default
// the static grid (and a resizer double-click reset) uses. There is no
// fixed ceiling: the pane takes whatever the split's measured width leaves
// once the code column keeps its own floor.
const FIDDLE_ANIM_MIN_WIDTH = 180;
const FIDDLE_ANIM_DEFAULT_WIDTH = 296;

// The console's floor and default. It only resizes in workspace fullscreen,
// where the frame owns the viewport height and the split gives up whatever
// the console takes; the flow layout keeps its fixed strip.
const FIDDLE_CONSOLE_MIN_HEIGHT = 80;
const FIDDLE_CONSOLE_DEFAULT_HEIGHT = 180;

interface FiddleResizer {
  className: string;
  orientation: "vertical" | "horizontal";
  label: string;
  // The custom property this resizer writes, the ancestor it writes it on,
  // and the descendant whose current size seeds a drag.
  property: string;
  owner: string;
  measure: string;
  // The element whose measured size both sides share, and the custom
  // property on it holding what the other side keeps. Ceiling = that
  // measured size, less the reserve and the resizer's own track.
  space: string;
  reserve: string;
  min: number;
  fallback: number;
}

// A window-splitter (ARIA separator pattern: a focusable role="separator",
// not a button). Every bound and selector the drag/keyboard handlers need
// rides on the node itself, so BaseLayout.astro's page-chrome delegate
// stays axis-agnostic and holds no copy of these numbers. The node only has
// to exist and be reachable pre-activation, same as the fullscreen and copy
// chips.
//
// The static aria-value* triple describes the un-scripted widget, which
// cannot move at all: min, max and now are all the rendered default. The
// delegate measures the real range and rewrites min/max on page load, on
// viewport resize and on fullscreen change.
function createFiddleResizer(spec: FiddleResizer): MdxJsxFlowElement {
  return {
    type: "mdxJsxFlowElement",
    name: "div",
    attributes: [
      {
        type: "mdxJsxAttribute",
        name: "class",
        value: `fiddle-resizer ${spec.className}`,
      },
      { type: "mdxJsxAttribute", name: "role", value: "separator" },
      { type: "mdxJsxAttribute", name: "aria-orientation", value: spec.orientation },
      { type: "mdxJsxAttribute", name: "aria-label", value: spec.label },
      { type: "mdxJsxAttribute", name: "aria-valuemin", value: String(spec.fallback) },
      { type: "mdxJsxAttribute", name: "aria-valuemax", value: String(spec.fallback) },
      { type: "mdxJsxAttribute", name: "aria-valuenow", value: String(spec.fallback) },
      { type: "mdxJsxAttribute", name: "data-resize-var", value: spec.property },
      { type: "mdxJsxAttribute", name: "data-resize-owner", value: spec.owner },
      { type: "mdxJsxAttribute", name: "data-resize-measure", value: spec.measure },
      { type: "mdxJsxAttribute", name: "data-resize-space", value: spec.space },
      { type: "mdxJsxAttribute", name: "data-resize-reserve", value: spec.reserve },
      { type: "mdxJsxAttribute", name: "data-resize-min", value: String(spec.min) },
      { type: "mdxJsxAttribute", name: "data-resize-default", value: String(spec.fallback) },
      { type: "mdxJsxAttribute", name: "tabindex", value: "0" },
    ],
    children: [],
  };
}

function createFiddlePaneDivider(): MdxJsxFlowElement {
  return createFiddleResizer({
    className: "fiddle-divider",
    orientation: "vertical",
    label: "Resize code and preview panes",
    property: "--fiddle-anim-width",
    owner: ".fiddle-split",
    measure: ".fiddle-pane-animation",
    space: ".fiddle-split",
    reserve: "--fiddle-code-min",
    min: FIDDLE_ANIM_MIN_WIDTH,
    fallback: FIDDLE_ANIM_DEFAULT_WIDTH,
  });
}

function createFiddleConsoleDivider(): MdxJsxFlowElement {
  return createFiddleResizer({
    className: "fiddle-console-divider",
    orientation: "horizontal",
    label: "Resize console",
    property: "--fiddle-console-height",
    owner: ".fiddle-drawer",
    measure: ".fiddle-drawer__body",
    space: ".fiddle-frame",
    reserve: "--fiddle-console-reserve",
    min: FIDDLE_CONSOLE_MIN_HEIGHT,
    fallback: FIDDLE_CONSOLE_DEFAULT_HEIGHT,
  });
}

// A pane-visibility toggle chip. Pressed means the pane is on screen, so
// both chips ship pressed. `data-collapse-target` names the pane;
// BaseLayout's delegate reads it to flip `.fiddle-split`'s `data-collapsed`
// (only one pane can be collapsed at a time).
function createFiddleCollapseChip(
  target: "code" | "animation",
  label: string,
): MdxJsxFlowElement {
  return {
    type: "mdxJsxFlowElement",
    name: "button",
    attributes: [
      { type: "mdxJsxAttribute", name: "class", value: "fiddle-collapse" },
      { type: "mdxJsxAttribute", name: "type", value: "button" },
      { type: "mdxJsxAttribute", name: "data-collapse-target", value: target },
      { type: "mdxJsxAttribute", name: "aria-pressed", value: "true" },
      { type: "mdxJsxAttribute", name: "aria-label", value: `Show ${label} pane` },
    ],
    children: [{ type: "text", value: label }],
  };
}

// The fiddle frame's shared header: window-dot chrome tag, filename,
// language badge, and copy/run/reset. Built once here rather than per-pane
// since it spans both the code and animation panes, reusing code-shell's
// own bar classes instead of forking a parallel set.
function createFiddleFrameHeader(block: MotionCanvasBlock): MdxJsxFlowElement {
  const language = resolveLanguage("typescript");
  const filename = block.title ?? "fiddle.tsx";

  return {
    type: "mdxJsxFlowElement",
    name: "header",
    attributes: [
      { type: "mdxJsxAttribute", name: "class", value: "code-shell__bar fiddle-frame__bar" },
    ],
    children: [
      {
        type: "mdxJsxFlowElement",
        name: "span",
        attributes: [{ type: "mdxJsxAttribute", name: "class", value: "code-shell__tag" }],
        children: [{ type: "text", value: language.name }],
      },
      {
        type: "mdxJsxFlowElement",
        name: "span",
        attributes: [{ type: "mdxJsxAttribute", name: "class", value: "code-shell__title" }],
        children: [{ type: "text", value: filename }],
      },
      {
        type: "mdxJsxFlowElement",
        name: "span",
        attributes: [
          { type: "mdxJsxAttribute", name: "class", value: "code-shell__rule" },
          { type: "mdxJsxAttribute", name: "aria-hidden", value: "true" },
        ],
        children: [],
      },
      {
        type: "mdxJsxFlowElement",
        name: "button",
        attributes: [
          { type: "mdxJsxAttribute", name: "class", value: "fiddle-copy" },
          { type: "mdxJsxAttribute", name: "type", value: "button" },
        ],
        children: [{ type: "text", value: "Copy" }],
      },
      {
        type: "mdxJsxFlowElement",
        name: "button",
        attributes: [
          { type: "mdxJsxAttribute", name: "class", value: "fiddle-run" },
          { type: "mdxJsxAttribute", name: "type", value: "button" },
          // Enabled from the start: Run is one of the broad activation
          // surfaces (BaseLayout delegates its pre-activation click into
          // activate-then-compile), not just a post-activation control.
        ],
        children: [{ type: "text", value: "Run" }],
      },
      {
        type: "mdxJsxFlowElement",
        name: "button",
        attributes: [
          { type: "mdxJsxAttribute", name: "class", value: "fiddle-reset" },
          { type: "mdxJsxAttribute", name: "type", value: "button" },
          { type: "mdxJsxAttribute", name: "disabled", value: null },
        ],
        children: [{ type: "text", value: "Reset" }],
      },
      createFiddleCollapseChip("code", "Code"),
      createFiddleCollapseChip("animation", "Preview"),
      createFiddleFullscreenChip(),
    ],
  };
}

// The animation pane's centered, letterboxed box: the poster occupies it
// before activation, a canvas-hosting iframe after. No overlay button of its
// own — the box itself (and the code pane, and the real play/run buttons)
// are the broad activation surface BaseLayout delegates clicks from.
function createFiddleCanvasBox(
  block: MotionCanvasBlock,
  poster: PosterManifestEntry | null,
): MdxJsxFlowElement {
  const mediaChildren: MdxJsxFlowElement["children"] = [];

  if (poster) {
    mediaChildren.push({
      type: "mdxJsxFlowElement",
      name: "img",
      attributes: [
        { type: "mdxJsxAttribute", name: "class", value: "mc-poster fiddle-poster" },
        { type: "mdxJsxAttribute", name: "src", value: poster.src },
        {
          type: "mdxJsxAttribute",
          name: "alt",
          value: block.title ?? block.caption ?? "",
        },
        { type: "mdxJsxAttribute", name: "width", value: String(poster.width) },
        { type: "mdxJsxAttribute", name: "height", value: String(poster.height) },
        { type: "mdxJsxAttribute", name: "loading", value: "lazy" },
        { type: "mdxJsxAttribute", name: "decoding", value: "async" },
      ],
      children: [],
    });
  }

  return {
    type: "mdxJsxFlowElement",
    name: "div",
    attributes: [{ type: "mdxJsxAttribute", name: "class", value: "fiddle-canvas-box" }],
    children: [
      {
        type: "mdxJsxFlowElement",
        name: "div",
        attributes: [{ type: "mdxJsxAttribute", name: "class", value: "fiddle-canvas-media" }],
        children: mediaChildren,
      },
    ],
  };
}

// The fiddle fullscreens the whole frame and reuses `.mc-frame__fullscreen`
// (one delegate and one set of CSS serve the standalone player and the
// fiddle alike). A reader who wants the preview alone collapses the code
// pane with its own chip.
function createFiddleFullscreenChip(): MdxJsxFlowElement {
  return {
    type: "mdxJsxFlowElement",
    name: "button",
    attributes: [
      { type: "mdxJsxAttribute", name: "class", value: "mc-frame__fullscreen" },
      { type: "mdxJsxAttribute", name: "type", value: "button" },
      { type: "mdxJsxAttribute", name: "aria-pressed", value: "false" },
      { type: "mdxJsxAttribute", name: "data-fullscreen-target", value: ".fiddle-frame" },
    ],
    children: [{ type: "text", value: "Fullscreen" }],
  };
}

// The output drawer's header strip ships collapsed and empty in the static
// markup — activation only ever appends lines and flips data-open, it
// never builds this chrome, so the strip can't shift when JS takes over.
function createFiddleDrawer(block: MotionCanvasBlock, foldIcon: string): MdxJsxFlowElement {
  const bodyId = `fiddle-drawer-${blockKey(block)}`;
  return {
    type: "mdxJsxFlowElement",
    name: "div",
    attributes: [
      { type: "mdxJsxAttribute", name: "class", value: "fiddle-drawer" },
      { type: "mdxJsxAttribute", name: "data-open", value: "false" },
    ],
    children: [
      createFiddleConsoleDivider(),
      {
        type: "mdxJsxFlowElement",
        name: "div",
        attributes: [{ type: "mdxJsxAttribute", name: "class", value: "fiddle-drawer__header" }],
        children: [
          {
            type: "mdxJsxFlowElement",
            name: "span",
            attributes: [
              { type: "mdxJsxAttribute", name: "class", value: "fiddle-drawer__dot" },
              { type: "mdxJsxAttribute", name: "aria-hidden", value: "true" },
            ],
            children: [],
          },
          {
            type: "mdxJsxFlowElement",
            name: "span",
            attributes: [{ type: "mdxJsxAttribute", name: "class", value: "fiddle-drawer__label" }],
            children: [{ type: "text", value: "OUTPUT · 0 LINES" }],
          },
          {
            type: "mdxJsxFlowElement",
            name: "button",
            attributes: [
              { type: "mdxJsxAttribute", name: "class", value: "fiddle-drawer__toggle" },
              { type: "mdxJsxAttribute", name: "type", value: "button" },
              { type: "mdxJsxAttribute", name: "aria-expanded", value: "false" },
              { type: "mdxJsxAttribute", name: "aria-controls", value: bodyId },
            ],
            children: [
              foldIcon.startsWith("<")
                ? { type: "html", value: foldIcon }
                : { type: "text", value: foldIcon },
              {
                type: "mdxJsxFlowElement",
                name: "span",
                attributes: [
                  {
                    type: "mdxJsxAttribute",
                    name: "class",
                    value: "fiddle-drawer__toggle-label",
                  },
                ],
                children: [{ type: "text", value: "Expand" }],
              },
            ],
          },
        ],
      },
      {
        type: "mdxJsxFlowElement",
        name: "div",
        attributes: [
          { type: "mdxJsxAttribute", name: "class", value: "fiddle-drawer__wrap" },
          // Collapsed by default: `inert` pulls the (currently empty, but
          // not always) body out of the tab order and the a11y tree — a
          // 0fr grid row alone still leaves its content focusable/announced.
          // CodeFold.astro's toggle keeps this in sync with data-open.
          { type: "mdxJsxAttribute", name: "inert", value: null },
        ],
        children: [
          {
            type: "mdxJsxFlowElement",
            name: "div",
            attributes: [
              // Carries the 0fr collapse so the body inside it can hold
              // constant padding — a grid row can't shrink below its item's
              // padding box.
              { type: "mdxJsxAttribute", name: "class", value: "fiddle-drawer__clip" },
            ],
            children: [
              {
                type: "mdxJsxFlowElement",
                name: "div",
                attributes: [
                  { type: "mdxJsxAttribute", name: "class", value: "fiddle-drawer__body" },
                  { type: "mdxJsxAttribute", name: "id", value: bodyId },
                  { type: "mdxJsxAttribute", name: "role", value: "log" },
                ],
                children: [],
              },
            ],
          },
        ],
      },
    ],
  };
}

// Renders the fiddle figure's final frame up front: one header spanning
// both panes, a code pane holding the fence source, and an animation pane
// holding the letterboxed poster box plus static player controls.
// Activation swaps pane *contents* in place; the frame, header, and drawer
// persist across activation untouched.
export function createFiddleNode(
  block: MotionCanvasBlock,
  codeNode: Code,
  poster?: PosterManifestEntry | null,
  icons?: McIcons,
  foldIcon?: string,
): MdxJsxFlowElement {
  const w = block.width || 1920;
  const h = block.height || 1080;
  const posterEntry = poster ?? null;
  // `--fiddle-ar` drives the `aspect-ratio` property (which needs "w / h"
  // syntax); `--fiddle-ar-decimal` is the same ratio as a bare number, for
  // the container-query letterbox math in global.css (`calc()` can multiply
  // a length by a number, not by an aspect-ratio pair).
  const arDecimal = (w / h).toFixed(6);

  const attributes: MdxJsxAttribute[] = [
    { type: "mdxJsxAttribute", name: "class", value: "fiddle-figure" },
    { type: "mdxJsxAttribute", name: "data-fiddle", value: "true" },
    { type: "mdxJsxAttribute", name: "data-scene-hash", value: blockKey(block) },
    // The harness renders at this size (fiddle-runtime forwards it via the
    // host's configure message) — without it every scene renders at the
    // 1920x1080 default and non-16:9 fences stretch to fit their box. Always
    // the resolved size, defaults included, so there is exactly one pair of
    // these attributes whether or not the fence declared dimensions.
    { type: "mdxJsxAttribute", name: "data-width", value: String(w) },
    { type: "mdxJsxAttribute", name: "data-height", value: String(h) },
    {
      type: "mdxJsxAttribute",
      name: "style",
      value: `--fiddle-ar: ${w} / ${h}; --fiddle-ar-decimal: ${arDecimal}`,
    },
  ];

  if (block.title) {
    attributes.push({ type: "mdxJsxAttribute", name: "data-title", value: block.title });
  }

  const frame: MdxJsxFlowElement = {
    type: "mdxJsxFlowElement",
    name: "div",
    attributes: [
      { type: "mdxJsxAttribute", name: "class", value: "fiddle-frame" },
      { type: "mdxJsxAttribute", name: "data-fiddle-frame", value: "true" },
      {
        type: "mdxJsxAttribute",
        name: "style",
        value: `--lang-color:${resolveLanguage("typescript").color}`,
      },
    ],
    children: [
      createFiddleFrameHeader(block),
      {
        type: "mdxJsxFlowElement",
        name: "div",
        attributes: [
          { type: "mdxJsxAttribute", name: "class", value: "fiddle-split" },
          { type: "mdxJsxAttribute", name: "data-collapsed", value: "none" },
        ],
        children: [
          {
            type: "mdxJsxFlowElement",
            name: "div",
            attributes: [
              { type: "mdxJsxAttribute", name: "class", value: "fiddle-pane fiddle-pane-code" },
            ],
            children: [codeNode],
          },
          createFiddlePaneDivider(),
          {
            type: "mdxJsxFlowElement",
            name: "div",
            attributes: [
              {
                type: "mdxJsxAttribute",
                name: "class",
                value: "fiddle-pane fiddle-pane-animation",
              },
            ],
            children: [
              createFiddleCanvasBox(block, posterEntry),
              createStaticPlayerControls(posterEntry, icons),
            ],
          },
        ],
      },
      createFiddleDrawer(block, foldIcon ?? "▸"),
    ],
  };

  const children: MdxJsxFlowElement["children"] = [frame];

  if (block.caption) {
    children.push({
      type: "mdxJsxFlowElement",
      name: "figcaption",
      attributes: [{ type: "mdxJsxAttribute", name: "class", value: "fiddle-caption" }],
      children: [{ type: "text", value: block.caption }],
    });
  }

  return { type: "mdxJsxFlowElement", name: "figure", attributes, children };
}
