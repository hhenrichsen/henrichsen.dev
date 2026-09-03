import { isUuid } from "./gate";

// KV holds two records per key:
//
//   <uuid>                    -> { path, created }   the gate's lookup
//   draft#<draft path>#<uuid> -> ""                  the admin's index
//
// A served path never contains `#`, so the index prefix `draft#<path>#` names
// that draft's keys and no other's: listing a draft's keys costs one KV list
// over exactly its own entries. `created` rides in the index entry's metadata,
// so listing needs no read per key.

export interface DraftKey {
  path: string;
  created: string;
}

export interface KeyListing {
  uuid: string;
  created: string;
}

const INDEX = "draft#";

function indexPrefix(path: string): string {
  return `${INDEX}${path}#`;
}

function indexKey(path: string, uuid: string): string {
  return `${indexPrefix(path)}${uuid}`;
}

/** A key that KV cannot answer for, or answers for with junk, is no key. */
export async function readKey(store: KVNamespace, uuid: string): Promise<DraftKey | null> {
  try {
    const entry = await store.get<DraftKey>(uuid, "json");
    return typeof entry?.path === "string" ? entry : null;
  } catch {
    return null;
  }
}

export async function listKeys(store: KVNamespace, path: string): Promise<KeyListing[]> {
  const prefix = indexPrefix(path);
  const listed = await store.list<{ created?: string }>({ prefix });
  return listed.keys
    .map((entry) => ({
      uuid: entry.name.slice(prefix.length),
      created: entry.metadata?.created ?? "",
    }))
    .filter((entry) => isUuid(entry.uuid))
    .sort((a, b) => (a.created < b.created ? 1 : -1));
}

export async function mintKey(store: KVNamespace, path: string): Promise<KeyListing> {
  const uuid = crypto.randomUUID();
  const created = new Date().toISOString();
  await store.put(uuid, JSON.stringify({ path, created } satisfies DraftKey));
  await store.put(indexKey(path, uuid), "", { metadata: { created } });
  return { uuid, created };
}

/**
 * The gate re-reads KV on every request, so a revoked key stops working on the
 * next one — bounded below by KV's own edge cache, up to 60s in production.
 */
export async function revokeKey(store: KVNamespace, path: string, uuid: string): Promise<void> {
  await store.delete(uuid);
  await store.delete(indexKey(path, uuid));
}
