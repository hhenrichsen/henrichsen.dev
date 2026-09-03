/**
 * The presenter console: the same slides page under `?presenter`, laid out as
 * a second screen. It drives nothing of its own — deck.ts owns the keyboard
 * and the link, and both windows follow the one synced state.
 *
 * The next-step preview is a copy of a slide already in this document, so no
 * frame and no fetch is added; the copy is stripped of ids and of every
 * player hook, because a presenter screen is chrome, never a runtime.
 */
import {
  countLabel,
  elapsedOf,
  fillNotes,
  nextStep,
  paintSteps,
  resetTimer,
  stepsOf,
  toggleTimer,
  type DeckSlide,
  type DeckState,
  type PresenterView,
} from "./deck";

const TICK_MS = 500;

interface Console {
  bar: HTMLElement;
  nowPane: HTMLElement;
  nowFrame: HTMLElement;
  nextPane: HTMLElement;
  count: HTMLElement;
  clock: HTMLElement;
  elapsed: HTMLElement;
  pulse: HTMLElement;
  run: HTMLButtonElement;
  reset: HTMLButtonElement;
  nextLabel: HTMLElement;
  nextFrame: HTMLElement;
  notes: HTMLElement;
  notesPane: HTMLElement;
}

function el(tag: string, className: string, text = ""): HTMLElement {
  const node = document.createElement(tag);
  node.className = className;
  if (text) node.textContent = text;
  return node;
}

function key(label: string): HTMLButtonElement {
  const node = document.createElement("button");
  node.type = "button";
  node.className = "presenter__key";
  node.textContent = label;
  return node;
}

/** `4:07`, or `1:04:07` once a talk runs past the hour. */
function clockText(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(total / 3600);
  const seconds = String(total % 60).padStart(2, "0");
  const minutes = Math.floor(total / 60) % 60;
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${seconds}`
    : `${minutes}:${seconds}`;
}

/** A pane is a mono label over a 16:9 frame the stage or a copy sits inside. */
function pane(kind: string, label: HTMLElement): { box: HTMLElement; frame: HTMLElement } {
  const box = el("section", `presenter__pane presenter__pane--${kind}`);
  const frame = el("div", "presenter__frame");
  box.append(label, frame);
  return { box, frame };
}

function buildConsole(): Console {
  const count = el("span", "presenter__count");
  const pulse = el("span", "slide__tick presenter__pulse");
  const elapsed = el("span", "presenter__elapsed", "0:00");
  const run = key("Start");
  const reset = key("Reset");
  const clock = el("span", "presenter__clock");
  const timer = el("div", "presenter__timer");
  timer.append(pulse, elapsed, run, reset);
  const bar = el("header", "presenter__bar");
  bar.append(count, timer, clock);

  const now = pane("now", el("p", "presenter__label", "Now"));
  const nextLabel = el("p", "presenter__label", "Next");
  const next = pane("next", nextLabel);
  // The copy reads its scale off a stage of its own, exactly as the staged
  // slide does — same `--sf`, same container, one size smaller.
  const nextStage = el("div", "deck__stage");
  next.frame.append(nextStage);

  const notesPane = el("section", "presenter__pane presenter__pane--notes");
  const notes = el("div", "presenter__notes");
  notesPane.append(
    el("p", "presenter__label", "Notes"),
    el("p", "presenter__notes-empty", "No speaker notes for this slide."),
    notes,
  );

  return {
    bar,
    nowPane: now.box,
    nowFrame: now.frame,
    nextPane: next.box,
    count,
    clock,
    elapsed,
    pulse,
    run,
    reset,
    nextLabel,
    nextFrame: nextStage,
    notes,
    notesPane,
  };
}

/** A slide copied for the preview: no ids, no player hooks, no interaction. */
function preview(slide: DeckSlide, step: number): HTMLElement | null {
  const copy = slide.el.cloneNode(true);
  if (!(copy instanceof HTMLElement)) return null;
  copy.removeAttribute("id");
  for (const node of copy.querySelectorAll("[id]")) node.removeAttribute("id");
  // Read before the hooks come off: an animation's steps index the
  // fragments beside it, and the preview must paint them the same way.
  const steps = stepsOf(copy);
  for (const node of copy.querySelectorAll("[data-motion-canvas], [data-fiddle]")) {
    node.removeAttribute("data-motion-canvas");
    node.removeAttribute("data-fiddle");
  }
  copy.classList.add("is-current");
  copy.setAttribute("inert", "");
  copy.setAttribute("aria-hidden", "true");
  paintSteps(steps, step);
  return copy;
}

export function mountPresenter(deck: DeckState): PresenterView {
  const view = buildConsole();
  const stage = deck.stage;
  const home = stage ? { parent: stage.parentElement, next: stage.nextSibling } : null;
  if (stage) view.nowFrame.append(stage);
  deck.root.prepend(view.bar, view.nowPane, view.nextPane, view.notesPane);

  const documentTitle = document.title;
  document.title = `Presenter — ${documentTitle}`;

  const abort = new AbortController();
  const { signal } = abort;
  view.run.addEventListener("click", () => toggleTimer(deck), { signal });
  view.reset.addEventListener("click", () => resetTimer(deck), { signal });

  function paintClock(): void {
    const { running } = deck.timer;
    view.elapsed.textContent = clockText(elapsedOf(deck.timer));
    view.run.textContent = running ? "Pause" : "Start";
    view.run.setAttribute("aria-pressed", String(running));
    view.pulse.dataset.zone = running ? "current" : "ahead";
    view.clock.textContent = new Date().toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    });
  }

  function sync(): void {
    const current = deck.slides[deck.position];
    view.count.textContent = countLabel(deck, current);

    const step = nextStep(deck);
    const copy = step ? preview(step.slide, step.step) : null;
    view.nextFrame.replaceChildren(...(copy ? [copy] : []));
    view.nextLabel.textContent = !step
      ? "Next · end of deck"
      : step.withinSlide
        ? `Next · step ${step.step} of ${step.slide.steps.length}`
        : `Next · ${step.slide.count}`;

    fillNotes(view.notes, current.notes);
    if (current.notes) delete view.notesPane.dataset.empty;
    else view.notesPane.dataset.empty = "";
    paintClock();
  }

  const ticker = window.setInterval(paintClock, TICK_MS);

  return {
    sync,
    dispose(): void {
      window.clearInterval(ticker);
      abort.abort();
      document.title = documentTitle;
      if (stage && home?.parent) home.parent.insertBefore(stage, home.next);
      view.bar.remove();
      view.nowPane.remove();
      view.nextPane.remove();
      view.notesPane.remove();
    },
  };
}
