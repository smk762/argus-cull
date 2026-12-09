"""The workflows keep secrets and write tokens away from code that has not been reviewed.

- Curator drift: the job that installs and runs argus-curator's new commit has no secret, no write
  permission and no persisted token; the job that writes never installs curator, and commits only
  what the patch staged, after refusing a patch that reaches past the sync paths.
- Deploy demo: a dispatch runs only from dev, main or a v* tag; a tag or dispatch deploys only a
  commit CI passed on a push; the docs are re-checked with the deny-list before a deploy, and a
  production deploy fails without it.

Text checks, like test_compose_labels.py: no YAML parser needed.
"""

from __future__ import annotations

import re
import unittest
from pathlib import Path

WORKFLOWS = Path(__file__).resolve().parent.parent / ".github" / "workflows"


def jobs(text: str) -> dict[str, str]:
    """Each job's block under `jobs:`, keyed by its id."""
    body = text.split("\njobs:\n", 1)[1]
    found = list(re.finditer(r"^  ([A-Za-z0-9_-]+):\s*$", body, re.MULTILINE))
    return {m.group(1): body[m.end() : found[i + 1].start() if i + 1 < len(found) else len(body)] for i, m in enumerate(found)}


class CuratorDrift(unittest.TestCase):
    text = (WORKFLOWS / "sync-drift.yml").read_text()
    blocks = jobs(text)

    def test_the_top_level_token_is_read_only(self) -> None:
        top = self.text.split("\njobs:\n", 1)[0]
        self.assertRegex(top, r"\npermissions:\n  contents: read\n")
        self.assertNotIn("write", top.split("\npermissions:\n", 1)[1].split("\n\n", 1)[0])

    def test_curator_code_runs_with_no_secret_and_no_write_token(self) -> None:
        runners = [name for name, block in self.blocks.items() if "pip install" in block]
        self.assertEqual(runners, ["record"])
        block = self.blocks["record"]
        self.assertNotIn("secrets.", block)
        self.assertNotIn(": write", block)
        self.assertIn("persist-credentials: false", block)

    def test_the_writing_job_never_runs_curator_and_stages_only_the_patch(self) -> None:
        writers = [name for name, block in self.blocks.items() if ": write" in block]
        self.assertEqual(writers, ["publish"])
        block = self.blocks["publish"]
        self.assertNotIn("pip install", block)
        self.assertNotIn("curator-docs.mjs --pull", block)
        self.assertNotIn("git add", block)
        self.assertIn("git apply --index", block)
        # The deny-list reaches the opsec gate here, and only here.
        self.assertEqual(self.text.count("secrets.OPSEC_DENYLIST"), 1)
        self.assertIn("SYNC_PATHS", block)

    def test_the_patch_is_refused_if_it_reaches_past_the_sync_paths(self) -> None:
        for name in ("record", "publish"):
            self.assertIn('others+=(":!$path")', self.blocks[name], name)
            self.assertIn("outside SYNC_PATHS", self.blocks[name], name)


class Ci(unittest.TestCase):
    web = jobs((WORKFLOWS / "ci.yml").read_text())["web"]

    def test_an_empty_deny_list_fails_except_on_a_forks_pull_request(self) -> None:
        step = self.web.split("npm run docs:check", 1)[0].rsplit("\n      - ", 1)[1]
        self.assertIn('if [ "$FORK" != "true" ]; then', step)
        self.assertIn("exit 1", step)
        self.assertIn("FORK: ${{ github.event.pull_request.head.repo.fork || false }}", self.web)
        self.assertIn("OPSEC_DENYLIST: ${{ secrets.OPSEC_DENYLIST }}", self.web)


class DeployDemo(unittest.TestCase):
    text = (WORKFLOWS / "pages.yml").read_text()
    deploy = jobs(text)["deploy"]

    def test_a_dispatch_runs_only_from_dev_main_or_a_tag(self) -> None:
        guard = self.deploy.split("runs-on:", 1)[0]
        self.assertIn("github.event_name == 'workflow_dispatch' &&", guard)
        for ref in ("github.ref == 'refs/heads/dev'", "github.ref == 'refs/heads/main'", "startsWith(github.ref, 'refs/tags/v')"):
            self.assertIn(ref, guard)

    def test_a_tag_or_dispatch_deploys_only_a_commit_ci_passed_on_a_push(self) -> None:
        self.assertIn("actions: read", self.text)
        step = self.deploy.split("name: CI passed on this commit", 1)[1].split("\n      - ", 1)[0]
        self.assertIn("github.event_name != 'workflow_run'", self.deploy.split("name: CI passed on this commit", 1)[0].rsplit("\n      - ", 1)[1])
        self.assertIn("actions/workflows/ci.yml/runs?head_sha=$SHA&event=push&status=success", step)
        self.assertIn("exit 1", step)
        # Before anything is checked out or built.
        self.assertLess(self.deploy.index("CI passed on this commit"), self.deploy.index("actions/checkout@"))

    def test_the_docs_pass_the_deny_list_before_a_deploy(self) -> None:
        step = self.deploy.split("name: Docs pass the opsec gate", 1)[1].split("\n      - ", 1)[0]
        self.assertIn("OPSEC_DENYLIST: ${{ secrets.OPSEC_DENYLIST }}", step)
        # Every deploy, staging included: an empty deny-list fails the step.
        self.assertIn('if [ -z "$OPSEC_DENYLIST" ]; then\n            echo "::error::', step)
        self.assertNotIn("::warning::", step)
        self.assertIn("npm run docs:check", step)
        self.assertLess(self.deploy.index("Docs pass the opsec gate"), self.deploy.index("step: deploy"))


if __name__ == "__main__":
    unittest.main()
