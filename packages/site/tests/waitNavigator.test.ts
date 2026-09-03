import { describe, it, expect, vi } from "vitest";
import { createWaitNavigator } from "../src/motion-canvas/wait-navigator";
import type { WaitScene } from "../src/motion-canvas/wait-navigator";

/**
 * A scene whose seeks settle only when the test says so, so a second request
 * can genuinely arrive while the first is still in flight.
 */
function fakeScene(
  waitCount: number,
  options: { reducedMotion?: boolean; start?: number } = {},
) {
  const waitIds = Array.from({ length: waitCount }, (_, i) => `wait-${i}`);
  let at = options.start ?? 0;
  let waiting = true;
  const inFlight: Array<{ id: string; settle: () => void }> = [];
  const advances: number[] = [];

  const scene: WaitScene = {
    waitIds,
    waitIndex: () => (waiting ? at : Math.min(at + 1, waitIds.length - 1)),
    currentId: () => waitIds[at] ?? null,
    seek: (id) =>
      new Promise<void>((resolve) => {
        inFlight.push({
          id,
          settle: () => {
            at = waitIds.indexOf(id);
            waiting = true;
            resolve();
          },
        });
      }),
    advance: () => {
      advances.push(at + 1);
      waiting = false;
    },
    cancelAdvance: () => {
      waiting = true;
    },
    reducedMotion: () => options.reducedMotion ?? false,
  };

  return {
    scene,
    advances,
    seeks: () => inFlight.map((entry) => entry.id),
    /** Settles the oldest unsettled seek, as the engine would. */
    async settleOldest(): Promise<void> {
      const next = inFlight.shift();
      next?.settle();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    },
    parkedAt: () => at,
  };
}

describe("wait navigator", () => {
  // Back then forward, faster than the engine follows: the engine still
  // reports the wait it started on, so asking it where the scene is answers
  // for the request before last.
  it("returns to the wait it started on rather than letting the backward seek win", async () => {
    const world = fakeScene(4, { start: 2 });
    const nav = createWaitNavigator(world.scene);

    nav.goTo(1);
    nav.goTo(2);
    while (world.seeks().length > 0) await world.settleOldest();

    expect(world.parkedAt()).toBe(2);
  });

  it("lands on the last request when a reversal overtakes a seek in flight", async () => {
    const world = fakeScene(4);
    const nav = createWaitNavigator(world.scene);

    nav.goTo(3);
    nav.goTo(1);
    nav.goTo(3);
    while (world.seeks().length > 0) await world.settleOldest();

    expect(world.parkedAt()).toBe(3);
  });

  it("re-seeks when a settled seek left the scene somewhere else", async () => {
    const world = fakeScene(4);
    const nav = createWaitNavigator(world.scene);

    nav.goTo(3);
    nav.goTo(0);
    while (world.seeks().length > 0) await world.settleOldest();

    expect(world.parkedAt()).toBe(0);
  });

  it("plays forward for the very next wait rather than seeking to it", () => {
    const world = fakeScene(4);
    createWaitNavigator(world.scene).goTo(1);

    expect(world.advances).toEqual([1]);
    expect(world.seeks()).toEqual([]);
  });

  it("seeks rather than plays under reduced motion", () => {
    const world = fakeScene(4, { reducedMotion: true });
    createWaitNavigator(world.scene).goTo(1);

    expect(world.advances).toEqual([]);
    expect(world.seeks()).toEqual(["wait-1"]);
  });

  it("replays a request made before the scene had any waits", async () => {
    const world = fakeScene(0);
    const nav = createWaitNavigator(world.scene);
    nav.goTo(2);
    expect(world.seeks()).toEqual([]);

    const ready = fakeScene(4);
    const readyNav = createWaitNavigator(ready.scene);
    readyNav.goTo(2);
    await ready.settleOldest();
    expect(ready.parkedAt()).toBe(2);
  });

  it("settles without looping when the scene is already on the target", async () => {
    const world = fakeScene(4);
    const nav = createWaitNavigator(world.scene);
    const seek = vi.spyOn(world.scene, "seek");

    nav.goTo(2);
    await world.settleOldest();
    nav.goTo(2);

    expect(seek).toHaveBeenCalledTimes(1);
    expect(world.parkedAt()).toBe(2);
  });
});
