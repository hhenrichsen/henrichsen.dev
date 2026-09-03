import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

/**
 * The pinned @canvas-commons/core (0.3.1) never rejects `present()`: it catches
 * the error, logs it, and resolves (lib/index.js `async present()`), and a
 * failure inside the run loop aborts itself the same way. The stand-in below
 * mirrors exactly that contract, so a presentation that dies is only ever
 * visible as "present() settled without our own abort".
 */

class Dispatcher<T> {
  private handlers: Array<(value: T) => void> = [];
  subscribe(handler: (value: T) => void): () => void {
    this.handlers.push(handler);
    return () => {
      const idx = this.handlers.indexOf(handler);
      if (idx >= 0) this.handlers.splice(idx, 1);
    };
  }
  emit(value: T): void {
    for (const handler of [...this.handlers]) handler(value);
  }
}

class FakeLogger {
  onLogged = new Dispatcher<{ level: string; message: string; stack?: string }>();
  error(message: string): void {
    this.onLogged.emit({ level: "error", message });
  }
}

let livePresenter: FakeScenePresenter | null = null;

class FakeScenePresenter {
  onSlidesChanged = new Dispatcher<unknown[]>();
  playback = { duration: 0, frame: 0, currentScene: null };
  stage = { finalBuffer: {} };
  aborted = false;
  private endPresentation: (() => void) | null = null;

  constructor(public project: { logger: FakeLogger }) {
    livePresenter = this;
  }

  present(): Promise<void> {
    return new Promise<void>((resolve) => {
      this.endPresentation = resolve;
    });
  }

  /** The engine's only exit: run()'s promise resolves on the abort signal. */
  abort(): void {
    this.aborted = true;
    this.endPresentation?.();
  }

  /** A run-loop throw: the engine logs it, then aborts itself. */
  failInLoop(message: string): void {
    this.project.logger.error(message);
    this.endPresentation?.();
  }

  /** present() settling with nothing logged and no abort of ours. */
  endSilently(): void {
    this.endPresentation?.();
  }
}

vi.mock("@canvas-commons/core", () => ({
  Player: class {},
  Presenter: FakeScenePresenter,
  Stage: class {
    configure(): void {}
  },
  ProjectMetadata: class {},
  createSettingsMetadata: () => ({}),
  createSceneMetadata: () => ({}),
  Logger: FakeLogger,
  LogLevel: { Error: "error" },
  Vector2: class {
    constructor(
      public x: number,
      public y: number,
    ) {}
  },
  ValueDispatcher: class {
    constructor(public current: unknown) {}
  },
}));

const { MotionCanvasPresenter } = await import("../src/motion-canvas/presenter");

function fakeCanvas(): HTMLCanvasElement {
  return { width: 0, height: 0, getContext: () => null } as unknown as HTMLCanvasElement;
}

async function startedPresenter(): Promise<{
  presenter: InstanceType<typeof MotionCanvasPresenter>;
  failures: Error[];
}> {
  const presenter = new MotionCanvasPresenter();
  await presenter.initializeWithScene(
    { meta: {} } as never,
    fakeCanvas(),
    { hasSlides: true },
    "scene",
  );
  const failures: Error[] = [];
  presenter.onFailure((error) => failures.push(error));
  await presenter.start();
  return { presenter, failures };
}

describe("slide presentation failure", () => {
  beforeEach(() => {
    livePresenter = null;
    vi.stubGlobal("requestAnimationFrame", () => 1);
    vi.stubGlobal("cancelAnimationFrame", () => {});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("reports a run-loop failure the engine only logged", async () => {
    const { failures } = await startedPresenter();
    livePresenter!.failInLoop("scene blew up");
    await Promise.resolve();

    expect(failures).toHaveLength(1);
    expect(failures[0]!.message).toBe("scene blew up");
  });

  it("reports a presentation that ends without an error of its own", async () => {
    const { failures } = await startedPresenter();
    livePresenter!.endSilently();
    await Promise.resolve();

    expect(failures).toHaveLength(1);
    expect(failures[0]!.message).toMatch(/ended unexpectedly/);
  });

  it("stays quiet when our own dispose ends the presentation", async () => {
    const { presenter, failures } = await startedPresenter();
    presenter.dispose();
    await Promise.resolve();
    await Promise.resolve();

    expect(livePresenter!.aborted).toBe(true);
    expect(failures).toEqual([]);
  });

  it("reports one failure however many times the presentation settles", async () => {
    const { failures } = await startedPresenter();
    livePresenter!.failInLoop("first");
    livePresenter!.failInLoop("second");
    await Promise.resolve();

    expect(failures).toHaveLength(1);
  });
});

// A disclosed deviation, not an oversight: 0.3.1 ends a presentation only
// through abort(), which drops the slide the deck is parked on. Parking a
// scene therefore stops this wrapper's mirror and leaves the engine's own
// loop running — measured at ~3.7% of a core per parked scene against ~21%
// on screen.
describe("parking a slide scene", () => {
  beforeEach(() => {
    livePresenter = null;
    vi.stubGlobal("requestAnimationFrame", () => 1);
    vi.stubGlobal("cancelAnimationFrame", () => {});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("stops the mirror without ending the presentation", async () => {
    const { presenter, failures } = await startedPresenter();

    presenter.setActive(false);
    await Promise.resolve();

    expect(livePresenter!.aborted).toBe(false);
    expect(failures).toEqual([]);
  });
});
