# Henrichsen.dev

## Overview

This is my personal website, built with Astro, hosted on Cloudflare Pages. My
goal for this is to be as performant and static a site as possible, with the
exception of interactive content like animations.

We should use bun where possible.

That means:
- All content is statically generated
- Runtimes are kept as thin as possible
- Code is chunked aggressively

## Site standards

Every change is measured against these:
- All content is present and functional without scripts. JS is progressive
  enhancement; the no-JS page is the contract, not a fallback.
- Pages stay small and carry only what they need. Interactive chunks load
  on interaction, hashed and immutably cached.
- Builds are high-performance and hermetic: heavy work (posters, vendor
  bundles, diagrams) happens in build stages with content-addressed
  caching, never in the reader's browser and never re-done when inputs
  haven't changed.

## Comments

Comments drift very quickly in an agent-driven codebase. Every agent
contributing here follows this policy and reviews others' comments
critically against it:

- Code is written to stand on its own — structure and naming carry the
  meaning. Most code needs no comment.
- Comment only clear gotchas or non-obvious requirements, and prefer
  encoding those as test cases over comments. A constraint with a test
  does not also need the essay.
- Sparing, concise, present-tense, to-the-point — think ASD-STE100
  Simplified Technical English. If a comment runs past ~2 lines, it is
  probably a test case or commit message trying to be a comment.
- Never narrate implementation history, alternatives considered, review
  feedback, or what changed — diffs and commits hold that. A comment
  that only made sense at the moment it was written is deleted, not
  preserved.
- Reviewers are skeptical of every comment: delete any that restate the
  code, describe the past, or explain a change rather than the code.
