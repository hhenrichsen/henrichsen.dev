/**
 * Deck mode for a lecture's slides page.
 *
 * The page ships every slide stacked and readable; this chunk stages one at
 * a time, lights the footer rail, and takes the keyboard and touch. Nothing
 * here builds DOM — the server already did — so the two modes can never
 * disagree about what a slide contains.
 */

import { setTourStep, TOUR_SELECTOR, tourStepCount } from "../tour/steps";
import { presentation } from "../icons";
import { iconMarkup } from "../icons/markup";
import { DECK_STEP_EVENT } from "./step-request";
import type { DeckStepRequest } from "./step-request";

/**
 * One within-slide step. A fragment reveals itself; an animation step plays
 * a motion-canvas scene on to its next `beginSlide()` wait; a tour step walks
 * a code plate to its next view. They share one run, ordered by where they
 * sit in the slide.
 */
export type DeckStep =
  | { kind: "fragment"; el: HTMLElement }
  | { kind: "animation"; el: HTMLElement; wait: number }
  | { kind: "tour"; el: HTMLElement; view: number };

export interface DeckSlide {
  el: HTMLElement;
  track: number;
  index: number;
  /** 1-based position in the deck, as `util/slides.ts` numbered it. */
  ordinal: number;
  id: string;
  count: string;
  steps: DeckStep[];
  /** Motion-canvas figures on the slide, whether or not they carry steps. */
  animations: HTMLElement[];
  /** Blocks the stage scales, because they cannot reflow — see `fitBlocks`. */
  fits: HTMLElement[];
  notes: HTMLElement | null;
}

/** One horizontal track in the rail: a solid block, or its verticals as ticks. */
interface DeckSegment {
  el: HTMLElement;
  track: number;
  block: HTMLElement | null;
  ticks: HTMLElement[];
}

/** The talk clock. `base` banks the paused runs; `since` times the live one. */
export interface TimerSnapshot {
  started: boolean;
  running: boolean;
  base: number;
  since: number | null;
}

/** The presenter window's console, mounted from a sibling chunk. */
export interface PresenterView {
  sync(): void;
  dispose(): void;
}

/** What the next advance will show. */
export interface NextStep {
  slide: DeckSlide;
  step: number;
  /** True when the advance stays on the current slide and only steps it. */
  withinSlide: boolean;
}

/** Every window on one deck: a channel keyed by path, and an id to skip echoes. */
interface DeckLink {
  id: string;
  channel: BroadcastChannel;
}

type DeckMessage =
  | { kind: "hello"; from: string }
  | {
      kind: "state";
      from: string;
      revision: number;
      slide: string;
      step: number;
      timer: TimerSnapshot;
    };

export interface DeckState {
  root: HTMLElement;
  stage: HTMLElement | null;
  slides: DeckSlide[];
  segments: DeckSegment[];
  countEl: HTMLElement | null;
  notesEl: HTMLElement | null;
  notesBody: HTMLElement | null;
  position: number;
  step: number;
  zoomed: boolean;
  abort: AbortController;
  overflow: string;
  resize: ResizeObserver | null;
  link: DeckLink | null;
  timer: TimerSnapshot;
  presenter: PresenterView | null;
  presenterWindow: Window | null;
  /** Set while a peer's state is being applied, so it is not echoed back. */
  applying: boolean;
  /**
   * Lamport clock over this deck's windows. Every local paint takes the next
   * value; a peer's state is adopted only when it is newer, ties going to the
   * higher link id so both windows pick the same winner.
   */
  revision: number;
  /** The move in flight, when the browser gives the deck view transitions. */
  moving: ViewTransition | null;
  /** Invalidates a view transition's update callback once the move is over. */
  moveGeneration: number;
  /** Sweep for the class-based move, when it does not. */
  sweep: number;
  /** Idle countdown that hides the animation overlay's control band. */
  overlayTimer: number;
}

const SWIPE_MIN_PX = 48;
const SWIPE_MAX_OFF_AXIS_PX = 60;
const ZOOM_SCALE = 2;

/**
 * Blocks that cannot reflow to the stage — KaTeX sets its boxes once, and a
 * stepwise's panes are set by their longest line. The stage scales them
 * instead, so they fill the measure rather than stretching across it.
 */
const FIT_SELECTOR = ".katex-display, .derivation, .stepwise";
/** Ceiling on growth: past this a two-line formula outruns the prose beside it. */
const FIT_MAX = 2.4;
const FIT_MIN = 0.25;
/** A scale this close to 1 is not worth the reflow. */
const FIT_EPSILON = 0.03;

let state: DeckState | null = null;

/**
 * The slide id a `#…` fragment names. An invalid percent escape decodes to
 * nothing rather than throwing: a malformed hash lands the deck on its first
 * slide instead of stranding it half built.
 */
export function fragmentId(hash: string): string {
  const raw = hash.startsWith("#") ? hash.slice(1) : hash;
  try {
    return decodeURIComponent(raw);
  } catch {
    return "";
  }
}

const STEP_SELECTOR = `.fragment, [data-motion-canvas][data-mc-steps], ${TOUR_SELECTOR}`;

/**
 * The slide's steps in document order. A scene with N waits, and a tour with
 * N views, each contribute N-1 steps: entering the slide already parks them
 * at the first one. Both counts come off static attributes the build writes
 * (`data-mc-steps` from the poster manifest, `data-tour-steps` from the
 * tour's own markup), so they hold before any chunk is loaded.
 */
export function stepsOf(slide: HTMLElement): DeckStep[] {
  const steps: DeckStep[] = [];
  for (const el of slide.querySelectorAll<HTMLElement>(STEP_SELECTOR)) {
    if (el.classList.contains("fragment")) {
      if (el.parentElement?.closest(".fragment")) continue;
      steps.push({ kind: "fragment", el });
      continue;
    }
    if (el.dataset.tourSteps !== undefined) {
      const views = tourStepCount(el);
      for (let view = 2; view <= views; view++) steps.push({ kind: "tour", el, view });
      continue;
    }
    const waits = Number(el.dataset.mcSteps ?? 0);
    for (let wait = 1; wait < waits; wait++) steps.push({ kind: "animation", el, wait });
  }
  return steps;
}

/**
 * The step at which `el` reaches `target` — a tour view or a scene wait. A
 * child's opening state is reached before any of its own steps, so a target
 * with no step of its own lands on the first one the child owns.
 */
export function stepForChild(
  steps: DeckStep[],
  el: HTMLElement,
  target: number,
): number | null {
  let opening: number | null = null;
  for (const [index, entry] of steps.entries()) {
    if (entry.kind === "fragment" || entry.el !== el) continue;
    opening ??= index;
    if ((entry.kind === "tour" ? entry.view : entry.wait) === target) return index + 1;
  }
  return opening;
}

/** The wait a scene should sit at once `step` steps of the slide are done. */
function waitAt(steps: DeckStep[], figure: HTMLElement, step: number): number {
  let wait = 0;
  steps.forEach((entry, index) => {
    if (entry.kind === "animation" && entry.el === figure && index < step) wait = entry.wait;
  });
  return wait;
}

/** Top-level fit targets only: a display block inside a derivation is one. */
function fitsOf(slide: HTMLElement): HTMLElement[] {
  return [...slide.querySelectorAll<HTMLElement>(FIT_SELECTOR)].filter(
    (block) => block.parentElement?.closest(FIT_SELECTOR) == null,
  );
}

function read(root: HTMLElement): DeckSlide[] {
  return [...root.querySelectorAll<HTMLElement>(".slide")].map((el, position) => ({
    el,
    track: Number(el.dataset.track ?? 1),
    index: Number(el.dataset.index ?? 1),
    ordinal: Number(el.dataset.ordinal ?? position + 1),
    id: el.id,
    count: el.dataset.count ?? String(position + 1),
    steps: stepsOf(el),
    animations: [...el.querySelectorAll<HTMLElement>("[data-motion-canvas]")],
    fits: fitsOf(el),
    notes: el.querySelector<HTMLElement>(".slide__notes"),
  }));
}

function readSegments(root: HTMLElement): DeckSegment[] {
  return [...root.querySelectorAll<HTMLElement>(".deck__seg")].map((el) => ({
    el,
    track: Number(el.dataset.track ?? 1),
    block: el.querySelector<HTMLElement>(".deck__seg-block"),
    ticks: [...el.querySelectorAll<HTMLElement>(".deck__tick")],
  }));
}

type Zone = "behind" | "current" | "ahead";

function zoneOf(position: number, current: number): Zone {
  return position < current ? "behind" : position === current ? "current" : "ahead";
}

/** `5.3 / 6.6` — the denominator mirrors whatever shape the numerator took. */
export function countLabel(deck: DeckState, current: DeckSlide): string {
  const tracks = new Set(deck.slides.map((slide) => slide.track)).size;
  const depth = deck.slides.filter((slide) => slide.track === current.track).length;
  return `${current.count} / ${depth > 1 ? `${tracks}.${depth}` : tracks}`;
}

function renderRail(deck: DeckState, current: DeckSlide): void {
  for (const segment of deck.segments) {
    const zone = zoneOf(segment.track, current.track);
    if (segment.block) segment.block.dataset.zone = zone;
    if (zone === "current" && segment.ticks.length > 1) segment.el.dataset.open = "";
    else delete segment.el.dataset.open;
    segment.ticks.forEach((tick, position) => {
      tick.dataset.zone = zone === "current" ? zoneOf(position, current.index - 1) : zone;
    });
  }
}

/** Copies a slide's `.slide__notes` children into a panel body. */
export function fillNotes(body: HTMLElement, source: HTMLElement | null): void {
  body.replaceChildren(...(source ? [...source.cloneNode(true).childNodes] : []));
}

function renderNotes(deck: DeckState, current: DeckSlide): void {
  const { notesEl, notesBody } = deck;
  if (!notesEl || !notesBody) return;
  fillNotes(notesBody, current.notes);
  if (current.notes) delete notesEl.dataset.empty;
  else notesEl.dataset.empty = "";
}

/**
 * Paints a step run at `step`: fragments shown behind it, current at it,
 * unset ahead; every tour walked to the view the run has reached.
 */
export function paintSteps(steps: DeckStep[], step: number): void {
  const tours = new Map<HTMLElement, number>();
  steps.forEach((entry, index) => {
    if (entry.kind === "tour") {
      const reached = index < step ? entry.view : (tours.get(entry.el) ?? 1);
      tours.set(entry.el, reached);
      return;
    }
    if (entry.kind !== "fragment") return;
    if (index < step - 1) entry.el.dataset.fragment = "shown";
    else if (index === step - 1) entry.el.dataset.fragment = "current";
    else delete entry.el.dataset.fragment;
  });
  for (const [el, view] of tours) setTourStep(el, view);
}

/** Room inside a padded box. */
function innerHeight(box: HTMLElement): number {
  const style = getComputedStyle(box);
  return (
    box.clientHeight -
    Number.parseFloat(style.paddingTop) -
    Number.parseFloat(style.paddingBottom)
  );
}

/** Height the in-flow children of `box` take, their margins included. */
function flowHeight(box: HTMLElement): number {
  let total = 0;
  for (const child of box.children) {
    if (!(child instanceof HTMLElement)) continue;
    const style = getComputedStyle(child);
    if (style.position === "absolute" || style.display === "none") continue;
    total +=
      child.getBoundingClientRect().height +
      Number.parseFloat(style.marginTop) +
      Number.parseFloat(style.marginBottom);
  }
  return total;
}

/** The width a block would take if nothing constrained it. */
function naturalWidth(block: HTMLElement): number {
  block.style.width = "max-content";
  const width = block.getBoundingClientRect().width;
  block.style.width = "";
  return width;
}

/**
 * Scales the staged slide's un-reflowable blocks to the stage: up until one
 * axis runs out, down so a wide derivation never spills. Every pass measures
 * from a reset, so a resize and a fullscreen land on the same answer.
 */
function fitBlocks(deck: DeckState): void {
  const current = deck.slides[deck.position];
  for (const block of current.fits) block.style.zoom = "";
  if (deck.root.dataset.mode !== "deck" || current.fits.length === 0) return;

  const region = current.el.querySelector<HTMLElement>(".slide__content");
  if (!region) return;
  const slack = (innerHeight(region) - flowHeight(region)) / current.fits.length;

  for (const block of current.fits) {
    const parent = block.parentElement;
    if (!parent) continue;
    const style = getComputedStyle(parent);
    const available =
      parent.clientWidth -
      Number.parseFloat(style.paddingLeft) -
      Number.parseFloat(style.paddingRight);
    const natural = naturalWidth(block);
    const height = block.getBoundingClientRect().height;
    if (natural <= 0 || height <= 0 || available <= 0) continue;
    const scale = Math.min(available / natural, (height + slack) / height, FIT_MAX);
    if (Math.abs(scale - 1) > FIT_EPSILON) {
      block.style.zoom = String(Math.max(scale, FIT_MIN));
    }
  }
}

/* ---- plates that outrun the stage ---- */

/**
 * Frames that keep a bar and can give the rest of their box to a scroll.
 * These are the only elements a stage can squeeze silently: their
 * `overflow: hidden` drops the automatic minimum size every other flex item
 * has, so they shrink below their content instead of overflowing.
 */
const PLATE_SELECTOR = ".code-shell, .terminal, .code-tour";
/** The one region each of those frames scrolls. */
const PLATE_BODY_SELECTOR = ".code-shell__body, .terminal__body, .code-tour__views";

function clearPlates(slide: HTMLElement): void {
  const marked = slide.querySelectorAll<HTMLElement>(
    "[data-plate-fill], [data-plate-body], [data-plate-scroll]",
  );
  for (const el of marked) {
    delete el.dataset.plateFill;
    delete el.dataset.plateBody;
    delete el.dataset.plateScroll;
  }
  delete slide.querySelector<HTMLElement>(".slide__body")?.dataset.scroll;
}

/** Content a box holds but does not show. */
function clipped(box: HTMLElement): number {
  return box.scrollHeight - box.clientHeight;
}

/**
 * Whole lines still below a scrolled body's fold, for the band's count. The
 * measure comes off the code element inside: a frame's `pre` leaves its own
 * line-height at `normal` and sets the rhythm one level down.
 */
function hiddenLines(body: HTMLElement): number {
  const overflow = clipped(body);
  if (overflow < 1) return 0;
  const line = Number.parseFloat(getComputedStyle(body.firstElementChild ?? body).lineHeight);
  if (!Number.isFinite(line) || line <= 0) return 0;
  return Math.max(1, Math.round(overflow / line));
}

/**
 * A slide never clips what a reader cannot reach. A frame the stage has
 * squeezed — it is a flex item, so it shrinks and hides the rest behind its
 * own `overflow: hidden` — gives its body the scroll instead; whatever no
 * frame owns, the slide's body scrolls itself.
 */
function fitPlates(deck: DeckState): void {
  const current = deck.slides[deck.position].el;
  clearPlates(current);
  const region = current.querySelector<HTMLElement>(".slide__body");
  const content = current.querySelector<HTMLElement>(".slide__content");
  if (deck.root.dataset.mode !== "deck" || !region || !content) return;

  for (const body of current.querySelectorAll<HTMLElement>(PLATE_BODY_SELECTOR)) {
    const plate = body.closest<HTMLElement>(PLATE_SELECTOR);
    if (!plate || !content.contains(plate)) continue;
    if (clipped(plate) < 1 && clipped(body) < 1) continue;
    body.dataset.plateBody = "";
    for (let el: HTMLElement | null = plate; el && el !== content; el = el.parentElement) {
      el.dataset.plateFill = "";
    }
    const lines = hiddenLines(body);
    if (lines > 0) plate.dataset.plateScroll = `${lines} more line${lines === 1 ? "" : "s"}`;
  }

  if (clipped(region) >= 1) region.dataset.scroll = "";
}

/* ---- motion-canvas scenes the deck steps ---- */

type McRuntime = typeof import("../motion-canvas/runtime");

let runtimeChunk: Promise<McRuntime> | null = null;

/** True once the engine chunk has run — the deck can then reach every scene. */
function runtimeLive(): boolean {
  return "__mcInstances" in window;
}

/** Puts one scene where the deck stands, whoever activated it. */
function classifyAnimation(
  deck: DeckState,
  runtime: McRuntime,
  figure: HTMLElement,
): void {
  const handle = runtime.deckAnimationFor(figure);
  if (!handle) return;
  const slide = deck.slides.find((entry) => entry.animations.includes(figure));
  if (!slide || slide !== deck.slides[deck.position]) {
    handle.leave();
    return;
  }
  handle.enter(waitAt(slide.steps, figure, deck.step));
}

function applyAnimations(deck: DeckState, runtime: McRuntime): void {
  const current = deck.slides[deck.position];
  for (const slide of deck.slides) {
    for (const figure of slide.animations) {
      if (runtime.deckAnimationFor(figure)) {
        classifyAnimation(deck, runtime, figure);
        continue;
      }
      // Activation lands through watchDeckAnimations, whether this asked for
      // it or the eager fast path already had — so it is classified either
      // way, and an activation that finishes after the deck has moved on is
      // stopped rather than left running.
      if (slide !== current) continue;
      void runtime.activateContainer(figure, false).catch((error: unknown) => {
        console.error("[slides] Failed to activate a slide animation:", error);
      });
    }
  }
}

/**
 * Hands every scene on the deck its state: the current slide's play or step
 * to where the deck stands, everything else releases its update loop. The
 * engine chunk is only fetched once a slide carrying a scene is staged, and
 * never in a presenter window — that one mirrors the deck as chrome.
 */
function syncAnimations(deck: DeckState): void {
  if (deck.root.dataset.presenter !== undefined) return;
  if (deck.slides[deck.position].animations.length === 0 && !runtimeLive()) return;
  runtimeChunk ??= import("../motion-canvas/runtime");
  void runtimeChunk
    .then((runtime) => {
      if (state !== deck) return;
      runtime.watchDeckAnimations((figure) => {
        if (state === deck) classifyAnimation(deck, runtime, figure);
      });
      applyAnimations(deck, runtime);
    })
    .catch((error: unknown) => {
      console.error("[slides] Failed to load the motion-canvas chunk:", error);
      runtimeChunk = null;
    });
}

/* ---- the fullscreen animation overlay ---- */

/** Stillness that drops the band, so the media letterboxes as little as it can. */
const OVERLAY_IDLE_MS = 2000;

/** The staged slide when it is a bare animation, which is the only overlay. */
function overlaySlide(deck: DeckState): HTMLElement | null {
  const el = deck.slides[deck.position].el;
  return el.classList.contains("slide--animation") ? el : null;
}

/** A paused player, or a control the reader is on, keeps the band up. */
function overlayHeld(slide: HTMLElement): boolean {
  const focused = document.activeElement;
  if (focused instanceof HTMLElement && focused !== document.body && slide.contains(focused)) {
    return true;
  }
  return slide.querySelector('.mc-play-btn[aria-label="Play"]') !== null;
}

function showOverlay(deck: DeckState): void {
  window.clearTimeout(deck.overlayTimer);
  const slide = overlaySlide(deck);
  if (!slide) return;
  delete slide.dataset.overlay;
  deck.overlayTimer = window.setTimeout(() => {
    if (state !== deck) return;
    if (overlayHeld(slide)) showOverlay(deck);
    else slide.dataset.overlay = "hidden";
  }, OVERLAY_IDLE_MS);
}

function render(deck: DeckState): void {
  const current = deck.slides[deck.position];
  for (const slide of deck.slides) {
    slide.el.classList.toggle("is-current", slide === current);
    if (slide !== current) delete slide.el.dataset.overlay;
  }
  paintSteps(current.steps, deck.step);
  syncAnimations(deck);
  showOverlay(deck);
  renderRail(deck, current);
  renderNotes(deck, current);
  fitBlocks(deck);
  fitPlates(deck);
  if (deck.countEl) deck.countEl.textContent = countLabel(deck, current);
  // The state has to ride along: the site's router ignores a popstate whose
  // entry carries none, so a null here strands a Back into the deck on the
  // deck's URL with the previous page's DOM.
  if (current.id) history.replaceState(history.state, "", `#${current.id}`);
  publish(deck);
  deck.presenter?.sync();
}

/** RevealZoom's gesture: alt-click magnifies about the cursor, again restores. */
function toggleZoom(deck: DeckState, at: { x: number; y: number } | null): void {
  const { stage } = deck;
  if (!stage) return;
  if (deck.zoomed || !at) {
    stage.style.transform = "";
    stage.style.transformOrigin = "";
    deck.zoomed = false;
    delete deck.root.dataset.zoomed;
    return;
  }
  const box = stage.getBoundingClientRect();
  stage.style.transformOrigin = `${at.x - box.left}px ${at.y - box.top}px`;
  stage.style.transform = `scale(${ZOOM_SCALE})`;
  deck.zoomed = true;
  deck.root.dataset.zoomed = "";
}

function toggleNotes(deck: DeckState): void {
  if (deck.notesEl) deck.notesEl.hidden = !deck.notesEl.hidden;
}

/* ---- moves: the deck animates along the axis it travelled ---- */

/** The edge the arriving slide comes in from. */
export type MoveEdge = "right" | "left" | "down" | "up";

/** Where a slide sits in the deck: its track across, its ordinal down. */
export interface SlidePlace {
  track: number;
  ordinal: number;
}

/**
 * A move reads its axis off the two slides, not off the key that asked for
 * it, so a rail click and a deep link travel the way the arrows would.
 */
export function moveEdge(from: SlidePlace, to: SlidePlace): MoveEdge | null {
  if (from.ordinal === to.ordinal) return null;
  if (from.track !== to.track) return to.track > from.track ? "right" : "left";
  return to.ordinal > from.ordinal ? "down" : "up";
}

/** Matches `--deck-move` in slides.css; the e2e holds the two together. */
const MOVE_MS = 300;
const STAGE_NAME = "deck-stage";
/** Name and class of a travelling pair — the site's `.vt-travel` vocabulary. */
const MORPH_NAME = "deck-morph";

/** Text reduced to what survives a re-render, so two slides can be compared. */
function slugKey(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/**
 * What a slide can hand to its neighbour: elements whose identity is stable
 * across slides — a heading, a named code plate, a picture, a figure chip.
 */
function morphTargets(slide: HTMLElement): Map<string, HTMLElement> {
  const found = new Map<string, HTMLElement>();
  const claim = (kind: string, identity: string, el: HTMLElement): void => {
    const key = `${kind}:${identity}`;
    if (identity !== "" && !found.has(key)) found.set(key, el);
  };
  for (const heading of slide.querySelectorAll<HTMLElement>("h1, h2, h3, h4, h5, h6")) {
    const text = heading.querySelector(".heading-text")?.textContent ?? heading.textContent;
    claim("heading", slugKey(text ?? ""), heading);
  }
  for (const shell of slide.querySelectorAll<HTMLElement>(".code-shell")) {
    claim("file", slugKey(shell.querySelector(".code-shell__title")?.textContent ?? ""), shell);
  }
  for (const image of slide.querySelectorAll<HTMLImageElement>("img[src]")) {
    claim("src", new URL(image.src, location.href).pathname, image);
  }
  for (const chip of slide.querySelectorAll<HTMLElement>(".figure-number")) {
    claim("figure", slugKey(chip.textContent ?? ""), chip);
  }
  return found;
}

function pairMorphs(from: HTMLElement, to: HTMLElement): [HTMLElement, HTMLElement][] {
  const arriving = morphTargets(to);
  const pairs: [HTMLElement, HTMLElement][] = [];
  for (const [key, leaving] of morphTargets(from)) {
    const match = arriving.get(key);
    if (match) pairs.push([leaving, match]);
  }
  return pairs;
}

function nameStage(el: HTMLElement): void {
  el.style.setProperty("view-transition-name", STAGE_NAME);
  el.dataset.vt = "";
}

function nameMorph(el: HTMLElement, index: number): void {
  el.style.setProperty("view-transition-name", `${MORPH_NAME}-${index}`);
  el.style.setProperty("view-transition-class", MORPH_NAME);
  el.dataset.vt = "";
}

/** A static page must never carry deck names the site's router could collide with. */
function clearNames(deck: DeckState): void {
  for (const el of deck.root.querySelectorAll<HTMLElement>("[data-vt]")) {
    el.style.removeProperty("view-transition-name");
    el.style.removeProperty("view-transition-class");
    delete el.dataset.vt;
  }
}

function endMove(deck: DeckState): void {
  const view = deck.moving;
  deck.moving = null;
  // skipTransition() drops the animation but still runs a callback that has
  // not fired yet, so the move is retired by generation as well.
  deck.moveGeneration += 1;
  view?.skipTransition();
  window.clearTimeout(deck.sweep);
  for (const el of deck.root.querySelectorAll<HTMLElement>("[data-enter], [data-leave]")) {
    delete el.dataset.enter;
    delete el.dataset.leave;
  }
  clearNames(deck);
  delete document.documentElement.dataset.deckMove;
}

/** The console is an instrument, not a show, and a reader may ask for stillness. */
function motionOff(deck: DeckState): boolean {
  return (
    deck.root.dataset.presenter !== undefined ||
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function move(deck: DeckState, from: DeckSlide, to: DeckSlide, edge: MoveEdge): void {
  document.documentElement.dataset.deckMove = edge;

  if (typeof document.startViewTransition !== "function") {
    render(deck);
    from.el.dataset.leave = edge;
    to.el.dataset.enter = edge;
    deck.sweep = window.setTimeout(() => endMove(deck), MOVE_MS);
    return;
  }

  const pairs = pairMorphs(from.el, to.el);
  nameStage(from.el);
  pairs.forEach(([leaving], index) => nameMorph(leaving, index));

  // A move paints a frame later than it was asked for, so a peer's state stays
  // marked as applying until it has landed and cannot be echoed back.
  const applying = deck.applying;
  const generation = ++deck.moveGeneration;
  const view = document.startViewTransition(() => {
    if (state !== deck || deck.moveGeneration !== generation) return;
    deck.applying = applying;
    render(deck);
    deck.applying = false;
    clearNames(deck);
    nameStage(to.el);
    pairs.forEach(([, arriving], index) => nameMorph(arriving, index));
  });
  deck.moving = view;
  void view.finished
    .catch(() => undefined)
    .finally(() => {
      if (deck.moving === view) endMove(deck);
    });
}

/**
 * Moves to a slide by flat position, resetting the fragment step. The deck's
 * own state lands at once and only the paint is deferred, so keys pressed
 * faster than the stage can animate still compose.
 */
function goTo(deck: DeckState, position: number, step = 0): void {
  if (position < 0 || position >= deck.slides.length) return;
  endMove(deck);
  const from = deck.slides[deck.position];
  const to = deck.slides[position];
  const edge = moveEdge(from, to);
  deck.position = position;
  deck.step = step;
  if (edge && !motionOff(deck)) move(deck, from, to, edge);
  else render(deck);
}

/** First slide of the track `direction` steps away, or the deck's own edge. */
function trackJump(deck: DeckState, direction: 1 | -1): void {
  const track = deck.slides[deck.position].track + direction;
  const found = deck.slides.findIndex((slide) => slide.track === track);
  const target = found === -1 ? (direction === 1 ? deck.slides.length - 1 : 0) : found;
  if (target !== deck.position) goTo(deck, target);
}

/** One step forward: the next fragment, then the next slide. */
function advance(deck: DeckState): void {
  const step = nextStep(deck);
  if (!step) return;
  if (!step.withinSlide) {
    goTo(deck, deck.position + 1);
    return;
  }
  deck.step = step.step;
  render(deck);
}

function retreat(deck: DeckState): void {
  if (deck.step > 0) {
    deck.step -= 1;
    render(deck);
    return;
  }
  const previous = deck.position - 1;
  if (previous < 0) return;
  goTo(deck, previous, deck.slides[previous].steps.length);
}

/**
 * A tour or scene control asking to be moved. The deck answers by stepping
 * itself, so the rail, the peer windows and the scene all agree afterwards.
 */
function takeStepRequest(deck: DeckState, request: DeckStepRequest): void {
  const current = deck.slides[deck.position];
  if (!current.el.contains(request.el)) return;
  const step = stepForChild(current.steps, request.el, request.target);
  if (step === null || step === deck.step) return;
  startTimer(deck);
  deck.step = step;
  render(deck);
}

/** What the next advance will show, or null at the end of the deck. */
export function nextStep(deck: DeckState): NextStep | null {
  const current = deck.slides[deck.position];
  if (deck.step < current.steps.length) {
    return { slide: current, step: deck.step + 1, withinSlide: true };
  }
  const next = deck.slides[deck.position + 1];
  return next ? { slide: next, step: 0, withinSlide: false } : null;
}

/* ---- the link: every window on one deck, keyed by its path ---- */

function channelKey(): string {
  return `deck:${location.pathname}`;
}

function openLink(deck: DeckState): DeckLink | null {
  if (typeof BroadcastChannel === "undefined") return null;
  const link: DeckLink = {
    id: Math.random().toString(36).slice(2),
    channel: new BroadcastChannel(channelKey()),
  };
  link.channel.addEventListener(
    "message",
    (event: MessageEvent<DeckMessage>) => {
      const message = event.data;
      if (message.from === link.id) return;
      if (message.kind === "hello") publish(deck);
      else receive(deck, message);
    },
    { signal: deck.abort.signal },
  );
  return link;
}

function publish(deck: DeckState): void {
  if (!deck.link || deck.applying) return;
  deck.revision += 1;
  const message: DeckMessage = {
    kind: "state",
    from: deck.link.id,
    revision: deck.revision,
    slide: deck.slides[deck.position].id,
    step: deck.step,
    timer: deck.timer,
  };
  deck.link.channel.postMessage(message);
}

/**
 * Two windows that move at once each hold state the other never saw. Later
 * wins; an even race is broken by link id, which both windows read the same
 * way, so they land together instead of swapping. A window that has not moved
 * yet has nothing to defend and takes whatever it is told.
 */
export function accepts(
  deck: { revision: number; link: { id: string } | null },
  message: { revision: number; from: string },
): boolean {
  if (deck.revision === 0) return true;
  if (message.revision !== deck.revision) return message.revision > deck.revision;
  return message.from > (deck.link?.id ?? "");
}

function receive(deck: DeckState, message: Extract<DeckMessage, { kind: "state" }>): void {
  if (!accepts(deck, message)) return;
  const position = deck.slides.findIndex((slide) => slide.id === message.slide);
  deck.revision = Math.max(deck.revision, message.revision);
  deck.applying = true;
  deck.timer = message.timer;
  stashTimer(deck);
  if (position === -1) render(deck);
  else goTo(deck, position, message.step);
  deck.applying = false;
}

/* ---- the talk clock ---- */

const IDLE_TIMER: TimerSnapshot = { started: false, running: false, base: 0, since: null };

export function elapsedOf(timer: TimerSnapshot): number {
  return timer.base + (timer.running && timer.since !== null ? Date.now() - timer.since : 0);
}

function timerKey(): string {
  return `timer:${channelKey()}`;
}

function isTimerSnapshot(value: unknown): value is TimerSnapshot {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.started === "boolean" &&
    typeof record.running === "boolean" &&
    typeof record.base === "number" &&
    (record.since === null || typeof record.since === "number")
  );
}

/** A presenter window opened mid-talk inherits the clock through this stash. */
function restoreTimer(): TimerSnapshot {
  try {
    const raw = sessionStorage.getItem(timerKey());
    const value: unknown = raw === null ? null : JSON.parse(raw);
    return isTimerSnapshot(value) ? value : IDLE_TIMER;
  } catch {
    return IDLE_TIMER;
  }
}

function stashTimer(deck: DeckState): void {
  try {
    sessionStorage.setItem(timerKey(), JSON.stringify(deck.timer));
  } catch {
    // Storage off — the clock still runs, it just does not survive a reopen.
  }
}

export function setTimer(deck: DeckState, next: TimerSnapshot): void {
  deck.timer = next;
  stashTimer(deck);
  publish(deck);
  deck.presenter?.sync();
}

export function resetTimer(deck: DeckState): void {
  setTimer(deck, IDLE_TIMER);
}

export function toggleTimer(deck: DeckState): void {
  const elapsed = elapsedOf(deck.timer);
  setTimer(
    deck,
    deck.timer.running
      ? { started: true, running: false, base: elapsed, since: null }
      : { started: true, running: true, base: elapsed, since: Date.now() },
  );
}

/** The first advance of the talk starts the clock; a reset arms it again. */
function startTimer(deck: DeckState): void {
  if (deck.timer.started) return;
  setTimer(deck, { started: true, running: true, base: 0, since: Date.now() });
}

/* ---- the presenter window ---- */

/** The second screen is this same page under `?presenter`. */
function isPresenterWindow(): boolean {
  return new URLSearchParams(location.search).has("presenter");
}

function presentButton(deck: DeckState): HTMLElement | null {
  return deck.root.querySelector<HTMLElement>("[data-deck-present]");
}

function openPresenter(deck: DeckState): void {
  if (deck.presenter) return;
  const button = presentButton(deck);
  if (deck.presenterWindow && !deck.presenterWindow.closed) {
    deck.presenterWindow.focus();
    return;
  }
  const url = new URL(location.href);
  url.searchParams.set("presenter", "");
  deck.presenterWindow = window.open(
    url,
    `presenter:${channelKey()}`,
    "popup=1,width=1280,height=840",
  );
  if (!button) return;
  // A blocked pop-up returns null and says nothing; the rail says it instead.
  if (deck.presenterWindow) {
    delete button.dataset.blocked;
    button.innerHTML = PRESENT_ICON;
  } else {
    button.dataset.blocked = "";
    button.textContent = "Allow pop-ups";
  }
}

/** The rail's Present control shows the icon, or says what to allow. */
const PRESENT_ICON = iconMarkup(presentation);

const NAV_KEYS = new Set(["ArrowRight", "ArrowLeft", "ArrowDown", "ArrowUp", " ", "Home", "End"]);

const TEXT_ENTRY = new Set(["INPUT", "TEXTAREA", "SELECT"]);

/**
 * True when the focused control answers `key` itself, so the deck must not
 * also take it: Space activates a button, a slider owns the arrows, and text
 * entry owns everything. A key nothing focused claims is the deck's.
 */
export function controlClaimsKey(target: HTMLElement, key: string): boolean {
  if (target.isContentEditable || TEXT_ENTRY.has(target.tagName)) return true;
  if (target.tagName === "BUTTON") return key === " ";
  return target.getAttribute("role") === "slider" && key !== " ";
}

function onKey(deck: DeckState, event: KeyboardEvent): void {
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  const target = event.target;
  if (target instanceof HTMLElement && controlClaimsKey(target, event.key)) return;
  showOverlay(deck);
  if (NAV_KEYS.has(event.key)) startTimer(deck);
  switch (event.key) {
    case "ArrowRight":
      trackJump(deck, 1);
      break;
    case "ArrowLeft":
      trackJump(deck, -1);
      break;
    case "ArrowDown":
      goTo(deck, deck.position + 1);
      break;
    case "ArrowUp":
      goTo(deck, deck.position - 1);
      break;
    case " ":
      if (event.shiftKey) retreat(deck);
      else advance(deck);
      break;
    case "Home":
      goTo(deck, 0);
      break;
    case "End":
      goTo(deck, deck.slides.length - 1);
      break;
    case "f":
    case "F":
      deck.root.querySelector<HTMLElement>(".deck__fullscreen")?.click();
      break;
    case "s":
    case "S":
      toggleNotes(deck);
      break;
    case "p":
    case "P":
      openPresenter(deck);
      break;
    case "Escape":
      if (!deck.zoomed) return;
      toggleZoom(deck, null);
      break;
    default:
      return;
  }
  event.preventDefault();
}

/** Pointer, focus and key activity keep the animation overlay's band up. */
function bindOverlay(deck: DeckState): void {
  const { signal } = deck.abort;
  const wake = (): void => showOverlay(deck);
  for (const type of ["pointermove", "pointerdown", "focusin"] as const) {
    deck.root.addEventListener(type, wake, { passive: true, signal });
  }
  // The overlay's step buttons ARE the deck's step, so the deck takes their
  // click before the controls element can move the scene on its own.
  deck.root.addEventListener(
    "click",
    (event) => {
      const target = event.target;
      const button = target instanceof Element ? target.closest("button") : null;
      if (!button || overlaySlide(deck)?.contains(button) !== true) return;
      const label = button.getAttribute("aria-label");
      if (label === "Next slide") advance(deck);
      else if (label === "Previous slide") retreat(deck);
      else return;
      event.preventDefault();
      event.stopPropagation();
    },
    { capture: true, signal },
  );
}

function bindSwipe(deck: DeckState): void {
  let start: { x: number; y: number } | null = null;
  const { signal } = deck.abort;
  deck.root.addEventListener(
    "touchstart",
    (event) => {
      const touch = event.changedTouches[0];
      start = touch ? { x: touch.clientX, y: touch.clientY } : null;
    },
    { passive: true, signal },
  );
  deck.root.addEventListener(
    "touchend",
    (event) => {
      const touch = event.changedTouches[0];
      if (!start || !touch) return;
      const dx = touch.clientX - start.x;
      const dy = touch.clientY - start.y;
      start = null;
      if (Math.abs(dx) < SWIPE_MIN_PX || Math.abs(dy) > SWIPE_MAX_OFF_AXIS_PX) return;
      trackJump(deck, dx < 0 ? 1 : -1);
    },
    { passive: true, signal },
  );
}

/** Upgrades the stacked page to deck mode. Idempotent per page load. */
export function initSlideDeck(): void {
  disposeSlideDeck();
  const root = document.querySelector<HTMLElement>(".deck[data-deck]");
  if (!root) return;
  const slides = read(root);
  if (slides.length === 0) return;

  const deck: DeckState = {
    root,
    stage: root.querySelector<HTMLElement>(".deck__stage"),
    slides,
    segments: readSegments(root),
    countEl: root.querySelector<HTMLElement>("[data-deck-count]"),
    notesEl: root.querySelector<HTMLElement>("[data-deck-notes]"),
    notesBody: root.querySelector<HTMLElement>("[data-deck-notes-body]"),
    position: 0,
    step: 0,
    zoomed: false,
    abort: new AbortController(),
    overflow: document.documentElement.style.overflow,
    resize: null,
    link: null,
    timer: restoreTimer(),
    presenter: null,
    presenterWindow: null,
    applying: true,
    revision: 0,
    moving: null,
    moveGeneration: 0,
    sweep: 0,
    overlayTimer: 0,
  };
  state = deck;
  deck.link = openLink(deck);

  root.dataset.mode = "deck";
  if (isPresenterWindow()) root.dataset.presenter = "";
  document.documentElement.dataset.deckActive = "";
  document.documentElement.style.overflow = "hidden";

  const { signal } = deck.abort;
  document.addEventListener("keydown", (event) => onKey(deck, event), { signal });
  window.addEventListener("hashchange", () => landOnHash(deck), { signal });
  // The rail's links are the deep-link ids, but the site's router owns
  // same-page anchors and lands them without a hashchange, so the deck reads
  // the href itself.
  root.querySelector(".deck__rail")?.addEventListener(
    "click",
    (event) => {
      const target = event.target;
      const link = target instanceof Element ? target.closest("a[href^='#']") : null;
      const id = fragmentId(link?.getAttribute("href") ?? "");
      const position = deck.slides.findIndex((slide) => slide.id === id);
      if (position === -1) return;
      event.preventDefault();
      goTo(deck, position);
    },
    { signal },
  );
  root.addEventListener(
    DECK_STEP_EVENT,
    (event) => takeStepRequest(deck, (event as CustomEvent<DeckStepRequest>).detail),
    { signal },
  );
  presentButton(deck)?.addEventListener("click", () => openPresenter(deck), { signal });
  deck.stage?.addEventListener(
    "click",
    (event) => {
      if (!event.altKey) return;
      event.preventDefault();
      toggleZoom(deck, { x: event.clientX, y: event.clientY });
    },
    { signal },
  );
  // A throttled tab runs no animation frames, so a scene activated while it
  // was in the background never reached the wait the deck asked for. Coming
  // back to the front asks for it again.
  document.addEventListener(
    "visibilitychange",
    () => {
      if (document.visibilityState === "visible") syncAnimations(deck);
    },
    { signal },
  );
  bindSwipe(deck);
  bindOverlay(deck);
  bindStageSize(deck);

  // Landing is not a move: it neither animates, nor announces where its own
  // hash put it — a window joining mid-talk asks the others where the deck is.
  deck.position = slideAtHash(deck);
  render(deck);
  deck.applying = false;
  if (deck.link) deck.link.channel.postMessage({ kind: "hello", from: deck.link.id });

  if (isPresenterWindow()) {
    void import("./presenter")
      .then((mod) => {
        if (state !== deck) return;
        deck.presenter = mod.mountPresenter(deck);
        deck.presenter.sync();
      })
      .catch((error: unknown) => {
        console.error("[slides] Failed to load the presenter chunk:", error);
      });
  }

  // KaTeX boxes settle only once its fonts are in, and the fit is measured
  // off those boxes.
  void document.fonts?.ready.then(() => {
    if (state !== deck) return;
    fitBlocks(deck);
    fitPlates(deck);
  });
}

/** Re-fits on every stage size the deck is given: resize, rotate, fullscreen. */
function bindStageSize(deck: DeckState): void {
  const { stage } = deck;
  if (!stage) return;
  let width = 0;
  let height = 0;
  deck.resize = new ResizeObserver(() => {
    const box = stage.getBoundingClientRect();
    if (Math.abs(box.width - width) < 1 && Math.abs(box.height - height) < 1) return;
    width = box.width;
    height = box.height;
    fitBlocks(deck);
    fitPlates(deck);
  });
  deck.resize.observe(stage);
}

/** The slide the URL fragment names, or the one already staged. */
function slideAtHash(deck: DeckState): number {
  const target = deck.slides.findIndex((slide) => slide.id === fragmentId(location.hash));
  return target === -1 ? deck.position : target;
}

/** Stages whatever slide the URL fragment names, or the first one. */
function landOnHash(deck: DeckState): void {
  goTo(deck, slideAtHash(deck));
}

export function disposeSlideDeck(): void {
  if (!state) return;
  endMove(state);
  window.clearTimeout(state.overlayTimer);
  for (const slide of state.slides) delete slide.el.dataset.overlay;
  state.presenter?.dispose();
  state.presenter = null;
  state.abort.abort();
  state.link?.channel.close();
  state.link = null;
  state.resize?.disconnect();
  for (const slide of state.slides) {
    for (const block of slide.fits) block.style.zoom = "";
    clearPlates(slide.el);
  }
  toggleZoom(state, null);
  if (state.notesEl) state.notesEl.hidden = true;
  state.root.dataset.mode = "doc";
  delete state.root.dataset.presenter;
  delete document.documentElement.dataset.deckActive;
  document.documentElement.style.overflow = state.overflow;
  state = null;
}
