/** Title for display: frontmatter title, else link hostname, else the entry id. */
export function displayTitle(
  data: { title?: string; link?: string },
  id: string
): string {
  if (data.title) return data.title;
  if (data.link) return new URL(data.link).hostname;
  return id;
}
