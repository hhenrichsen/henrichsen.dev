// The gallery's enhancement. Without this chunk — or without JS — every
// piece is a plain link to its full-size file, which is the whole contract;
// this only intercepts those links and shows the same file in an overlay
// that can be walked with the arrow keys and dismissed with Escape.

const ITEM_SELECTOR = "[data-gallery-item]";

interface Overlay {
  root: HTMLElement;
  image: HTMLImageElement;
  title: HTMLElement;
  meta: HTMLElement;
  description: HTMLElement;
  counter: HTMLElement;
  prev: HTMLButtonElement;
  next: HTMLButtonElement;
}

let overlay: Overlay | null = null;
let items: HTMLAnchorElement[] = [];
let current = -1;
let opener: HTMLElement | null = null;
let bound = false;

function button(label: string, className: string): HTMLButtonElement {
  const el = document.createElement("button");
  el.type = "button";
  el.className = className;
  el.textContent = label;
  return el;
}

function buildOverlay(): Overlay {
  const root = document.createElement("div");
  root.className = "lightbox";
  root.setAttribute("role", "dialog");
  root.setAttribute("aria-modal", "true");
  root.setAttribute("aria-label", "Artwork");
  root.hidden = true;

  const frame = document.createElement("figure");
  frame.className = "lightbox__frame";

  const image = document.createElement("img");
  image.className = "lightbox__img";
  image.alt = "";

  const caption = document.createElement("figcaption");
  caption.className = "lightbox__caption";

  const title = document.createElement("span");
  title.className = "lightbox__title";
  const meta = document.createElement("span");
  meta.className = "lightbox__meta";
  const description = document.createElement("span");
  description.className = "lightbox__desc";
  caption.append(title, meta, description);

  const bar = document.createElement("div");
  bar.className = "lightbox__bar";
  const prev = button("Previous", "lightbox__nav lightbox__nav--prev");
  const next = button("Next", "lightbox__nav lightbox__nav--next");
  const counter = document.createElement("span");
  counter.className = "lightbox__counter";
  const closeButton = button("Close", "lightbox__close");
  closeButton.dataset.lightboxClose = "";
  bar.append(prev, counter, next, closeButton);

  frame.append(image, caption);
  root.append(bar, frame);
  document.body.append(root);

  return { root, image, title, meta, description, counter, prev, next };
}

function text(el: HTMLElement, value: string | undefined): void {
  el.textContent = value ?? "";
  el.hidden = !value;
}

function show(index: number): void {
  if (!overlay || items.length === 0) return;
  current = (index + items.length) % items.length;
  const item = items[current];
  overlay.image.src = item.href;
  overlay.image.alt = item.dataset.pieceDescription || item.dataset.pieceTitle || "";
  text(overlay.title, item.dataset.pieceTitle);
  text(overlay.meta, item.dataset.pieceMeta);
  text(overlay.description, item.dataset.pieceDescription);
  overlay.counter.textContent = `${current + 1} / ${items.length}`;
  const single = items.length < 2;
  overlay.prev.hidden = single;
  overlay.next.hidden = single;
}

function open(item: HTMLAnchorElement): void {
  items = Array.from(document.querySelectorAll<HTMLAnchorElement>(ITEM_SELECTOR));
  const index = items.indexOf(item);
  if (index === -1) return;
  overlay ??= buildOverlay();
  opener = item;
  overlay.root.hidden = false;
  document.documentElement.dataset.lightboxOpen = "true";
  show(index);
  overlay.root.querySelector<HTMLElement>("[data-lightbox-close]")?.focus();
}

function close(): void {
  if (!overlay || overlay.root.hidden) return;
  overlay.root.hidden = true;
  // Releases the decoded full-size bitmap; the next open sets it again.
  overlay.image.removeAttribute("src");
  delete document.documentElement.dataset.lightboxOpen;
  current = -1;
  opener?.focus();
  opener = null;
}

function isOpen(): boolean {
  return overlay !== null && !overlay.root.hidden;
}

// The overlay's own controls only. BaseLayout owns the grid click that
// brings this chunk in, so nothing here listens for one.
function bind(): void {
  document.addEventListener("click", (e) => {
    if (!isOpen() || !(e.target instanceof Element)) return;
    if (e.target.closest(ITEM_SELECTOR)) return;
    if (e.target.closest("[data-lightbox-close]")) {
      close();
    } else if (e.target.closest(".lightbox__nav--prev")) {
      show(current - 1);
    } else if (e.target.closest(".lightbox__nav--next")) {
      show(current + 1);
    } else if (!e.target.closest(".lightbox__frame")) {
      // Anywhere off the art dismisses, the way the backdrop reads.
      close();
    }
  });

  document.addEventListener("keydown", (e) => {
    if (!isOpen()) return;
    if (e.key === "Escape") {
      e.preventDefault();
      close();
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      show(current - 1);
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      show(current + 1);
    }
  });
}

/** Opens `item` in the overlay, binding the overlay's controls on first use. */
export function openGalleryItem(item: HTMLAnchorElement): void {
  if (!bound) {
    bound = true;
    bind();
  }
  open(item);
}

/**
 * Drops the overlay ahead of a view-transition swap, which replaces the
 * body this node was appended to. The next open builds a fresh one.
 */
export function disposeGalleryLightbox(): void {
  close();
  overlay?.root.remove();
  overlay = null;
  items = [];
}
