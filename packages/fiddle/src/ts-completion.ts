// The CM6 bridge to the ts-worker: an async completion source (awaits the
// worker's init promise instead of returning nothing while it warms up — the
// first completion after activation waits on types.json plus worker init, on
// the order of ~1s), a kind→CM `type` icon map, and the async auto-import
// apply path (CM's `apply` callback is sync, so it withholds insertion,
// awaits completionDetails, then dispatches one atomic transaction if the
// doc is still at the version it was requested against).
import type { CompletionContext, Completion, CompletionResult } from "@codemirror/autocomplete";
import type { EditorView } from "@codemirror/view";
import { syntaxTree } from "@codemirror/language";
import type { TsClient } from "./ts-client";
import type { TsCompletionEntry, TsFileTextChanges } from "./ts-protocol";

const KIND_TO_CM_TYPE: Record<string, string> = {
  class: "class",
  interface: "interface",
  enum: "enum",
  module: "namespace",
  "external module name": "namespace",
  method: "method",
  property: "property",
  getter: "property",
  setter: "property",
  function: "function",
  var: "variable",
  let: "variable",
  const: "constant",
  parameter: "variable",
  alias: "type",
  type: "type",
  keyword: "keyword",
  string: "text",
  label: "text",
  "JSX attribute": "property",
};

function toCmType(kind: string): string {
  return KIND_TO_CM_TYPE[kind] ?? "variable";
}

// Every syntax-tree node shape whose string-literal child is a module
// specifier: `import { } from "..."`, `export * from "..."` / `export { }
// from "..."` (ExportDeclaration covers both), and dynamic `import("...")`.
// Any one of these left unrecognized reopens the same leak: TS's completions
// at that position enumerate the whole closure — every internal package
// this pack vendors (@lezer/*, @codemirror/*, mathjax-full, roughjs) —  none
// of which is an import a fiddle can actually use.
const MODULE_SPECIFIER_PARENTS = new Set(["ImportDeclaration", "ExportDeclaration", "DynamicImport"]);

// True when `pos` sits inside a module-specifier string literal — routes
// through the allowlist-by-specifier-text path (ts-worker.ts's
// `isModuleSpecifierContext` branch) rather than the `.`/`<`/`@` member
// path, since TS entries in that position often carry no `source` field to
// filter on. Exported for direct CM-source-level testing (acceptance
// example 5).
export function insideModuleSpecifier(context: CompletionContext): boolean {
  const node = syntaxTree(context.state).resolveInner(context.pos, -1);
  if (node.name !== "String") return false;
  let cursor: typeof node | null = node;
  while (cursor) {
    if (MODULE_SPECIFIER_PARENTS.has(cursor.name)) return true;
    cursor = cursor.parent;
  }
  return false;
}

function applyAutoImport(
  view: EditorView,
  fileName: string,
  primary: { from: number; to: number; insert: string },
  changes: TsFileTextChanges[],
): void {
  const own = changes.find((c) => c.fileName === fileName);
  const edits = [
    { from: primary.from, to: primary.to, insert: primary.insert },
    ...(own?.textChanges ?? []).map((tc) => ({
      from: tc.span.start,
      to: tc.span.start + tc.span.length,
      insert: tc.newText,
    })),
  ];
  view.dispatch({ changes: edits });
}

export interface TsCompletionOptions {
  client: TsClient;
  docId: string;
  fileName: string;
  // The bridge reads the doc version the last registerDoc/updateDoc call
  // produced — editor.ts owns the counter, since it's the one place that
  // knows about every edit (including ones that never reach this source).
  getDocVersion: () => number;
}

// TS only recognizes a fixed set of trigger characters (its own
// CompletionsTriggerCharacter union) — passing an arbitrary just-typed
// letter (e.g. the "i" in "fi") through as a trigger character is not a
// no-op: TS branches on it, and an unrecognized value can make it return
// nothing at all. Only offered when nothing has been typed after it yet
// (word.from === word.to), matching "the user just typed '.'" rather than
// "the user is mid-identifier and the previous character happens to match".
const TS_TRIGGER_CHARACTERS = new Set([".", '"', "'", "`", "/", "@", "<", "#"]);

function detectTriggerCharacter(context: CompletionContext, wordIsEmpty: boolean): string | undefined {
  if (!wordIsEmpty || context.pos === 0) return undefined;
  const ch = context.state.sliceDoc(context.pos - 1, context.pos);
  return TS_TRIGGER_CHARACTERS.has(ch) ? ch : undefined;
}

export function tsCompletionSource(options: TsCompletionOptions) {
  return async (context: CompletionContext): Promise<CompletionResult | null> => {
    const word = context.matchBefore(/[\w$]*/);
    const triggerChar = detectTriggerCharacter(context, !word || word.from === word.to);
    const isModuleSpecifier = insideModuleSpecifier(context);
    if (!isModuleSpecifier && !word && !context.explicit) return null;

    const docVersion = options.getDocVersion();
    const entries = await options.client.completions(
      options.docId,
      docVersion,
      context.pos,
      isModuleSpecifier ? undefined : triggerChar,
      isModuleSpecifier,
    );
    if (!entries) return null;

    const from = isModuleSpecifier ? context.pos - (context.matchBefore(/[^"']*/)?.text.length ?? 0) : word?.from ?? context.pos;

    const cmOptions: Completion[] = entries.map((entry: TsCompletionEntry) => ({
      label: entry.name,
      type: toCmType(entry.kind),
      detail: entry.sourceDisplay,
      boost: -Number(entry.sortText) || 0,
      apply: (view: EditorView, _completion: Completion, applyFrom: number, applyTo: number) => {
        void (async () => {
          const currentVersion = options.getDocVersion();
          // Only entries TS actually flagged as needing one (`hasAction`)
          // are worth the round trip — everything else is a plain in-scope
          // completion with no import to add.
          const details = entry.hasAction
            ? await options.client.completionDetails(
                options.docId,
                currentVersion,
                context.pos,
                entry.name,
                entry.source,
                entry.data,
              )
            : null;
          // The doc may have changed while completionDetails was in
          // flight — only apply if it's still the version this request was
          // issued against; otherwise the primary insert's [from, to)
          // offsets no longer mean anything.
          if (options.getDocVersion() !== currentVersion) return;

          const insertText = entry.insertText ?? entry.name;
          const span = entry.replacementSpan;
          const primary = span
            ? { from: span.start, to: span.start + span.length, insert: insertText }
            : { from: applyFrom, to: applyTo, insert: insertText };

          if (entry.hasAction) {
            // TS said this completion needs an import action. `details` is
            // null both when the worker never had one to give (init/doc
            // mismatch) and when it deliberately withheld one because every
            // code action TS proposed touched a file other than this doc
            // (ts-worker.ts's mapCodeAction) — either way, inserting the
            // bare symbol here would leave an unresolved reference the user
            // never asked to type unqualified.
            if (!details?.codeActions || details.codeActions.length === 0) {
              console.warn(
                `[fiddle] Dropped completion "${entry.name}": its import action was unavailable or touched a file this editor doesn't own.`,
              );
              return;
            }
            const changes = details.codeActions.flatMap((action) => action.changes);
            applyAutoImport(view, options.fileName, primary, changes);
            return;
          }

          view.dispatch({ changes: primary });
        })();
      },
    }));

    return { from, options: cmOptions, validFor: isModuleSpecifier ? undefined : /^[\w$]*$/ };
  };
}
