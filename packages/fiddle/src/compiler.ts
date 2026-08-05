import * as Babel from "@babel/standalone";
import type { BabelPluginObject } from "@babel/standalone";
import type {
  ExportAllDeclaration,
  ExportNamedDeclaration,
  Identifier,
  ImportDeclaration,
  ImportExpression,
  StringLiteral,
} from "@babel/types";

export interface FiddleDiagnostic {
  from: number;
  to: number;
  message: string;
  severity: "error" | "warning";
}

export interface CompileOptions {
  extraSpecifiers?: string[];
}

export interface CompileResult {
  code: string;
  diagnostics: FiddleDiagnostic[];
}

interface Scope {
  hasBinding(name: string): boolean;
}

interface NodePath<T> {
  node: T;
  scope: Scope;
}

// Legacy decorators must run before class properties, and typescript strips
// `declare` fields before either sees the class — as a top-level plugin, not
// a preset (presets run after plugins). Reordering this list reintroduces
// the throw on `declare @signal() foo: number;`, canvas-commons' standard
// component idiom.
const REQUIRED_PLUGINS = [
  "transform-typescript",
  "proposal-decorators",
  "transform-class-properties",
] as const;

for (const name of REQUIRED_PLUGINS) {
  if (!(name in Babel.availablePlugins)) {
    throw new Error(
      `[fiddle/compiler] @babel/standalone is missing required plugin "${name}". ` +
        `Check the installed @babel/standalone version.`,
    );
  }
}

const CORE_SPECIFIER_MAP: ReadonlyMap<string, string> = new Map([
  ["@motion-canvas/core", "@canvas-commons/core"],
  ["@motion-canvas/2d", "@canvas-commons/2d"],
  ["@motion-canvas/2d/jsx-runtime", "@canvas-commons/2d/jsx-runtime"],
  ["@canvas-commons/core", "@canvas-commons/core"],
  ["@canvas-commons/2d", "@canvas-commons/2d"],
  ["@canvas-commons/2d/jsx-runtime", "@canvas-commons/2d/jsx-runtime"],
]);

function buildSpecifierMap(extraSpecifiers: string[]): ReadonlyMap<string, string> {
  const map = new Map(CORE_SPECIFIER_MAP);
  for (const specifier of extraSpecifiers) {
    map.set(specifier, specifier);
  }
  return map;
}

function checkAndRewriteSource(
  sourceNode: StringLiteral,
  allowedSpecifiers: ReadonlyMap<string, string>,
  diagnostics: FiddleDiagnostic[],
): void {
  const mapped = allowedSpecifiers.get(sourceNode.value);
  if (mapped === undefined) {
    diagnostics.push({
      from: sourceNode.start ?? 0,
      to: sourceNode.end ?? 0,
      message: `Import "${sourceNode.value}" is not allowed in fiddle code.`,
      severity: "error",
    });
    return;
  }
  sourceNode.value = mapped;
}

function isStringLiteral(node: unknown): node is StringLiteral {
  return (
    typeof node === "object" &&
    node !== null &&
    (node as { type?: string }).type === "StringLiteral"
  );
}

// Covers ImportDeclaration, `export ... from`, `export * from`, and literal
// `import("...")` — the four ways a module specifier can appear. Subpaths and
// relative/absolute imports are never rewritten: subpath rewriting isn't
// semantics-preserving, so anything outside the explicit map is an error.
function importAllowlistPlugin(
  allowedSpecifiers: ReadonlyMap<string, string>,
  diagnostics: FiddleDiagnostic[],
): () => BabelPluginObject {
  return () => ({
    name: "fiddle-import-allowlist",
    visitor: {
      ImportDeclaration(path: NodePath<ImportDeclaration>) {
        checkAndRewriteSource(path.node.source, allowedSpecifiers, diagnostics);
      },
      ExportNamedDeclaration(path: NodePath<ExportNamedDeclaration>) {
        if (path.node.source) {
          checkAndRewriteSource(path.node.source, allowedSpecifiers, diagnostics);
        }
      },
      ExportAllDeclaration(path: NodePath<ExportAllDeclaration>) {
        checkAndRewriteSource(path.node.source, allowedSpecifiers, diagnostics);
      },
      ImportExpression(path: NodePath<ImportExpression>) {
        if (isStringLiteral(path.node.source)) {
          checkAndRewriteSource(path.node.source, allowedSpecifiers, diagnostics);
          return;
        }
        // A computed specifier (variable, template literal) can name any
        // module at runtime, so it can't be checked against the allowlist.
        const node = path.node.source as { start?: number | null; end?: number | null };
        diagnostics.push({
          from: node.start ?? 0,
          to: node.end ?? 0,
          message: "Dynamic import() in fiddle code must use a string literal.",
          severity: "error",
        });
      },
    },
  });
}

// A hand-maintained globals whitelist, not type checking — undeclared names
// are reported as warnings only and never suppress `code` output.
const KNOWN_GLOBALS = new Set([
  "console",
  "window",
  "document",
  "globalThis",
  "undefined",
  "NaN",
  "Infinity",
  "setTimeout",
  "setInterval",
  "clearTimeout",
  "clearInterval",
  "fetch",
  "URL",
  "Blob",
  "Promise",
  "Array",
  "Object",
  "Math",
  "Date",
  "JSON",
  "parseInt",
  "parseFloat",
  "isNaN",
  "isFinite",
  "Map",
  "Set",
  "WeakMap",
  "WeakSet",
  "Symbol",
  "Proxy",
  "Reflect",
  "Error",
  "TypeError",
  "RangeError",
  "RegExp",
  "String",
  "Number",
  "Boolean",
  "structuredClone",
]);

function undeclaredIdentifierPlugin(
  diagnostics: FiddleDiagnostic[],
): () => BabelPluginObject {
  return () => ({
    name: "fiddle-undeclared-identifier",
    visitor: {
      ReferencedIdentifier(path: NodePath<Identifier>) {
        const { node, scope } = path;
        if (KNOWN_GLOBALS.has(node.name)) return;
        if (scope.hasBinding(node.name)) return;
        diagnostics.push({
          from: node.start ?? 0,
          to: node.end ?? 0,
          message: `Cannot find name "${node.name}".`,
          severity: "warning",
        });
      },
    },
  });
}

function hasNumericPos(error: unknown): error is { pos: number } {
  return (
    typeof error === "object" &&
    error !== null &&
    "pos" in error &&
    typeof (error as { pos: unknown }).pos === "number"
  );
}

function diagnosticFromParseError(error: unknown): FiddleDiagnostic {
  const message = error instanceof Error ? error.message : String(error);
  const pos = hasNumericPos(error) ? error.pos : 0;
  return { from: pos, to: pos, message, severity: "error" };
}

/**
 * Compiles fiddle source (motion-canvas or canvas-commons TSX, legacy
 * decorators and class properties) into a runnable ES module. Never throws:
 * parse errors, import-allowlist violations, and undeclared identifiers all
 * surface as diagnostics on the returned result.
 */
export function compileFiddle(
  source: string,
  options: CompileOptions = {},
): CompileResult {
  const diagnostics: FiddleDiagnostic[] = [];
  const allowedSpecifiers = buildSpecifierMap(options.extraSpecifiers ?? []);

  let result;
  try {
    result = Babel.transform(source, {
      filename: "fiddle.tsx",
      presets: [
        [
          "react",
          {
            runtime: "automatic",
            importSource: "@canvas-commons/2d",
            development: false,
          },
        ],
      ],
      plugins: [
        // onlyRemoveTypeImports: without it, transform-typescript elides any
        // import whose binding is never referenced as a value — silently
        // dropping a disallowed import before the allowlist visitor below
        // ever sees it, if the user's fiddle code happens not to use it.
        ["transform-typescript", { isTSX: true, onlyRemoveTypeImports: true }],
        ["proposal-decorators", { version: "legacy" }],
        ["transform-class-properties", { loose: true }],
        importAllowlistPlugin(allowedSpecifiers, diagnostics),
        undeclaredIdentifierPlugin(diagnostics),
      ],
    });
  } catch (error) {
    diagnostics.push(diagnosticFromParseError(error));
    return { code: "", diagnostics };
  }

  return { code: result?.code ?? "", diagnostics };
}
