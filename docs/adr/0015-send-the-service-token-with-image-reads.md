---
status: accepted
date: 2027-01-02
deciders: [smk762]
supersedes: []
superseded-by: []
tags: [security, curator, web]
---

# 0015. Send the curator's service token with image reads

## Context and problem

argus-curator will ask for `ARGUS_CURATOR_API_TOKEN` on `GET /image` and `GET /thumb`, as it does on a write
(smk762/argus-curator#379, its ADR 0017). The page's server passes reads on without the token
([ADR 0014](0014-read-the-curator-through-the-page-server-and-keep-its-port-on-loopback.md)), so against that curator
every thumbnail and image would fail. ADR 0014 names this as the time to revisit it.

## Decision drivers

- The browser never holds a service token (ADR 0011).
- The page has to work with today's curator, which ignores the token on a read, and with the next one.

## Considered options

1. **Send the token with the two image reads only.** Chosen.
2. **Send it with every read.** Rejected: no other read needs it, and a token sent where it isn't needed is one more
   place it can leak.

## Decision

`proxyCuratorRead` adds the token to `/thumb` and `/image` by the rule writes follow: from the server's environment, in
the `Authorization` header, and over plain http only to loopback or a listed host. Every other read goes without it.
What the page may read, who may ask, and the `private, no-cache` reply stay as ADR 0014 set them, and a `no-store` from
the curator is kept. `scripts/record_tape.py` sends the token with each `/image` by the same rule.

The rest of ADR 0011 and ADR 0014 stands. `curatorProxy.test.ts` and `test_record_tape.py` check this.

## Consequences

- Good: images load whether or not the curator asks for the token.
- Good: once the curator asks for it, reaching its port is no longer enough to see an image.
- Bad: whoever passes the page's own checks gets images with the server's token. `CULL_PASSWORD` and the page's address
  limit who that is, as before.
- Bad: on the compose network the token now goes in cleartext with each image, not only with each write (ADR 0011).

## When to revisit

When the curator asks for the token on its other reads, or the suite's login lands.

## Sources

- smk762/argus-curator#379 and its ADR 0017.
- ADR 0011 and ADR 0014 in this repo; `web/src/lib/curatorProxy.ts`; `scripts/record_tape.py`.
