/**
 * The markup Icon.astro renders, for chrome that is built outside Astro —
 * client chunks and the remark plugins the site configures. Import the icon
 * constants themselves so a chunk carries only the icons it draws.
 */
export function iconMarkup(svg: string): string {
  return `<span class="icon" aria-hidden="true">${svg}</span>`;
}
