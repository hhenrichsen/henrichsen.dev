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
  /**
   * The origin the OAuth callback is built on. Empty or absent derives it
   * from the request, which is right whenever the request URL is the one the
   * visitor typed.
   */
  PUBLIC_ORIGIN?: string;
  /** Empty or absent is Sentry off. Release and environment ride the vars. */
  SENTRY_DSN?: string;
}
