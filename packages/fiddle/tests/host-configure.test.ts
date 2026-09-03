// @vitest-environment jsdom
//
// The harness renders at `size × resolutionScale`, and the host is the only
// side that can see the preview box and the screen's device pixel ratio — so
// the scale rides the `configure` message, both before the first run and
// again whenever it changes.
import { describe, it, expect, afterEach, beforeAll, vi } from "vitest";
import { createFiddleHost } from "../src/host";
import { DEFAULT_RENDER_SIZE } from "../src/protocol";
import type { HostToHarnessMessage } from "../src/protocol";
import type { FiddleVendorManifest } from "../src/manifest";

const MANIFEST: FiddleVendorManifest = {
  hash: "test-hash",
  stamp: "test-stamp",
  frameUrl: "/fiddle/frame.html",
  harnessUrl: "/fiddle/harness.js",
  typesUrl: "/fiddle/types.json",
  tsVersion: "5.9.3",
  importMap: { imports: { "@canvas-commons/core": "/fiddle/core.js" } },
};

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

class FakeWorker {
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  postMessage(): void {}
  terminate(): void {}
}

// Completes the port handshake the harness normally performs, and collects
// everything the host sends over the transferred port.
function mount(resolutionScale?: number) {
  const container = document.createElement("div");
  document.body.append(container);
  const host = createFiddleHost({
    container,
    manifest: MANIFEST,
    width: 1600,
    height: 900,
    resolutionScale,
    debounceMs: 0,
    createWorker: () => new FakeWorker() as unknown as Worker,
  });

  const frameWindow = container.querySelector("iframe")!.contentWindow!;
  let harnessPort: MessagePort | null = null;
  frameWindow.postMessage = ((
    _data: unknown,
    _origin: string,
    transfer?: Transferable[],
  ) => {
    harnessPort = (transfer?.[0] as MessagePort) ?? null;
  }) as typeof frameWindow.postMessage;

  const ready = new MessageEvent("message", { data: { type: "ready" } });
  Object.defineProperty(ready, "source", { value: frameWindow });
  window.dispatchEvent(ready);

  const received: HostToHarnessMessage[] = [];
  harnessPort!.onmessage = (event: MessageEvent<HostToHarnessMessage>) =>
    received.push(event.data);
  harnessPort!.start();

  // Port delivery is a task, not a microtask, so every read waits for the
  // messages it expects rather than for one tick.
  const settled = async (count: number): Promise<HostToHarnessMessage[]> => {
    await vi.waitFor(() => expect(received.length).toBeGreaterThanOrEqual(count));
    return received;
  };

  return { host, settled };
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("createFiddleHost — configure", () => {
  it("sends the render size and scale before any run", async () => {
    const { host, settled } = mount(1.75);
    expect(await settled(1)).toEqual([
      { type: "configure", width: 1600, height: 900, resolutionScale: 1.75 },
    ]);
    host.dispose();
  });

  it("defaults to an unscaled render", async () => {
    const { host, settled } = mount();
    const [message] = await settled(1);
    expect(message).toMatchObject({ resolutionScale: 1 });
    host.dispose();
  });

  it("re-sends on a scale change, and only on a change", async () => {
    const { host, settled } = mount(1);
    host.setResolutionScale(2);
    host.setResolutionScale(2);
    const messages = await settled(2);
    expect(messages.filter((m) => m.type === "configure")).toEqual([
      { type: "configure", width: 1600, height: 900, resolutionScale: 1 },
      { type: "configure", width: 1600, height: 900, resolutionScale: 2 },
    ]);
    host.dispose();
  });
});

describe("DEFAULT_RENDER_SIZE", () => {
  it("is the 16:9 size a fence gets when it declares none", () => {
    expect(DEFAULT_RENDER_SIZE).toEqual({ width: 1920, height: 1080 });
  });
});
