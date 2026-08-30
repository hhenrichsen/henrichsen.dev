// Message shapes for the ts-worker (one worker, one LanguageService,
// shared by every fiddle on the page). Doc-scoped requests/responses carry
// {docId, docVersion, requestId}: the client drops any response whose
// docVersion no longer matches what it holds for that doc, or whose
// requestId it no longer recognizes (a disposed doc, a superseded request).

// CodeMirror's own CompletionSection shape: a heading in the dropdown, and
// a rank that orders sections ahead of any per-option score.
export interface TsCompletionSection {
  name: string;
  rank: number;
}

export interface TsCompletionEntry {
  name: string;
  kind: string;
  kindModifiers?: string;
  sortText: string;
  insertText?: string;
  isSnippet?: boolean;
  replacementSpan?: { start: number; length: number };
  source?: string;
  sourceDisplay?: string;
  hasAction?: boolean;
  data?: unknown;
  // Ranking, computed in the worker where the checker lives. `section` is
  // set only when the cursor has a contextual type and something matched it.
  boost?: number;
  section?: TsCompletionSection;
}

export interface TsCompletionDetails {
  name: string;
  displayParts: string;
  documentation: string;
  tags: string[];
  codeActions: TsCodeAction[] | null;
}

export interface TsCodeAction {
  description: string;
  changes: TsFileTextChanges[];
}

export interface TsFileTextChanges {
  fileName: string;
  textChanges: { span: { start: number; length: number }; newText: string }[];
}

export interface TsDiagnostic {
  from: number;
  to: number;
  message: string;
  code: number;
}

export type TsWorkerRequest =
  | { type: "init"; requestId: number; typesUrl: string }
  | { type: "registerDoc"; requestId: number; docId: string; docVersion: number; fileName: string; text: string }
  | { type: "updateDoc"; requestId: number; docId: string; docVersion: number; text: string }
  | {
      type: "completions";
      requestId: number;
      docId: string;
      docVersion: number;
      pos: number;
      triggerCharacter?: string;
      // Set by the CM bridge from the syntax tree (cursor sits inside an
      // import declaration's string literal) — the worker trusts this
      // rather than re-deriving it from TS's entry kinds, since module-
      // specifier completions often carry no distinguishing `source`.
      insideModuleSpecifier: boolean;
    }
  | {
      type: "completionDetails";
      requestId: number;
      docId: string;
      docVersion: number;
      pos: number;
      entryName: string;
      source?: string;
      data?: unknown;
    }
  | { type: "diagnostics"; requestId: number; docId: string; docVersion: number }
  | { type: "disposeDoc"; requestId: number; docId: string }
  | { type: "disposeAll"; requestId: number };

export type TsWorkerResponse =
  | { type: "initOk"; requestId: number; tsVersion: string }
  | { type: "initError"; requestId: number; message: string }
  | { type: "ack"; requestId: number; docId: string; docVersion: number }
  | {
      type: "completionsResult";
      requestId: number;
      docId: string;
      docVersion: number;
      entries: TsCompletionEntry[];
    }
  | {
      type: "completionDetailsResult";
      requestId: number;
      docId: string;
      docVersion: number;
      details: TsCompletionDetails | null;
    }
  | {
      type: "diagnosticsResult";
      requestId: number;
      docId: string;
      docVersion: number;
      diagnostics: TsDiagnostic[];
    }
  | { type: "error"; requestId: number; docId?: string; message: string };

// Package specifiers the ts-worker's auto-import machinery is allowed to
// pull a `source` from — mirrors compiler.ts's CORE_SPECIFIER_MAP, the
// allowlist the Babel compiler already enforces at compile time.
export const AUTO_IMPORT_ALLOWLIST: ReadonlySet<string> = new Set([
  "@canvas-commons/core",
  "@canvas-commons/2d",
  "@canvas-commons/2d/jsx-runtime",
  "@motion-canvas/core",
  "@motion-canvas/2d",
  "@motion-canvas/2d/jsx-runtime",
]);

export function isAllowlistedSpecifier(specifier: string): boolean {
  return AUTO_IMPORT_ALLOWLIST.has(specifier);
}
