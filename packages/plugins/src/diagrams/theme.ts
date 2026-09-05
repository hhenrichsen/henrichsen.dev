// The diagram plate's vocabulary, and the post-processing that turns one
// mermaid render into a themed inline SVG.
//
// Mermaid bakes concrete colors into its output, so the render runs against a
// sentinel palette — one distinctive color per site token — and the sentinels
// are rewritten to `var(--…)` afterwards. One artifact then follows the
// mocha/latte toggle live.

import { escapeHtml } from "@henrichsen.dev/code-shell";

export interface DiagramToken {
  /** Color mermaid renders with. Rewritten to `cssVar` afterwards. */
  sentinel: string;
  cssVar: string;
}

export const DIAGRAM_TOKENS = {
  nodeFill: { sentinel: "#010f01", cssVar: "--dia-node-fill" },
  stroke: { sentinel: "#010f02", cssVar: "--dia-stroke" },
  label: { sentinel: "#010f03", cssVar: "--dia-label" },
  line: { sentinel: "#010f04", cssVar: "--dia-line" },
  altFill: { sentinel: "#010f05", cssVar: "--dia-alt-fill" },
  labelMuted: { sentinel: "#010f06", cssVar: "--dia-label-muted" },
  ground: { sentinel: "#010f07", cssVar: "--dia-ground" },
  hotStroke: { sentinel: "#010f08", cssVar: "--dia-hot-stroke" },
  hotFill: { sentinel: "#010f09", cssVar: "--dia-hot-fill" },
  hotLabel: { sentinel: "#010f0a", cssVar: "--dia-hot-label" },
} as const satisfies Record<string, DiagramToken>;

export type DiagramTokenName = keyof typeof DIAGRAM_TOKENS;

/**
 * The stack a render measures with, so text metrics match the page. Rewritten
 * to `var(--dia-font)` afterwards, so the page's own stack applies at view
 * time. A consumer with a licensed face passes its own.
 */
export const DEFAULT_DIAGRAM_FONT_STACK = "monospace";
export const DIAGRAM_FONT_VAR = "--dia-font";
export const DIAGRAM_FONT_SIZE = "16px";

/** Class an author marks the node under discussion with: `A:::hot`. */
export const HOT_CLASS = "hot";

export const NODE_STROKE_WIDTH = 2;

const T = DIAGRAM_TOKENS;

export function mermaidConfig(fontStack: string = DEFAULT_DIAGRAM_FONT_STACK) {
  return {
  startOnLoad: false,
  securityLevel: "strict",
  theme: "base",
  fontFamily: fontStack,
  fontSize: 16,
  // SVG text, not foreignObject: labels have to be measured with the real
  // face at render time and re-styled by the page's own font at view time.
  htmlLabels: false,
  flowchart: { curve: "linear", htmlLabels: false, useMaxWidth: true, padding: 14 },
  sequence: { useMaxWidth: true, mirrorActors: false, noteFontFamily: fontStack },
  themeVariables: {
    darkMode: true,
    fontFamily: fontStack,
    fontSize: DIAGRAM_FONT_SIZE,

    background: T.ground.sentinel,
    primaryColor: T.nodeFill.sentinel,
    primaryTextColor: T.label.sentinel,
    primaryBorderColor: T.stroke.sentinel,
    secondaryColor: T.altFill.sentinel,
    secondaryTextColor: T.labelMuted.sentinel,
    secondaryBorderColor: T.stroke.sentinel,
    tertiaryColor: T.altFill.sentinel,
    tertiaryTextColor: T.labelMuted.sentinel,
    tertiaryBorderColor: T.stroke.sentinel,

    lineColor: T.line.sentinel,
    textColor: T.label.sentinel,
    mainBkg: T.nodeFill.sentinel,
    nodeBorder: T.stroke.sentinel,
    nodeTextColor: T.label.sentinel,
    titleColor: T.label.sentinel,
    clusterBkg: T.ground.sentinel,
    clusterBorder: T.stroke.sentinel,
    edgeLabelBackground: T.ground.sentinel,
    labelBackground: T.ground.sentinel,
    labelBoxBkgColor: T.nodeFill.sentinel,
    labelBoxBorderColor: T.stroke.sentinel,
    labelTextColor: T.label.sentinel,
    loopTextColor: T.label.sentinel,
    arrowheadColor: T.line.sentinel,
    defaultLinkColor: T.line.sentinel,

    noteBkgColor: T.altFill.sentinel,
    noteTextColor: T.labelMuted.sentinel,
    noteBorderColor: T.stroke.sentinel,
    activationBkgColor: T.altFill.sentinel,
    activationBorderColor: T.stroke.sentinel,
    actorBkg: T.nodeFill.sentinel,
    actorBorder: T.stroke.sentinel,
    actorTextColor: T.label.sentinel,
    actorLineColor: T.line.sentinel,
    signalColor: T.line.sentinel,
    signalTextColor: T.label.sentinel,
    sequenceNumberColor: T.ground.sentinel,
    altBackground: T.altFill.sentinel,

    errorBkgColor: T.altFill.sentinel,
    errorTextColor: T.hotLabel.sentinel,
  },
  } as const;
}

/** Flowchart `classDef` backing {@link HOT_CLASS}, appended to flowchart source. */
export const HOT_CLASS_DEF =
  `classDef ${HOT_CLASS} fill:${T.hotFill.sentinel},stroke:${T.hotStroke.sentinel},` +
  `color:${T.hotLabel.sentinel},stroke-width:${NODE_STROKE_WIDTH}px;`;

const FLOWCHART_HEADER = /^\s*(?:%%[^\n]*\n\s*)*(?:flowchart|graph)\b/;

/** Diagram source with the hot classDef in scope. Flowcharts only — the only grammar with `classDef`. */
export function withHotClass(source: string): string {
  if (!FLOWCHART_HEADER.test(source)) return source;
  return `${source.replace(/\s+$/, "")}\n${HOT_CLASS_DEF}\n`;
}

/** Placeholder every generated id carries, swapped for a per-occurrence prefix at page build. */
export const ID_PLACEHOLDER = "__DIA_ID__";

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function hexToRgbCall(hex: string): string {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return `${r},\\s*${g},\\s*${b}`;
}

// Colors mermaid hardcodes outside its theme — the arrowheads it fills black
// and the actor box the sequence renderer paints by attribute. Longest first,
// so `#000000` never matches as `#000` plus stray digits.
const LITERAL_COLORS: Array<[string, DiagramTokenName]> = [
  ["#000000", "line"],
  ["#eaeaea", "nodeFill"],
  ["#999", "line"],
  ["#666", "stroke"],
  ["#000", "line"],
];

/**
 * Rewrites every sentinel color and the measured font stack to their site
 * tokens. Mermaid emits sentinels back as hex in either case, and khroma
 * turns some of them into `rgb()` calls — including translucent ones, which
 * only `color-mix` can express against a variable.
 */
export function rewriteSentinels(
  svg: string,
  fontStack: string = DEFAULT_DIAGRAM_FONT_STACK,
): string {
  let out = svg;
  for (const { sentinel, cssVar } of Object.values(DIAGRAM_TOKENS)) {
    const rgb = hexToRgbCall(sentinel);
    out = out
      .replace(new RegExp(escapeRegExp(sentinel), "gi"), `var(${cssVar})`)
      .replace(
        new RegExp(`rgba?\\(\\s*${rgb}\\s*(?:[,/]\\s*([\\d.]+)\\s*)?\\)`, "gi"),
        (_, alpha?: string) => {
          const value = alpha === undefined ? 1 : Number(alpha);
          if (value >= 1) return `var(${cssVar})`;
          return `color-mix(in srgb, var(${cssVar}) ${value * 100}%, transparent)`;
        },
      );
  }
  for (const [literal, token] of LITERAL_COLORS) {
    out = out.replace(
      new RegExp(`${escapeRegExp(literal)}(?![0-9a-fA-F])`, "g"),
      `var(${DIAGRAM_TOKENS[token].cssVar})`,
    );
  }
  // Mermaid re-quotes a family name with either quote style, so the stack
  // comes back out matched loosely rather than by the spelling it went in as.
  const stack = fontStack
    .split(",")
    .map((family) => `["']?${escapeRegExp(family.trim().replace(/^["']|["']$/g, ""))}["']?`)
    .join(",\\s*");
  return out.replace(new RegExp(stack, "g"), `var(${DIAGRAM_FONT_VAR})`);
}

/** The plate vocabulary is flat: no drop shadow, no box shadow, no filter. */
export function stripShadows(svg: string): string {
  return svg
    .replace(/<filter\b[^>]*>[\s\S]*?<\/filter>/g, "")
    .replace(/\sfilter="url\(#[^"]*\)"/g, "")
    .replace(/(?:-webkit-)?filter:\s*drop-shadow\([^;}"]*\)\s*;?/g, "")
    .replace(/box-shadow:[^;}"]*;?/g, "");
}

const COLOR_LITERAL = /#[0-9a-fA-F]{3,8}\b|\brgba?\([^)]*\)|\bhsla?\([^)]*\)/g;

/** Colors that survived {@link rewriteSentinels}: a gap in the theme, not a diagram to ship. */
export function findUnmappedColors(svg: string): string[] {
  return [...new Set(svg.match(COLOR_LITERAL) ?? [])];
}

const RECT_RADIUS = /\s(?:rx|ry)="[^"]*"/g;

/** Square corners: the plate vocabulary has no rounded node. */
export function stripCornerRadii(svg: string): string {
  return svg.replace(/<rect\b[^>]*>/g, (tag) => tag.replace(RECT_RADIUS, ""));
}

const ID_ATTRIBUTE = /\bid="([^"]+)"/g;

/**
 * Prefixes every id in the document and every reference to one, so two
 * diagrams on a page cannot collide. Mermaid scopes its own `<style>` block on
 * the root svg id, so the style block's selectors move with the ids.
 */
export function namespaceIds(svg: string, prefix: string = ID_PLACEHOLDER): string {
  const ids = [...new Set([...svg.matchAll(ID_ATTRIBUTE)].map((m) => m[1]!))].sort(
    (a, b) => b.length - a.length,
  );
  if (ids.length === 0) return svg;

  const alternation = ids.map(escapeRegExp).join("|");
  return svg
    .replace(new RegExp(`\\bid="(${alternation})"`, "g"), (_, id) => `id="${prefix}${id}"`)
    .replace(new RegExp(`url\\(#(${alternation})\\)`, "g"), (_, id) => `url(#${prefix}${id})`)
    .replace(
      new RegExp(`\\b((?:xlink:)?href)="#(${alternation})"`, "g"),
      (_, attr, id) => `${attr}="#${prefix}${id}"`,
    )
    .replace(new RegExp(`#(${alternation})(?![\\w-])`, "g"), (_, id) => `#${prefix}${id}`);
}

/** The root `<svg>`'s id, after namespacing. */
export function rootSvgId(svg: string): string | undefined {
  return /<svg\b[^>]*\bid="([^"]+)"/.exec(svg)?.[1];
}

const SIZE_ATTRIBUTE = /\s(?:width|height)="[^"]*"/g;
const MAX_WIDTH_STYLE = /\sstyle="[^"]*max-width:[^"]*"/g;

/** Drops the pinned size so the figure scales to its column. The viewBox stays. */
export function stripFixedSize(svg: string): string {
  return svg.replace(/^<svg\b[^>]*>/, (tag) =>
    tag.replace(SIZE_ATTRIBUTE, "").replace(MAX_WIDTH_STYLE, ""),
  );
}

/** The plate vocabulary mermaid's base theme does not express. */
export function styleOverrides(rootId: string): string {
  return (
    `#${rootId} .node rect,#${rootId} .node polygon,#${rootId} .node circle,` +
    `#${rootId} .node path,#${rootId} .actor,#${rootId} .cluster rect` +
    `{stroke-width:${NODE_STROKE_WIDTH}px}` +
    `#${rootId} .edgePath .path,#${rootId} .flowchart-link,#${rootId} .messageLine0,` +
    `#${rootId} .messageLine1{stroke-width:${NODE_STROKE_WIDTH}px}`
  );
}

/** Appends `css` to the svg's own style block, or gives it one. */
export function appendStyleRules(svg: string, css: string): string {
  if (svg.includes("</style>")) {
    return svg.replace("</style>", `${css}</style>`);
  }
  return svg.replace(/^(<svg\b[^>]*>)/, `$1<style>${css}</style>`);
}

export interface DiagramLabels {
  title?: string;
  description?: string;
}

/** Gives the figure its accessible name, from the fence meta. */
export function addAccessibleLabels(
  svg: string,
  labels: DiagramLabels,
  prefix: string = ID_PLACEHOLDER,
): string {
  const title = labels.title?.trim();
  const description = labels.description?.trim();
  if (!title && !description) return svg;

  const titleId = `${prefix}title`;
  const descId = `${prefix}desc`;
  const parts: string[] = [];
  if (title) parts.push(`<title id="${titleId}">${escapeHtml(title)}</title>`);
  if (description) parts.push(`<desc id="${descId}">${escapeHtml(description)}</desc>`);
  const labelledBy = [title ? titleId : null, description ? descId : null]
    .filter((id): id is string => id !== null)
    .join(" ");

  return svg.replace(/^<svg\b[^>]*>/, (tag) => {
    const cleaned = tag
      .replace(/\saria-(?:label|labelledby|roledescription)="[^"]*"/g, "")
      .replace(/\srole="[^"]*"/g, "");
    return `${cleaned.slice(0, -1)} role="img" aria-labelledby="${labelledBy}">${parts.join("")}`;
  });
}

/**
 * The stored artifact: themed, namespaced, and responsive. Unlabelled — the
 * artifact is addressed by fence source alone, so occurrences with different
 * `title`/`caption` meta share it and get their labels applied at page build.
 */
export function processDiagramSvg(
  rawSvg: string,
  fontStack: string = DEFAULT_DIAGRAM_FONT_STACK,
): string {
  const namespaced = namespaceIds(stripShadows(stripCornerRadii(rawSvg)));
  const rootId = rootSvgId(namespaced);
  const styled = rootId
    ? appendStyleRules(namespaced, styleOverrides(rootId))
    : namespaced;
  const themed = stripFixedSize(rewriteSentinels(styled, fontStack));

  const leftovers = findUnmappedColors(themed);
  if (leftovers.length > 0) {
    throw new Error(
      `[diagrams] Unmapped colors survived the sentinel rewrite: ${leftovers.join(", ")}. ` +
        `Add them to DIAGRAM_TOKENS / the mermaid config's themeVariables.`,
    );
  }
  return themed;
}

/** Swaps the stored placeholder for this occurrence's id prefix. */
export function applyIdPrefix(svg: string, prefix: string): string {
  return svg.split(ID_PLACEHOLDER).join(prefix);
}
