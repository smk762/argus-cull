---
status: proposed
date: 2026-11-16
deciders: [smk762]
supersedes: []
superseded-by: []
tags: [licensing, detectors, agpl]
---

# 0006. Run the detectors from argus-retina's images; never import NudeNet or Ultralytics

## Context and problem

NudeNet and Ultralytics (EraX, the watermark detector) are AGPL-3.0. Cull used to build its own sidecar images from
`nudenet/`, `erax/` and `watermark/` in this repo, which put AGPL imports in an MIT repo. When argus-ci's `agpl-import`
suite rule arrived, those imports failed CI (#95). SingGuard was built here too, in `singguard/` (#117).

## Decision drivers

- The rest of the suite stays MIT and reaches the detectors over `POST /infer`; nothing links in-process (#95, "The
  boundary").
- argus-ci's `agpl-import` rule, with an empty baseline (#95, #101).
- One build per detector for the suite, owned by argus-retina (#98; smk762/argus-retina#9).

## Considered options

1. **Run argus-retina's published images and delete the sidecars here.** Chosen in #101 (NudeNet, EraX, watermark) and
   #117 (SingGuard).
2. **Keep the sidecars, with a reasoned `nosemgrep` exemption from the `agpl-import` rule on each import.** Done in #95
   to unblock CI, then replaced by option 1. #101 added a CI job that fails on any such exemption.

## Decision

Compose runs `ghcr.io/smk762/argus-retina-{nudenet,erax,watermark,singguard}` at `RETINA_TAG` and reaches them over
HTTP (#101, #117). No code in this repo imports `nudenet` or `ultralytics`: CI `suite-rules` runs argus-ci's
`agpl-import` with an empty baseline, and CI job `licence` fails on any `nosemgrep` exemption from that rule (#101;
`CLAUDE.md`). Weights retina does not ship (the watermark model, which states no licence) are fetched by a one-shot
compose service and checked by sha256 (#101).

## Consequences

- Good: the AGPL boundary is a process boundary, held by two CI checks, and detector fixes land once in retina (#101,
  #117).
- Good: retina's images gave the same detections as the old sidecars on 30 test images (#101, "Verified").
- Bad: cull's detectors move only when retina tags a release, and `RETINA_TAG` has to follow it (#117, which waited on
  retina v0.2.0).

## When to revisit

Not recorded.

## Sources

- smk762/argus-cull#95 (the AGPL boundary; the interim exemptions).
- smk762/argus-cull#98 and #101 (retina's NudeNet, EraX and watermark images; the `licence` job).
- smk762/argus-cull#117; smk762/argus-retina#9 (one SingGuard build for the suite).
- `CLAUDE.md` "Must never happen" (the AGPL row).
