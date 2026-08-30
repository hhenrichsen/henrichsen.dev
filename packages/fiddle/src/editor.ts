import { EditorState } from "@codemirror/state";
import { EditorView, highlightActiveLine, keymap, lineNumbers } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { javascript } from "@codemirror/lang-javascript";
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

// Background, gutter color, padding, and line-height are pinned to
// code-shell's own values — this editor mounts in the same pane the
// static code-shell rendering occupied, so its content shouldn't visibly
// shift on activation.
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
    ".cm-tooltip-autocomplete completion-section": {
      color: "var(--frame-mut)",
      borderBottomColor: "var(--frame-mut)",
      fontFamily: "var(--frame-font)",
    },
    // The worker emits at most two sections, the contextual matches then the
    // remainder — so everything from the second heading down is the tail.
    ".cm-tooltip-autocomplete ul completion-section:nth-of-type(2) ~ li": {
      opacity: "0.55",
    },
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

// CodeMirror 6 editor for fiddle source: TS/JSX language support, a
// themed editor, and a diagnostics channel the compiler's results feed
// into directly.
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
    // `override` when the language service is up: it makes the ts-worker the
    // only completion source. CodeMirror's own JS source returns keyword and
    // snippet options carrying no section, and a sectionless option sorts
    // above every sectioned one — the contextual group would never lead.
    // Without the worker its keywords are all the editor has, so they stay.
    tsClient && options.tsDocId
      ? autocompletion({
          override: [
            tsCompletionSource({
              client: tsClient,
              docId: options.tsDocId,
              fileName,
              getDocVersion: () => tsDocVersion,
            }),
          ],
        })
      : autocompletion(),
    lintGutter(),
    // `linter(null)` registers the lint state field with no source, so
    // CM's own idle-delay re-lint never fires and clobbers a manually
    // pushed diagnostic with an empty one.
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
