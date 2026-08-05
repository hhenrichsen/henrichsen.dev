import { EditorState } from "@codemirror/state";
import { EditorView, highlightActiveLine, keymap, lineNumbers } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { javascript } from "@codemirror/lang-javascript";
import { linter, lintGutter, setDiagnostics as dispatchDiagnostics } from "@codemirror/lint";
import type { Diagnostic } from "@codemirror/lint";
import { tags as t } from "@lezer/highlight";
import type { FiddleDiagnostic } from "./compiler";

export interface FiddleEditorOptions {
  parent: HTMLElement;
  doc: string;
  onChange: (doc: string) => void;
}

export interface FiddleEditor {
  setDiagnostics(diagnostics: FiddleDiagnostic[]): void;
  getValue(): string;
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
// (mc-*, code-shell) is themed.
const fiddleEditorTheme = EditorView.theme(
  {
    "&": {
      color: "var(--text)",
      backgroundColor: "var(--base)",
      height: "100%",
      fontSize: "0.85rem",
    },
    ".cm-content": {
      fontFamily: '"Ellograph CF", monospace',
      caretColor: "var(--green)",
    },
    ".cm-gutters": {
      backgroundColor: "var(--mantle)",
      color: "var(--subtext)",
      border: "none",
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

const fiddleHighlightStyle = HighlightStyle.define([
  { tag: t.keyword, color: "var(--sky)" },
  { tag: [t.string, t.special(t.string)], color: "var(--green)" },
  { tag: t.comment, color: "var(--subtext)", fontStyle: "italic" },
  { tag: [t.number, t.bool, t.null], color: "var(--peach)" },
  { tag: [t.function(t.variableName), t.function(t.propertyName)], color: "var(--blue)" },
  { tag: t.typeName, color: "var(--yellow)" },
  { tag: t.tagName, color: "var(--sky)" },
  { tag: t.attributeName, color: "var(--yellow)" },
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
  const view = new EditorView({
    parent: options.parent,
    state: EditorState.create({
      doc: options.doc,
      extensions: [
        lineNumbers(),
        highlightActiveLine(),
        history(),
        keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
        syntaxHighlighting(fiddleHighlightStyle, { fallback: true }),
        javascript({ typescript: true, jsx: true }),
        lintGutter(),
        // Diagnostics are pushed manually via setDiagnostics() below (the
        // compiler runs in a worker, not synchronously in-editor); this
        // no-op source only registers the lint state field that push
        // target requires.
        linter(() => []),
        fiddleEditorTheme,
        EditorView.updateListener.of((update) => {
          if (update.docChanged) options.onChange(update.state.doc.toString());
        }),
      ],
    }),
  });

  return {
    setDiagnostics(diagnostics: FiddleDiagnostic[]): void {
      const docLength = view.state.doc.length;
      view.dispatch(
        dispatchDiagnostics(
          view.state,
          diagnostics.map((d) => toCmDiagnostic(d, docLength)),
        ),
      );
    },
    getValue(): string {
      return view.state.doc.toString();
    },
    destroy(): void {
      view.destroy();
    },
  };
}
