// Pure text-editing decisions for autocomplete's "insert a symbol, add its
// import if needed" apply step — kept apart from editor.ts/autocomplete.ts
// so they're testable without a CodeMirror EditorView. Placement is driven
// entirely by @codemirror/language's syntax tree (ImportDeclaration node
// boundaries), not text/line heuristics: that's what keeps a multiline
// import, a missing trailing newline at EOF, and a commented-out import
// from corrupting the result.
import type { EditorState } from "@codemirror/state";
import { syntaxTree } from "@codemirror/language";
import type { SyntaxNode } from "@lezer/common";

export interface ImportInsertion {
  from: number;
  to: number;
  insert: string;
}

// The compiler resolves both spellings to the same module (compiler.ts's
// CORE_SPECIFIER_MAP) — an import written against either one already covers
// the symbol, and extending it (rather than adding a redundant second
// import statement) keeps the source in whichever style the reader chose.
const ALIASES: ReadonlyMap<string, string> = new Map([
  ["@motion-canvas/core", "@canvas-commons/core"],
  ["@motion-canvas/2d", "@canvas-commons/2d"],
]);

function canonicalPackage(specifier: string): string {
  return ALIASES.get(specifier) ?? specifier;
}

// Mirrors compiler.ts's CORE_SPECIFIER_MAP: these are the only packages the
// compiler always allows, regardless of the vendor manifest's extra
// specifiers. Autocomplete only ever offers symbols pulled from them (see
// autocomplete.ts), so an inserted import can never fail the compiler's
// allowlist.
const ALLOWED_PACKAGES = new Set(["@canvas-commons/core", "@canvas-commons/2d"]);

export function isImportAllowed(packageName: string): boolean {
  return ALLOWED_PACKAGES.has(canonicalPackage(packageName));
}

interface ImportSpecifier {
  imported: string;
  local: string;
}

interface ParsedImport {
  source: string;
  declFrom: number;
  declTo: number;
  // The `{ ... }` named-import list node, when the declaration has one
  // (absent for a bare `import "x";` or a default/namespace-only import —
  // neither is a shape this feature inserts into).
  group: SyntaxNode | null;
  specifiers: ImportSpecifier[];
}

function stringLiteralValue(node: SyntaxNode, doc: string): string {
  return doc.slice(node.from + 1, node.to - 1);
}

/** Every top-level `import ... from "...";` declaration, with its named
 * specifiers (import/local name pairs — `Rect as R` yields
 * `{imported:"Rect", local:"R"}`). Comments and non-import statements are
 * never visited, since only Script's direct ImportDeclaration children are
 * walked. */
function parseTopLevelImports(state: EditorState): ParsedImport[] {
  const doc = state.doc.toString();
  const tree = syntaxTree(state);
  const results: ParsedImport[] = [];

  for (let node = tree.topNode.firstChild; node; node = node.nextSibling) {
    if (node.name !== "ImportDeclaration") continue;

    let source = "";
    let group: SyntaxNode | null = null;
    for (let child = node.firstChild; child; child = child.nextSibling) {
      if (child.name === "String") {
        source = stringLiteralValue(child, doc);
      } else if (child.name === "ImportGroup") {
        group = child;
      }
    }

    const specifiers: ImportSpecifier[] = [];
    if (group) {
      let pendingImported: string | null = null;
      for (let child = group.firstChild; child; child = child.nextSibling) {
        if (child.name === "VariableName") {
          pendingImported = doc.slice(child.from, child.to);
        } else if (child.name === "VariableDefinition") {
          const local = doc.slice(child.from, child.to);
          specifiers.push({ imported: pendingImported ?? local, local });
          pendingImported = null;
        }
      }
    }

    results.push({ source, declFrom: node.from, declTo: node.to, group, specifiers });
  }

  return results;
}

/** True when `symbol` is bound, unaliased, by a top-level import from
 * `packageName` (or its compiler-equivalent alias) — `Circle as C` does not
 * satisfy a check for `Circle`, since the local name in scope is `C`. */
export function isSymbolImported(
  state: EditorState,
  symbol: string,
  packageName: string,
): boolean {
  const canonical = canonicalPackage(packageName);
  return parseTopLevelImports(state).some(
    (imp) =>
      canonicalPackage(imp.source) === canonical &&
      imp.specifiers.some((s) => s.imported === symbol && s.local === symbol),
  );
}

/**
 * Decides how to make `symbol` importable from `packageName`: no-op if it's
 * already bound (or the package isn't allowed), extend an existing
 * `import { ... } from` that package (or its alias) if one exists, otherwise
 * a new import statement placed immediately after the last existing one (or
 * at the top of the document).
 */
export function planImportInsertion(
  state: EditorState,
  symbol: string,
  packageName: string,
): ImportInsertion | null {
  if (!isImportAllowed(packageName)) return null;
  if (isSymbolImported(state, symbol, packageName)) return null;

  const canonical = canonicalPackage(packageName);
  const imports = parseTopLevelImports(state);
  const existing = imports.find((imp) => canonicalPackage(imp.source) === canonical && imp.group);

  if (existing?.group) {
    // Inserted as the first specifier, right after `{`: safe regardless of
    // whether the list already ends in a trailing comma or spans multiple
    // lines, unlike inserting right before `}`.
    const at = existing.group.from + 1;
    const insert = existing.specifiers.length > 0 ? ` ${symbol},` : ` ${symbol} `;
    return { from: at, to: at, insert };
  }

  const last = imports[imports.length - 1];
  const at = last ? last.declTo : 0;
  const prefix = last ? "\n" : "";
  const suffix = last ? "" : "\n";
  return {
    from: at,
    to: at,
    insert: `${prefix}import { ${symbol} } from '${packageName}';${suffix}`,
  };
}
