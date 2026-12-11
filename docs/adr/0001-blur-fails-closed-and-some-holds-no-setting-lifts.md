---
status: proposed
date: 2026-10-27
deciders: [smk762]
supersedes: []
superseded-by: []
tags: [safety, blur, minors]
---

# 0001. Blur until the checks clear a frame, and hold some frames no setting can reveal

## Context and problem

Cull shows a scan as it streams in, before the curator's slower checks have reported on each frame. A frame shown
before NudeNet has scored it, or before its age is known, may be one that must never be shown: an under-18 face with
exposure. A blanket "wait until NudeNet finishes" made *Unblur NSFW* look broken mid-scan, because it lifted nothing
until the whole scan was done (#6).

Some frames can never be cleared at all. The curator stops a rejected frame at rejection, with no age and no NudeNet
reading, so the under-18 rule could not fire on it, and a frame with no NudeNet score would have shown unblurred (#53).

## Decision drivers

- An unscored frame must not be shown while NudeNet is running (#6; `CLAUDE.md` "Must never happen").
- Clearly clothed frames should show as soon as their own readings land, not when the scan ends (#6, "Fastest safe
  unblur").
- A frame nothing can clear must stay hidden, whatever the user picks (#53).

## Considered options

1. **A per-frame hold (`revealHeld`) that no setting or click gets past, under an ordinary blur the viewer may lift.**
   Chosen in #6, widened in #53.
2. **Hold every frame until the scan's NudeNet pass finishes.** The behaviour before #6, replaced because it hid frames
   whose own status was already known (#6).
3. **A *Keep hard rejects* toggle that let rejected frames through.** Removed in #53 when rejected frames stopped
   getting the readings that could clear them.

## Decision

`revealHeld` in `web/src/lib/chunks.ts` holds a frame blurred against every setting, *Unblur NSFW* included, when:

- it was rejected (`passed: false`) (#53);
- a face, a body-only person or the set age reads under 18 and the exposed reading is 0.2 or more (#6; `CLAUDE.md`);
- NudeNet is running and has not reported on it (#6), or never did: its check failed or the scan ended first. Only
  when NudeNet is off for both the scan and the server does an unscored frame show;
- face detection is running, it has no age yet, and its exposed reading is 0.2 or more. Under 0.2 the under-18 rule
  cannot apply, so the age is not waited for (#6).

On top of the hold, `shouldBlur` blurs a frame whose exposed reading reaches the blur line (0.2 at most when the frame
has no age, since the under-18 rule cannot fire on it), one where NudeNet failed and
EraX alone scored it (#37), and one a policy flags (see [ADR-0003](0003-shield-follows-one-verdict-blur-follows-any-flag.md));
those the viewer may lift. The exposed reading is the strongest exposed class or `exposed_score`, the same signal for the
blur line and the under-18 rule (#143). A body-only age or the set age only ever adds a hold, never lifts one
(`CLAUDE.md`).

## Consequences

- Good: no frame is shown before the checks that could hide it have reported, and the under-18 hold cannot be switched
  off from the page. Each rule has a named test (`CLAUDE.md` "Must never happen": `veil.test.ts`, `lib.test.ts`).
- Good: a clothed frame unblurs as soon as NudeNet scores it under 0.2, mid-scan (#6).
- Bad: rejected frames stay blurred in the grid even when they carry a low NudeNet score from an older scan (#53,
  "Behaviour changes").
- Keeping or exporting an under-18 exposed frame is refused by argus-curator, not here (`CLAUDE.md`).

## When to revisit

Not recorded.

## Sources

- smk762/argus-cull#6 (`revealHeld`, the per-frame hold and the 0.2 floor).
- smk762/argus-cull#37 (EraX-only frames stay blurred).
- smk762/argus-cull#53 (rejected frames held; *Keep hard rejects* removed).
- smk762/argus-cull#143 (the blur line reads the strongest exposed reading).
- `CLAUDE.md` "Must never happen" (the unscored-frame, under-18 and uncertain-frame rows and their tests).
