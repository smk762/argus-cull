---
status: proposed
date: 2026-12-09
deciders: [smk762]
supersedes: []
superseded-by: []
tags: [security, curator, web, compose]
---

# 0011. Send curator writes through the page's server, which holds the service token

> Reads now take the same way (option 2 below):
> [ADR 0014](0014-read-the-curator-through-the-page-server-and-keep-its-port-on-loopback.md).

## Context and problem

argus-cortex 0.20 (cortex ADR-0012) gives each service a token for its write routes, and argus-curator adopted it
(curator#287, curator ADR 0014). Every curator route that is not GET, HEAD or OPTIONS now needs `Authorization: Bearer
$ARGUS_CURATOR_API_TOKEN`. Inside its container the curator binds `0.0.0.0`, so with no token set its writes answer
`503`. Before this change the browser called every curator route directly, writes included (`curatorUrl` in
`web/src/lib/types.ts`). A token the browser holds is a token every visitor can read, so the browser can't hold it.

## Decision drivers

- The browser never holds a service token.
- Use the architecture the live build already has: a Next.js server with API routes (labels, cohorts, captions,
  display). The static demo has no server and makes no writes (ADR 0004).
- Reads (thumbnails, full images, scan pages) are the bulk of the traffic and need no token. Leave them direct.
- The proxy must not become a token-bearing relay any page on the web can drive.

## Considered options

1. **A write-only proxy route on the page's server, `/api/curator/[...path]`.** Chosen.
2. **Proxy every curator call, reads included.** Rejected: thumbnails and images would pass through Node for no gain,
   and the browser would no longer need the curator's port at all, which is a larger change to compose and to
   ADR 0010.
3. **Have the deployment's reverse proxy add the header.** Rejected: compose runs no reverse proxy, and one that adds
   the token to any request reaching the curator's port gives that port back to everyone.

## Decision

The browser sends the curator writes it makes (`POST /scan/folder/stream`, `/scan/{id}/cancel`, `/scan/{id}/delete`,
`/scan/{id}/select`, `/scans/purge`, `/export/stream`, and `DELETE /scan/{id}`) to `/api/curator/...` on the page's
server. The route takes only those, refuses a request whose `Origin` is not the page's host or whose `Sec-Fetch-Site`
is not `same-origin`, refuses a page opened by a DNS name that `CURATOR_CORS_ORIGINS` does not list (DNS rebinding),
and sends it on to `ARGUS_CURATOR_URL` with `ARGUS_CURATOR_API_TOKEN`. The curator's reply, SSE
streams included, goes back as it arrives. The token follows cortex's `peers.peer_auth_headers` rule: it is withheld
over plain http unless the host is loopback or listed in `ARGUS_PLAIN_HTTP_KEY_HOSTS`. Compose lists
`argus-curator:8101`, passes the token to both services, and points the web service at `http://argus-curator:8101`.
`scripts/record_tape.py` sends the token on its one write, `POST /scan/{id}/select`, by the same rule.

## Consequences

- Good: the token stays server-side. The curator's port, when `CULL_PUBLISH_IP` opens it, no longer takes writes
  from anyone who reaches it.
- Bad: the page itself still has no login, so whoever reaches the page can write through it, as before (ADR 0010).
- Bad: `argus-curator:8101` is not loopback, so the allow-list sends the write token in cleartext on the compose
  network. Anything that can see that network can read it. The entry is that compose DNS name only. TLS between the
  page and the curator would remove the need for it.
  What limits it until then: that network is this compose project's own default network. `docker-compose.yaml`
  declares no `networks:` key and no `network_mode`, so only the services in that file join it, none of it is
  shared with another project or the host, and the hop never leaves this machine
  (`scripts/test_compose_exposure.py` fails if the file gains either key). The exception goes when the curator
  serves TLS, or when the two services share a Unix socket instead of a port.
- Bad: the web server reads the token from its environment only, not the suite file, so an operator sets it in
  `.env`. A curator named by `NEXT_PUBLIC_CURATOR_URL` other than the bundled one needs `ARGUS_CURATOR_URL` set to
  match.
- The route uses `node:http`, not `fetch`: undici's fetch drops a body silent for five minutes, and a scan may wait
  that long for a GPU lease. `Cache-Control: no-transform` keeps `next start`'s compression from buffering SSE.

## When to revisit

When the page gains a login, or cull moves the curator's reads behind the page's server too.

## Sources

- argus-cortex ADR-0012; argus-curator#287 and its ADR 0014; argus-mint#123 (a Python caller of the same tokens).
- `web/src/lib/curatorProxy.ts` and its tests; `web/src/app/api/curator/[...path]/route.live.ts`.
