// Page-side lifecycle for the shared ts-worker: a lazy singleton created at
// first fiddle activation, terminated on astro:before-swap, with every
// pending RPC rejected on destruction so a later activation always starts
// from a clean slate. Init failure (worker load or types.json fetch) OR a
// later worker crash both degrade to no-completions/no-ts-lints without
// breaking compile/run: every public method on this client always resolves
// (never rejects) once past construction, so no call site needs its own
// try/catch to stay safe. Reported once to the console.
import type { TsCompletionDetails, TsCompletionEntry, TsDiagnostic, TsWorkerRequest, TsWorkerResponse } from "./ts-protocol";

interface PendingRequest {
  resolve: (value: TsWorkerResponse) => void;
  reject: (reason: Error) => void;
}

export interface TsClient {
  registerDoc(docId: string, fileName: string, text: string): Promise<number>;
  updateDoc(docId: string, text: string): Promise<number>;
  completions(
    docId: string,
    docVersion: number,
    pos: number,
    triggerCharacter: string | undefined,
    insideModuleSpecifier: boolean,
  ): Promise<TsCompletionEntry[] | null>;
  completionDetails(
    docId: string,
    docVersion: number,
    pos: number,
    entryName: string,
    source: string | undefined,
    data: unknown,
  ): Promise<TsCompletionDetails | null>;
  diagnostics(docId: string, docVersion: number): Promise<TsDiagnostic[] | null>;
  disposeDoc(docId: string): void;
  ready: Promise<boolean>;
}

let singleton: TsClientInternal | null = null;

class TsClientInternal implements TsClient {
  private worker: Worker | null = null;
  private requestId = 0;
  private pending = new Map<number, PendingRequest>();
  private docVersions = new Map<string, number>();
  private destroyed = false;
  // Set on construction failure or a later worker crash — distinct from
  // `destroyed` (a deliberate teardown): both make `send` reject, but only
  // `disabled` is a degradation the client survives and keeps reporting
  // `ready` as settled-false for.
  private disabled = false;
  ready: Promise<boolean>;

  constructor(typesUrl: string, createWorker: () => Worker) {
    try {
      const worker = createWorker();
      this.worker = worker;
      worker.onmessage = (event: MessageEvent<TsWorkerResponse>) => this.handleMessage(event.data);
      // A worker script that fails to even load (404, CSP, syntax error in
      // the bundle) never reaches onmessage — this is the only signal for
      // that failure, and it can also fire well after a successful init if
      // the worker crashes mid-session.
      worker.onerror = (event: ErrorEvent) => this.disable(event.error ?? new Error(event.message));
      this.ready = this.init(typesUrl);
    } catch (error) {
      // Synchronous `new Worker(...)` construction can throw for real
      // (unsupported environment, blocked by CSP) — that must degrade the
      // same way an async init failure does, not propagate out of
      // getTsClient() and abort the caller's editor construction entirely.
      this.disable(error);
      this.ready = Promise.resolve(false);
    }
  }

  private disable(reason: unknown): void {
    if (this.disabled) return;
    this.disabled = true;
    const error = reason instanceof Error ? reason : new Error(String(reason));
    console.error(
      "[fiddle] TypeScript language service worker failed; completions and TS diagnostics are disabled for this page:",
      error,
    );
    for (const pending of this.pending.values()) pending.reject(error);
    this.pending.clear();
  }

  private handleMessage(response: TsWorkerResponse): void {
    const pending = this.pending.get(response.requestId);
    if (!pending) return;
    this.pending.delete(response.requestId);
    pending.resolve(response);
  }

  private nextRequestId(): number {
    this.requestId += 1;
    return this.requestId;
  }

  private send(request: TsWorkerRequest): Promise<TsWorkerResponse> {
    if (this.destroyed) return Promise.reject(new Error("ts-client: destroyed"));
    if (this.disabled || !this.worker) return Promise.reject(new Error("ts-client: disabled"));
    return new Promise((resolve, reject) => {
      this.pending.set(request.requestId, { resolve, reject });
      this.worker?.postMessage(request);
    });
  }

  private async init(typesUrl: string): Promise<boolean> {
    try {
      const response = await this.send({ type: "init", requestId: this.nextRequestId(), typesUrl });
      if (response.type === "initOk") return true;
      if (response.type === "initError") {
        console.error(`[fiddle] TypeScript language service failed to initialize: ${response.message}`);
        return false;
      }
      return false;
    } catch (error) {
      console.error("[fiddle] TypeScript language service failed to initialize:", error);
      return false;
    }
  }

  async registerDoc(docId: string, fileName: string, text: string): Promise<number> {
    const ok = await this.ready;
    const docVersion = 0;
    this.docVersions.set(docId, docVersion);
    if (!ok) return docVersion;
    try {
      await this.send({ type: "registerDoc", requestId: this.nextRequestId(), docId, docVersion, fileName, text });
    } catch {
      // Disabled mid-flight, or destroyed while this was in-flight — the
      // doc-version bookkeeping above already happened, so later calls for
      // this docId degrade the same way `!ok` does.
    }
    return docVersion;
  }

  async updateDoc(docId: string, text: string): Promise<number> {
    const ok = await this.ready;
    const docVersion = (this.docVersions.get(docId) ?? 0) + 1;
    this.docVersions.set(docId, docVersion);
    if (!ok) return docVersion;
    try {
      await this.send({ type: "updateDoc", requestId: this.nextRequestId(), docId, docVersion, text });
    } catch {
      // See registerDoc.
    }
    return docVersion;
  }

  async completions(
    docId: string,
    docVersion: number,
    pos: number,
    triggerCharacter: string | undefined,
    insideModuleSpecifier: boolean,
  ): Promise<TsCompletionEntry[] | null> {
    const ok = await this.ready;
    if (!ok || this.docVersions.get(docId) !== docVersion) return null;
    try {
      const response = await this.send({
        type: "completions",
        requestId: this.nextRequestId(),
        docId,
        docVersion,
        pos,
        triggerCharacter,
        insideModuleSpecifier,
      });
      if (response.type !== "completionsResult") return null;
      if (this.docVersions.get(docId) !== response.docVersion) return null;
      return response.entries;
    } catch {
      return null;
    }
  }

  async completionDetails(
    docId: string,
    docVersion: number,
    pos: number,
    entryName: string,
    source: string | undefined,
    data: unknown,
  ): Promise<TsCompletionDetails | null> {
    const ok = await this.ready;
    if (!ok || this.docVersions.get(docId) !== docVersion) return null;
    try {
      const response = await this.send({
        type: "completionDetails",
        requestId: this.nextRequestId(),
        docId,
        docVersion,
        pos,
        entryName,
        source,
        data,
      });
      if (response.type !== "completionDetailsResult") return null;
      if (this.docVersions.get(docId) !== response.docVersion) return null;
      return response.details;
    } catch {
      return null;
    }
  }

  async diagnostics(docId: string, docVersion: number): Promise<TsDiagnostic[] | null> {
    const ok = await this.ready;
    if (!ok || this.docVersions.get(docId) !== docVersion) return null;
    try {
      const response = await this.send({ type: "diagnostics", requestId: this.nextRequestId(), docId, docVersion });
      if (response.type !== "diagnosticsResult") return null;
      if (this.docVersions.get(docId) !== response.docVersion) return null;
      return response.diagnostics;
    } catch {
      return null;
    }
  }

  disposeDoc(docId: string): void {
    this.docVersions.delete(docId);
    if (this.destroyed || this.disabled) return;
    void this.send({ type: "disposeDoc", requestId: this.nextRequestId(), docId }).catch(() => {});
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    for (const pending of this.pending.values()) pending.reject(new Error("ts-client: destroyed"));
    this.pending.clear();
    this.docVersions.clear();
    this.worker?.terminate();
  }
}

export interface GetTsClientOptions {
  typesUrl: string;
  createWorker?: () => Worker;
}

// Lazy singleton: the first fiddle activation on a page creates the worker
// and starts loading types.json; every later activation (including a second
// fiddle on the same page) reuses it. `astro:before-swap` tears it down so a
// view transition never leaks a worker across page navigations.
export function getTsClient(options: GetTsClientOptions): TsClient {
  if (!singleton) {
    const createWorker =
      options.createWorker ?? (() => new Worker(new URL("./ts-worker.ts", import.meta.url), { type: "module" }));
    singleton = new TsClientInternal(options.typesUrl, createWorker);
    if (typeof document !== "undefined") {
      document.addEventListener(
        "astro:before-swap",
        () => {
          singleton?.destroy();
          singleton = null;
        },
        { once: true },
      );
    }
  }
  return singleton;
}

export function disposeTsClient(): void {
  singleton?.destroy();
  singleton = null;
}
