import { EditorState } from "@codemirror/state";
import { EditorView, highlightActiveLine, keymap, lineNumbers } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { javascript, javascriptLanguage } from "@codemirror/lang-javascript";
import { linter, lintGutter, setDiagnostics as dispatchDiagnostics } from "@codemirror/lint";
import type { Diagnostic } from "@codemirror/lint";
import { autocompletion, closeBrackets } from "@codemirror/autocomplete";
import { tags as t } from "@lezer/highlight";
import type { FiddleDiagnostic } from "./compiler";
import { getTsClient } from "./ts-client";
import { tsCompletionSource } from "./ts-completion";
import type { TsDiagnostic } from "./ts-protocol";

// TS syntactic+semantic diagnostics run on typing-idle, not per keystroke —
// LS calls are synchronous inside the worker, so a running semantic check
// would otherwise queue every completion request behind it.
const TS_DIAGNOSTICS_DEBOUNCE_MS = 500;

export interface FiddleEditorOptions {
  parent: HTMLElement;
  doc: string;
  onChange: (doc: string) => void;
  // Identifies this fiddle's document to the shared ts-worker (one worker,
  // one LanguageService, many fiddles) — omit to run without TS completions
  // or diagnostics (tests, or a manifest with no typesUrl).
  tsDocId?: string;
  typesUrl?: string;
  createTsWorker?: () => Worker;
}

function toTsCmDiagnostic(diagnostic: TsDiagnostic, docLength: number): Diagnostic {
  const from = Math.max(0, Math.min(diagnostic.from, docLength));
  const to = Math.max(from, Math.min(diagnostic.to, docLength));
  return { from, to, message: `ts: ${diagnostic.message}`, severity: "warning" };
}

export interface FiddleEditor {
  setDiagnostics(diagnostics: FiddleDiagnostic[]): void;
  getValue(): string;
  setValue(doc: string): void;
  destroy(): void;
}

function toCmDiagnostic(diagnostic: FiddleDiagnostic, docLength: number): Diagnostic {
  const from = Math.max(0, Math.min(diagnostic.from, docLength));
  const to = Math.max(from, Math.min(diagnostic.to, docLength));
  return { from, to, message: diagnostic.message, severity: diagnostic.severity };
}

// @catppuccin/codemirror's published range didn't resolve cleanly against
// the @codemirror/state|view|language versions @canvas-commons/2d already
// pins in this workspace, so the theme is built from the site's own CSS
// variables instead — consistent with how every other remark-emitted frame
// (mc-*, code-shell) is themed. Background, gutter color, padding, and
// line-height are pinned to code-shell's own values (theme.ts's colors,
// global.css's `.code-shell__body`/`__code` geometry) — this editor mounts
// in the same pane the static code-shell rendering occupied, so its content
// shouldn't visibly shift on activation.
const fiddleEditorTheme = EditorView.theme(
  {
    "&": {
      color: "var(--text)",
      backgroundColor: "var(--crust)",
      height: "100%",
      fontSize: "0.85rem",
      fontFamily: "var(--frame-font)",
    },
    ".cm-content": {
      fontFamily: "var(--frame-font)",
      caretColor: "var(--green)",
      // Asymmetric left padding: CodeMirror's own line-number gutter
      // (a separate element, auto-widened to its content) already supplies
      // the gap code-shell's `.line::before` reserves inline — a matching
      // 1.25em here would double it and shift code text right of where the
      // static rendering starts it.
      padding: "0.85em 1.25em 0.85em 0.85em",
    },
    ".cm-line": {
      lineHeight: "1.55",
    },
    ".cm-gutters": {
      backgroundColor: "var(--crust)",
      color: "var(--frame-mut)",
      border: "none",
      fontFamily: "var(--frame-font)",
    },
    ".cm-gutterElement": {
      lineHeight: "1.55",
    },
    "&.cm-focused .cm-cursor": { borderLeftColor: "var(--green)" },
    "&.cm-focused .cm-selectionBackground, .cm-selectionBackground": {
      backgroundColor: "rgb(var(--text-rgb) / 0.15)",
    },
    ".cm-activeLine": { backgroundColor: "rgb(var(--text-rgb) / 0.05)" },
    ".cm-activeLineGutter": { backgroundColor: "rgb(var(--text-rgb) / 0.05)" },
    ".cm-lintRange-error": { textDecorationColor: "var(--red)" },
    ".cm-lintRange-warning": { textDecorationColor: "var(--yellow)" },
  },
  { dark: true },
);

// Mirrors code-shell's Shiki theme (theme.ts) token-for-token so the code
// pane doesn't visibly restyle when activation swaps the static
// `code-shell` rendering for this editor.
const fiddleHighlightStyle = HighlightStyle.define([
  { tag: t.keyword, color: "var(--red)", fontWeight: "bold" },
  { tag: [t.string, t.special(t.string)], color: "var(--green)" },
  { tag: t.comment, color: "var(--subtext)", fontStyle: "italic" },
  { tag: [t.number, t.bool, t.null], color: "var(--peach)" },
  { tag: [t.function(t.variableName), t.function(t.propertyName)], color: "var(--blue)" },
  { tag: t.typeName, color: "var(--yellow)" },
  { tag: t.tagName, color: "var(--blue)" },
  { tag: t.attributeName, color: "var(--yellow)" },
  { tag: [t.punctuation, t.operator], color: "var(--subtext)" },
]);

/**
 * CodeMirror 6 editor for fiddle source: TS/JSX language support, a
 * Catppuccin-flavored theme, and a diagnostics channel the compiler's
 * {from, to, message, severity} results feed directly into.
 *
 * @remarks Tab indents (indentWithTab); Escape then Tab is CM6's built-in
 * keyboard escape hatch for focus navigation.
 */
export function createFiddleEditor(options: FiddleEditorOptions): FiddleEditor {
  const tsEnabled = Boolean(options.tsDocId && options.typesUrl);
  const fileName = options.tsDocId ? `/fiddles/${options.tsDocId}/index.tsx` : "";
  const tsClient = tsEnabled
    ? getTsClient({ typesUrl: options.typesUrl as string, createWorker: options.createTsWorker })
    : null;

  // Bumped once per doc change, synchronously, in the same order updateDoc
  // calls reach the worker — the ts-completion bridge reads this
  // synchronously (getDocVersion) to stamp outgoing requests, and the
  // worker/client drop any response whose version has since gone stale.
  let tsDocVersion = 0;
  let babelDiagnostics: FiddleDiagnostic[] = [];
  let tsDiagnostics: TsDiagnostic[] = [];
  let tsDiagnosticsTimer: ReturnType<typeof setTimeout> | null = null;

  function pushMergedDiagnostics(): void {
    const docLength = view.state.doc.length;
    const merged = [
      ...babelDiagnostics.map((d) => toCmDiagnostic(d, docLength)),
      ...tsDiagnostics.map((d) => toTsCmDiagnostic(d, docLength)),
    ];
    view.dispatch(dispatchDiagnostics(view.state, merged));
  }

  function scheduleTsDiagnostics(): void {
    if (!tsClient || !options.tsDocId) return;
    if (tsDiagnosticsTimer !== null) clearTimeout(tsDiagnosticsTimer);
    tsDiagnosticsTimer = setTimeout(() => {
      const requestedVersion = tsDocVersion;
      void tsClient.diagnostics(options.tsDocId as string, requestedVersion).then((result) => {
        if (!result || tsDocVersion !== requestedVersion) return;
        tsDiagnostics = result;
        pushMergedDiagnostics();
      });
    }, TS_DIAGNOSTICS_DEBOUNCE_MS);
  }

  if (tsClient && options.tsDocId) {
    void tsClient.registerDoc(options.tsDocId, fileName, options.doc).then(() => scheduleTsDiagnostics());
  }

  const extensions = [
    lineNumbers(),
    highlightActiveLine(),
    history(),
    keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
    syntaxHighlighting(fiddleHighlightStyle, { fallback: true }),
    javascript({ typescript: true, jsx: true }),
    closeBrackets(),
    autocompletion(),
    lintGutter(),
    // Diagnostics are pushed manually via setDiagnostics()/the TS debounce
    // above (the Babel compiler runs in a worker, not synchronously
    // in-editor) — `null`, not a source function, registers the lint state
    // field both push paths target without also scheduling an idle-delay
    // re-lint. `linter(() => [])`'s `sources` facet is non-empty, so CM's
    // own lint plugin fires after every doc change and dispatches an empty
    // `setDiagnostics`, clobbering whichever push landed most recently;
    // `linter(null)` contributes no source (@codemirror/lint filters nulls
    // out of `sources`), so that scheduled re-lint never fires at all.
    linter(null),
    fiddleEditorTheme,
    EditorView.updateListener.of((update) => {
      if (!update.docChanged) return;
      const doc = update.state.doc.toString();
      options.onChange(doc);
      if (tsClient && options.tsDocId) {
        tsDocVersion += 1;
        void tsClient.updateDoc(options.tsDocId, doc);
        scheduleTsDiagnostics();
      }
    }),
  ];

  if (tsClient && options.tsDocId) {
    extensions.push(
      javascriptLanguage.data.of({
        autocomplete: tsCompletionSource({
          client: tsClient,
          docId: options.tsDocId,
          fileName,
          getDocVersion: () => tsDocVersion,
        }),
      }),
    );
  }

  const view = new EditorView({
    parent: options.parent,
    state: EditorState.create({ doc: options.doc, extensions }),
  });

  return {
    setDiagnostics(diagnostics: FiddleDiagnostic[]): void {
      babelDiagnostics = diagnostics;
      pushMergedDiagnostics();
    },
    getValue(): string {
      return view.state.doc.toString();
    },
    setValue(doc: string): void {
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: doc } });
    },
    destroy(): void {
      if (tsDiagnosticsTimer !== null) clearTimeout(tsDiagnosticsTimer);
      if (tsClient && options.tsDocId) tsClient.disposeDoc(options.tsDocId);
      view.destroy();
    },
  };
}
