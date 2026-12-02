---
status: proposed
date: 2026-11-14
deciders: [smk762]
supersedes: []
superseded-by: []
tags: [safety, blur, demo]
---

# 0002. A veiled frame never loads its image; the veil is a mosaic

## Context and problem

A CSS blur over a thumbnail still sends the thumbnail to the browser: the image is in the network panel, the cache and
any screenshot taken before the filter applies. For a frame held under [ADR-0001](0001-blur-fails-closed-and-some-holds-no-setting-lifts.md),
that is the image the hold exists to keep off screen. The hosted demo made this sharper, since anyone can open it (#74).

## Decision drivers

- A held or blurred frame must not be fetched, not just not painted (`CLAUDE.md` "Must never happen", the veiled-frame
  row).
- One look for every reason a frame is hidden, so a viewer cannot tell an under-18 hold from a policy veil by its blur
  (#74, #85).

## Considered options

1. **A frosted-glass mosaic: a 28-cell mosaic file recorded on the tape, or drawn in a canvas on the live page.**
   Chosen in #74, made final in #85.
2. **A heavy CSS blur over the thumbnail.** Replaced by the mosaic in #74 ("not a heavy blur"). Why the blur itself was
   rejected is not recorded beyond the `CLAUDE.md` rule that a veiled frame requests no thumbnail.

## Decision

`frameSource` in `web/src/lib/veil.ts` gives a veiled tile or detail view only the veil: on the static demo, the tape's
`veils/<id>-medium.webp` mosaic; on the live page, the same mosaic drawn from the thumbnail in a canvas that is never
shown. The full view is fetched only on *Unblur*, and only where that is allowed (#74, #85). Every veil reason (held,
scanning, NudeNet, policy, under 18) uses the one 28-cell mosaic (`VEIL_CELLS`, #85).

## Consequences

- Good: on the demo, a veiled frame's thumbnail and full image are never requested
  (`veil.test.ts` "frameSource: a veiled frame never requests its thumbnail or full view").
- Bad: the live page still downloads the thumbnail to draw its mosaic, so there the guarantee is that it is never
  painted, not that it never reaches the browser (#74).
- Bad: the tape carries an extra mosaic file per frame and strength (about 1 KB each, #74).

## When to revisit

Not recorded.

## Sources

- smk762/argus-cull#74 (veil until scored, the mosaic, the live page's canvas).
- smk762/argus-cull#85 (the final frosted veil, one mosaic for every veil).
- `CLAUDE.md` "Must never happen" (the veiled-frame row and its test).
