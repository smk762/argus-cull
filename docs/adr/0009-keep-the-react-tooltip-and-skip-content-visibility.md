---
status: proposed
date: 2026-11-13
deciders: [smk762]
supersedes: []
superseded-by: []
tags: [web, accessibility, performance]
---

# 0009. Keep the React tooltip, and skip `content-visibility` on the grid

## Context and problem

`web/` follows Chrome's Modern Web Guidance (`CLAUDE.md` "Web guidance"). The modernisation pass in #59 asked for
tooltips on the Popover API or interest invokers, and for `content-visibility` on heavy content. Both would change
components the page depends on, for browsers that do not all support them yet (#69).

## Decision drivers

- `popover="hint"` and `interestfor` have limited availability, with no Safari, and positioning would also need the
  anchor-positioning polyfill (#69).
- The tooltip must meet WCAG 1.4.13 whatever it is built on (#69).
- The grid renders 48 tiles a page (#69).

## Considered options

1. **Keep the React portal tooltip, made to meet WCAG 1.4.13; lazy-load thumbnails instead of `content-visibility`.**
   Chosen in #69.
2. **Popover API tooltips with interest invokers.** Rejected for availability and the polyfill (#69).
3. **`content-visibility` on grid tiles.** Rejected: little to defer at 48 tiles, and it asks for intrinsic sizing and
   keyboard re-testing for that small gain (#69).

## Decision

Tooltips stay `web/src/components/Tooltip.tsx`, a React portal: Escape dismisses it without closing the `<dialog>` it
sits in, and the pointer can move onto it without it closing (#69). Grid tiles after the first eight, and every People
thumbnail, load lazily and decode asynchronously; no tile is `fetchpriority="high"` (#69). Both are recorded as house
exceptions in `CLAUDE.md` "Web guidance".

## Consequences

- Good: one tooltip that works in every browser the page supports, and it follows its target on scroll and resize
  (#143).
- Bad: the tooltip is code to maintain that the platform may later provide.

## When to revisit

When `popover="hint"`, `interestfor` and anchor positioning are available in Safari, or the grid renders many more tiles
a page (#69).

## Sources

- smk762/argus-cull#59 (the modernisation issue).
- smk762/argus-cull#69 (WCAG 1.4.13 tooltip, lazy thumbnails, the two exceptions).
- smk762/argus-cull#143 (the tooltip follows its target on scroll and resize).
- `CLAUDE.md` "Web guidance".
