export interface Env {
  ASSETS: Fetcher;
  DRAFT_KEYS: KVNamespace;
  /** Plain var: the OAuth app's public identifier. */
  GITHUB_CLIENT_ID: string;
  /** `wrangler secret put GITHUB_CLIENT_SECRET`. */
  GITHUB_CLIENT_SECRET: string;
  /** `wrangler secret put SESSION_SECRET`. Signs sessions and CSRF tokens. */
  SESSION_SECRET: string;
  /** Comma list of the subjects that may reach /admin, e.g. `github:1234`. */
  OWNER_SUBS: string;
}
