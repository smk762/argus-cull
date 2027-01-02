# Changelog

Each release has a `## [x.y.z]` section here. The release workflow uses that section as the GitHub Release notes.

## [Unreleased]

### Added

- `CULL_PASSWORD` in `.env` puts one shared password on the page: the browser asks for it, and the page's server answers nothing without it, source images included. A stopgap until the suite has one login (ADR 0013).

### Changed

- **A page published beyond this machine needs a password.** With `CULL_PUBLISH_IP` set to anything but loopback and `CULL_PASSWORD` empty, the stack refuses to start, and `docker compose logs publish-guard` says why. A page on loopback needs none.
- **`CULL_PUBLISH_IP` opens only the page, no longer the curator's port** (ADR 0014). The page's server now fetches scans, thumbnails and images for the browser, so the password covers them. A page opened by a DNS name still needs its origin in `ARGUS_CURATOR_CORS_ORIGINS`.
  - The curator's reads need no credential, so its port (8101) stays on loopback. If another machine calls this curator, such as another Argus service or a reverse proxy, set `CURATOR_PUBLISH_IP` to the address it uses, or it loses the connection on the next `docker compose up`.
  - `NEXT_PUBLIC_CURATOR_URL` is no longer read. If it named a curator other than the bundled one, set `ARGUS_CURATOR_URL` to that curator.
- **SingGuard is no longer sent folder names or captions by default.** `ARGUS_CURATOR_SINGGUARD_CONTEXT` is now `age,scene`, from `age,folder,caption`. Both are your own text, going to whatever server `ARGUS_CURATOR_SINGGUARD_URL` names. In a trial with stand-in names and captions, SingGuard flagged 19 of 23 frames it should flag with age and scene alone, and 13 to 15 with a folder name and caption added.
  - A `.env` copied from the old `.env.example` still names `age,folder,caption`: change that line to `age,scene`. To keep sending them, leave it.
- `npm run dev` and `npm start` listen on this machine only, since the page now hands on the source images. The container runs `npm run start:container`, and an image run without compose refuses to start with no `CULL_PASSWORD`. If you publish it on loopback only, pass `CULL_ALLOW_UNAUTHENTICATED=1` instead.

### Fixed

- **Thumbnails and images load from a curator that asks for its token on them** (smk762/argus-curator#379, ADR 0015). The page's server sends `ARGUS_CURATOR_API_TOKEN` with those two reads as it does with writes, and `scripts/record_tape.py` sends it with each image. Today's curator ignores it. The browser still never holds it.
- A scan reads its event stream with [argus-cortex's npm package](https://www.npmjs.com/package/@dragonhound/argus-cortex) instead of a copy here (smk762/argus-ci#245). A final event with no blank line after it is no longer lost, and the connection closes if the page stops reading early.

### Internal

- CI starts the built server and checks that it asks for `CULL_PASSWORD`.
- The docs gate's rules come from [argus-cortex's npm package](https://www.npmjs.com/package/@dragonhound/argus-cortex) instead of a copy here (smk762/argus-ci#245). It now also refuses `user@host`, and allows reserved example addresses such as `you@example.org`. The daily curator sync checks the docs in its own job, which can't write to the repo.
- The `suite-detectors` one-shot reads `/etc/argus/suite.env` with argus-cortex's reader, in the curator image, so the warning matches what curator would take from the file. A suite file that is there but unreadable is named by the error's kind; a missing file is still silent.

## [0.10.0] - 2026-12-28

**Upgrading a deployment:** compose builds curator `dev` at 0a59da49c, the code of curator v0.29.1, so run `docker compose up --build`. If your `.env` sets `RETINA_TAG=0.4.0` (the old `.env.example` did), delete the line or set it to `0.5.0`: it keeps the detectors on the old images. With a SingGuard setting in `.env` and an image that old, the `singguard` container refuses to start. If you run it with `SINGGUARD_GPU_COORDINATOR=broker` and the broker is on plain `http://`, list its `host:port` in `ARGUS_PLAIN_HTTP_KEY_HOSTS`. Nothing else is needed: the volumes and their contents carry over.

### Changed

- **The default detector images are argus-retina 0.5.0** (`RETINA_TAG` for `nudenet`, `erax`, `watermark` and `singguard`), from 0.4.0 (argus-cortex#409). The models, their weights and thresholds are the same. SingGuard now judges a check whose output holds disagreeing `<answer>` tags unsafe. The nudity and watermark detectors now refuse an image file over 32 MiB: its check fails, so the frame stays blurred, an NSFW filter leaves it out, and a watermark scan rejects it. Curator never keeps or exports such a frame when its age reads under 18 (next entry).
- **Curator moves to `dev` at 0a59da49c** (`0.21.1.dev244+g0a59da49c`, the tree of curator v0.29.1), from 499a0bab0. The compose build, the fixture's recorded scan, the imported docs and the wire schema move with it. Its [v0.29.1 notes](https://github.com/smk762/argus-curator/releases/tag/v0.29.1) list the rest.
  - An image with an age under 18 whose NudeNet check failed is never kept or exported, with or without an NSFW filter. The page says so, where it would have said no check ran.
  - A move export no longer replaces a different file in the output folder, or puts an image beside another image's sidecars: the image stays in the source folder and `ExportResult.conflicts` names it (argus-curator#350).
- Compose passes SingGuard retina's new setting names, `ARGUS_RETINA_SINGGUARD_*`. An existing `.env` keeps working: `SINGGUARD_QUANT`, `SINGGUARD_MAX_NEW_TOKENS`, `SINGGUARD_MAX_NEW_TOKENS_FAST` and `SINGGUARD_FORCE_THINKING` are still read, after the new names. `SINGGUARD_GPU_COORDINATOR`, `SINGGUARD_PORT` and `WATERMARK_WEIGHTS_*` are compose's own and keep their names. `.env.example` no longer sets `RETINA_TAG`, so a new `.env` follows compose's default.
- Compose and the page's server use curator's new setting names, `ARGUS_CURATOR_*`, so curator no longer logs deprecation warnings at start. An existing `.env` keeps working: `CURATOR_CORS_ORIGINS`, `CURATOR_TRUSTED_HOSTS`, `CURATOR_ALLOW_DELETE` and `CURATOR_ALLOW_MOVE` are still read, after the new names. `CURATOR_SOURCE_PATH`, the host folder to scan, and `CURATOR_PORT` are compose's own and keep their names. If you merge the new `.env.example` into your `.env`, drop the old line for each setting you copy.

### Added

- The export dialog lists each image a move left in the source folder, with the file in its way. It said only how many were skipped.

### Internal

- The shared Dragonhound layer moves to dh-shared 1.2.14: the demo bar's Iris link is now vramstoker.

## [0.9.0] - 2026-12-27

**Upgrading a deployment:** compose builds curator `dev` at 499a0bab0, the code of curator v0.29.0, so run `docker compose up --build`. Curator now reads every one of its settings from the suite file (`/etc/argus/suite.env`), after the environment, so a line there that did nothing before may take effect. A SingGuard judge URL with a non-ASCII host name needs its `xn--` form. Curator logs a deprecation warning for the `CURATOR_*` names compose still sets; they keep working.

### Fixed

- A scan stream that ends in lone-CR line endings no longer drops its last frame and reports "ended without a result" (#233).
- The `suite-detectors` one-shot exits 0 whatever goes wrong in it, so it can never stop curator from starting: a failure it did not foresee prints its kind and is passed over.
- `scripts/record_tape.py` no longer reads a file listed as `notes.txt` or `scan.xmp` as its own caption sidecar.
- `make pages` stops when `TAPE_DIR` is not under `web/public/`, instead of building a page that loads a tape the export does not hold.
- The daily Curator drift run opens an issue when it fails before it knows whether curator moved, and no longer opens a new issue every day when it cannot list the open ones.
- `curator-docs.mjs --pull` refuses a doc, image or schema that is a symlink or a folder in curator, instead of importing the link's target path as the file's text. The drift run's `record` job refuses a symlink in its patch, as `publish` does.

### Changed

- **Curator moves to `dev` at 499a0bab0** (`0.21.1.dev231+g499a0bab0`, the tree of curator v0.29.0), from a277df451 (#219, #232, #234). The compose build, the fixture's recorded scan, the imported docs and the wire schema move with it. Curator's variables are now `ARGUS_CURATOR_*`, with the old names still read, and it requires argus-cortex 0.24. Its [v0.29.0 notes](https://github.com/smk762/argus-curator/releases/tag/v0.29.0) list the rest.

### Internal

- `knip` runs in CI and `make check`, and fails on a dead file, export or dependency, or an export only a test imports (#233).
- A test fails when a type in `web/src/lib/types.ts` is named after a curator model without building on it (#233).

## [0.8.0] - 2026-12-21

**Upgrading a deployment:** compose builds curator 0.28.0 (Python 3.13, argus-cortex 0.23), so run `docker compose up --build`. If the page or `ARGUS_CURATOR_URL` reaches the curator by a DNS name other than `argus-curator`, list it in `CURATOR_TRUSTED_HOSTS` (see Fixed). Curator now refuses an unrecognised `ALLOW_MOVE`/`CURATOR_ALLOW_MOVE`, `CURATOR_ALLOW_DELETE` or `CURATOR_DEVMODE` value at start, and refuses a world-writable GPU lock directory or leftover `0666` `argus-gpu.lock` (delete any old one). A `.env` that sets `RETINA_TAG` keeps that pin.

### Added

- The hosted demo serves `robots.txt` and `sitemap.xml`; the sitemap lists each page's canonical link.

### Security

- **The static demo never loads the thumbnail of a veiled frame.** A frame whose veil file was missing from the tape fell back to a mosaic drawn from the real thumbnail, held and under-18 frames included. It now shows frost and loads no image.
- **A frame NudeNet never scored stays blurred after the scan.** Once nothing was pending, a frame whose NudeNet check failed, one left over when the scan stream dropped, and one in a scan that died before NudeNet finished all showed unblurred. They now read *Held: not checked by NudeNet*, and no setting lifts it. The same holds a scan made without NudeNet when the server has it now: scan again to see its frames.
- **A frame with no age blurs from an exposed reading of 0.2, not 0.25.** The under-18 hold needs an age, so a faceless frame between the two showed. The viewer may unblur it, as any NudeNet flag.

### Fixed

- **Compose trusts the curator's own service name** (#200). Curator 0.27 refuses every request whose `Host` is a DNS name it does not list in `CURATOR_TRUSTED_HOSTS`, reads included, so the page's server, which calls `http://argus-curator:8101`, would get `403 untrusted Host`. Compose now lists `argus-curator` and keeps what `.env` adds. **Upgrading:** if the page or `ARGUS_CURATOR_URL` reaches the curator by any other name (a LAN host name, a reverse proxy's `Host`), list that name, without a port, in `CURATOR_TRUSTED_HOSTS`. IP addresses and `localhost` need none.
- Run stats counts a frame with no exposed score as unscored, as the NudeNet bands do.
- The page's server treats an IPv4-mapped loopback `ARGUS_CURATOR_URL` (`http://[::ffff:127.0.0.1]:8101`) as loopback, so writes there carry the curator token.
- `scripts/record_tape.py` strips a key as an endpoint only when `url`, `host`, `addr`, `endpoint` or `uri` is a whole part of its name, so keys such as `security` are kept.
- A frame flagged by one exposed class, with a lower `exposed_score`, is labelled as a NudeNet flag, not a policy one.
- `scripts/record_tape.py` refuses a caption sidecar outside `--images` (a `..` path, or a link out of the folder) instead of publishing its text in `captions.json`.
- Compose's default `NEXT_PUBLIC_CURATOR_URL` follows `CURATOR_PORT`; `.env.example` no longer sets it. A wrong `CULL_COHORTS_PATH` stops `docker compose up` instead of becoming an empty folder.
- `.env.example` says what `ARGUS_CURATOR_API_TOKEN` guards (writes sent to the curator's port) and what it does not (writes through the page, which has no login).
- The AGPL-exemption and runtime-coupling guards read files whose names git quotes (non-ASCII and the like), which they used to skip.
- A link with a blank `cropcut=` reads as no cut given (the default, 17%), not as the smallest cut, 1%.

### Tests

- Component tests (#197): `jsdom` and `@testing-library/react` as dev dependencies. Vitest still runs in `node`; a component test opts in with `// @vitest-environment jsdom`. The first, `components/Tooltip.test.tsx`, checks the WCAG 1.4.13 behaviour CLAUDE.md relies on: Escape closes the tooltip without reaching its dialog, and the pointer can move onto it.
- Property tests (#192): fast-check over the blur and veil rules, the curator proxy's guards, the URL state, the demo keep set and the gallery sort (`web/src/lib/*.property.test.ts`, profiles in `web/src/lib/pbt.ts`), and a Bombadil job that explores the static demo against `web/bombadil/spec.ts`. Not required yet.

### Changed

- **Curator moves to `dev` at a277df451** (`0.21.1.dev185+ga277df451`, the tree of curator v0.28.0), from 6060f5aaf (#208, #214, #217). The compose build, the fixture, its recorded scan and the imported docs move with it. Curator now runs on Python 3.13 and argus-cortex 0.23, reads each image per phase instead of holding every image's bytes in memory, and refuses an unrecognised `ALLOW_MOVE`/`CURATOR_ALLOW_MOVE`, `CURATOR_ALLOW_DELETE` or `CURATOR_DEVMODE` value or a world-writable GPU lock directory / `0666` `argus-gpu.lock` at start.
- **The curator's types are generated from its wire schema.** `make sync-curator` and the daily drift job import `curator-wire.schema.json` at the recorded commit and regenerate `web/src/lib/generated/curator.ts`; a schema change the page doesn't fit fails typecheck. The page's types now say `guard_variants` can be null, as the curator sends it when no variant ran.
- **The keep set reads curator's `kept` flag** (#199, argus-curator#307). Downloads, counts, Run stats, the grid's Keep chips and the subset all read whether a row is kept from `kept`, through one helper. A recorded or pre-0.27 response without it falls back to an empty `keep_reason`. *Selected paths (JSONL)* rows carry `kept`, and so do the demo's, the sample tape's and `record_tape.py`'s select rows.
- The default detector images are argus-retina 0.4.0 (`RETINA_TAG` for `nudenet`, `erax`, `watermark` and `singguard`). A `.env` that already sets `RETINA_TAG` keeps that pin.

## [0.7.0] - 2026-12-10

**Upgrading a deployment:** compose now publishes the page and the curator on `127.0.0.1` only. To open cull from another machine, set `CULL_PUBLISH_IP` in `.env` to this host's LAN address (or put a proxy in front), and list each origin the page is opened as in `CURATOR_CORS_ORIGINS`. `CURATOR_ALLOW_DELETE` defaults to `0`. The `local-singguard` profile refuses to start without `ARGUS_ADMIN_TOKEN`. The web container runs as `CULL_UID`:`CULL_GID` (default `1000:1000`, the image's `node` user), and a one-shot gives that user the labels folder: if your uid is not 1000, set both to yours first. Set `ARGUS_CURATOR_API_TOKEN` (curator writes answer `503` without it), and create `/run/argus-gpu` (`root:argus`, `2770`) before moving `ARGUS_GPU_LOCK_DIR` there with every other GPU service on the host. The curator container now runs as uid 1000, not root, with its caches at `/home/curator`: before the first `up`, run `sudo chown -R 1000:1000 ~/.cache/argus_curator ~/.cache/huggingface ~/.insightface` and the same on the export folder (`CURATED_OUTPUT_ROOT_PATH`, `./out`), and change any `/root/...` curator path in your `compose.override.yaml`. The source folder must be writable by uid 1000 too for Move and Delete. If `NEXT_PUBLIC_CURATOR_URL` names another curator, or you run the web image without this compose file, set `ARGUS_CURATOR_URL` on the web container to that curator, or the page's writes go to `argus-curator:8101` (`localhost:8101` without compose) instead. See ADR 0010 and ADR 0011.

### Security

- **Curator writes carry its service token, and the browser never holds it** (#175, argus-cortex ADR-0012, curator#287, ADR 0011). The page sends scan, select, export, delete, stop and purge to its own server, `/api/curator/...`, which takes only those writes and only from the page's origin (one opened by a DNS name must be listed in `CURATOR_CORS_ORIGINS`), and sends them to `ARGUS_CURATOR_URL` with `ARGUS_CURATOR_API_TOKEN`. Reads stay direct. Compose passes the token to the curator and the page, and lists `argus-curator:8101` in `ARGUS_PLAIN_HTTP_KEY_HOSTS`. **Set `ARGUS_CURATOR_API_TOKEN` in `.env`**: a curator with cortex 0.20 answers every write `503` without one. `scripts/record_tape.py` sends it on `POST /scan/{id}/select`. Over plain http the token goes only to loopback or a listed host.
- **Compose exposes nothing without a login by default** (#162, ADR 0010):
  - the page (3000) and the curator (8101) bind to `127.0.0.1` unless `CULL_PUBLISH_IP` names another address, and SingGuard's port is always loopback;
  - delete-any is off unless `.env` turns it on;
  - the labels one-shot skips symlinks and never follows one when it chowns (`! -type l`, `chown -h`), so a link in the folder cannot hand a host file to uid 1000;
  - SingGuard's entrypoint refuses to start without `ARGUS_ADMIN_TOKEN`, which retina before 0.4 left open when empty.
- The web container runs as the unprivileged `node` user (#157).
- **Secrets and write tokens stay away from unreviewed code** (#163, #167):
  - Curator drift is split in two. `record` installs and runs the new curator commit with a read-only token and no secret, and hands on a patch of the sync paths alone. `publish` never runs curator code: it applies that patch, refuses anything outside `SYNC_PATHS` (renames included), and only then runs the opsec gate with the private deny-list.
  - A tag or dispatch deploys only a commit whose CI passed on a push to `dev` or `main`, and a dispatch runs only from `dev`, `main` or a `v*` tag.
  - A running Pages deploy is never cancelled by a newer one.
- **The private deny-list is required** (#166, #167): an empty `OPSEC_DENYLIST` fails CI's docs check, every deploy (staging included) and the drift sync's gate. A fork's or Dependabot's pull request, which GitHub gives no secrets, warns instead, and the push to `dev` re-checks it (#170).
- Third-party actions are pinned to commit SHAs (#156), argus-ci to its v1.0.0 release by SHA, with Dependabot proposing each later release as a PR (#159); Dependabot waits 7 days before proposing a new release (#160).
- `record_tape.py` opens only `http(s)` curators, redirects included, so a saved scan cannot pull in `file://` or `ftp://` (#156, #160). It honours `http_proxy` and `https_proxy`, and no other proxy scheme (#170).
- The drift sync refuses a patch that adds a symlink, and files an issue even when a publish step fails (#170).

### Changed

- **The GPU lock directory moves to `/run/argus-gpu`, `root:argus` mode `2770`** (#174, argus-cortex
  [#294](https://github.com/smk762/argus-cortex/issues/294), [#316](https://github.com/smk762/argus-cortex/pull/316), ADR-0014).
  The compose default for `ARGUS_GPU_LOCK_DIR`, `.env.example` and the README change from `/tmp/argus-gpu`.
  **Upgrading:** create the directory with the tmpfiles.d line `d /run/argus-gpu 2770 root argus -` in
  `/etc/tmpfiles.d/argus-gpu.conf`, then `sudo systemd-tmpfiles --create /etc/tmpfiles.d/argus-gpu.conf`. If `.env`
  sets `ARGUS_GPU_LOCK_DIR=/tmp/argus-gpu`, change it to `/run/argus-gpu`. Every GPU service on the host (curator,
  lens, forge, retina) must switch together, or they lock different files and stop excluding each other.
- **Curator moves to `dev` at 6060f5aaf** (`0.21.1.dev130+g6060f5aaf`), from c0eae757a (#149, #176). The fixture, its recorded scan, the compose build and the imported docs move with it.
- After a delete or a move, the page takes the curator's own recount of the scan (totals, regrouped near-duplicates, identities), not one it worked out itself (#167). Until the curator answers, the counts are read off the rows left, and a slower, older recount never overwrites a newer one (#170).
- The release workflow tags `latest` only for a final `vX.Y.Z` release (#164).
- `CLAUDE.md` gives the setup commands (#169).

### Fixed

- **The labels folder goes to `CULL_UID`:`CULL_GID`, not always uid 1000** (#172). The web container runs as the same ids (default `1000:1000`, unchanged), so a host user with another uid sets theirs in `.env` and keeps their label files. `labels-owner` refuses an id that is not a number before it changes anything.
- **The `licence` check skips only the two files that state the agpl-import rule** (`CLAUDE.md`, ADR 0006), not the whole `docs/adr/`, `web/content/curator/` and `web/vendor/` trees or the lockfile, so a suppression in code under them fails CI again (#171).
- The NudeNet sort ranks by the reading the blur uses (the highest exposed class, or the exposed score) (#156). A record with nothing exposed scored sorts last both ways, as unscored, not first as a 0 reading (#170).
- Sort by policy follows a frame's policy override (#150). An empty exposed-label selection is named rather than left out (#150).
- The keep set is read only for the scan on screen (#153).
- The curator's caches and models mount under `/home/curator`, where the uid-1000 curator image can reach them. Under `/root`, as in 0.6.0, the new curator could not start.
- The URL keeps face names and the NudeNet threshold across a reload (#161). The page fails fast on a bad blur score (#161), and the content rating comes from the curator (#161).
- `record_tape.py`:
  - swaps only absolute folder and root paths (#150);
  - swaps re-derived veils in whole (#156);
  - resolves `--images` itself, so a relative or symlinked folder works (#167);
  - makes the veils folder's missing parents (#167).
- The workflow, compose and licence tests check what they claim:
  - compose ports in every short form, with a long-form entry failing loudly;
  - SingGuard's entrypoint run under `sh`;
  - the licence scan reads files that are not UTF-8 and numbers lines as `grep -n` does (#167, #169).
- The write proxy's `502` names the error code, not the curator's address, and it stops reading a chunked body at the size cap.
- `record_tape.py` does not carry the curator's token onto a redirect.
- The `licence` check catches semgrep's short suppression marker too, and CI runs all the scripts' tests.
- A test fails on any coupling to the GPU runtime another repo owns: cull reaches GPU work only through argus-curator (#152).

## [0.6.0] - 2026-12-03

### Security

- Clears Dependabot alert 54: cross-spawn 7.0.6 → 7.1.2 (GHSA-ghv9-86vm-4v8m, command injection when spawning batch files on Windows). It reaches the build only through eslint. `npm audit` reports none.

### Added

- The hosted demo deploys itself through argus-ci's `pages-deploy` action (#126, #136, #140): a `v*` release tag deploys production (cull.dragonhound.dev), and every `dev` commit that passes CI deploys staging (https://dev.argus-cull.pages.dev, noindex). Each deploy waits for CI, never replaces a newer commit with an older one, checks the site serves this commit, and sends production pages to IndexNow (#135). **This release is the first production deploy from a tag.**
- **The demo tape holds real photos** (#113): 14 CC0 sports photos from PD12M join the 53 synthetic frames (67 in all), re-recorded on curator 0.18.0. A real photo must be CC0 or Public Domain Mark and listed with its licence in `PROVENANCE.md`, and every measured face, background included, must read 18 or older; `tape.test.ts` checks both.
- Open Graph and Twitter card tags on every page of the static demo, with a 1200×630 share image (`/og.png`) and a per-page `og:url` (#131).
- `docs/adr/`: an index, argus-cortex's template and nine ADRs backfilled from `CLAUDE.md` and merged PRs, all `proposed` until a person accepts them (#142, #144).
- *Evaluate keep set* reads body pose from the curator's argus-puppet stage (argus-curator#221, on curator `dev`): a *Body poses* stat, and a note when one scan-level pose cluster holds 40% or more of the kept frames that have one (at least 10), naming its usual stance, arms and facing, with a button to open its most central frame; at 75% the note says the keep set has collapsed onto it. It applies to every target category. When a quarter or more of the keep set has no measured pose, a note says how many and why. Nothing shows on a scan without the stage. The cut-offs are uncalibrated on real sets (smk762/argus-puppet#1, phase 3).
- Compose labels the Argus services it runs for the suite directory (smk762/argus-cortex#212): the curator (`argus.peer: curator`, port 8101) and argus-retina's `nudenet`, `erax`, `watermark` and `singguard` (port 8080) each carry `argus.peer`, `argus.service`, `argus.health` and `argus.port`, with `ARGUS_PEER` in their environment, the same names their own compose files use. argus-iris's node agents read the labels; the web container and the one-shot jobs carry none. Until the curator and retina images here are built from a release with argus-cortex 0.16's health contract, the directory lists them with their health marked off contract. `scripts/sync_check.py` fails when an Argus service container lacks a label.
- Compose marks the containers that are not suite peers on their key lines (`# nosemgrep: service-peer-label <reason>`, for argus-ci's `service-peer-label` rule): `watermark-weights` (one-shot), `nsfw-ready` (readiness gate) and `web` (UI). `scripts/compose_labels.py` reads a service key with a trailing comment as its own service.

### Changed

- **Curator moves to v0.25.0** (curator `dev` at c0eae757a, the release's content; its `/health` reports `0.21.1.dev73+gc0eae757a` because the tag sits on curator's `main`). The fixture, its recorded scan and the imported docs move with it.
- **The suite settings file and suite-wide peer names** (#138, argus-cortex ADR-0009). Compose mounts `/etc/argus` read-only into the curator with the `argus` group (gid 8120), so it reads `/etc/argus/suite.env`; a host without the directory still starts. Each detector URL is curator's own `ARGUS_CURATOR_<PEER>_URL`, else the suite-wide `ARGUS_<PEER>_URL`, else the bundled service, and `ARGUS_CURATOR_PUPPET_URL` is passed the same way. **`off` now turns a detector off; empty means unset** and falls through to the bundled default. `.env.example` no longer sets the bundled URLs, so a copied `.env` doesn't hide the suite-wide ones.
- **The GPU lease is no longer forced on.** Compose passes `ARGUS_GPU_COORDINATOR` only when `.env` sets it, so a broker URL and token (in `.env` or the suite file) select argus-iris, falling back to the host lock. With no broker the GPU is not gated: set `ARGUS_GPU_COORDINATOR=lease` to keep taking turns with argus-lens. Compose no longer passes `ARGUS_GPU_TENANT_MANIFEST` or `ARGUS_GPU_BROKER_FALLBACK` (cortex's defaults are the same), and `.env.example` drops them with the legacy `ARGUS_GPU_COORDINATOR` lines.
- The curator drift workflow keeps one sync PR, from the branch `sync/curator`: when curator `dev` moves again before it merges, the branch is force-pushed and the PR retitled, instead of a new PR opening for every curator commit. Leftover per-commit `sync/curator-<sha>` PRs are closed as superseded.
- The hosted demo's CSP allows the Cloudflare Web Analytics beacon (`https://static.cloudflareinsights.com` in `script-src`), so page views are recorded (#112). The self-hosted policy is unchanged.
- dh-shared 1.2.8 → 1.2.11: the demo strip links Proof and Iris, with the theme-cookie fixes and wider strip breakpoints (#125).
- The select request names `nsfw_exposed_labels` whenever an exposure threshold is live, instead of leaving it out when it matched cull's copy of argus-cortex's default (#143).
- `TargetProfile.target_category` is a `string`, not a copy of argus-cortex's taxonomy literals, which had already missed `concept` (#119).
- `scripts/csp.mjs` refuses a non-empty `NEXT_PUBLIC_BASE_PATH`: `next.config.ts` sets no base path, so the export always serves from the root (#143).
- **SingGuard is argus-retina's (argus-retina#9).** The `local-singguard` profile runs `ghcr.io/smk762/argus-retina-singguard` (`RETINA_TAG`, now 0.2.0 for every retina image) instead of building `singguard/`, which is gone. Point the curator at it with `ARGUS_CURATOR_SINGGUARD_URL=http://singguard:8080` (it was `:9150`). It is 4-bit by default (about 3.5 GB of VRAM; `SINGGUARD_QUANT=bf16`), fetches its weights into the `singguard_weights` volume on first start (the old `singguard_hf` volume can be removed), does text-only checks too, and publishes host port `8134`. `SINGGUARD_MODEL`, `SINGGUARD_REVISION` and `SINGGUARD_LOAD_IN_4BIT` are gone: retina pins the model. GPU leases are off for it by default (`SINGGUARD_GPU_COORDINATOR`), because the curator calls it while holding the scan's host lease.

### Fixed

- **The opsec gate on imported docs** (#143): 100.64.0.0/10 (CGNAT, Tailscale) counts as private, link-local covers all of fe80::/10, a pattern hit that overlaps a denylisted term is withheld from the log, and denylist hits report line numbers from the original text. SVGs go through the gate in `docs:pull` and `docs:check`.
- The policy blur reads the strongest exposed reading, the same signal as the under-18 rule, so a frame whose `exposed_score` is low but one exposed class is high now blurs (#143). This only adds blur.
- The imported curator docs keep a `../` image for the import to resolve instead of dropping it, render a clickable image whose definition the link shares (`[![d][d]][d]`), and take a page's title from outside fenced code blocks, so a `# comment` in a code block is not the title (#143, #145).
- The captions route returns 400 for a `null` body; a caption shows once when the `.txt` and the XMP description agree; cohort phrases no longer match across a caption/keyword boundary (#143).
- A tooltip follows its target on scroll and resize (#143).
- The imported curator docs read a root-relative link or image (`/docs/x.md`, `/assets/x.png`) as curator's repo root, as GitHub does: a link goes to the imported page or to GitHub at the recorded commit instead of this site's root, and an image loads from the vendored copy's root instead of below the page's own directory. An image pointing at the repo root itself (`/`) is dropped.
- `scripts/record_tape.py` puts back a tape an interrupted swap left only as `<tape>.old` before building, instead of deleting the only good copy.
- `scripts/compose_labels.py` no longer stops reading `services:` at a column-0 comment, which hid every service after it from `sync_check.py`.
- Opening another scan or folder clears the selection, so *Delete selected* never reaches files with the same names picked in the previous one.
- The demo: a frame with no `detail/` file opens without it instead of refetching; a failed *Reset labels* shows its error; replaying an empty scan finishes; a result named `constructor` or `__proto__` no longer finds a tape file.
- *Scanned by* says an all-slow scan may be a cascade whose fast screen flagged every frame, as it does for all-fast.
- Doc heading ids match GitHub's when a numbered heading collides with a repeat ("Foo", "Foo", "Foo 1").
- `record_tape.py` swaps host paths only as whole path components (`/data` no longer rewrites `/database`), scrubs object keys too, keeps an RGB PNG's transparency key, and refuses a saved scan's `rel_path` that leaves `--images`.

## [0.5.0] - 2026-11-19

### Security

- Clears all 44 open Dependabot alerts: Next.js 16.2.4 → 16.4.6 (with `eslint-config-next`), which brings sharp 0.35.5 and its own PostCSS 8.5.23; Vitest 4.1.11 → 4.1.12 (`@vitest/mocker`); typescript-eslint 8.72.0 → 8.73.0 (minimatch 11). `npm audit` reports none. `next-env.d.ts` gains the `root-params` types import that Next 16.4 generates.

### Changed

- **The NudeNet, EraX and watermark detectors are argus-retina's published images** (`ghcr.io/smk762/argus-retina-*`, `RETINA_TAG`, 0.1.0 by default) instead of sidecars built from this repo (#98). The `nudenet/`, `erax/`, `watermark/` and `sidecar-common/` folders are gone, and nothing here imports an AGPL library any more. On 30 images (20 from the demo tape and the 10 fixture images), retina returned the same classes and scores as the old sidecars for all three detectors. Retina's watermark image ships no weights, so a one-shot `watermark-weights` service fetches the same pinned YOLO11x into a volume on the first `up`. The `nsfw-ready` gate now waits for `model_state` `cpu` or `gpu`, because retina answers `/health` while its model loads. A new CI job, `licence`, fails on any `agpl-import` exemption.
- **"Drop exposed nudity" starts at a NudeNet score of 0.2**, not 0.5: any exposure NudeNet reports, the same default as curator (`DEFAULT_NSFW_THRESHOLD`) and darkroom. On NudeNet 640m, 0.5 let through exposed images scored 0.27–0.49 (argus-curator#156). Conservative on purpose; the slider still goes up to 1.
- **Curator moves to dev at ed7ba0a1a**, which carries curator 0.17.0 (its `/health` reports `0.15.1.dev40`, as a dev build without the release tag): argus-cortex 0.7, 0.2 as the recommended NudeNet threshold, and docs that point at argus-retina's shared NudeNet server. The fixture scan is unchanged. Before that, dev at 8dc3ef625 brought curator 0.16.0: argus-cortex 0.6, the argus-iris GPU broker, the requested SingGuard mode recorded as `guard_config.thinking` (argus-curator#152), and the under-18 rule over the whole frame by default. The fixture scan is unchanged; the imported curator docs gain `docs/gpu.md`.
- Compose passes the broker settings to the curator: `ARGUS_GPU_COORDINATOR=broker` with `ARGUS_GPU_BROKER_URL` (an IP: the container does not resolve LAN host names), `ARGUS_GPU_BROKER_TOKEN` and `ARGUS_GPU_BROKER_FALLBACK` (the host lease, by default). The tenant manifest is the one the curator image ships. `.env.example` shows them. It also passes `CURATOR_TRUSTED_HOSTS` (argus-cortex 0.6 refuses a same-host write by DNS name).

### Added

- The *Scanned by* line names SingGuard's thinking mode, read from the mode each verdict was judged in: fast and slow together read as `cascade (fast N, slow M)`. All fast may be a cascade scan whose screen flagged nothing, and the tooltip says so; once curator records the requested mode (argus-curator#152), that is used instead (#63).
- README's *Run* section links the suite's setup pages for SingGuard, NudeNet, EraX-NSFW, the watermark detector, the GPU host and Moderation, and drops its own account of SingGuard's thinking modes, which the SingGuard page now carries (#63).
- README links this UI's row in the suite's [What to run for which UI](https://docs.dragonhound.dev/setup/which-services/#cull) matrix.
- `/docs`: argus-curator's README and docs pages, imported at the curator `dev` commit the sync record names, behind an opsec gate, with the version, commit, PyPI and GitHub links in the header. `make check` fails when a doc, the pin or the allowlist disagrees with the record, and `make sync-curator` and the drift job re-import them with the fixture (#63).
- In-context docs links on the scan form's checks, the filter groups and a missing model's setup, the detail view's folds, *Run stats* and the Made-with line (#63).
- A recorded, static demo build for Cloudflare Pages (`make pages`, `CULL_STATIC=1`): the page replays one scan from a data tape (`scripts/record_tape.py`) with no curator and no API routes, under a hash-based CSP. Scan, export and delete are off, with the reason on each control; the keep-set filters run in the browser against the recorded scan (`lib/demoSelect.ts`), and labels and tag edits stay in the browser. The sidebar sections fold, the All / Kept / Left out view sits under Display (`?show=`), and the demo's provenance sits at the sidebar's foot.
- The Dragonhound shared layer (dh-shared 1.2.8, `web/vendor/dh`): tokens, a light theme beside the dark one with the family toggle, demo badges, the demo strip (Lightbox, Studio, Atlas, Cull, Realms, Safelight, Assay, Sightline, Mask, Quarry; Cull marked current), and a CI drift check.

### Fixed

- Audit fixes (ai-code-auditor packs):
  - SingGuard: an `<answer>` that is a fragment ("B", "No"), a heading cut mid-word, or fits more than one heading is unreadable (unsafe, no rule) rather than the first heading it prefixes; a run-on answer needs punctuation after the heading. Same rule as agent-composer's guard policy.
  - SingGuard refuses to start with `trust_remote_code` and no pinned revision: `SINGGUARD_REVISION` must be a full commit sha, and unset, the default model loads at the sha `singguard/inputs.py` pins. A request image over 80 MP or 64 MiB of base64 is a 400 before it is decoded, and a decompression bomb is a 400, not a 500.
  - The ages-still-coming hold no longer lifts on an adult set age while face detection runs.
  - Labels apply only to the folder they were loaded for, so another folder's shield overrides never unveil a frame; a note saved on blur survives a verdict clicked straight after.
  - Caption batches in flight when results stream in are no longer dropped; a watched scan from another tab is fetched once more when it ends.
  - SSE frames with CRLF or CR line endings parse, and a non-JSON frame no longer drops the frames around it.
  - Caption sidecars are read up to 64 KiB, in bytes, without buffering the rest; an out-of-range `&#…;` entity is U+FFFD, and hex entities decode.
  - `record_tape.py`: a dotted image name reads its own sidecar; a failed fetch leaves the previous tape in place; a scan result with no `keep_reason` counts as left out.
  - `record_tape.py`: `/health` loses every URL and `host:port` at any depth, not just top-level keys named url, host or addr; path scrubbing is one pass, so a source root that prefixes `/data/images` is not swapped twice; palette and keyed-transparency images keep their transparency; a veil never enlarges a frame already under its cell count.
  - `record_fixture.py --commit` reads the sync record and the compose pin before writing, and writes each of the three files whole, so a failure leaves them agreeing. `make_fixture.py`'s profile eye moves with the head (the committed fixture is unchanged).
  - The scan form's button names the folder Scan sends, not the last listing; a run-stats folder with `..` segments is resolved before the source-root check.
  - The imported docs drop reference-style remote badges with their definitions, and relative images outside the vendored copy, instead of rendering broken images.
  - A label file holding `null` or an array reads as empty instead of failing every read and write for its folder; a `__proto__` image path is stored as a label.
  - An older curator's unnamed official verdict takes the config's policy name, so shields, policy rows and an override of that policy find it; the cohort table takes the official policy from the verdicts, not from first place in the list.
  - A finished NudeNet check reads "Waiting for this scan to finish", not "Queued", once faces are reached; a custom rule such as "Drugs" shows in the Rules filter beside rule D.
  - `CURATOR_URL` keeps a path prefix; the URL fragment survives view updates; a failed `/api/display` falls back to the default blur; the theme labels follow the system scheme when `dh-theme.js` did not load.
- The curator drift job could not open its sync PR: it staged `web/public/docs`, which does not exist, so `git add` failed and the job filed an issue instead (#82, #90). `make sync-curator` also failed when `.venv-curator` already existed; it now recreates it.
- A rejected frame's detail view said "Scanning…" over its blur. It now says it was rejected, with the reason, and why it stays blurred.
- The keep-set lists in a disabled group (the static demo) were scroll regions no keyboard could reach; they now list in full.

### Changed

- A veiled frame is a frosted-glass mosaic instead of a heavy blur: one strength for every veil, 28 cells across the long side, whether the frame is held (rejected before the safety checks, still scanning, or under 18 with exposure) or flagged (policy, NudeNet). The static demo serves the mosaic as a tiny file from the tape (`veils/`, `record_tape.py veils` re-derives it), and the live page draws it from the thumbnail, so a veiled frame never loads its full view, or in the demo its thumbnail.
- The detail view says why in two lines (*Held: not safety-checked*, *Veiled: policy*, *Veiled: NudeNet*) with each reject reason in plain words, and outlines the detected watermark on a crop reject. Each tile carries a verdict chip once the keep set exists: *Keep*, *Held*, *Veiled · Keep* or *Left out*, with the reason a frame was left out under it.
- *Most one edge may lose* defaults to 17%, not the curator's 15%, and the scan always sends `max_cut`: the frames 15% rejected as `crop:overlay` needed cuts of up to 16.8%.
- Compose builds argus-curator's `dev` branch at the commit `sync/argus-curator.json` records, instead of the last release (`:latest-gpu`). `make check` fails when `docker-compose.yaml` builds another commit or version, and the drift job and `make sync-curator` move it with the record. `CURATOR_GPU=0` builds the CPU image (#63).
- The page uses the shared tokens and the system font stack instead of Inter and DM Sans from Google Fonts.

## [0.4.0] - 2026-11-13

First public release, and the first with a web image published to `ghcr.io/smk762/argus-cull`.

### Added

- Export into a curated output root: `ALLOW_MOVE`, `CURATED_OUTPUT_ROOT_PATH`, sidecars and run stats (#50).
- A watermark sidecar and a *Crop watermarks* scan check. Cropped scans export by copy, crop rejects are tallied by kind, and the edge cut limit is configurable (#51, #54, #55).
- Rejected frames are held and shown blurred (#53).
- MIT license.
- A *Scanned by* line on each scan: the curator version, and the SingGuard policy, variants and model the scan recorded (#70).
- `make check` and a curator sync record (`sync/argus-curator.json`). Cull now follows argus-curator's `dev` branch at a recorded commit instead of a release. CI installs curator at that commit and checks the recorded fixture scan, and a daily job flags when `dev` moves on (#70).

### Changed

- Guard rules are labelled with adult-cinematic's own letters. SingGuard prose is no longer recorded as the rule that fired, and an answer that is not a rule title is treated as unreadable (#52, #56, #57).
- The five modals use the native `<dialog>` element (#60).
- Tooltips close on Escape without closing the dialog they sit in, and stay open while the pointer is over them. Grid thumbnails past the first two rows load lazily (#69).
- LAN addresses in defaults and examples are replaced with placeholders. The SingGuard URL is now empty by default (#62).
- The README and spec use the UI's control names, cover *Evaluate keep set*, the sidecar tuning variables and their `POST /infer` contract, and the curator versions behind each feature (#66).

### Removed

- The `CURATOR_OUTPUT_PATH` fallback. Set `CURATED_OUTPUT_ROOT_PATH` instead (#50).
- The *Keep hard rejects* toggle (#53).

## Curator compatibility

Which argus-curator release added each feature this page uses. The page checks `/health` and `/detectors` and shows a control only when the curator reports it.

- **0.6** publishes `POST /scan/{id}/select`, `GET /image`, NudeNet, SingGuard with named policies and variants, image batches on the scan stream, `GET /scans`, `POST /scan/{id}/delete`, `POST /scan/{id}/cancel`, and `POST /scans/purge`.
- **0.7** adds the set age (`set_age` on `/health`).
- **0.8** adds `GET /guard/policies` (`guard_policy_text` on `/health`) so the page can show the wording a verdict was judged against.
- **0.8.1** names SingGuard's own "Adult Content (Non-criminal)" under Safe, because a "not this rule" line under a risk heading was read as a match.
- **0.9** adds XMP sidecars on export (`write_xmp`, with `face_names` from People and the content rating) and NudeNet's content-rating facet (`content_ratings`: `safe` / `suggestive` / `explicit`).
- **0.10** adds the CUDA image, person boxes and `people_check`, and falls back to `fast` on a SingGuard server without `cascade`.
- **0.11** adds the EraX-NSFW fallback (`ARGUS_CURATOR_ERAX_URL`, `erax` on `/detectors`): when NudeNet returns no exposed score, EraX hits fill the same labels.
- **0.11.1** drops an EraX nipple hit only when its centre lies inside a NudeNet `MALE_BREAST_EXPOSED` box.
- **0.12** adds the scan prefilter (`prefilter` on `/health`), `DELETE /scan/{id}` (`scan_delete`), and deleting any scanned image behind `CURATOR_ALLOW_DELETE` (`delete_any`).
- **0.13** carries each image's `.txt`, `.xmp` and `.json` sidecars with it on export and writes `run_stats.json` into the export folder (`export_sidecars` on `/health`). A move drops the moved images from the cached scan.
- **0.14** adds watermark detection and in-memory crops (`crops: {enabled, detect, max_cut}` on the scan; `watermark_detect` on `/health`, `watermark` on `/detectors`). A cropped scan exports only by copy.
- **0.14.1** refuses a scan that asks for watermark detection while the detector is down (HTTP 503), and sends no NudeNet score for a row until EraX has also answered.
