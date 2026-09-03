import fetchedMentions from "../../data/external/webmentions.json";
import fetchedMetadata from "../../data/external/link-metadata.json";
import fixtureMentions from "../../data/external/webmentions.fixture.json";
import fixtureMetadata from "../../data/external/link-metadata.fixture.json";
import type { ExternalMetadata, LinkMetadataFile } from "./linkMetadata";
import type { MentionFile, MentionTargets } from "./webmentions";
import { rendersDrafts } from "../draftMode";

// The build's side of the fetch stage: it reads the committed JSON under
// src/data/external/ and never reaches the network. Refresh both files with
// `bun run garden-fetch` (see scripts/garden-fetch.ts).
//
// The demo posts are draft-only, so the data that makes their footers and
// cards real is too: the fixture files load exactly where drafts do and
// never on a production build.

function withFixtures(): boolean {
  return import.meta.env.DEV || rendersDrafts();
}

let mentions: MentionTargets | undefined;
let metadata: Record<string, ExternalMetadata> | undefined;

function loadMentions(): MentionTargets {
  const fetched = (fetchedMentions as MentionFile).targets;
  if (!withFixtures()) return fetched;
  const merged: MentionTargets = { ...fetched };
  for (const [target, rows] of Object.entries((fixtureMentions as MentionFile).targets)) {
    merged[target] = [...(merged[target] ?? []), ...rows];
  }
  return merged;
}

function loadMetadata(): Record<string, ExternalMetadata> {
  const fetched = (fetchedMetadata as LinkMetadataFile).entries;
  if (!withFixtures()) return fetched;
  return { ...fetched, ...(fixtureMetadata as LinkMetadataFile).entries };
}

/** Mentions of `href`, newest first. Empty when nothing mentions it. */
export function getMentions(href: string) {
  mentions ??= loadMentions();
  return mentions[href] ?? mentions[href.replace(/\/+$/, "")] ?? [];
}

/** Every external URL the fetch stage has anything to say about. */
export function getLinkMetadata(): Record<string, ExternalMetadata> {
  metadata ??= loadMetadata();
  return metadata;
}
