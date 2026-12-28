---
status: proposed
date: 2026-11-14
deciders: [smk762]
supersedes: []
superseded-by: []
tags: [docs, opsec]
---

# 0008. Import curator's docs through a fail-closed opsec gate, and fix hits in curator

## Context and problem

Cull serves argus-curator's README and `docs/` pages at `/docs`, inside the page and the public static demo (#78). Those
files are written in another repo, by people and agents who may name a host, a private address, a home directory or a
person. Cull republishes whatever it imports, so it needs its own check before anything lands (#78).

## Decision drivers

- Nothing that names a real machine, a home directory or a person is published (`web/scripts/opsec.mjs` header).
- A hit must not be quietly edited away here, or cull's copy would drift from curator's (`web/scripts/curator-docs.mjs`
  header, from #78).
- A private denylist must never be echoed in a CI log (#78; #143).

## Considered options

1. **Safelight's gate, failing closed, with one change: a bare home-relative path that names no user is allowed.**
   Chosen in #78, because curator's docs say where models download that way and it names no one.
2. **Safelight's gate unchanged.** Offered in #78 as the alternative, which would have needed a curator-side change to
   the three lines that used such paths.
3. **Redact hits on import.** Not taken: the gate "fails closed: a hit refuses the import, and nothing is redacted"
   (`opsec.mjs`, from #78).

## Decision

`npm run docs:pull` (`web/scripts/curator-docs.mjs`) imports an allowlist of curator files at the recorded commit
([ADR-0007](0007-track-curator-dev-at-one-recorded-commit.md)). Every file goes through `opsecHits` first; one hit
refuses the whole import and writes nothing, and the fix is made in curator (#78). The gate refuses private, CGNAT and
link-local addresses, paths that name a user or a server, email addresses and the terms in the `OPSEC_DENYLIST` CI
secret, whose hits are withheld from the log (#78, #143). `npm run docs:check` re-runs it offline in CI over the
committed docs and SVGs, and `docsLinks.test.tsx` runs it over the rendered pages (#78, #143).

**2026-12-28:** the rules moved to argus-cortex's npm package, `@dragonhound/argus-cortex/opsec` (argus-cortex ADR-0021), and `web/scripts/opsec.mjs` is gone.
Every suite UI now runs the same rules, so cull's no longer differ from Safelight's.

## Consequences

- Good: a leak in curator's docs fails cull's sync PR instead of reaching the public demo (#78).
- Bad: cull's gate is looser than Safelight's on home-relative paths, so the two copies differ (#78).
- Bad: the gate is a pattern list with no pattern for host names, so a host name not on the denylist passes
  (`opsec.mjs` `PATTERNS`).

## When to revisit

Not recorded.

## Sources

- smk762/argus-cull#78 (`/docs`, the import, the gate and its one change from Safelight's).
- smk762/argus-cull#143 (CGNAT and full link-local ranges, withheld denylist hits, SVGs gated).
- `CLAUDE.md` "Must never happen" (the tape and imported-docs row).
