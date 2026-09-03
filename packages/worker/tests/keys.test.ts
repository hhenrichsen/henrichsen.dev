import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { listKeys, mintKey, readKey, revokeKey } from "../src/keys";

const DRAFT_A = "/guide/garden-demo";
const DRAFT_B = "/blog/2026/code-frames-demo";

async function clearStore(): Promise<void> {
  const listed = await env.DRAFT_KEYS.list();
  await Promise.all(listed.keys.map((entry) => env.DRAFT_KEYS.delete(entry.name)));
}

beforeEach(clearStore);

describe("minting a key", () => {
  it("writes the lookup the gate reads and the index the admin lists", async () => {
    const { uuid } = await mintKey(env.DRAFT_KEYS, DRAFT_A);
    expect(await readKey(env.DRAFT_KEYS, uuid)).toMatchObject({ path: DRAFT_A });
    expect(await listKeys(env.DRAFT_KEYS, DRAFT_A)).toMatchObject([{ uuid }]);
  });

  it("lists only the draft's own keys", async () => {
    await mintKey(env.DRAFT_KEYS, DRAFT_A);
    await mintKey(env.DRAFT_KEYS, DRAFT_A);
    await mintKey(env.DRAFT_KEYS, DRAFT_B);
    expect(await listKeys(env.DRAFT_KEYS, DRAFT_A)).toHaveLength(2);
    expect(await listKeys(env.DRAFT_KEYS, DRAFT_B)).toHaveLength(1);
    expect(await listKeys(env.DRAFT_KEYS, "/guide/never-written")).toEqual([]);
  });

  it("carries when it was made, without a read per key", async () => {
    const minted = await mintKey(env.DRAFT_KEYS, DRAFT_A);
    expect(await listKeys(env.DRAFT_KEYS, DRAFT_A)).toEqual([minted]);
  });
});

describe("revoking a key", () => {
  it("takes both records away", async () => {
    const { uuid } = await mintKey(env.DRAFT_KEYS, DRAFT_A);
    await revokeKey(env.DRAFT_KEYS, DRAFT_A, uuid);
    expect(await readKey(env.DRAFT_KEYS, uuid)).toBeNull();
    expect(await listKeys(env.DRAFT_KEYS, DRAFT_A)).toEqual([]);
  });

  it("leaves the draft's other keys alone", async () => {
    const kept = await mintKey(env.DRAFT_KEYS, DRAFT_A);
    const gone = await mintKey(env.DRAFT_KEYS, DRAFT_A);
    await revokeKey(env.DRAFT_KEYS, DRAFT_A, gone.uuid);
    expect((await listKeys(env.DRAFT_KEYS, DRAFT_A)).map((key) => key.uuid)).toEqual([kept.uuid]);
  });
});
