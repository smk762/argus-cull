---
status: proposed
date: 2026-11-13
deciders: [smk762]
supersedes: []
superseded-by: []
tags: [sync, curator, ci]
---

# 0007. Track argus-curator's `dev` at one recorded commit, and move everything that depends on it together

## Context and problem

Cull is built against argus-curator's API, docs and scan format. CI installed a curator release from October
(`>=0.5,<0.6`) while curator's `dev` had moved on, and compose pulled `:latest-gpu`, so nothing said which curator the
page, its fixture or its docs matched (#70, #75; #63).

## Decision drivers

- Track curator `dev`, not `:latest` (#63, item 3; #75).
- Curator CI publishes images only for release tags, so there is no `dev` image to pull (#75).
- The imported docs, the fixture scan and the compose build must describe the same curator (#70, #78).

## Considered options

1. **One sync record, `sync/argus-curator.json`, naming a curator `dev` commit and its version, that the fixture, the
   compose build and the imported docs are all held to.** Chosen in #70, extended to compose in #75 and to the docs in
   #78.
2. **Pin a curator release from PyPI or GHCR.** The state before #70; replaced because it lagged `dev` by months (#70,
   "CI").

## Decision

`sync/argus-curator.json` records the commit, the version built at it, and a sha256 per imported doc (#70, #78).
Compose builds curator from GitHub at that commit (#75). `make check` (`scripts/sync_check.py`, `npm run docs:check`)
fails when the docs, the fixture scan (`sync/fixture-scan.json`) or compose disagree with the record (#70, #75, #78), and
CI job `fixture` re-scans the fixture at the commit (#70). They move together through `make sync-curator`
(`CLAUDE.md`). A daily drift job keeps one `sync/curator` PR open when curator `dev` moves (#70, #139).

## Consequences

- Good: the Made-with line, the docs at `/docs` and the fixture all name the same curator (#70, #78).
- Bad: there is no `dev` image to pull, so compose builds curator from GitHub at each new commit; a sibling checkout is
  only needed for the local-curator override (#75).
- Bad: hand fixes pushed to `sync/curator` are discarded by the next drift run (#139).
- Gap: the demo tape is not held to the record (#78, "Not done here").

## When to revisit

Not recorded.

## Sources

- smk762/argus-cull#63 (the issue: track curator `dev`, docs in context).
- smk762/argus-cull#70 (the sync record, `make check`, the drift job).
- smk762/argus-cull#75 (compose builds curator at the recorded commit).
- smk762/argus-cull#78 (the docs and their hashes in the record).
- smk762/argus-cull#139 (one sync PR instead of one per commit).
- `CLAUDE.md` "Must never happen" (the curator-commit row).
