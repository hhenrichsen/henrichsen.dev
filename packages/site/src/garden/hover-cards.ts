import { externalKey, type GardenExternal, type GardenShard } from "./shard";
import { anchoredBox, HOVER_CLOSE_MS, HOVER_OPEN_MS, HOVER_QUERY } from "../popovers/anchored";

// Rich previews for garden links. Every string the card shows is typeset and
// cut to length in the build's shard (util/gardenShard.ts), so this module is
// a lookup and a render — BaseLayout's facade owns the shard fetch and hands
// it in. The module is imported on the first hover intent and never before,
// and the links work as links without it.

/**
 * Matches the facade's selector in BaseLayout — the whole trigger surface:
 * links into the garden, and bare external links in the running prose.
 */
export const GARDEN_TRIGGER = 'a.garden-link, .e-content a[href^="http"]';

/**
 * Chrome an external link can sit in that already names where it goes: a
 * plate's own header, a figure's caption, a footnote row, a generated
 * section. A card there would repeat what the reader can see.
 */
export const GARDEN_SKIP =
  ".transclude, .prose-figure, .figure-block, .mc-figure, .fiddle-figure, .derivation," +
  " .code-shell, .terminal, .footnotes, .footnote-note, .backlinks, .mentions";

const CARD_WIDTH_PX = 340;
const CARD_OFFSET_PX = 10;
const VIEWPORT_INSET_PX = 16;
const CARD_ID = "garden-card";

type CardKind = "internal" | "heading" | "external";

interface CardContent {
  kind: CardKind;
  /** Mono kicker runs, joined by separator glyphs. */
  kicker: string[];
  /** The glyph between kicker runs: `·` for a list, `›` for a breadcrumb. */
  kickerSeparator: string;
  title?: string;
  excerpt: string;
  meta?: string;
}

/** Resolves the page's shard, which the facade has usually already fetched. */
export type GardenShardLoader = () => Promise<GardenShard | null>;

let loadShard: GardenShardLoader | null = null;
let card: HTMLElement | null = null;
let openTrigger: HTMLAnchorElement | null = null;
/** The link the next card belongs to, from the moment it is asked for. */
let wantedTrigger: HTMLAnchorElement | null = null;
let openTimer = 0;
let closeTimer = 0;
let bound = false;

function externalContent(source: GardenExternal): CardContent {
  return {
    kind: "external",
    kicker: [source.domain, "EXTERNAL"],
    kickerSeparator: "·",
    ...(source.title ? { title: source.title } : {}),
    excerpt: source.quote,
    ...(source.retrieved ? { meta: `RETRIEVED ${source.retrieved}` } : {}),
  };
}

function contentFor(trigger: HTMLAnchorElement, data: GardenShard): CardContent | null {
  const url = new URL(trigger.href, window.location.href);
  if (url.origin !== window.location.origin) {
    const key = externalKey(url.href);
    const source = key ? data.external[key] : undefined;
    return source ? externalContent(source) : null;
  }

  const entry =
    data.entries[url.pathname] ?? data.entries[url.pathname.replace(/\/+$/, "")] ?? undefined;
  if (!entry) return null;

  const heading = url.hash ? entry.headings[decodeURIComponent(url.hash.slice(1))] : undefined;
  if (heading) {
    return {
      kind: "heading",
      kicker: [entry.title.toUpperCase(), `§ ${heading.text.toUpperCase()}`],
      kickerSeparator: "›",
      excerpt: heading.excerpt,
      meta: heading.meta,
    };
  }

  const { card: entryCard } = entry;
  if (!entryCard) return null;
  return {
    kind: "internal",
    kicker: [
      entryCard.collection,
      entryCard.date,
      ...(entryCard.readingTime ? [entryCard.readingTime] : []),
    ],
    kickerSeparator: "·",
    title: entry.title,
    excerpt: entryCard.excerpt,
  };
}

function span(className: string, text: string): HTMLElement {
  const element = document.createElement("span");
  element.className = className;
  element.textContent = text;
  return element;
}

function kickerRow(content: CardContent): HTMLElement {
  const row = document.createElement("p");
  row.className = "garden-card__kicker";
  if (content.kind === "external") {
    const dot = span("garden-card__dot", "");
    dot.setAttribute("aria-hidden", "true");
    row.append(dot);
  }
  content.kicker.forEach((run, index) => {
    if (index > 0) {
      const separator = span("garden-card__sep", content.kickerSeparator);
      separator.setAttribute("aria-hidden", "true");
      row.append(separator);
    }
    row.append(span(`garden-card__run garden-card__run--${index}`, run));
  });
  return row;
}

function renderCard(content: CardContent): HTMLElement {
  const element = card ?? document.createElement("div");
  if (!card) {
    element.id = CARD_ID;
    element.setAttribute("role", "tooltip");
    document.body.append(element);
    card = element;
  }
  element.className = `garden-card garden-card--${content.kind}`;
  element.replaceChildren();

  const seam = document.createElement("span");
  seam.className = "garden-card__seam";
  seam.setAttribute("aria-hidden", "true");
  element.append(seam);

  const body = document.createElement("div");
  body.className = "garden-card__body";
  body.append(kickerRow(content));
  if (content.title) {
    const title = document.createElement("p");
    title.className = "garden-card__title";
    title.textContent = content.title;
    body.append(title);
  }
  const excerpt = document.createElement("p");
  excerpt.className = "garden-card__excerpt";
  excerpt.textContent = content.excerpt;
  body.append(excerpt);
  if (content.meta) {
    const meta = document.createElement("p");
    meta.className = "garden-card__meta";
    meta.textContent = content.meta;
    body.append(meta);
  }
  element.append(body);
  return element;
}

function containerRect(trigger: HTMLElement): DOMRect {
  const column = trigger.closest(".e-content");
  if (column) return column.getBoundingClientRect();
  return new DOMRect(
    VIEWPORT_INSET_PX,
    0,
    window.innerWidth - VIEWPORT_INSET_PX * 2,
    window.innerHeight,
  );
}

function positionCard(): void {
  if (!card || !openTrigger) return;
  const bodyRect = document.body.getBoundingClientRect();
  const { left, top, width } = anchoredBox({
    anchor: openTrigger.getBoundingClientRect(),
    container: containerRect(openTrigger),
    maxWidth: CARD_WIDTH_PX,
    offset: CARD_OFFSET_PX,
  });
  card.style.width = `${width}px`;
  card.style.left = `${left - bodyRect.left}px`;
  card.style.top = `${top - bodyRect.top}px`;
}

function closeCard(): void {
  window.clearTimeout(openTimer);
  window.clearTimeout(closeTimer);
  if (openTrigger) openTrigger.removeAttribute("aria-describedby");
  openTrigger = null;
  wantedTrigger = null;
  card?.remove();
  card = null;
}

/**
 * Shows the card for `trigger`, if the page's shard has anything to say about
 * where it points. A link the shard does not know — an external one the site
 * neither quotes nor has cached metadata for — stays a plain link.
 */
export async function openGardenCard(trigger: HTMLAnchorElement): Promise<void> {
  wantedTrigger = trigger;
  const data = await loadShard?.();
  // The reader moved on while the shard was in flight.
  if (wantedTrigger !== trigger) return;
  if (!data) return;
  const content = contentFor(trigger, data);
  if (!content) return;
  if (openTrigger) openTrigger.removeAttribute("aria-describedby");
  renderCard(content);
  openTrigger = trigger;
  trigger.setAttribute("aria-describedby", CARD_ID);
  positionCard();
}

function triggerFrom(target: EventTarget | null): HTMLAnchorElement | null {
  if (!(target instanceof Element)) return null;
  const trigger = target.closest(GARDEN_TRIGGER);
  if (!(trigger instanceof HTMLAnchorElement)) return null;
  if (trigger.classList.contains("garden-link")) return trigger;
  return trigger.closest(GARDEN_SKIP) ? null : trigger;
}

function isFinePointer(): boolean {
  return window.matchMedia(HOVER_QUERY).matches;
}

/**
 * Whether a tap on `trigger` should open a card before it navigates. Only a
 * garden link earns that: the card is worth a second tap for a page on this
 * site, and there is always one to show. An external link may well have
 * nothing cached, and a tap that does nothing is worse than no card.
 */
function previewsOnTap(trigger: HTMLAnchorElement): boolean {
  return trigger.classList.contains("garden-link");
}

function bindListeners(): void {
  document.addEventListener("mouseover", (e) => {
    if (!isFinePointer()) return;
    const trigger = triggerFrom(e.target);
    if (trigger) {
      window.clearTimeout(closeTimer);
      if (openTrigger === trigger) return;
      window.clearTimeout(openTimer);
      openTimer = window.setTimeout(() => void openGardenCard(trigger), HOVER_OPEN_MS);
      return;
    }
    if (e.target instanceof Element && e.target.closest(`#${CARD_ID}`)) {
      window.clearTimeout(closeTimer);
      return;
    }
    window.clearTimeout(openTimer);
    if (!openTrigger) return;
    closeTimer = window.setTimeout(closeCard, HOVER_CLOSE_MS);
  });

  // Capture phase, ahead of ClientRouter's bubble-phase click listener: it
  // checks `ev.defaultPrevented` before it takes over an href.
  document.addEventListener(
    "click",
    (e) => {
      const trigger = triggerFrom(e.target);
      if (trigger) {
        // On a fine pointer the card is already open from the hover and the
        // click is a click: the link navigates. Without hover, the first tap
        // opens the card and the second one — on the same link — follows it.
        if (isFinePointer() || openTrigger === trigger) return;
        if (!previewsOnTap(trigger)) return;
        e.preventDefault();
        void openGardenCard(trigger);
        return;
      }
      if (!openTrigger) return;
      if (e.target instanceof Element && e.target.closest(`#${CARD_ID}`)) return;
      closeCard();
    },
    { capture: true },
  );

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeCard();
  });

  document.addEventListener("focusin", (e) => {
    const trigger = triggerFrom(e.target);
    if (trigger) void openGardenCard(trigger);
    else if (openTrigger) closeCard();
  });

  // The card is placed in document coordinates, so it scrolls with the link
  // it points at; only a reflow can move it out from under one.
  window.addEventListener("resize", positionCard);
}

/**
 * Binds the card behavior and takes the shard loader the facade owns.
 * Idempotent — the facade calls it on every intent.
 */
export function initGardenCards(load: GardenShardLoader): void {
  loadShard = load;
  if (bound) return;
  bound = true;
  bindListeners();
}

/**
 * Drops the open card and any pending timers ahead of a view transition
 * swap. Both timers hold a trigger from the outgoing page: a pending open
 * would fire against a detached anchor, and a pending close against a card
 * that is already gone.
 */
export function disposeGardenCards(): void {
  closeCard();
}
