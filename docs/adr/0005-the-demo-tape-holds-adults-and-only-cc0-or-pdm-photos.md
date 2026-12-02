---
status: proposed
date: 2026-11-21
deciders: [smk762]
supersedes: []
superseded-by: []
tags: [demo, safety, licensing, minors]
---

# 0005. The demo tape holds adults only, and real photos only when CC0 or Public Domain Mark

## Context and problem

The demo tape is published to anyone who opens the hosted demo ([ADR-0004](0004-the-hosted-demo-is-a-recorded-static-export.md)).
What it may contain is a safety and licensing question: a minor in a moderation demo, or a photo the suite has no right
to publish, cannot be taken back once it is served.

The first rule was synthetic frames only, every face 25 or older (#99). Sharing demo media with argus-studio, whose set
is 14 CC0 PD12M sports photos, needed real photographs (#113).

## Decision drivers

- No minor anywhere on the tape, background included (#113; `CLAUDE.md` "Must never happen").
- Every real photo needs a licence that allows publishing, recorded beside the tape (#113).
- Studio and Cull share demo media both ways (#113; smk762/argus-studio#278).

## Considered options

1. **Adults only (every measured face 18 or older, fail safe), synthetic frames plus real photos that are CC0 or Public
   Domain Mark and listed in `PROVENANCE.md`.** Chosen in #113.
2. **Synthetic frames only, every face 25 or older.** The rule from #99, relaxed by #113 to admit Studio's photos.

## Decision

`web/public/data-tape/` holds the set `PROVENANCE.md` describes. Every frame under `photos/` is CC0 or Public Domain
Mark and has a `PROVENANCE.md` row with its licence. One measured face under 18 anywhere fails the tape, and nothing on
it is under-18 exposed. NudeNet's `suggestive` rating is not a reason to leave a frame out (#113). `tape.test.ts` "is the
adult set PROVENANCE.md describes…" checks the count, the ages and the licence rows (#99, #113).

## Consequences

- Good: the ages, the count and the licences are checked on every test run.
- Bad: that every frame outside `photos/` is synthetic, with no real person, is not machine-checked: a person reviews
  every re-recorded tape against `PROVENANCE.md` (#99; `CLAUDE.md`, marked **UNENFORCED**).
- Bad: a false NudeNet hit on an adult photo (the relay team, rated `explicit`) is blurred on the demo, though it can be
  unblurred; `PROVENANCE.md` documents it (#113).

## When to revisit

Not recorded.

## Sources

- smk762/argus-cull#99 (the must-never table; the first tape checks; synthetic-only, 25 and older).
- smk762/argus-cull#113 (CC0/PDM photos allowed, the 18+ fail-safe rule, Studio's 14 photos).
- smk762/argus-studio#278 (Studio's use of Cull's synthetic frames).
- `CLAUDE.md` "Must never happen" (the demo-tape row).
