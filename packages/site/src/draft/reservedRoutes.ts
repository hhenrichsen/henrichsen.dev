// The Worker answers /d/<uuid> itself, before it reaches the assets. A page
// built at that prefix would be unreachable, so the build refuses to make one.

export const RESERVED_PREFIX = "/d/";

/** Built routes that the draft share-link prefix would swallow. */
export function reservedRouteOffenders(paths: Iterable<string>): string[] {
  const offenders = new Set<string>();
  for (const path of paths) {
    if (path.startsWith(RESERVED_PREFIX) || path === RESERVED_PREFIX.slice(0, -1)) {
      offenders.add(path);
    }
  }
  return [...offenders].sort();
}

export function assertNoReservedRoutes(paths: Iterable<string>): void {
  const offenders = reservedRouteOffenders(paths);
  if (offenders.length === 0) return;
  throw new Error(
    `${RESERVED_PREFIX} is reserved for draft share links; the build made ${offenders.join(", ")}`,
  );
}
