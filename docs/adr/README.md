# Architecture decision records

argus-cull's own decisions, one per file, in the MADR format that
[cortex ADR-0001](https://github.com/smk762/argus-cortex/blob/dev/docs/adr/0001-record-architecture-decisions.md) sets
out. Suite-wide decisions live in [argus-cortex's `docs/adr/`](https://github.com/smk762/argus-cortex/tree/dev/docs/adr);
cull's records build on these:

- [cortex ADR-0002](https://github.com/smk762/argus-cortex/blob/dev/docs/adr/0002-share-code-through-cortex-and-talk-over-http.md):
  share code through argus-cortex; talk across repos over HTTP.
- [cortex ADR-0005](https://github.com/smk762/argus-cortex/blob/dev/docs/adr/0005-dev-is-the-default-branch-main-only-takes-releases.md):
  `dev` is the default branch; `main` only takes releases.
- [cortex ADR-0006](https://github.com/smk762/argus-cortex/blob/dev/docs/adr/0006-ci-through-argus-ci-reusable-workflows-pinned-at-v1.md):
  CI through argus-ci's reusable workflows, pinned at `@v1`.
- [cortex ADR-0007](https://github.com/smk762/argus-cortex/blob/dev/docs/adr/0007-suite-rules-catalogue-with-a-shrinking-baseline.md):
  suite-wide lint rules in argus-ci, with a per-repo baseline that only shrinks.

Start a new record from [`0000-template.md`](0000-template.md) with the next free number, and add it to this table. An
accepted ADR is never edited: a change of mind is a new ADR that supersedes it, and only the old one's `status` and
`superseded-by` change.

The records below were backfilled by an agent from `CLAUDE.md` and merged PRs (#142). They stay `proposed` until a
person accepts each one.

| ADR | Title | Status | Date |
|---|---|---|---|
| [0001](0001-blur-fails-closed-and-some-holds-no-setting-lifts.md) | Blur until the checks clear a frame, and hold some frames no setting can reveal | proposed | 2026-10-27 |
| [0002](0002-a-veiled-frame-never-loads-its-image.md) | A veiled frame never loads its image; the veil is a mosaic | proposed | 2026-11-14 |
| [0003](0003-shield-follows-one-verdict-blur-follows-any-flag.md) | The shield follows one policy's verdict; the policy blur follows any policy's flag | proposed | 2026-10-27 |
| [0004](0004-the-hosted-demo-is-a-recorded-static-export.md) | The hosted demo is a recorded, static export that cannot write | proposed | 2026-11-14 |
| [0005](0005-the-demo-tape-holds-adults-and-only-cc0-or-pdm-photos.md) | The demo tape holds adults only, and real photos only when CC0 or Public Domain Mark | proposed | 2026-11-21 |
| [0006](0006-run-detectors-from-argus-retina-never-import-agpl-code.md) | Run the detectors from argus-retina's images; never import NudeNet or Ultralytics | proposed | 2026-11-16 |
| [0007](0007-track-curator-dev-at-one-recorded-commit.md) | Track argus-curator's `dev` at one recorded commit, and move everything that depends on it together | proposed | 2026-11-13 |
| [0008](0008-import-curator-docs-through-a-fail-closed-opsec-gate.md) | Import curator's docs through a fail-closed opsec gate, and fix hits in curator | proposed | 2026-11-14 |
| [0009](0009-keep-the-react-tooltip-and-skip-content-visibility.md) | Keep the React tooltip, and skip `content-visibility` on the grid | proposed | 2026-11-13 |
| [0010](0010-publish-compose-ports-on-loopback-by-default.md) | Publish compose's ports on loopback by default, and keep delete-any off | superseded | 2026-12-07 |
| [0011](0011-send-curator-writes-through-the-page-server-with-the-service-token.md) | Send curator writes through the page's server, which holds the service token | proposed | 2026-12-09 |
| [0012](0012-warn-when-the-suite-files-detector-urls-lose-to-the-bundled-detectors.md) | Warn when the suite file's detector URLs lose to the bundled detectors | proposed | 2026-12-23 |
| [0013](0013-guard-the-page-with-one-shared-password-until-the-suite-has-a-login.md) | Guard the page with one shared password until the suite has a login | proposed | 2026-12-29 |
| [0014](0014-read-the-curator-through-the-page-server-and-keep-its-port-on-loopback.md) | Read the curator through the page's server, and keep its port on loopback | proposed | 2026-12-29 |
| [0015](0015-send-the-service-token-with-image-reads.md) | Send the curator's service token with image reads | proposed | 2027-01-02 |

`0000-template.md` is cortex's template, not a decision; its link to ADR-0001 points at cortex's record.
