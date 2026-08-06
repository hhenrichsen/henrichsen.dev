// Unit tests for ts-client.ts's lifecycle/state machine, using an
// injectable worker factory (the same pattern host.ts's FiddleHostOptions
// exposes for the Babel compile worker) instead of a real browser Worker.
import { describe, it, expect, afterEach } from "vitest";
import { getTsClient, disposeTsClient } from "../src/ts-client";
import type { TsWorkerRequest, TsWorkerResponse } from "../src/ts-protocol";

class FakeWorker {
  onmessage: ((event: { data: TsWorkerResponse }) => void) | null = null;
  onerror: ((event: { error?: Error; message: string }) => void) | null = null;
  posted: TsWorkerRequest[] = [];
  terminated = false;

  postMessage(message: TsWorkerRequest): void {
    this.posted.push(message);
  }

  terminate(): void {
    this.terminated = true;
  }

  respond(response: TsWorkerResponse): void {
    this.onmessage?.({ data: response });
  }

  crash(error: Error): void {
    this.onerror?.({ error, message: error.message });
  }
}

function respondInit(worker: FakeWorker): void {
  const initRequest = worker.posted.find((r) => r.type === "init");
  expect(initRequest).toBeTruthy();
  worker.respond({ type: "initOk", requestId: initRequest!.requestId, tsVersion: "5.9.3" });
}

// Every public ts-client method is async and starts with `await this.ready`
// — even an already-resolved `ready` defers the rest of the method by at
// least one microtask tick, so the corresponding postMessage() doesn't land
// on the fake worker synchronously. Polls a few ticks rather than assuming
// exactly one, since the number of intervening `await`s isn't this test's
// contract to pin down.
async function waitForRequest(
  worker: FakeWorker,
  predicate: (r: TsWorkerRequest) => boolean,
): Promise<TsWorkerRequest> {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const found = worker.posted.find(predicate);
    if (found) return found;
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  throw new Error("Expected request was never posted to the fake worker");
}

async function registerAndAck(client: ReturnType<typeof getTsClient>, worker: FakeWorker, docId: string, fileName: string, text: string): Promise<number> {
  const promise = client.registerDoc(docId, fileName, text);
  const request = await waitForRequest(worker, (r) => r.type === "registerDoc" && r.docId === docId);
  worker.respond({ type: "ack", requestId: request.requestId, docId, docVersion: 0 });
  return promise;
}

async function updateAndAck(client: ReturnType<typeof getTsClient>, worker: FakeWorker, docId: string, text: string): Promise<number> {
  const promise = client.updateDoc(docId, text);
  const request = await waitForRequest(worker, (r) => r.type === "updateDoc" && r.docId === docId);
  worker.respond({ type: "ack", requestId: request.requestId, docId, docVersion: (request as { docVersion: number }).docVersion });
  return promise;
}

afterEach(() => {
  disposeTsClient();
});

describe("ts-client — instance-scoped docs (item 3)", () => {
  it("two docs constructed from identical source edit independently", async () => {
    let worker!: FakeWorker;
    const client = getTsClient({
      typesUrl: "/types.json",
      createWorker: () => {
        worker = new FakeWorker();
        return worker as unknown as Worker;
      },
    });
    respondInit(worker);
    expect(await client.ready).toBe(true);

    const SAME_SOURCE = "const shared = 1;";
    const versionA = await registerAndAck(client, worker, "hash-1", "/fiddles/hash-1/index.tsx", SAME_SOURCE);
    const versionB = await registerAndAck(client, worker, "hash-2", "/fiddles/hash-2/index.tsx", SAME_SOURCE);
    expect(versionA).toBe(0);
    expect(versionB).toBe(0);

    // Edit only the first instance.
    const updatedVersionA = await updateAndAck(client, worker, "hash-1", "const shared = 2;");
    expect(updatedVersionA).toBe(1);

    // A completions request for the SECOND instance, still at its original
    // version, must not be treated as stale by the first instance's bump —
    // if the two collided in the client's version map (the bug this
    // instance-scoping fixes), this would resolve null.
    const completionsPromiseB = client.completions("hash-2", 0, 5, undefined, false);
    const completionsRequest = await waitForRequest(
      worker,
      (r) => r.type === "completions" && r.docId === "hash-2",
    );
    worker.respond({
      type: "completionsResult",
      requestId: completionsRequest.requestId,
      docId: "hash-2",
      docVersion: 0,
      entries: [{ name: "shared", kind: "const", sortText: "1" }],
    });
    const resultB = await completionsPromiseB;
    expect(resultB).not.toBeNull();
    expect(resultB?.[0]?.name).toBe("shared");

    // Instance A's stale-relative-to-itself version (0, before the edit)
    // is correctly rejected — proves the version bump above actually
    // landed on hash-1 and didn't leak onto hash-2.
    const staleA = await client.completions("hash-1", 0, 5, undefined, false);
    expect(staleA).toBeNull();
  });
});

describe("ts-client — worker failure degradation (item 4)", () => {
  it("a synchronous Worker construction throw disables the client instead of propagating", async () => {
    const client = getTsClient({
      typesUrl: "/types.json",
      createWorker: () => {
        throw new Error("Worker construction blocked by CSP");
      },
    });
    expect(await client.ready).toBe(false);
    // Every public method resolves (never rejects/hangs) once disabled.
    await expect(client.registerDoc("x", "/x", "code")).resolves.toBe(0);
    await expect(client.completions("x", 0, 0, undefined, false)).resolves.toBeNull();
    await expect(client.diagnostics("x", 0)).resolves.toBeNull();
  });

  it("a worker crash mid-session rejects pending RPCs and disables future ones", async () => {
    let worker!: FakeWorker;
    const client = getTsClient({
      typesUrl: "/types.json",
      createWorker: () => {
        worker = new FakeWorker();
        return worker as unknown as Worker;
      },
    });
    respondInit(worker);
    expect(await client.ready).toBe(true);

    await registerAndAck(client, worker, "doc", "/doc", "code");

    // A request in flight when the crash happens must resolve (not hang)
    // rather than reject out to the caller — completions()/diagnostics()
    // etc. always resolve.
    const pending = client.diagnostics("doc", 0);
    worker.crash(new Error("worker.js failed to evaluate"));
    await expect(pending).resolves.toBeNull();

    // Every call issued AFTER the crash also resolves null immediately,
    // without waiting on a worker that will never answer again.
    await expect(client.completions("doc", 0, 0, undefined, false)).resolves.toBeNull();
    await expect(client.diagnostics("doc", 0)).resolves.toBeNull();
  });
});
