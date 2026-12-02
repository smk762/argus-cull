---
status: proposed
date: 2026-11-14
deciders: [smk762]
supersedes: []
superseded-by: []
tags: [demo, security, csp]
---

# 0004. The hosted demo is a recorded, static export that cannot write

## Context and problem

Cull is a front end for argus-curator, which scans, deletes, moves and exports files on the machine it runs on. A
public demo beside Lightbox, Studio and Realms on Cloudflare Pages could not run a curator, and must not be able to
reach one (#74).

## Decision drivers

- Follow Lightbox's design (a recorded data tape, a static export, a hash CSP) and Studio's static demo (#74).
- The demo must not write, delete or export (`CLAUDE.md` "Must never happen", the static-demo row).
- The static host can serve no nonce, so the CSP has to be fixed at build time (`web/scripts/csp.mjs` header, from #74).

## Considered options

1. **A recorded tape replayed by a pure static export (`CULL_STATIC=1`), with a hash-based CSP and Trusted Types.**
   Chosen in #74.
2. **A hosted live stack.** Not recorded as considered.

## Decision

- `scripts/record_tape.py` records one scan into `web/public/data-tape/`; `lib/staticApi.ts` answers the page's calls
  from it (#74). The keep-set filters run in the browser against the recorded scan (`lib/demoSelect.ts`, #85).
- The export has no API routes: they are named `route.live.ts`, which only the live build treats as routes, and
  `scripts/check-static.mjs` fails the build if one appears (#74).
- New scan, rerun, purge, delete and export are disabled, with a one-line reason (#74, #85). Labels and tag edits stay in
  `localStorage` (#74).
- `scripts/csp.mjs` writes a `<meta>` CSP with the hashes of each page's inline scripts, a `default` Trusted Types
  policy that accepts only same-origin Next chunk URLs, and `_headers` for what a `<meta>` cannot carry (#74). The one
  other origin allowed is Cloudflare's Web Analytics script, which the zone injects (#112). The tape must be
  same-origin, and the export serves from the root (#74, #143).

## Consequences

- Good: no request from the demo can change a file; `static.test.ts` "refuses another scan's keep set, writes, deletes
  and exports without fetching" holds it (`CLAUDE.md`).
- Good: the policy names no third-party origin but the analytics script (#112).
- Bad: the demo only shows the keep set's filters over one recorded scan, and the tape has to be re-recorded to follow
  curator (#78, "Not done here").

## When to revisit

Not recorded.

## Sources

- smk762/argus-cull#74 (the tape, the static build, the CSP and Trusted Types).
- smk762/argus-cull#85 (filters in the browser; disabled controls with reasons).
- smk762/argus-cull#112 (Cloudflare Web Analytics in `script-src`).
- smk762/argus-cull#143 (the CSP step refuses a base path).
- `CLAUDE.md` "Must never happen" (the static-demo row).
