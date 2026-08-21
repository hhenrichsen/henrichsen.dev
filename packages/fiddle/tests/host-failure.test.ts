// @vitest-environment jsdom
//
// The compile worker and the harness iframe are both failure channels the
// host used to have no listener for: a 404'd/CSP-blocked worker or a frame
// that never handshakes left a fiddle that looked active and silently did
// nothing. Both now report through the same onError the harness's own error
// messages use, which the site routes into the output drawer.
import { describe, it, expect, vi, afterEach, beforeAll } from "vitest";
import { createFiddleHost } from "../src/host";
import type { FiddleVendorManifest } from "../src/manifest";

class FakeWorker {
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  posted: unknown[] = [];
  terminated = false;

  postMessage(message: unknown): void {
    this.posted.push(message);
  }

  terminate(): void {
    this.terminated = true;
  }

  crash(message: string): void {
    this.onerror?.({ message } as ErrorEvent);
  }
}

const MANIFEST: FiddleVendorManifest = {
  hash: "test-hash",
  stamp: "test-stamp",
  frameUrl: "/fiddle/frame.html",
  harnessUrl: "/fiddle/harness.js",
  typesUrl: "/fiddle/types.json",
  tsVersion: "5.9.3",
  importMap: { imports: { "@canvas-commons/core": "/fiddle/core.js" } },
};

// jsdom doesn't reflect HTMLIFrameElement.sandbox as a DOMTokenList; the
// host's `iframe.sandbox.add(...)` needs something to write to.
beforeAll(() => {
  if (document.createElement("iframe").sandbox) return;
  Object.defineProperty(HTMLIFrameElement.prototype, "sandbox", {
    configurable: true,
    get(this: HTMLIFrameElement) {
      const el = this;
      return {
        add(...tokens: string[]) {
          const current = (el.getAttribute("sandbox") ?? "").split(/\s+/).filter(Boolean);
          el.setAttribute("sandbox", [...new Set([...current, ...tokens])].join(" "));
        },
      };
    },
  });
});

interface Reported {
  kind: string;
  message: string;
}

function mount(handshakeTimeoutMs?: number) {
  const container = document.createElement("div");
  document.body.append(container);
  const errors: Reported[] = [];
  const worker = new FakeWorker();
  const host = createFiddleHost({
    container,
    manifest: MANIFEST,
    debounceMs: 0,
    handshakeTimeoutMs,
    createWorker: () => worker as unknown as Worker,
    onError: (kind, message) => errors.push({ kind, message }),
  });
  return { host, worker, errors, container };
}

afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = "";
});

describe("createFiddleHost — compile worker failure", () => {
  it("reports a worker that fails to instantiate through onError", () => {
    const { host, worker, errors } = mount();
    worker.crash("worker.js failed to evaluate");
    expect(errors).toHaveLength(1);
    expect(errors[0]!.kind).toBe("compile");
    expect(errors[0]!.message).toContain("worker.js failed to evaluate");
    host.dispose();
  });

  it("reports once, not per later edit", () => {
    const { host, worker, errors } = mount();
    worker.crash("boom");
    worker.crash("boom again");
    expect(errors).toHaveLength(1);
    host.dispose();
  });

  it("stops posting compile requests to a dead worker", () => {
    const { host, worker, errors } = mount();
    worker.crash("boom");
    const before = worker.posted.length;
    host.recompile("export default 1;");
    expect(worker.posted.length).toBe(before);
    expect(errors).toHaveLength(1);
    host.dispose();
  });
});

describe("createFiddleHost — harness handshake", () => {
  it("reports a frame that never handshakes once the deadline passes", () => {
    vi.useFakeTimers();
    const { host, errors } = mount(5000);
    expect(errors).toHaveLength(0);
    vi.advanceTimersByTime(5000);
    expect(errors).toHaveLength(1);
    expect(errors[0]!.kind).toBe("runtime");
    expect(errors[0]!.message).toContain(MANIFEST.frameUrl);
    host.dispose();
  });

  it("does not report after dispose", () => {
    vi.useFakeTimers();
    const { host, errors } = mount(5000);
    host.dispose();
    vi.advanceTimersByTime(5000);
    expect(errors).toHaveLength(0);
  });
});
