// Symbol completion sourced from the two packages fiddle code can actually
// import (@canvas-commons/core, @canvas-commons/2d — see compiler.ts's
// CORE_SPECIFIER_MAP), so every "insert + import" completion is
// allowlist-safe by construction.
import { javascriptLanguage } from "@codemirror/lang-javascript";
import { syntaxTree } from "@codemirror/language";
import type { CompletionContext, Completion, CompletionResult } from "@codemirror/autocomplete";
import type { EditorView } from "@codemirror/view";
import { jsxAttributeCompletion } from "./jsx-autocomplete";
import { planImportInsertion } from "./import-insertion";

type CompletionType = "class" | "function" | "variable";

function isConstructor(value: unknown): value is new (...args: never[]) => unknown {
  return typeof value === "function" && "prototype" in value && value.prototype !== undefined;
}

function completionType(value: unknown): CompletionType {
  if (typeof value !== "function") return "variable";
  return isConstructor(value) ? "class" : "function";
}

/** Builds one CodeMirror completion per named export, each inserting the
 * name and, if needed, adding (or extending) the import that brings it in. */
export function buildSymbolCompletions(
  packageName: string,
  module: Record<string, unknown>,
): Completion[] {
  return Object.entries(module).map(([name, value]) => ({
    label: name,
    type: completionType(value),
    detail: packageName,
    apply: (view: EditorView, _completion: Completion, from: number, to: number) => {
      view.dispatch({ changes: { from, to, insert: name } });
      const plan = planImportInsertion(view.state, name, packageName);
      if (plan) {
        view.dispatch({ changes: { from: plan.from, to: plan.to, insert: plan.insert } });
      }
    },
  }));
}

let symbolCompletions: Completion[] = [];
let loaded: Promise<void> | null = null;

/** Populates the symbol completion list from the two allowlisted packages.
 * Idempotent and safe to call before the modules are needed — completion
 * just returns nothing until it resolves. */
export function loadSymbolCompletions(): Promise<void> {
  loaded ??= Promise.all([
    import("@canvas-commons/core").then((module) =>
      buildSymbolCompletions("@canvas-commons/core", module as Record<string, unknown>),
    ),
    import("@canvas-commons/2d").then((module) =>
      buildSymbolCompletions("@canvas-commons/2d", module as Record<string, unknown>),
    ),
  ]).then(([core, twoD]) => {
    symbolCompletions = [...core, ...twoD];
  });
  return loaded;
}

export function fiddleAutocomplete() {
  return javascriptLanguage.data.of({
    autocomplete: (context: CompletionContext): CompletionResult | null => {
      const nodeBefore = syntaxTree(context.state).resolveInner(context.pos, -1);
      if (nodeBefore.name === "String") return null;

      const jsxResult = jsxAttributeCompletion(context);
      if (jsxResult) return jsxResult;

      const word = context.matchBefore(/\w*/);
      if (!word || (word.from === word.to && !context.explicit)) return null;
      return { from: word.from, options: symbolCompletions };
    },
  });
}
