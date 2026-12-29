---
status: proposed
date: 2026-12-29
deciders: [smk762]
supersedes: []
superseded-by: []
tags: [security, web, compose]
---

# 0013. Guard the page with one shared password until the suite has a login

## Context and problem

Whoever reaches the page can scan, export and label through it, because its server adds the curator's token to each
write (ADR 0011). The origin check there stops other websites, not a script on the network. An audit raised this
(ai-code-auditor packs `2ed77155d9` and `35903407a9`). A unified login across the Argus suite is planned, so anything
built here will be replaced.

## Decision drivers

- Cheap to remove when the suite's login arrives.
- Nothing changes for a page on loopback, the default.

## Considered options

1. **HTTP Basic auth with one shared password, checked in Next's proxy.** Chosen. The browser supplies the prompt.
2. **A login page with a session cookie.** Rejected: more to build, secure and then remove.
3. **Wait for the suite's login.** Rejected: an open port stays unguarded until then.

## Decision

With `CULL_PASSWORD` set, `web/src/proxy.live.ts` answers `401` to every request without that password: pages, assets
and API routes, with no path exempt. Any user name is accepted. Unset, the default, there is no login. The static demo
has no server and is unaffected (ADR 0004).

`publish-guard` (ADR 0010) still refuses delete-any or Move on open ports without `CULL_LAN_DELETE_OK=1`, password or
not. It also refuses a published page with an empty password (ADR 0014).

## Consequences

- Good: with it set, a client on the network can no longer write through the page.
- Good: the page's server fetches the curator's reads too (ADR 0014), so it covers the source images.
- Bad: it does not cover the curator's own port, which stays on loopback unless `CURATOR_PUBLISH_IP` opens it.
- Bad: over plain http the password crosses the network in cleartext. Wrong guesses are not limited, so it must be long
  and random. There is no logout or per-person access.

## When to revisit

When the suite's login lands: delete `web/src/proxy.live.ts`, `web/src/lib/pagePassword.ts`, `CULL_PASSWORD`,
`web/scripts/check-password.mjs` with its npm script and CI step, and the publish check's `PASSWORD`.

## Sources

- smk762/argus-cull#256 (the password) and smk762/argus-cull#251 (`publish-guard`).
- ai-code-auditor packs `pack-argus-cull-2ed77155d9` and `-35903407a9`.
- `web/scripts/check-password.mjs`, which CI runs on the built server.
