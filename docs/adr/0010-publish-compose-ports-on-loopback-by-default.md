---
status: superseded
date: 2026-12-07
deciders: [smk762]
supersedes: []
superseded-by: [14]
tags: [compose, security, deployment]
---

# 0010. Publish compose's ports on loopback by default, and keep delete-any off

> The curator's port no longer follows `CULL_PUBLISH_IP`, and a published page needs a password:
> [ADR 0014](0014-read-the-curator-through-the-page-server-and-keep-its-port-on-loopback.md).

## Context and problem

`docker-compose.yaml` published the curator (`:8101`) and the page (`:3000`) on every host interface, so another
device could open the page without a clone, and it set `CURATOR_ALLOW_DELETE=1` unless `.env` said otherwise. Neither
service has a login. Any client that could reach the host could scan, export, overwrite the verdict labels and cohort
tags that the Policies panel and Run stats score against, and delete any scanned image from the source folder,
bypassing the page and its under-18 rule. An audit raised this (ai-code-auditor packs `84d2875e80`, `eb12fe2a47`,
`606b9d4105`, `acba20acd9`).

## Decision drivers

- A destructive capability should not be on by default on a port the LAN can reach.
- Opening the page from another device is a supported use and must stay one `.env` line away.
- The browser calls the curator directly (`curatorUrl` follows the page's host), so the two ports must be published
  on the same address.

## Considered options

1. **Bind both ports to `${CULL_PUBLISH_IP:-127.0.0.1}`, and default `CURATOR_ALLOW_DELETE` to `0`.** Chosen.
2. **Keep publishing on every interface, and add auth to the curator and the label writes.** Not now: the curator's
   API belongs to argus-curator, and a login for a local demo is a larger change than its threat calls for.
3. **Loopback for the curator only.** Rejected: the page on another device then cannot reach the curator at all.

## Decision

> Partly superseded by [ADR 0014](0014-read-the-curator-through-the-page-server-and-keep-its-port-on-loopback.md):
> `CULL_PUBLISH_IP` now controls only the page's port (`:3000`, which also requires `CULL_PASSWORD` when published beyond
> loopback), while the curator's port (`:8101`) binds `${CURATOR_PUBLISH_IP:-127.0.0.1}` separately. The delete-any
> default and `publish-guard` check below remain in effect.

Originally, both published ports bound `${CULL_PUBLISH_IP:-127.0.0.1}`, so setting `CULL_PUBLISH_IP` in `.env` to this
host's LAN address, or `0.0.0.0`, opened both. `CURATOR_ALLOW_DELETE` (`ARGUS_CURATOR_ALLOW_DELETE`) defaults to `0`, so
Delete takes only under-18 frames with an exposed reading unless `.env` sets `1`. README, `.env.example` and the
compose comments document what an open port allows. `scripts/test_compose_exposure.py` holds compose to this.

The two switches are safe apart and not together: with the ports open and delete-any on, every device on the network
can delete source images. A one-shot, `publish-guard`, refuses that start, and curator waits for it. Curator's
entrypoint runs the same check, since `docker compose restart` ignores the wait. Setting
`CULL_LAN_DELETE_OK=1` accepts the exposure and starts with a warning.

## Consequences

- Good: a fresh `docker compose up` exposes nothing to the LAN, and deletes nothing beyond the under-18 rule.
- Bad: a setup that opened the page from another device needs `CULL_PUBLISH_IP` in `.env` after upgrading.
- Bad: one that also turned delete-any on no longer starts until `.env` drops one of the two or accepts both.
- Still open (originally): once `CULL_PUBLISH_IP` opened the ports, anyone on that network could scan, export and label.
  [ADR 0013](0013-guard-the-page-with-one-shared-password-until-the-suite-has-a-login.md) and
  [ADR 0014](0014-read-the-curator-through-the-page-server-and-keep-its-port-on-loopback.md) put `CULL_PASSWORD` in
  front of the page and moved the curator's port to its own `CURATOR_PUBLISH_IP`. Publish either port only on a trusted
  network.

## When to revisit

When argus-curator or the page gains authentication, or cull is deployed somewhere other than a single trusted host.

## Sources

- smk762/argus-cull#162 (this change).
- ai-code-auditor packs `pack-argus-cull-84d2875e80`, `-eb12fe2a47`, `-606b9d4105`, `-acba20acd9`.
- `web/src/lib/types.ts` `curatorUrl` (the page's host carries over to the curator URL).
