import { navigate } from "astro:transitions/client";
import vocabulary from "virtual:search-vocabulary";
import { parseSearchQuery, segmentQuery } from "./query";
import { ghostFor, clearsSearch } from "./completion";
import { collectionColorVar } from "../util/collectionColors";
// `?inline`, not a plain CSS import: Astro hoists any stylesheet reachable
// from a page's module graph — dynamic imports included — into that page's
// <head>, which would put the overlay's bytes on every page. As a string
// the sheet stays inside this chunk and is adopted on first open.
import overlayCss from "./overlay.css?inline";

const RESULT_LIMIT = 10;
const DEBOUNCE_MS = 150;

const HINT_KEYS = "↑↓ MOVE · ⏎ OPEN · → COMPLETE · ⌫ CLEAR";

// The filter keys the status line advertises, in the order it prints them.
// `facet` completes and filters like the rest; the line names the three a
// reader reaches for.
const VOCABULARY_HINTS: { key: "type" | "heat" | "tag"; values: string }[] = [
  { key: "type", values: vocabulary.values.type.join("|") },
  { key: "heat", values: vocabulary.values.heat.join("|") },
  { key: "tag", values: "…" },
];

interface PagefindResultData {
  url: string;
  excerpt: string;
  meta: Record<string, string>;
  filters: Record<string, string[]>;
}

interface PagefindSearchResult {
  id: string;
  data(): Promise<PagefindResultData>;
}

interface PagefindSearchResponse {
  results: PagefindSearchResult[];
}

interface PagefindApi {
  init(): Promise<void>;
  search(
    query: string | null,
    options?: { filters?: Record<string, string | string[]> },
  ): Promise<PagefindSearchResponse>;
}

let pagefindPromise: Promise<PagefindApi> | null = null;

// Memoized only while it's succeeding: a failed load (pagefind.js missing
// from the build output, a network blip) must not pin the failure for the
// page's lifetime, since the next open is a perfectly good retry.
function getPagefind(): Promise<PagefindApi> {
  pagefindPromise ??= (async () => {
    // pagefind.js is a generated build artifact that doesn't exist yet at
    // Vite build time (astro-pagefind writes it as a post-build step) — a
    // string literal specifier here would have Rollup try to statically
    // resolve and bundle it and fail the build. Routing the path through a
    // variable keeps this a genuinely dynamic, unbundled runtime import
    // (the module also ships no type declarations, hence the cast).
    const pagefindPath = "/pagefind/pagefind.js";
    const pagefind = (await import(pagefindPath)) as PagefindApi;
    await pagefind.init();
    return pagefind;
  })();
  const attempt = pagefindPromise;
  attempt.catch(() => {
    if (pagefindPromise === attempt) pagefindPromise = null;
  });
  return attempt;
}

const TYPE_URL_PREFIXES: [string, string][] = [
  ["/guide/", "guide"],
  ["/snippets/", "snippet"],
  ["/lecture/", "lecture"],
  ["/blog/", "blog"],
  ["/enchiridion/", "note"],
  ["/recipes/", "recipe"],
];

// Fallback only: Post.astro always stamps a `type:<value>` pagefind filter,
// so `entry.filters.type` should be populated for every real result. This
// covers a page pagefind indexed without that filter.
function typeFromUrl(url: string): string | undefined {
  const path = new URL(url, window.location.origin).pathname;
  return TYPE_URL_PREFIXES.find(([prefix]) => path.startsWith(prefix))?.[1];
}

const HEAT_FILL: Record<string, { count: number; color: string }> = {
  molten: { count: 1, color: "var(--peach)" },
  cooling: { count: 2, color: "var(--rosewater)" },
  cast: { count: 3, color: "var(--text)" },
};

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Pagefind's own excerpt highlighting is keyed to indexed body text, not the
// title meta field, so the title is escaped and re-highlighted here against
// the free-text query terms instead of trusting any HTML from pagefind.
// `<mark>` is the only tag this ever emits.
function highlightTitle(title: string, freeText: string): string {
  const escaped = escapeHtml(title);
  const words = freeText.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return escaped;
  const pattern = new RegExp(`(${words.map(escapeRegExp).join("|")})`, "gi");
  return escaped.replace(pattern, "<mark>$1</mark>");
}

interface OverlayElements {
  header: HTMLElement;
  field: HTMLElement;
  input: HTMLInputElement;
  mirror: HTMLElement;
  mirrorText: HTMLElement;
  ghost: HTMLElement;
  escChip: HTMLElement;
  dim: HTMLElement;
  panel: HTMLElement;
  count: HTMLElement;
  results: HTMLElement;
}

let elements: OverlayElements | null = null;
let open = false;
let activeIndex = -1;
let debounceTimer: number | null = null;
let searchToken = 0;
let restoreFocusTo: HTMLElement | null = null;
let bound = false;

function buildHeatDashes(heat: string): HTMLElement {
  const wrap = document.createElement("span");
  wrap.className = "search-overlay__row-heat";
  const fill = HEAT_FILL[heat];
  for (let i = 0; i < 3; i++) {
    const dash = document.createElement("span");
    dash.className = "search-overlay__dash";
    if (fill && i < fill.count) dash.style.background = fill.color;
    wrap.append(dash);
  }
  return wrap;
}

function separator(): HTMLElement {
  const dot = document.createElement("span");
  dot.className = "search-overlay__sep";
  dot.textContent = "·";
  return dot;
}

function buildRow(entry: PagefindResultData, index: number, freeText: string): HTMLAnchorElement {
  const row = document.createElement("a");
  row.className = "search-overlay__row";
  // Pagefind reports the built file URL; the canonical route drops .html.
  row.href = entry.url.replace(/\.html$/, "");
  row.id = `search-result-${index}`;
  row.setAttribute("role", "option");
  row.dataset.index = String(index);

  const type = entry.filters.type?.[0] ?? typeFromUrl(entry.url);
  const facet = entry.filters.facet?.[0];
  const heat = entry.filters.heat?.[0];

  const chip = document.createElement("span");
  chip.className = "search-overlay__row-chip";
  if (type) chip.style.color = `var(--${collectionColorVar[type] ?? "subtext"})`;

  const chipLabel = document.createElement("span");
  chipLabel.textContent = [type, facet].filter(Boolean).join(" · ").toUpperCase();
  chip.append(chipLabel);
  if (heat) {
    const heatLabel = document.createElement("span");
    heatLabel.className = "search-overlay__row-heat-label";
    heatLabel.textContent = `HEAT:${heat.toUpperCase()}`;
    chip.append(separator(), heatLabel, buildHeatDashes(heat));
  }

  const title = document.createElement("span");
  title.className = "search-overlay__row-title";
  title.innerHTML = highlightTitle(entry.meta.title ?? entry.url, freeText);

  row.append(chip, title);

  // The excerpt shows WHERE the body matched (distinguishing, say, Rust the
  // language from "rusty"), with pagefind's own <mark>s as the only HTML
  // allowed through.
  if (entry.excerpt) {
    const excerpt = document.createElement("span");
    excerpt.className = "search-overlay__row-excerpt";
    excerpt.innerHTML = sanitizeExcerpt(entry.excerpt);
    row.append(excerpt);
  }
  return row;
}

// Rebuilds the excerpt keeping only text and bare <mark> elements — no
// attributes, no other tags. Parsing (rather than string-escaping) keeps
// pagefind's own entity escaping intact instead of double-escaping it.
function sanitizeExcerpt(excerpt: string): string {
  const doc = new DOMParser().parseFromString(excerpt, "text/html");
  const out = document.createElement("span");
  const walk = (from: Node, to: HTMLElement): void => {
    for (const child of from.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) {
        to.append(child.textContent ?? "");
      } else if (child instanceof HTMLElement && child.tagName === "MARK") {
        const mark = document.createElement("mark");
        mark.textContent = child.textContent ?? "";
        to.append(mark);
      } else {
        walk(child, to);
      }
    }
  };
  walk(doc.body, out);
  return out.innerHTML;
}

function buildVocabularyLine(): HTMLElement {
  const line = document.createElement("span");
  line.className = "search-overlay__vocab";
  for (const [i, hint] of VOCABULARY_HINTS.entries()) {
    if (i > 0) line.append(separator());
    const group = document.createElement("span");
    group.className = "search-overlay__vocab-key";
    group.textContent = `${hint.key}:`;
    const values = document.createElement("span");
    values.className = `search-overlay__token--${hint.key}`;
    values.textContent = hint.values;
    group.append(values);
    line.append(group);
  }
  return line;
}

function buildFooter(): HTMLElement {
  const footer = document.createElement("div");
  footer.className = "search-overlay__footer";
  const keys = document.createElement("span");
  keys.textContent = HINT_KEYS;
  const index = document.createElement("span");
  index.className = "search-overlay__index";
  index.textContent = `INDEX ${vocabulary.indexDate} · ${vocabulary.documents} DOCUMENTS`;
  footer.append(keys, index);
  return footer;
}

function setActiveIndex(next: number): void {
  const { results, input } = elements!;
  const rows = Array.from(results.querySelectorAll<HTMLElement>(".search-overlay__row"));
  if (rows.length === 0) {
    activeIndex = -1;
    input.removeAttribute("aria-activedescendant");
    return;
  }
  activeIndex = ((next % rows.length) + rows.length) % rows.length;
  for (const [i, row] of rows.entries()) {
    if (i === activeIndex) {
      row.dataset.active = "true";
      input.setAttribute("aria-activedescendant", row.id);
      row.scrollIntoView({ block: "nearest" });
    } else {
      delete row.dataset.active;
    }
  }
}

function renderEmptyResults(): void {
  const { results, input, count } = elements!;
  results.innerHTML = "";
  activeIndex = -1;
  input.removeAttribute("aria-activedescendant");
  input.setAttribute("aria-expanded", "false");
  count.textContent = "";
}

function renderResults(
  entries: PagefindResultData[],
  total: number,
  elapsedMs: number,
  freeText: string,
): void {
  const { results, input, count } = elements!;
  results.innerHTML = "";
  for (const [i, entry] of entries.entries()) {
    results.append(buildRow(entry, i, freeText));
  }
  setActiveIndex(0);
  input.setAttribute("aria-expanded", entries.length ? "true" : "false");
  const matchLabel = `${total} match${total === 1 ? "" : "es"}`;
  count.textContent = `${matchLabel} in ${(elapsedMs / 1000).toFixed(3)}s`;
}

// Every failure path lands here rather than as an unhandled rejection: the
// status line is the only place the reader can be told the index didn't load.
async function runSearch(rawQuery: string): Promise<void> {
  const token = ++searchToken;
  const { query, filters } = parseSearchQuery(rawQuery);
  if (query.length === 0 && Object.keys(filters).length === 0) {
    renderEmptyResults();
    return;
  }
  try {
    const pagefind = await getPagefind();
    if (token !== searchToken) return;
    const start = performance.now();
    const response = await pagefind.search(query.length ? query : null, { filters });
    if (token !== searchToken) return;
    const elapsedMs = performance.now() - start;
    const top = response.results.slice(0, RESULT_LIMIT);
    const entries = await Promise.all(top.map((r) => r.data()));
    if (token !== searchToken) return;
    renderResults(entries, response.results.length, elapsedMs, query);
  } catch (error) {
    console.error("[search] Search failed:", error);
    if (token !== searchToken || !elements) return;
    elements.results.innerHTML = "";
    elements.input.setAttribute("aria-expanded", "false");
    elements.count.textContent = "search unavailable";
  }
}

function scheduleSearch(rawQuery: string): void {
  if (debounceTimer !== null) window.clearTimeout(debounceTimer);
  debounceTimer = window.setTimeout(() => void runSearch(rawQuery), DEBOUNCE_MS);
}

function caretAtEnd(input: HTMLInputElement): boolean {
  return input.selectionStart === input.value.length && input.selectionEnd === input.value.length;
}

/** The ghost currently offered, or "" when none is. */
function activeGhost(): string {
  const { input, ghost } = elements!;
  return caretAtEnd(input) ? ghost.textContent ?? "" : "";
}

// The mirror paints what the input holds; the input keeps the caret. Both
// carry identical metrics (Header.astro sets them in one rule), so the two
// layers stay glyph-for-glyph aligned as the input scrolls.
function paintQuery(): void {
  const { input, mirror, mirrorText, ghost, field } = elements!;
  mirrorText.replaceChildren();
  for (const segment of segmentQuery(input.value)) {
    const run = document.createElement("span");
    run.textContent = segment.text;
    if (segment.key) run.className = `search-overlay__token--${segment.key}`;
    mirrorText.append(run);
  }
  ghost.textContent = caretAtEnd(input) ? ghostFor(input.value, vocabulary) : "";
  field.dataset.ghost = ghost.textContent.length > 0 ? "true" : "false";
  mirror.scrollLeft = input.scrollLeft;
}

function acceptGhost(): void {
  const { input } = elements!;
  const ghost = activeGhost();
  if (ghost.length === 0) return;
  input.value += ghost;
  input.setSelectionRange(input.value.length, input.value.length);
  paintQuery();
  if (debounceTimer !== null) window.clearTimeout(debounceTimer);
  void runSearch(input.value);
}

function activateCurrentOrFirst(): void {
  const { results } = elements!;
  const rows = Array.from(results.querySelectorAll<HTMLAnchorElement>(".search-overlay__row"));
  if (rows.length === 0) return;
  const row = rows[activeIndex >= 0 ? activeIndex : 0]!;
  void navigate(row.href);
  closeOverlay();
}

function focusables(): HTMLElement[] {
  const { input, escChip, results } = elements!;
  return [input, escChip, ...Array.from(results.querySelectorAll<HTMLElement>("a"))];
}

function trapTab(e: KeyboardEvent): void {
  if (e.key !== "Tab") return;
  const list = focusables();
  if (list.length === 0) return;
  const first = list[0]!;
  const last = list[list.length - 1]!;
  if (e.shiftKey && document.activeElement === first) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && document.activeElement === last) {
    e.preventDefault();
    first.focus();
  }
}

function onDocumentKeydown(e: KeyboardEvent): void {
  if (!open) return;
  if (e.key === "Escape") {
    e.preventDefault();
    closeOverlay();
    return;
  }
  trapTab(e);
}

function onInputKeydown(e: KeyboardEvent): void {
  const { input } = elements!;
  if (e.key === "ArrowDown") {
    e.preventDefault();
    setActiveIndex(activeIndex + 1);
  } else if (e.key === "ArrowUp") {
    e.preventDefault();
    setActiveIndex(activeIndex - 1);
  } else if (e.key === "ArrowRight") {
    // Mid-query the caret still moves; only a live ghost claims the key.
    if (activeGhost().length === 0) return;
    e.preventDefault();
    acceptGhost();
  } else if (e.key === "Backspace") {
    if (!clearsSearch(input.value)) return;
    e.preventDefault();
    closeOverlay();
  } else if (e.key === "Enter") {
    e.preventDefault();
    activateCurrentOrFirst();
  }
}

function onResultsFocusIn(e: FocusEvent): void {
  const row = e.target instanceof Element ? e.target.closest<HTMLElement>(".search-overlay__row") : null;
  if (row?.dataset.index) setActiveIndex(Number(row.dataset.index));
}

let styleAdopted = false;

// The sheet outlives any one overlay instance: disposeSearchOverlay() tears
// down the DOM on every view transition, but the chunk is only evaluated
// once, so re-adopting per build would stack duplicates.
function adoptOverlayStyles(): void {
  if (styleAdopted) return;
  styleAdopted = true;
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(overlayCss);
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
}

function buildElements(header: HTMLElement): OverlayElements {
  adoptOverlayStyles();
  const field = header.querySelector<HTMLElement>(".shell-header__field");
  const input = header.querySelector<HTMLInputElement>("[data-search-input]");
  const mirror = header.querySelector<HTMLElement>(".shell-header__mirror");
  const mirrorText = header.querySelector<HTMLElement>("[data-search-mirror]");
  const ghost = header.querySelector<HTMLElement>("[data-search-ghost]");
  const escChip = header.querySelector<HTMLElement>("[data-search-esc]");
  if (!field || !input || !mirror || !mirrorText || !ghost || !escChip) {
    throw new Error("[search] Header is missing the static search-overlay affordances");
  }

  const dim = document.createElement("div");
  dim.className = "search-overlay__dim";
  dim.addEventListener("click", closeOverlay);

  const panel = document.createElement("div");
  panel.className = "search-overlay__panel";

  const column = document.createElement("div");
  column.className = "search-overlay__column";

  const status = document.createElement("div");
  status.className = "search-overlay__status";

  const count = document.createElement("span");
  count.className = "search-overlay__count";
  count.setAttribute("role", "status");
  count.setAttribute("aria-live", "polite");
  status.append(count, buildVocabularyLine());

  const results = document.createElement("div");
  results.className = "search-overlay__results";
  results.id = "search-overlay-listbox";
  results.setAttribute("role", "listbox");
  results.addEventListener("focusin", onResultsFocusIn);

  column.append(status, results, buildFooter());
  panel.append(column);
  document.body.append(dim);
  // The takeover runs edge to edge: the panel hangs off the full-bleed
  // header band, below its seam, and centers its own column inside.
  header.append(panel);

  input.setAttribute("role", "combobox");
  input.setAttribute("aria-expanded", "false");
  input.setAttribute("aria-controls", "search-overlay-listbox");
  input.setAttribute("aria-autocomplete", "list");

  // The header (and this input/chip) survive view transitions
  // (transition:persist on <header>), but the overlay chunk itself is
  // re-imported and buildElements() re-run after each dispose — a dataset
  // guard keeps these listeners bound exactly once for the input/chip's
  // whole lifetime instead of accumulating a copy per open/dispose cycle.
  if (!input.dataset.searchBound) {
    input.dataset.searchBound = "true";
    input.addEventListener("input", () => {
      paintQuery();
      scheduleSearch(input.value);
    });
    // Caret moves and horizontal scrolling both change what the mirror has
    // to paint and where.
    for (const event of ["keyup", "click", "scroll", "select"]) {
      input.addEventListener(event, paintQuery);
    }
    input.addEventListener("keydown", onInputKeydown);
    escChip.addEventListener("click", closeOverlay);
  }

  return { header, field, input, mirror, mirrorText, ghost, escChip, dim, panel, count, results };
}

/**
 * Opens the search overlay: header enters "searching" mode, the prompt cell
 * becomes a live input, and the pagefind index loads (once). Idempotent —
 * calling this while already open just re-focuses the input.
 */
export function openSearchOverlay(): void {
  const header = document.querySelector<HTMLElement>(".shell-header");
  if (!header) return;
  elements ??= buildElements(header);
  const { header: headerEl, input, dim } = elements;

  // Reopening is only a re-focus: falling through would wipe a query the
  // reader is mid-way through and overwrite the focus-return target with
  // the input itself.
  if (open) {
    input.focus();
    return;
  }

  restoreFocusTo = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  open = true;
  headerEl.classList.add("shell-header--searching");
  dim.dataset.open = "true";
  elements.panel.dataset.open = "true";
  input.value = "";
  renderEmptyResults();
  paintQuery();
  input.focus();

  if (!bound) {
    bound = true;
    document.addEventListener("keydown", onDocumentKeydown);
  }
}

/**
 * Closes the overlay: header leaves "searching" mode (the preserved
 * typewriter command is simply un-hidden, never touched), pending search
 * state is cleared, and focus returns to the prompt cell / trigger that
 * opened it.
 */
export function closeOverlay(): void {
  if (!elements || !open) return;
  open = false;
  searchToken++;
  if (debounceTimer !== null) {
    window.clearTimeout(debounceTimer);
    debounceTimer = null;
  }
  elements.header.classList.remove("shell-header--searching");
  delete elements.dim.dataset.open;
  delete elements.panel.dataset.open;
  restoreFocusTo?.focus();
  restoreFocusTo = null;
}

/**
 * Tears down the overlay entirely (astro:before-swap): the header persists
 * across view transitions, so a dynamically-created panel/dim left in place
 * would otherwise leak into the next page.
 */
export function disposeSearchOverlay(): void {
  if (!elements) return;
  closeOverlay();
  elements.dim.remove();
  elements.panel.remove();
  document.removeEventListener("keydown", onDocumentKeydown);
  bound = false;
  elements = null;
}
