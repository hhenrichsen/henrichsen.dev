interface WithData {
  data?: { hProperties?: Record<string, unknown> | undefined };
}

/**
 * Adds `additions` to `data.hProperties` without discarding an earlier
 * plugin's values. `className` merges as a deduplicated list; every other
 * key is overwritten.
 */
export function mergeHProperties(node: WithData, additions: Record<string, unknown>): void {
  const data = node.data ?? (node.data = {});
  const existing = data.hProperties ?? {};
  const merged: Record<string, unknown> = { ...existing, ...additions };

  const classes = [...toClassList(existing.className), ...toClassList(additions.className)];
  if (classes.length > 0) merged.className = [...new Set(classes)];

  data.hProperties = merged;
}

function toClassList(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String);
  if (typeof value === "string") return value.split(/\s+/).filter(Boolean);
  return [];
}
