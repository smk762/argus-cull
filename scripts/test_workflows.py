"""The workflows keep secrets and write tokens away from code that has not been reviewed.

- Curator drift: the job that installs and runs argus-curator's new commit has no secret, no write
  permission and no persisted token; the job with the deny-list cannot write; the job that writes never
  installs curator or an npm package, and commits only what the patch staged, after refusing a patch that reaches past the sync paths.
- Deploy demo: a dispatch runs only from dev, main or a v* tag; a tag or dispatch deploys only a
  commit CI passed on a push to dev or main; the docs are re-checked with the deny-list before a
  deploy, and a production deploy fails without it; a running deploy is never cancelled.

Text checks, like test_compose_labels.py: no YAML parser needed.
"""

from __future__ import annotations

import os
import re
import subprocess
import tempfile
import textwrap
import unittest
from pathlib import Path

WORKFLOWS = Path(__file__).resolve().parent.parent / ".github" / "workflows"


def jobs(text: str) -> dict[str, str]:
    """Each job's block under `jobs:`, keyed by its id. The section ends at the next top-level key."""
    text = text.replace("\r\n", "\n")
    section = re.search(r"^jobs:[ \t]*(?:#.*)?\n", text, re.MULTILINE)
    if section is None:
        raise ValueError("no top-level jobs: key")
    body = text[section.end() :]
    after = re.search(r"^[^\s#]", body, re.MULTILINE)
    body = body[: after.start()] if after else body
    # `[ \t]*` rather than `\s*` so a trailing comment cannot swallow the next line.
    found = list(re.finditer(r"^  ([A-Za-z0-9_-]+):[ \t]*(?:#.*)?$", body, re.MULTILINE))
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

    def test_the_read_token_reaches_only_the_step_that_calls_gh_never_curators_code(self) -> None:
        head, *steps = self.blocks["record"].split("\n      - ")
        # Not on the job: its env reaches every step, the ones that run the freshly installed curator included.
        self.assertNotIn("github.token", head)
        holders = [step for step in steps if "github.token" in step]
        self.assertEqual([step.split("\n", 1)[0] for step in holders], ["id: compare"])
        for step in steps:
            if "pip install" in step or "record_fixture.py" in step or "check_fixture.py" in step or "npm " in step:
                self.assertNotIn("GH_TOKEN", step)
                self.assertNotIn("github.token", step)
        # Nothing else in the job calls gh, so nothing else needs it.
        self.assertEqual([step.split("\n", 1)[0] for step in steps if re.search(r"\bgh (api|pr|issue|auth)\b", step)], ["id: compare"])

    def test_the_writing_job_never_runs_curator_and_stages_only_the_patch(self) -> None:
        writers = [name for name, block in self.blocks.items() if ": write" in block]
        # alert writes issues only, and runs nothing from the repo (its own test below).
        self.assertEqual(writers, ["publish", "alert"])
        for name in writers:
            self.assertNotIn("pip install", self.blocks[name], name)
            self.assertNotIn("curator-docs.mjs --pull", self.blocks[name], name)
            self.assertNotIn("git add", self.blocks[name], name)
        block = self.blocks["publish"]
        self.assertIn("git apply --index", block)
        # The deny-list reaches the opsec gate here, and only here.
        self.assertEqual(self.text.count("secrets.OPSEC_DENYLIST"), 1)
        gate = self.blocks["gate"]
        self.assertIn("secrets.OPSEC_DENYLIST", gate)
        # npm packages run there, so it cannot write, installs without their scripts, and does so before the patch.
        self.assertNotIn(": write", gate)
        self.assertNotIn("github.token", gate)
        self.assertIn("persist-credentials: false", gate)
        self.assertEqual(re.findall(r"npm (?:ci|install).*", gate), ["npm ci --ignore-scripts"])
        self.assertLess(gate.index("npm ci"), gate.index("git apply"))
        # The deny-list is on the last step alone, never on the install.
        self.assertIn("secrets.OPSEC_DENYLIST", gate.rsplit("\n      - ", 1)[1])
        self.assertIn("SYNC_PATHS", block)

    def test_the_wire_types_move_with_the_schema_and_must_typecheck_before_a_pr(self) -> None:
        paths = re.search(r"^  SYNC_PATHS: (.+)$", self.text, re.MULTILINE)
        assert paths is not None
        for path in ("web/schema", "web/src/lib/generated/curator.ts"):
            self.assertIn(path, paths.group(1).split())
        # The sync PR runs no CI (the job's own token opens it), so this job is the only check before a merge.
        step = self.blocks["record"].split("id: record", 1)[1].split("\n      - ", 1)[0]
        order = [step.index(cmd) for cmd in ("npm ci", "curator-docs.mjs --pull", "npm run wire:types", "npm run typecheck")]
        self.assertEqual(order, sorted(order))

    def test_the_patchs_wire_types_are_regenerated_before_a_pr(self) -> None:
        wire = self.blocks["wire"]
        self.assertLess(wire.index("git apply"), wire.index("npm run wire:check"))
        # npm packages run here, so no secret and no write token may; and none run where the write token is.
        self.assertNotIn("secrets.", wire)
        self.assertNotIn(": write", wire)
        self.assertIn("persist-credentials: false", wire)
        publish = self.blocks["publish"]
        self.assertNotRegex(publish, r"\bnpm (ci|install|run)\b")
        self.assertIn("needs: [record, wire, gate]", publish)
        steps = publish.split("\n      - ")
        pr = next(step for step in steps if step.startswith("id: pr"))
        for job in ("wire", "gate"):
            self.assertIn(f"needs.{job}.result == 'success'", pr.split("\n", 2)[1])
            self.assertIn(f"needs.{job}.result != 'success'", steps[-1].split("\n", 1)[0])

    def test_the_write_token_reaches_only_the_steps_that_push_or_call_gh(self) -> None:
        block = self.blocks["publish"]
        head, *steps = block.split("\n      - ")
        self.assertNotIn("github.token", head)
        checkout = next(step for step in steps if "actions/checkout@" in step)
        self.assertIn("persist-credentials: false", checkout)
        holders = [step for step in steps if "github.token" in step]
        self.assertEqual(len(holders), 2)
        pr, issue = holders
        self.assertTrue(pr.startswith("id: pr"), pr.split("\n", 1)[0])
        # With no token in .git/config, the push needs gh as git's credential helper first.
        self.assertLess(pr.index("gh auth setup-git"), pr.index("git push"))
        self.assertIn("gh issue create", issue)

    def test_the_patch_is_refused_if_it_reaches_past_the_sync_paths(self) -> None:
        for name in ("record", "gate", "publish"):
            self.assertIn('others+=(":!$path")', self.blocks[name], name)
            self.assertIn("outside SYNC_PATHS", self.blocks[name], name)
        # A rename lists only its new path unless renames are off: a file moved in from outside would pass.
        self.assertIn('git diff --cached --name-only --no-renames -- "${others[@]}"', self.blocks["publish"])
        # Before the gate runs a script the patch could otherwise have replaced.
        self.assertLess(self.blocks["gate"].index("exit 1\n          fi\n          # A symlink"), self.blocks["gate"].index("node web/scripts/"))

    def test_no_pr_opens_without_the_deny_list(self) -> None:
        gate = self.blocks["gate"]
        empty = gate.split('if [ -z "$OPSEC_DENYLIST" ]; then', 1)[1].split("fi\n", 1)[0]
        self.assertIn("exit 1", empty)
        self.assertNotIn("::warning::", empty)

    def test_curator_head_must_be_a_commit_sha(self) -> None:
        compare = self.blocks["record"].split("id: compare", 1)[1].split("\n      - ", 1)[0]
        check = compare.index('[[ "$head" =~ ^[0-9a-f]{40}$ ]]')
        self.assertIn("exit 1", compare[check:].split("fi\n", 1)[0])
        self.assertLess(check, compare.index('echo "head=$head"'))

    def test_the_recorded_commit_must_be_a_commit_sha(self) -> None:
        compare = self.blocks["record"].split("id: compare", 1)[1].split("\n      - ", 1)[0]
        check = compare.index('[[ "$recorded" =~ ^[0-9a-f]{40}$ ]]')
        self.assertIn("exit 1", compare[check:].split("fi\n", 1)[0])
        # Before it is handed on, and before it is compared with the head.
        self.assertLess(check, compare.index('echo "recorded=$recorded"'))
        self.assertLess(check, compare.index('if [ "$recorded" = "$head" ]'))

    def test_a_record_with_no_commit_stops_the_compare_step(self) -> None:
        # The step's own check, run by bash on what jq makes of a missing or malformed record.
        compare = self.blocks["record"].split("id: compare", 1)[1].split("\n      - ", 1)[0]
        script = textwrap.dedent(compare.split("run: |\n", 1)[1])
        guard = script.split("head=$(gh api", 1)[0]
        self.assertIn('recorded=$(jq -r .commit sync/argus-curator.json)', guard)
        guard = guard.replace("recorded=$(jq -r .commit sync/argus-curator.json)", "")
        for recorded, code in (("", 1), ("null", 1), ("f6e96c0", 1), ("F" * 40, 1), ("0123456789abcdef0123456789abcdef01234567", 0)):
            with self.subTest(recorded=recorded):
                done = subprocess.run(["bash", "-c", guard], env={"PATH": os.environ["PATH"], "recorded": recorded}, capture_output=True, text=True)
                self.assertEqual(done.returncode, code, done.stdout + done.stderr)
                if code:
                    self.assertIn("not a commit SHA", done.stdout)

    def test_the_sync_branch_is_read_with_a_token_and_a_failed_read_stops_the_run(self) -> None:
        compare = self.blocks["record"].split("id: compare", 1)[1].split("\n      - ", 1)[0]
        self.assertNotIn("git fetch", compare)
        self.assertNotIn("2>/dev/null", compare)
        self.assertIn("contents/sync/argus-curator.json?ref=sync/curator", compare)
        self.assertIn('elif ! grep -q "HTTP 404"', compare)

    def test_only_this_repos_old_sync_prs_are_closed(self) -> None:
        self.assertIn("(.isCrossRepository | not) and (.headRefName | startswith(\"sync/curator-\"))", self.blocks["publish"])

    def test_only_this_repos_own_sync_pr_is_edited(self) -> None:
        # `gh pr list --head` matches a fork's PR from a branch of the same name; editing it would rewrite
        # someone else's title and body and report it as this run's sync PR.
        step = self.blocks["publish"].split("id: pr\n", 1)[1].split("\n      - ", 1)[0]
        lookup = step.split("pr=$(gh pr list", 1)[1].split(")\n", 1)[0]
        self.assertIn('--head "$BRANCH"', lookup)
        self.assertIn("--json number,isCrossRepository", lookup)
        self.assertIn("[.[] | select(.isCrossRepository | not)][0].number // empty", lookup)
        # Every PR this step lists, it lists with the fork filter.
        self.assertEqual(step.count("gh pr list"), step.count("isCrossRepository | not"))
        self.assertLess(step.index("select(.isCrossRepository | not)][0]"), step.index("gh pr edit"))

    def test_a_patch_that_adds_a_symlink_is_refused_before_the_checks_read_it(self) -> None:
        for job, reader in (("publish", "python3 scripts/sync_check.py"), ("gate", "node web/scripts/curator-docs.mjs --check")):
            with self.subTest(job=job):
                block = self.blocks[job]
                check = block.index("git diff --cached --summary --no-renames | grep -E '(mode|=>) 120000 '")
                self.assertIn("exit 1", block[check:].split("fi\n", 1)[0])
                self.assertLess(check, block.index(reader))

    def test_a_failed_publish_step_still_opens_the_issue(self) -> None:
        issue = self.blocks["publish"].rsplit("\n      - ", 1)[1]
        self.assertIn("gh issue create", issue)
        self.assertTrue(issue.startswith("if: always() && ("), issue.split("\n", 1)[0])

    def issue_step(self, job: str, listed: str) -> tuple[int, str, list[str]]:
        """Run *job*'s issue step with a stand-in `gh`: `gh issue list` prints *listed* ("fail" exits 1 with
        nothing on stdout). Returns the step's exit code, its output and the gh calls it made."""
        script = textwrap.dedent(self.blocks[job].rsplit("\n      - ", 1)[1].split("run: |\n", 1)[1])
        with tempfile.TemporaryDirectory() as tmp:
            calls = Path(tmp) / "calls"
            gh = Path(tmp) / "gh"
            gh.write_text('#!/bin/bash\necho "$1 $2" >> "$CALLS"\nif [ "$2" = list ]; then [ "$LISTED" = fail ] && { echo "HTTP 403: rate limit" >&2; exit 1; }; echo "$LISTED"; fi\n')
            gh.chmod(0o755)
            env = {"PATH": f"{tmp}:{os.environ['PATH']}", "CALLS": str(calls), "LISTED": listed, "HEAD_SHA": "0123456789abcdef0123456789abcdef01234567", "RECORDED": "f" * 40, "WHY": "why", "RUN": "https://example.invalid/run"}
            # As Actions runs a step with no `shell:` key.
            done = subprocess.run(["bash", "-e", "-c", script], env=env, capture_output=True, text=True)
            return done.returncode, done.stdout + done.stderr, calls.read_text().splitlines() if calls.exists() else []

    def test_an_issue_is_opened_only_when_the_open_ones_were_counted_as_none(self) -> None:
        for job in ("publish", "alert"):
            with self.subTest(job=job, listed="0"):
                self.assertEqual(self.issue_step(job, "0")[::2], (0, ["issue list", "issue create"]))
            with self.subTest(job=job, listed="1"):
                code, out, calls = self.issue_step(job, "1")
                self.assertEqual((code, calls), (0, ["issue list"]), out)
                self.assertIn("already open", out)
            # A failed list prints no count. Read as "none open", it opened a new issue on every daily run.
            for listed in ("fail", "", "not a count"):
                with self.subTest(job=job, listed=listed):
                    code, out, calls = self.issue_step(job, listed)
                    self.assertEqual(calls, ["issue list"], out)
                    self.assertNotEqual(code, 0, out)
                    self.assertIn("Could not list the open issues", out)

    def test_a_run_that_fails_before_it_knows_whether_curator_moved_opens_an_issue(self) -> None:
        # publish waits for moved == 'true', which a failed compare step never sets.
        self.assertIn("if: always() && needs.record.outputs.moved == 'true'\n", self.blocks["publish"])
        alert = self.blocks["alert"]
        self.assertIn("    needs: record\n", alert)
        self.assertIn("    if: always() && needs.record.result == 'failure' && needs.record.outputs.moved != 'true'\n", alert)
        self.assertIn("gh issue create", alert)
        # It may write issues and nothing else, checks nothing out and installs nothing.
        self.assertEqual(re.findall(r"^      (\S+): (\S+)$", alert.split("    permissions:\n", 1)[1].split("    steps:\n", 1)[0], re.M), [("issues", "write")])
        for never in ("uses:", "secrets.", "pip install", "npm "):
            self.assertNotIn(never, alert)

    def test_a_symlink_the_sync_made_is_refused_in_the_job_that_made_it(self) -> None:
        collect = textwrap.dedent(self.blocks["record"].split("id: collect", 1)[1].split("\n      - ", 1)[0].split("run: |\n", 1)[1])
        for link in (False, True):
            with self.subTest(link=link), tempfile.TemporaryDirectory() as tmp:
                git = ["git", "-C", tmp, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false"]
                docs = Path(tmp) / "web" / "content" / "curator"
                docs.mkdir(parents=True)
                (docs / "cli.md").write_text("# CLI\n")
                subprocess.run([*git, "init", "--quiet"], check=True)
                subprocess.run([*git, "add", "-A"], check=True)
                subprocess.run([*git, "commit", "--quiet", "-m", "docs"], check=True)
                (docs / "cli.md").write_text("# CLI, changed\n")
                if link:
                    (docs / "gpu.md").symlink_to("/etc/hostname")
                done = subprocess.run(["bash", "-e", "-c", collect], cwd=tmp, env={"PATH": os.environ["PATH"], "HOME": tmp, "SYNC_PATHS": "sync web/content/curator"}, capture_output=True, text=True)
                patch = Path(tmp) / "sync.patch"
                if link:
                    self.assertNotEqual(done.returncode, 0, done.stdout)
                    self.assertIn("The sync staged a symlink", done.stdout)
                    self.assertFalse(patch.exists())
                else:
                    self.assertEqual(done.returncode, 0, done.stdout + done.stderr)
                    self.assertIn("CLI, changed", patch.read_text())


class Ci(unittest.TestCase):
    web = jobs((WORKFLOWS / "ci.yml").read_text())["web"]

    def test_an_empty_deny_list_fails_except_on_a_forks_or_dependabots_pull_request(self) -> None:
        step = self.web.split("npm run docs:check", 1)[0].rsplit("\n      - ", 1)[1]
        self.assertIn('if [ "$NO_SECRETS" != "true" ]; then', step)
        self.assertIn("exit 1", step)
        # GitHub withholds Actions secrets from both; the PR's author, not the run's actor, so a re-run keeps it.
        self.assertIn("NO_SECRETS: ${{ github.event.pull_request.head.repo.fork || github.event.pull_request.user.login == 'dependabot[bot]' }}", self.web)
        self.assertIn("OPSEC_DENYLIST: ${{ secrets.OPSEC_DENYLIST }}", self.web)


    def test_bombadil_is_served_a_copy_of_the_build_never_the_build(self) -> None:
        job = jobs((WORKFLOWS / "ci.yml").read_text())["bombadil"]
        # instrumentable.mjs strips the CSP from the copy it is given second; `out` is what a deploy would upload.
        self.assertIn("build-command: npm run build:pages && node bombadil/instrumentable.mjs out out-bombadil\n", job)
        self.assertIn("serve-dir: out-bombadil\n", job)
        self.assertNotRegex(job, r"serve-dir: out\s")

    def test_the_generated_wire_types_are_checked(self) -> None:
        self.assertLess(self.web.index("npm run wire:check"), self.web.index("npm run typecheck"))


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
        # Only a run on dev or main counts, not the unfiltered total.
        self.assertIn('select(.head_branch == "dev" or .head_branch == "main")', step)
        self.assertNotIn("total_count", step)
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

    def test_an_instrumented_build_is_refused_before_deploy(self) -> None:
        gate = self.deploy.split("step: deploy", 1)[0]
        self.assertIn("web/out/.bombadil-instrumented", gate)
        self.assertIn("exit 1", gate.split(".bombadil-instrumented", 1)[1])

    def test_a_running_deploy_is_never_cancelled(self) -> None:
        concurrency = self.deploy.split("concurrency:", 1)[1].split("steps:", 1)[0]
        self.assertIn("cancel-in-progress: false", concurrency)


class DeployInstall(unittest.TestCase):
    deploy = jobs((WORKFLOWS / "pages.yml").read_text())["deploy"]
    steps = deploy.split("\n    steps:\n", 1)[1].split("\n      - ")

    def test_the_deploy_install_runs_no_dependency_scripts(self) -> None:
        installs = [step for step in self.steps if "npm ci" in step or "npm install" in step]
        self.assertEqual(len(installs), 1)
        self.assertRegex(installs[0], r"(?m)^\s+run: npm ci --ignore-scripts$")

    def test_no_secret_reaches_the_install_the_tests_or_the_build(self) -> None:
        self.assertNotIn("secrets.", self.deploy.split("\n    steps:\n", 1)[0])  # none on the job
        named = [step for step in self.steps if "secrets." in step]
        # The two pages-deploy calls (check, deploy) and the docs gate, and nothing else.
        self.assertEqual(len(named), 3)
        for step in named:
            self.assertTrue("argus-ci/.github/actions/pages-deploy@" in step or "name: Docs pass the opsec gate" in step, step)
            for command in ("npm ci", "npm test", "make pages"):
                self.assertNotIn(command, step)


class BranchRules(unittest.TestCase):
    def test_ci_checks_the_branch_rules_at_the_pinned_argus_ci_commit(self) -> None:
        blocks = jobs((WORKFLOWS / "ci.yml").read_text())
        uses = re.search(r"^    uses: (\S+)", blocks["branch-rules"], re.MULTILINE)
        self.assertIsNotNone(uses)
        self.assertRegex(uses.group(1), r"^smk762/argus-ci/\.github/workflows/branch-rules\.yml@[0-9a-f]{40}$")
        # Runs on every PR and on pushes to dev and main: no `if:` narrows it here.
        self.assertNotIn("\n    if:", blocks["branch-rules"])


class JobsParser(unittest.TestCase):
    def test_the_jobs_section_stops_at_the_next_top_level_key(self) -> None:
        text = "name: x\r\njobs:\r\n  a:\r\n    runs-on: x\r\n  b:\r\n    runs-on: y\r\nenv:\r\n  FOO: 1\r\n"
        found = jobs(text)
        self.assertEqual(list(found), ["a", "b"])
        self.assertNotIn("FOO", found["b"])

    def test_a_job_header_with_a_trailing_comment_is_its_own_job(self) -> None:
        text = "name: x\njobs:  # top\n  first:\n    runs-on: ubuntu\n  second:  # runs on push\n    runs-on: ubuntu\n    steps: []\n"
        found = jobs(text)
        self.assertEqual(list(found), ["first", "second"])
        self.assertNotIn("second", found["first"])
        self.assertIn("steps: []", found["second"])
        self.assertNotIn("steps: []", found["first"])


if __name__ == "__main__":
    unittest.main()
