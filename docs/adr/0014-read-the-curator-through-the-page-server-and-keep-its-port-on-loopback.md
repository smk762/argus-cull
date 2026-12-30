---
status: proposed
date: 2026-12-29
deciders: [smk762]
supersedes: [10]
superseded-by: []
tags: [security, curator, web, compose]
---

# 0014. Read the curator through the page's server, and keep its port on loopback

## Context and problem

The browser read scans, thumbnails and source images from the curator's port directly, so opening the page to a network
(`CULL_PUBLISH_IP`) had to open that port too (ADR 0010). The curator's reads need no credential. `CULL_PASSWORD`
(ADR 0013) therefore locked the page and left every source image open beside it. An empty password, which an unquoted
`$` in `.env` can cause, left the page open as well, with only a warning. An audit raised both (ai-code-auditor packs
`1de6dd1c1d`, `907b216d8a`, `bc1eec8048`, `6d62d9cc19`).

## Decision drivers

- One credential should cover everything a published page can show.
- The source folder can hold sensitive images, so a mistake must fail closed.
- Other Argus services may call this curator from another machine. That must stay possible.

## Considered options

1. **Send the page's reads through its server too, and give the curator's port its own address setting.** Chosen.
2. **Keep direct reads and make the curator ask for a credential on them.** Not here: that is argus-curator's API, and
   an `<img>` can't send a header.
3. **Bind the curator's port to loopback with no setting.** Rejected: it cuts off other services and reverse proxies
   that reach the curator from another machine.

## Decision

`GET /api/curator/...` on the page's server takes only the reads the page makes and passes them on without the service
token. The `Host` must be localhost, an IP address or a listed origin's host, because the curator's own check against
DNS rebinding no longer sees the browser's request. Replies carry `nosniff` and a CSP sandbox, since they are now on
the page's origin.

Compose publishes the page on `CULL_PUBLISH_IP` and the curator on `CURATOR_PUBLISH_IP`, both `127.0.0.1` by default.
The publish check refuses a published page with an empty password, with no setting that accepts it, and the web
container runs the check too. It only warns about `CURATOR_PUBLISH_IP`: naming that address is the choice itself.

## Consequences

- Good: a device on the network needs the password to see any image, unless `CURATOR_PUBLISH_IP` opens the other port.
- Bad: thumbnails and images pass through Node, the cost ADR 0011 declined when there was nothing to gain by it. They are
  not cached between requests either, so a frame a later scan withholds is not shown from a cache.
- Bad: a deployment whose curator is called from another machine must set `CURATOR_PUBLISH_IP` when it upgrades.
- Still open: any program on this machine can read the curator's port, and whoever has the password can fetch a frame
  the page would blur. The curator itself withholds only under-18 frames that are exposed or failed their nudity check.

## When to revisit

When argus-curator asks for a credential on reads, or the suite's login lands.

## Sources

- `web/src/lib/curatorProxy.ts` and its tests; `docker-compose.yaml` `x-publish-check`; `scripts/test_compose_exposure.py`.
- ai-code-auditor packs `pack-argus-cull-1de6dd1c1d`, `-907b216d8a`, `-bc1eec8048`, `-6d62d9cc19`.
