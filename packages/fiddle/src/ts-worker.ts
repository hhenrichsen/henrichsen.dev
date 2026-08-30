// One dedicated worker, one ts.LanguageService, shared by every fiddle on
// the page — separate from worker.ts's Babel compile worker, since a
// LanguageService's Program is expensive to rebuild per-fiddle and TS
// language-service calls are synchronous (a running semantic check blocks
// the next completion request inside this worker either way).
import ts from "typescript";
import { createSystem, createVirtualTypeScriptEnvironment } from "@typescript/vfs";
import type {
  TsCodeAction,
  TsCompletionDetails,
  TsCompletionEntry,
  TsDiagnostic,
  TsFileTextChanges,
  TsWorkerRequest,
  TsWorkerResponse,
} from "./ts-protocol";
import { isAllowlistedSpecifier } from "./ts-protocol";
import { rankCompletionEntries, type ContextualScope } from "./ts-ranking";

interface FetchedTypePack {
  tsVersion: string;
  compilerOptions: Record<string, unknown>;
  files: { path: string; text: string }[];
  libFileNames: string[];
  rootPaths: string[];
  ambientPaths: string[];
}

interface WorkerScope {
  postMessage(message: TsWorkerResponse): void;
  onmessage: ((event: { data: TsWorkerRequest }) => void) | null;
  fetch(input: string): Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;
}

declare const self: WorkerScope;

type VirtualEnv = ReturnType<typeof createVirtualTypeScriptEnvironment>;

let env: VirtualEnv | null = null;
// docId -> the virtual file path registered for it.
const docPaths = new Map<string, string>();

async function handleInit(typesUrl: string): Promise<string> {
  const response = await self.fetch(typesUrl);
  if (!response.ok) {
    throw new Error(`Fetching ${typesUrl} failed: ${response.status}`);
  }
  const pack = (await response.json()) as FetchedTypePack;
  if (pack.tsVersion !== ts.version) {
    throw new Error(
      `Type pack was built with typescript@${pack.tsVersion}, but the worker bundles typescript@${ts.version}.`,
    );
  }

  const fsMap = new Map<string, string>();
  for (const file of pack.files) fsMap.set(file.path, file.text);

  const system = createSystem(fsMap);
  const compilerOptions = pack.compilerOptions as ts.CompilerOptions;
  env = createVirtualTypeScriptEnvironment(system, [], ts, compilerOptions);
  // Declaration roots for the allowlisted vendor packages: without these in
  // getScriptFileNames(), includeCompletionsForModuleExports never offers a
  // symbol the fiddle hasn't imported yet — a fresh-file auto-import
  // completion silently returns nothing without this.
  for (const rootPath of pack.rootPaths) {
    const text = fsMap.get(rootPath);
    if (text !== undefined) env.createFile(rootPath, text);
  }
  // Ambient stub roots (the `Callback` global): nothing ever imports these
  // by specifier, so unlike a package entry they only load if registered as
  // a script root directly — otherwise a diagnostic that depends on them
  // (e.g. `chain(123)`'s parameter type) never fires.
  for (const ambientPath of pack.ambientPaths) {
    const text = fsMap.get(ambientPath);
    if (text !== undefined) env.createFile(ambientPath, text);
  }
  return pack.tsVersion;
}

function requireEnv(): VirtualEnv {
  if (!env) throw new Error("ts-worker: init() has not completed");
  return env;
}

function docFileName(docId: string): string {
  return docPaths.get(docId) ?? `/fiddles/${docId}/index.tsx`;
}

function mapCompletionEntry(entry: ts.CompletionEntry): TsCompletionEntry {
  return {
    name: entry.name,
    kind: entry.kind,
    kindModifiers: entry.kindModifiers,
    sortText: entry.sortText,
    insertText: entry.insertText,
    isSnippet: entry.isSnippet,
    replacementSpan: entry.replacementSpan
      ? { start: entry.replacementSpan.start, length: entry.replacementSpan.length }
      : undefined,
    source: entry.source,
    sourceDisplay: entry.sourceDisplay ? ts.displayPartsToString(entry.sourceDisplay) : undefined,
    hasAction: entry.hasAction,
    data: entry.data,
  };
}

// Drops any entry whose auto-import source isn't an allowlisted package —
// applies to both `source`-carrying entries (member/JSX/decorator
// completions) and bare module-specifier string completions inside an
// `import { } from "..."` (those often have no `source` field at all, so
// they're filtered by the entry name/specifier text itself).
export function filterCompletionEntries(
  entries: ts.CompletionEntry[],
  isModuleSpecifierContext: boolean,
): ts.CompletionEntry[] {
  return entries.filter((entry) => {
    if (isModuleSpecifierContext) {
      return isAllowlistedSpecifier(normalizeSource(entry.name));
    }
    if (!entry.hasAction && !entry.source) return true;
    if (entry.source) return isAllowlistedSpecifier(normalizeSource(entry.source));
    return true;
  });
}

export function normalizeSource(source: string): string {
  return source.replace(/^["']|["']$/g, "");
}

function handleCompletions(
  docId: string,
  pos: number,
  triggerCharacter: string | undefined,
  insideModuleSpecifier: boolean,
): TsCompletionEntry[] {
  const current = requireEnv();
  const service = current.languageService;
  const fileName = docFileName(docId);
  const info = service.getCompletionsAtPosition(fileName, pos, {
    includeCompletionsForModuleExports: true,
    includeCompletionsForImportStatements: true,
    includeCompletionsWithInsertText: true,
    triggerCharacter: triggerCharacter as ts.CompletionsTriggerCharacter | undefined,
  });
  if (!info) return [];
  const filtered = filterCompletionEntries(info.entries, insideModuleSpecifier).map(mapCompletionEntry);
  // Module-specifier completions are package names, not values — there is no
  // contextual type to rank them against.
  const scope = insideModuleSpecifier ? null : contextualScope(service, current.sys, fileName, pos);
  return rankCompletionEntries(filtered, scope);
}

function contextualScope(
  service: ts.LanguageService,
  moduleResolutionHost: ts.ModuleResolutionHost,
  fileName: string,
  pos: number,
): ContextualScope | null {
  const program = service.getProgram();
  const sourceFile = program?.getSourceFile(fileName);
  if (!program || !sourceFile) return null;
  return { program, checker: program.getTypeChecker(), moduleResolutionHost, sourceFile, pos };
}

export function mapCodeAction(action: ts.CodeAction, activeFileName: string): TsCodeAction | null {
  const changes: TsFileTextChanges[] = [];
  for (const change of action.changes) {
    // Reject the ENTIRE action if ANY change creates a new file or targets
    // a file other than the editor's own doc — the CM bridge can only apply
    // edits to the single document it owns, and a partial apply (drop the
    // foreign-file part, keep the rest) would silently execute half of what
    // TS intended (e.g. an auto-import that also expects a barrel-file
    // re-export, applied without it).
    if (change.isNewFile || change.fileName !== activeFileName) return null;
    changes.push({
      fileName: change.fileName,
      textChanges: change.textChanges.map((tc) => ({
        span: { start: tc.span.start, length: tc.span.length },
        newText: tc.newText,
      })),
    });
  }
  return { description: action.description, changes };
}

function handleCompletionDetails(
  docId: string,
  pos: number,
  entryName: string,
  source: string | undefined,
  data: unknown,
): TsCompletionDetails | null {
  const service = requireEnv().languageService;
  const fileName = docFileName(docId);
  // A real FormatCodeSettings object is required here, not undefined — an
  // auto-import code action's ChangeTracker reads
  // `formatContext.options` unconditionally and throws otherwise. This
  // isn't optional the way the TS type signature (`options?:
  // FormatCodeSettings`) suggests.
  const details = service.getCompletionEntryDetails(
    fileName,
    pos,
    entryName,
    ts.getDefaultFormatCodeSettings(),
    source,
    undefined,
    data as ts.CompletionEntryData | undefined,
  );
  if (!details) return null;

  const codeActions =
    details.codeActions?.map((action) => mapCodeAction(action, fileName)).filter((a): a is TsCodeAction => a !== null) ??
    null;
  // If the language service proposed a code action but every one of them
  // got rejected (cross-file or new-file edits), surface no details rather
  // than a detail with a dangling non-actionable codeActions field — the CM
  // bridge would otherwise try to "apply" an auto-import that does nothing.
  if (details.codeActions && details.codeActions.length > 0 && codeActions && codeActions.length === 0) {
    return null;
  }

  return {
    name: details.name,
    displayParts: ts.displayPartsToString(details.displayParts),
    documentation: ts.displayPartsToString(details.documentation),
    tags: (details.tags ?? []).map((t) => t.name),
    codeActions,
  };
}

function handleDiagnostics(docId: string): TsDiagnostic[] {
  const service = requireEnv().languageService;
  const fileName = docFileName(docId);
  const syntactic = service.getSyntacticDiagnostics(fileName);
  const semantic = service.getSemanticDiagnostics(fileName);
  return [...syntactic, ...semantic].map((d) => ({
    from: d.start ?? 0,
    to: (d.start ?? 0) + (d.length ?? 0),
    message: ts.flattenDiagnosticMessageText(d.messageText, "\n"),
    code: d.code,
  }));
}

// A named export (not a bare `self.onmessage = ...` at module scope) so
// this module can be imported for unit testing the pure functions above
// (filterCompletionEntries, mapCodeAction, normalizeSource) without a real
// `self`/Worker global — Node/vitest has neither.
export const handleWorkerMessage = (event: { data: TsWorkerRequest }): void => {
  const request = event.data;
  void (async () => {
    try {
      switch (request.type) {
        case "init": {
          const tsVersion = await handleInit(request.typesUrl);
          self.postMessage({ type: "initOk", requestId: request.requestId, tsVersion });
          break;
        }
        case "registerDoc": {
          docPaths.set(request.docId, request.fileName);
          requireEnv().createFile(request.fileName, request.text);
          self.postMessage({
            type: "ack",
            requestId: request.requestId,
            docId: request.docId,
            docVersion: request.docVersion,
          });
          break;
        }
        case "updateDoc": {
          const fileName = docFileName(request.docId);
          requireEnv().updateFile(fileName, request.text);
          self.postMessage({
            type: "ack",
            requestId: request.requestId,
            docId: request.docId,
            docVersion: request.docVersion,
          });
          break;
        }
        case "completions": {
          const entries = handleCompletions(
            request.docId,
            request.pos,
            request.triggerCharacter,
            request.insideModuleSpecifier,
          );
          self.postMessage({
            type: "completionsResult",
            requestId: request.requestId,
            docId: request.docId,
            docVersion: request.docVersion,
            entries,
          });
          break;
        }
        case "completionDetails": {
          const details = handleCompletionDetails(
            request.docId,
            request.pos,
            request.entryName,
            request.source,
            request.data,
          );
          self.postMessage({
            type: "completionDetailsResult",
            requestId: request.requestId,
            docId: request.docId,
            docVersion: request.docVersion,
            details,
          });
          break;
        }
        case "diagnostics": {
          const diagnostics = handleDiagnostics(request.docId);
          self.postMessage({
            type: "diagnosticsResult",
            requestId: request.requestId,
            docId: request.docId,
            docVersion: request.docVersion,
            diagnostics,
          });
          break;
        }
        case "disposeDoc": {
          const fileName = docPaths.get(request.docId);
          if (fileName) {
            requireEnv().deleteFile(fileName);
            docPaths.delete(request.docId);
          }
          self.postMessage({ type: "ack", requestId: request.requestId, docId: request.docId, docVersion: 0 });
          break;
        }
        case "disposeAll": {
          for (const [docId, fileName] of docPaths) {
            requireEnv().deleteFile(fileName);
            docPaths.delete(docId);
          }
          self.postMessage({ type: "ack", requestId: request.requestId, docId: "", docVersion: 0 });
          break;
        }
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (request.type === "init") {
        self.postMessage({ type: "initError", requestId: request.requestId, message });
      } else {
        const docId = "docId" in request ? request.docId : undefined;
        self.postMessage({ type: "error", requestId: request.requestId, docId, message });
      }
    }
  })();
};

if (typeof self !== "undefined") {
  self.onmessage = handleWorkerMessage;
}
