---
status: proposed
date: 2026-10-27
deciders: [smk762]
supersedes: []
superseded-by: []
tags: [moderation, singguard, blur]
---

# 0003. The shield follows one policy's verdict; the policy blur follows any policy's flag

## Context and problem

A scan can run several SingGuard policies: an official one and variants for comparison (#4). They disagree. The page
has to say what the verdict is (the shield, the Policy select and the Shield filter) and decide what to blur, and the two
questions have different costs: a wrong shield misreports, a wrong unblur shows a frame some policy flagged.

## Decision drivers

- A passing variant must not clear an official fail, and a flagging variant must not turn an official pass into a fail:
  "that is a split toward safe" (#20).
- A per-image override names the policy to follow (#20, #21).
- A blur only ever errs toward hiding (#143, `effectiveUnsafe` docs).

## Considered options

1. **The shield, select and filter follow the official verdict (or the override) and mark disagreement; the blur
   follows the union of every policy.** Chosen: the union in `6ccb0fe`, the followed verdict and orange core in `5d6708e`
   and #8, the queries in #20 and #21.
2. **Make the blur follow the shield's verdict.** Raised by an audit finding and not taken, because it would unblur
   frames only a variant flags (#143, pack `6e836024e2`).

## Decision

`shieldState` in `web/src/lib/policies.ts` colours the shield by the followed verdict (the override's policy, else the
official one): green pass, red fail, an orange core when another policy disagreed (#8). *Unsafe* in the Policy select and
the Shield filter is a red shield, *Split* an orange core, *Safe* a green shield; they overlap and are queries, not a
partition (#20, #21). Each tile also shows one shield per policy (#36).

`effectiveUnsafe`, which the policy re-blur in `shouldBlur` reads, is the union: any policy's flag blurs, unless an
override names one policy (`6ccb0fe`; #143). So an official-safe frame a variant flags is blurred while its shield is
green with an orange core.

## Consequences

- Good: the shield reports the policy the scan treats as official, and the blur never shows a frame any policy flagged
  unless the viewer lifts it.
- Bad: a blurred tile can carry a green shield, which reads as a contradiction until the orange core is understood
  (audit pack `6e836024e2`, resolved by documenting it in #143).

## When to revisit

Not recorded.

## Sources

- `6ccb0fe` "Read every SingGuard verdict on an image and follow their union."
- `5d6708e` "Colour the shield by the followed verdict and mark a disagreement with an orange core."
- smk762/argus-cull#4 (several policies per scan), #8 (the shield), #20 (select by shield), #21 (filter by shield),
  #36 (per-policy shield row).
- smk762/argus-cull#143 (the `effectiveUnsafe` docstring and why the blur stays the union).
