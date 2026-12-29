---
status: proposed
date: 2026-12-23
deciders: [smk762]
supersedes: []
superseded-by: []
tags: [compose, curator, suite]
---

# 0012. Warn when the suite file's detector URLs lose to the bundled detectors

## Context and problem

Curator takes a detector's URL from its own variable (`ARGUS_CURATOR_NUDENET_URL`) or the suite-wide one
(`ARGUS_NUDENET_URL`), and reads its environment before the suite file (`/etc/argus/suite.env`, argus-cortex
ADR-0009). Compose bundles NudeNet, EraX and the watermark detector, and gives curator their URLs as the default
for curator's own variables. Compose cannot read the suite file. So on a host whose suite file names a
shared retina and whose `.env` does not, curator's environment already holds the bundled URL when it reads the file,
and the suite's URL is never used.

The README, `.env.example` and a comment in `docker-compose.yaml` say so. The running stack did not: the detectors
answer, scans work, and nothing shows that they are not the ones the suite names (audit pack `2f3b5e4c34`).

## Decision drivers

- `docker compose up` with no `.env` and no suite file must still start with working detectors.
- A stack that starts today must still start.
- The operator should learn of the override from the stack, not only from the docs.
- No host name or URL from the suite file in a log.
- The check should read the suite file as curator does (argus-cortex's reader).

## Considered options

1. **A one-shot service that warns.** Chosen.
2. **Drop the bundled defaults from compose, so the suite file decides.** Rejected: a host with no suite file
   would get no detector unless `.env` names one, and `nsfw-ready` waits on the bundled detectors either way.
3. **Wrap curator's entrypoint to read the suite file before the defaults apply.** Rejected: it ties this compose
   file to the curator image's entrypoint and to the suite file's syntax, to move a default.
4. **Fail the start when the suite file is overridden.** Rejected for now: it would stop stacks that run today on
   hosts where the bundled detectors are what the operator wants for this demo.
5. **Leave it documented only.** What was there before; the pack is that this is not enough.
6. **Keep a line-pattern parser in a stock Python image.** What shipped first: the stock image has no
   argus-cortex, so the warning could disagree with curator. Replaced once the one-shot could run in the curator
   image, which already has cortex.

## Decision

Compose runs a one-shot, `suite-detectors`, beside the stack. It uses the same curator image `argus-curator`
builds, mounts `/etc/argus` read-only and runs as `nobody` with the suite file's group (gid 8120). It gets, for
each of the three detectors, what `.env` or the shell names (empty when the bundled default applies). For each
one left empty it reads the suite file with `argus_cortex.settings.read_suite_file` and, when curator's variable
or the suite-wide one is set there, prints one warning that names the variable and says to put it in `.env`. It
prints names, never values. It always exits 0: the whole check runs under one `try`, a missing suite file is
passed over in silence, a file that is there but unreadable prints the error's kind (never its message), and any
other failure prints its kind and is passed over too. `scripts/test_compose_suite_detectors.py` runs the script
with such a failure. Curator waits for it to finish, for two reasons that have nothing to do with
its answer: `docker compose up --wait` fails on a one-shot that no service depends on, and `docker compose up
argus-curator` would otherwise skip it. The precedence itself does not change.

## Consequences

- Good: the override is visible in `docker compose up` and in `docker compose logs suite-detectors`.
- Good: which detector the stack uses does not change, and curator starts about a second later, after the
  one-shot has run.
- Good: the warning uses the same parse as curator, including a later blank line that unsets a name.
- Bad: one more container reads the directory that holds the suite's tokens, read-only and without root.
- Bad: a warning in a one-shot's log is easy to miss under `docker compose up -d`.
- Bad: the one-shot now needs the curator image, so the first `up` builds that image before the warning runs.

## When to revisit

When compose can read the suite file, when curator gains a default that sits below the suite file, or if the
warning proves too easy to miss and failing the start is wanted instead.

## Sources

- argus-cortex ADR-0009 (the suite file); `docker-compose.yaml` (`argus-curator`'s environment and
  `suite-detectors`); `scripts/test_compose_suite_detectors.py`.
