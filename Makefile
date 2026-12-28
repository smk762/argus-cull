.PHONY: check sync-check web-check sync-curator tape tape-sample pages shared-check

# Offline: the imported curator docs (web/content/curator), the recorded fixture
# scan and the curator compose builds all match sync/argus-curator.json, the
# docs pass the opsec gate, and the web checks pass. No curator install and no network.
check: sync-check web-check

sync-check:
	python3 scripts/sync_check.py
	node web/scripts/curator-docs.mjs --check

web-check:
	cd web && npm run lint && npm run knip && npm run wire:check && npm run typecheck && npm test

# Move cull to curator dev HEAD (or COMMIT=<sha>): install it in .venv-curator,
# re-check and re-record the fixture, update the sync record and the compose
# build, import curator's docs and wire schema at that commit, and regenerate the
# page's wire types. Needs network and web/node_modules. A typecheck failure at the
# end is what the schema changed: fix it in the same PR.
# The dev HEAD is looked up once, on first use: a dev that moves mid-run must not install one commit and record another.
COMMIT ?= $(eval COMMIT := $$(shell gh api repos/smk762/argus-curator/commits/dev --jq .sha))$(COMMIT)
sync-curator:
	$(if $(strip $(COMMIT)),,$(error COMMIT is empty: gh could not read the dev HEAD of argus-curator. Sign in with gh or pass COMMIT=<sha>))
	uv venv -q --clear --python 3.12 .venv-curator
	VIRTUAL_ENV=.venv-curator uv pip install -q "argus-curator @ git+https://github.com/smk762/argus-curator@$(COMMIT)"
	.venv-curator/bin/python scripts/check_fixture.py
	.venv-curator/bin/python scripts/record_fixture.py --commit $(COMMIT)
	node web/scripts/curator-docs.mjs --pull
	cd web && npm run wire:types
	python3 scripts/sync_check.py
	node web/scripts/curator-docs.mjs --check
	cd web && npm run typecheck

# ---- Static demo (Cloudflare Pages): a recorded tape, served without the curator.

PYTHON ?= python3
# Where the tape is written; the page reads it at NEXT_PUBLIC_CULL_TAPE_URL (/data-tape by default).
TAPE_DIR ?= web/public/data-tape
CURATOR_URL ?= http://localhost:8101
SCAN_ID ?=
IMAGES ?=
LABELS ?=
NOTE ?=
# What the set is, for the sidebar's About this tape: a JSON list of {label, text} and a public provenance document.
ABOUT ?=
PROVENANCE ?=
CURATOR_COMMIT ?=
# The demo's origin: og:image and og:url are absolute (web/src/lib/siteMetadata.ts); unset, the share card is left out.
SITE_URL ?= https://cull.dragonhound.dev
# These hold free text and paths, so a recipe reads them from its environment, quoted ("$$NOTE"): written into the
# recipe, a quote or a backtick in one would be run by the shell. $(value) tests one without expanding it.
export TAPE_DIR CURATOR_URL SCAN_ID IMAGES LABELS NOTE ABOUT PROVENANCE CURATOR_COMMIT SITE_URL
TAPE_ARGS = --out "$$TAPE_DIR" $(if $(value IMAGES),--images "$$IMAGES") $(if $(value LABELS),--labels "$$LABELS") $(if $(value NOTE),--note "$$NOTE") \
	$(if $(value ABOUT),--about "$$ABOUT") $(if $(value PROVENANCE),--provenance-doc "$$PROVENANCE") $(if $(value CURATOR_COMMIT),--curator-commit "$$CURATOR_COMMIT")

# Record the newest finished scan (or SCAN_ID) from the curator at CURATOR_URL. Needs Pillow.
tape:
	$(PYTHON) scripts/record_tape.py live --curator "$$CURATOR_URL" $(if $(value SCAN_ID),--scan-id "$$SCAN_ID") $(TAPE_ARGS)

# The stand-in tape: fixture/ with hand-written results, which the page labels Sample data.
tape-sample:
	$(PYTHON) scripts/make_sample_scan.py
	$(PYTHON) scripts/record_tape.py saved --sample --scan tape/sample/scan.json --images fixture \
		--health tape/sample/health.json --detectors tape/sample/detectors.json --policies tape/sample/policies.json \
		--select tape/sample/select.json --captions tape/sample/captions.json --labels tape/sample/labels.json \
		--note "The repo's drawn-shape fixture with hand-written detector results, standing in until the demo set is approved." \
		--out "$$TAPE_DIR"

# TAPE_DIR when it is one path under web/public/, else empty: a `..` could climb back out, and `//` would make the
# URL name another host.
PUBLIC_TAPE_DIR = $(if $(filter ..,$(subst /, ,$(value TAPE_DIR)))$(findstring //,$(value TAPE_DIR))$(word 2,$(value TAPE_DIR)),,$(filter web/public/%,$(value TAPE_DIR)))

# Static export (CULL_STATIC=1) of the tape to web/out/, with a hash CSP on every page. The page loads the tape from
# its own origin, at TAPE_DIR's path under web/public: a tape written anywhere else is not in the export, so that stops here.
pages:
	$(if $(PUBLIC_TAPE_DIR),,$(error TAPE_DIR is $(value TAPE_DIR), which is not under web/public/: the export would point the page at a tape that is not in it))
	cd web && NEXT_PUBLIC_SITE_URL="$$SITE_URL" NEXT_PUBLIC_CULL_TAPE_URL="/$${TAPE_DIR#web/public/}" npm run build:pages

# The vendored Dragonhound shared layer is unedited, and is the published v1 layer at the version it records. A newer
# published version is a warning, not a failure (--allow-outdated): dragonhound.dev publishing one must not turn this
# repo red. An edited file, or a copy that differs from the published one at the same version, fails.
shared-check:
	node web/vendor/dh/sync-shared.mjs --check . --against https://dragonhound.dev/brand/v1/manifest.json --allow-outdated
