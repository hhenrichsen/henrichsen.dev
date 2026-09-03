/**
 * Stepping for a code tour (`:::tour`, @henrichsen.dev/code-shell).
 *
 * The server ships every step's view already rendered, so this only decides
 * which one is on show. Without it the plate is its final state plus the
 * captions as a numbered list — the whole tour, just not walked.
 */

import { deckActive, requestDeckStep } from "../slides/step-request";

export interface TourPlate {
  views: HTMLElement[];
  captions: HTMLElement[];
  dots: HTMLElement[];
  count: HTMLElement | null;
  caption: HTMLElement | null;
  prev: HTMLButtonElement | null;
  next: HTMLButtonElement | null;
}

export const TOUR_SELECTOR = "[data-tour][data-tour-steps]";

/** Steps the plate declares, read off the static attribute the build writes. */
export function tourStepCount(el: HTMLElement): number {
  return Math.max(1, Number(el.dataset.tourSteps ?? 1));
}

function read(el: HTMLElement): TourPlate {
  return {
    views: [...el.querySelectorAll<HTMLElement>(".code-tour__view")],
    captions: [...el.querySelectorAll<HTMLElement>(".code-tour__list > li")],
    dots: [...el.querySelectorAll<HTMLElement>("[data-tour-dot]")],
    count: el.querySelector<HTMLElement>("[data-tour-count]"),
    caption: el.querySelector<HTMLElement>("[data-tour-caption]"),
    prev: el.querySelector<HTMLButtonElement>("[data-tour-prev]"),
    next: el.querySelector<HTMLButtonElement>("[data-tour-next]"),
  };
}

/** The step the plate is parked on, 1-based. */
export function tourStep(el: HTMLElement): number {
  return Math.max(1, Number(el.dataset.tourStep ?? 1));
}

function handOver(
  button: HTMLButtonElement | null,
  fallback: HTMLButtonElement | null,
  off: boolean,
): void {
  if (!button) return;
  // Disabling the focused control drops the focus to the body, so the hand-off
  // has to be decided before the flag is set.
  const held = document.activeElement === button;
  button.disabled = off;
  if (off && held) fallback?.focus();
}

/**
 * Shows `step` (1-based, clamped). Marking the plate live is what hands the
 * caption over from the no-script list to the footer row.
 */
export function setTourStep(el: HTMLElement, step: number): void {
  const plate = read(el);
  const total = tourStepCount(el);
  const current = Math.min(Math.max(step, 1), total);

  el.dataset.tourLive = "";
  el.dataset.tourStep = String(current);
  for (const view of plate.views) {
    view.hidden = Number(view.dataset.step ?? 0) !== current;
  }
  plate.dots.forEach((dot, index) => {
    const position = index + 1;
    dot.dataset.zone =
      position < current ? "behind" : position === current ? "current" : "ahead";
    dot.setAttribute("aria-current", String(position === current));
  });
  if (plate.count) plate.count.textContent = `${current} / ${total}`;
  if (plate.caption) {
    plate.caption.innerHTML = plate.captions[current - 1]?.innerHTML ?? "";
  }
  // An end of the walk disables the control that reached it, so the keyboard
  // hands over to the one that is still live rather than dropping to the body.
  handOver(plate.prev, plate.next, current === 1);
  handOver(plate.next, plate.prev, current === total);
}

/** Walks to `step`, or asks the deck to, when the deck owns the step. */
function goToStep(el: HTMLElement, step: number): void {
  const view = Math.min(Math.max(step, 1), tourStepCount(el));
  if (requestDeckStep(el, view)) return;
  setTourStep(el, view);
}

function move(el: HTMLElement, delta: number): void {
  goToStep(el, tourStep(el) + delta);
}

let abort: AbortController | null = null;

export function initTours(): void {
  disposeTours();
  const plates = [...document.querySelectorAll<HTMLElement>(TOUR_SELECTOR)];
  if (plates.length === 0) return;

  abort = new AbortController();
  const { signal } = abort;

  // A deck stages its own tours as part of its step order, so parking every
  // plate at step one here would fight it for the staged slide.
  if (!deckActive()) {
    for (const plate of plates) setTourStep(plate, 1);
  }

  document.addEventListener(
    "click",
    (event) => {
      if (!(event.target instanceof Element)) return;
      const el = event.target.closest<HTMLElement>(TOUR_SELECTOR);
      if (!el) return;
      const dot = event.target.closest<HTMLElement>("[data-tour-dot]");
      if (dot) {
        goToStep(el, Number(dot.dataset.tourDot ?? 1));
        return;
      }
      if (event.target.closest("[data-tour-next]")) move(el, 1);
      else if (event.target.closest("[data-tour-prev]")) move(el, -1);
    },
    { signal },
  );

  document.addEventListener(
    "keydown",
    (event) => {
      if (deckActive() || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
      const target = event.target;
      const el = target instanceof Element ? target.closest<HTMLElement>(TOUR_SELECTOR) : null;
      if (!el) return;
      event.preventDefault();
      move(el, event.key === "ArrowRight" ? 1 : -1);
    },
    { signal },
  );
}

export function disposeTours(): void {
  abort?.abort();
  abort = null;
}
