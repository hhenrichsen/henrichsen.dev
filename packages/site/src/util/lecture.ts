/** Course code from a lecture entry id (`sb04/01-introduction` -> `SB04`). */
export function courseOf(id: string): string {
  return (id.split("/")[0] ?? id).toUpperCase();
}

/** Leading session number from the id's final path segment, if any. */
export function sessionNumber(id: string): number | null {
  const segment = id.split("/").pop() ?? id;
  const match = segment.match(/(\d+)/);
  return match ? Number.parseInt(match[1], 10) : null;
}

/** Zero-padded session number for display, or an em dash for unnumbered entries. */
export function sessionLabel(id: string): string {
  const n = sessionNumber(id);
  return n === null ? "—" : String(n).padStart(2, "0");
}
