import type { BlockContent, DefinitionContent, Paragraph, Parent, Root } from "mdast";
import type { Node } from "unist";
import type { ContainerDirective } from "mdast-util-directive";
import type { Plugin } from "unified";
import { visit } from "unist-util-visit";
import katex from "katex";
import { rawLeaf, shape, shapedText } from "./hast-shape";

// Error tone for both math paths (this plugin's per-cell fallback and the
// site's rehype-katex options). A CSS variable so it tracks the live theme.
export const MATH_ERROR_COLOR = "var(--red)";

interface MathNode {
  type: "math";
  value: string;
}

function isMathNode(node: BlockContent | DefinitionContent): node is BlockContent & MathNode {
  return node.type === "math";
}

function isLabelParagraph(node: BlockContent | DefinitionContent): node is Paragraph {
  return node.type === "paragraph" && node.data?.directiveLabel === true;
}

function plainText(children: Paragraph["children"]): string {
  return children
    .map((child) => ("value" in child && typeof child.value === "string" ? child.value : ""))
    .join("");
}

// `alignat`/`alignedat` take a mandatory column-count argument
// (`\begin{alignat}{3}`); it's consumed with the wrapper since the grid
// derives its own column count from the widest row.
const ALIGN_ENV =
  /^\\begin\{(align\*?|aligned\*?|alignat\*?|alignedat\*?)\}[ \t]*(?:\{\s*\d+\s*\})?([\s\S]*)\\end\{\1\}$/;

// Strips an outer align-family wrapper if present; falls through to the
// raw source unchanged otherwise.
export function unwrapAlignEnvironment(source: string): string {
  const match = source.trim().match(ALIGN_ENV);
  return match ? match[2] : source;
}

// Consumes a row separator's optional vertical-spacing argument
// (`\\[1ex]`) so it doesn't leak into the next cell; the grid sets its own
// row rhythm, so the measurement itself is dropped.
function skipRowSpacingArgument(body: string, from: number): number {
  let i = from;
  while (i < body.length && (body[i] === " " || body[i] === "\t")) i++;
  if (body[i] !== "[") return from;
  const close = body.indexOf("]", i);
  return close === -1 ? from : close + 1;
}

// Splits a LaTeX fragment on TOP-LEVEL `\\` (row separators) or `&`
// (alignment points): a separator inside a brace group or a nested
// `\begin...\end` environment doesn't count.
function splitTopLevel(body: string, separator: "\\\\" | "&"): string[] {
  const parts: string[] = [];
  let depth = 0;
  let envDepth = 0;
  let current = "";
  let i = 0;
  while (i < body.length) {
    const ch = body[i];
    if (ch === "\\") {
      if (body.startsWith("\\begin{", i)) {
        envDepth++;
        const end = body.indexOf("}", i);
        const stop = end === -1 ? body.length : end + 1;
        current += body.slice(i, stop);
        i = stop;
        continue;
      }
      if (body.startsWith("\\end{", i)) {
        envDepth--;
        const end = body.indexOf("}", i);
        const stop = end === -1 ? body.length : end + 1;
        current += body.slice(i, stop);
        i = stop;
        continue;
      }
      const next = body[i + 1];
      if (next === "\\") {
        if (separator === "\\\\" && depth === 0 && envDepth === 0) {
          parts.push(current);
          current = "";
          i = skipRowSpacingArgument(body, i + 2);
          continue;
        }
        current += "\\\\";
        i += 2;
        continue;
      }
      if (next !== undefined && !/[A-Za-z]/.test(next)) {
        current += ch + next;
        i += 2;
        continue;
      }
      current += ch;
      i++;
      continue;
    }
    if (ch === "&" && separator === "&" && depth === 0 && envDepth === 0) {
      parts.push(current);
      current = "";
      i++;
      continue;
    }
    if (ch === "{") {
      depth++;
      current += ch;
      i++;
      continue;
    }
    if (ch === "}") {
      depth--;
      current += ch;
      i++;
      continue;
    }
    current += ch;
    i++;
  }
  parts.push(current);
  return parts;
}

// Splits an align body into rows, dropping blank rows (a trailing
// separator doesn't make an extra step).
export function splitDerivationSteps(source: string): string[] {
  return splitTopLevel(unwrapAlignEnvironment(source), "\\\\")
    .map((row) => row.trim())
    .filter((row) => row.length > 0);
}

// Splits one row into its alignment cells on top-level `&`. Empty cells
// are significant (a leading `&` shifts to the second column), so they're
// kept, not filtered.
export function splitDerivationCells(row: string): string[] {
  return splitTopLevel(row, "&").map((cell) => cell.trim());
}

// Trivial `\tag{...}` support: pulled out of the row before rendering
// (KaTeX doesn't render `\tag` per-cell) and re-emitted as plain text.
const TAG = /\\tag\{([^{}]*)\}/;

interface StepRow {
  cells: string[];
  tag: string | null;
}

function prepareStep(row: string): StepRow {
  const tagMatch = row.match(TAG);
  const tag = tagMatch ? tagMatch[1] : null;
  const body = tagMatch ? row.replace(TAG, "") : row;
  return { cells: splitDerivationCells(body), tag };
}

// Renders one alignment cell, reusing amsmath's column convention: odd
// columns are left-aligned and prefixed with an empty group so a leading
// relation keeps its spacing.
function renderCell(cell: string, column: number): Node {
  const isLeft = column % 2 === 1;
  const classes = ["derivation__cell", isLeft ? "derivation__cell--l" : "derivation__cell--r"];
  if (!isLeft && column > 0) classes.push("derivation__cell--gap");
  if (cell.length === 0) return shape("span", { className: classes }, []);

  let body: string;
  try {
    body = katex.renderToString(`\\displaystyle${isLeft ? "{}" : " "}${cell}`, {
      displayMode: false,
      throwOnError: true,
      errorColor: MATH_ERROR_COLOR,
    });
  } catch (error) {
    classes.push("derivation__cell--error");
    // Fallback renders the cell as authored so the error quotes source the
    // author can find in the file.
    try {
      body = katex.renderToString(cell, {
        displayMode: false,
        throwOnError: false,
        strict: "ignore",
        errorColor: MATH_ERROR_COLOR,
      });
    } catch {
      body =
        `<span class="katex-error" style="color:${MATH_ERROR_COLOR}" title="${escapeHtml(
          String(error),
        )}">${escapeHtml(cell)}</span>`;
    }
  }
  return shape("span", { className: classes }, [rawLeaf(body)]);
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function tagText(tag: string): string {
  const trimmed = tag.trim();
  return trimmed.startsWith("(") ? trimmed : `(${trimmed})`;
}

function renderDerivation(kind: string, id: string | null, steps: string[]): Node {
  const prepared = steps.map(prepareStep);
  const columns = Math.max(...prepared.map(({ cells }) => cells.length));
  const rows = prepared.map(({ cells, tag }, index) => {
    const isFinal = index === prepared.length - 1;
    const classes = ["derivation__row"];
    if (isFinal) classes.push("derivation__row--final");
    const children: Node[] = [
      shapedText("span", { className: ["derivation__label"] }, `S${index + 1}`),
      ...Array.from({ length: columns }, (_, column) => renderCell(cells[column] ?? "", column)),
    ];
    if (tag) {
      children.push(
        shapedText("span", { className: ["derivation__number"] }, tagText(tag)),
      );
    }
    return shape("div", { className: classes }, children);
  });

  // The authored id travels as a data attribute so the numbering pass can
  // anchor off it without parsing the rendered header text back apart.
  const properties: Record<string, unknown> = { className: ["derivation"] };
  if (id) properties.dataDerivationId = id;

  return shape("figure", properties, [
    shape("div", { className: ["derivation__header"] }, [
      shapedText("span", { className: ["derivation__id"] }, id ? `${kind} · ${id}` : kind),
      shapedText(
        "span",
        { className: ["derivation__count"] },
        `${steps.length} STEP${steps.length === 1 ? "" : "S"}`,
      ),
    ]),
    shape(
      "div",
      { className: ["derivation__rows"], style: `--derivation-columns: ${columns}` },
      rows,
    ),
  ]);
}

// Turns a `:::derivation` / `:::derivation[label]` container directive
// whose body holds ONE display math block into a "DERIVATION" frame: a
// mono header (kind + id + step count) over one row per top-level align
// step, rendered through KaTeX at build time.
//
// Must run in the pipeline AFTER remarkMath (so the align block has
// already become a `math` mdast node) and AFTER remarkMathFlag (so a
// derivation-only page's `hasMath` flag is captured from that still-intact
// node before this plugin removes it) — see astro.config.mjs's
// remarkPlugins order and packages/site/tests/remarkMathFlag.test.ts.
export const remarkDerivation: Plugin<[], Root> = () => {
  return (tree) => {
    const matches: Array<{ parent: Parent; index: number; frame: Node }> = [];

    visit(tree, "containerDirective", (directive: ContainerDirective, index, parent) => {
      if (directive.name !== "derivation") return;
      if (!parent || typeof index !== "number") return;

      const children = [...directive.children];
      let id: string | null = null;
      const [first] = children;
      if (first && isLabelParagraph(first)) {
        children.shift();
        id = plainText(first.children);
      }

      const attributes = directive.attributes ?? {};
      const attributeId = attributes.id;
      if (typeof attributeId === "string" && attributeId.length > 0) id = attributeId;
      const attributeKind = attributes.kind;
      const kind =
        typeof attributeKind === "string" && attributeKind.length > 0
          ? attributeKind
          : "DERIVATION";

      // Exactly one child, and that child a math block — anything else
      // passes through as ordinary content.
      const [only, ...rest] = children;
      if (!only || rest.length > 0 || !isMathNode(only)) {
        if (children.length > 0) {
          console.warn(
            "[remark-derivation] A :::derivation body must hold exactly one display-math block" +
              ` (found ${children.length} children); rendering its content as-is instead.`,
          );
        }
        return;
      }
      const mathNode = only;

      const steps = splitDerivationSteps(mathNode.value);
      if (steps.length === 0) return;

      matches.push({ parent, index, frame: renderDerivation(kind, id, steps) });
    });

    for (const { parent, index, frame } of matches.reverse()) {
      (parent.children as unknown[])[index] = frame;
    }
  };
};

export default remarkDerivation;
