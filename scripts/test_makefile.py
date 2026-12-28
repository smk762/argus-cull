"""The Makefile: `sync-curator` moves to one curator commit or none, `pages` exports only a tape it holds, and the
tape targets pass on what they are given as text, never as shell."""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def dry_run(*args: str) -> subprocess.CompletedProcess[str]:
    """`make -n`: the recipe is expanded and printed, and nothing in it runs."""
    return subprocess.run(["make", "-n", "-C", str(ROOT), *args], capture_output=True, text=True)


def write_stub(folder: str, name: str, code: str) -> Path:
    """An executable that runs *code* with this Python, standing in for a program a recipe calls."""
    path = Path(folder) / name
    path.write_text(f"#!{sys.executable}\n{code}")
    path.chmod(0o755)
    return path


@unittest.skipUnless(shutil.which("make"), "needs make")
class SyncCuratorTest(unittest.TestCase):
    def test_an_empty_commit_stops_the_sync_before_anything_is_installed(self) -> None:
        # What a failed `gh api` lookup leaves: COMMIT is empty, and the install URL would end in a bare `@`.
        for empty in ("COMMIT=", "COMMIT=  "):
            with self.subTest(empty=empty):
                done = dry_run("sync-curator", empty)
                self.assertNotEqual(done.returncode, 0, done.stdout)
                self.assertIn("COMMIT is empty", done.stderr)
                self.assertNotIn("uv pip install", done.stdout)

    def test_the_dev_head_is_looked_up_once_however_often_it_is_used(self) -> None:
        # A gh whose answer moves on every call, as dev can while the target runs.
        with tempfile.TemporaryDirectory() as tmp:
            calls = Path(tmp) / "calls"
            write_stub(tmp, "gh", f"import pathlib\np = pathlib.Path({str(calls)!r})\nn = int(p.read_text()) + 1 if p.exists() else 1\np.write_text(str(n))\nprint(f'{{n:040d}}')\n")
            env = {key: value for key, value in os.environ.items() if key != "COMMIT"}
            env["PATH"] = f"{tmp}:{env['PATH']}"
            done = subprocess.run(["make", "-n", "-C", str(ROOT), "sync-curator"], env=env, capture_output=True, text=True)
            looked_up = calls.read_text()
        self.assertEqual(done.returncode, 0, done.stderr)
        sha = f"{1:040d}"
        self.assertIn(f"argus-curator@{sha}", done.stdout)
        self.assertIn(f"record_fixture.py --commit {sha}", done.stdout)
        self.assertEqual(looked_up, "1")

    def test_a_given_commit_is_the_one_installed_and_recorded(self) -> None:
        sha = "0123456789abcdef0123456789abcdef01234567"
        done = dry_run("sync-curator", f"COMMIT={sha}")
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertIn(f"argus-curator@{sha}", done.stdout)
        self.assertIn(f"record_fixture.py --commit {sha}", done.stdout)


@unittest.skipUnless(shutil.which("make"), "needs make")
class PagesTest(unittest.TestCase):
    def test_a_tape_dir_outside_web_public_stops_the_export(self) -> None:
        # The tape URL is TAPE_DIR with web/public/ taken off: any other path would be passed on whole, and the
        # page would be built to load a tape that is not in the export.
        for tape_dir in ("/srv/tapes/demo", "tape/sample", "web/publicity/data-tape", "web/public",
                         "web/public/../../elsewhere", "web/public/..", "web/public//elsewhere.example", "web/public/a ../b"):
            with self.subTest(tape_dir=tape_dir):
                done = dry_run("pages", f"TAPE_DIR={tape_dir}")
                self.assertNotEqual(done.returncode, 0, done.stdout)
                self.assertIn("not under web/public/", done.stderr)
                self.assertNotIn("npm run build:pages", done.stdout)

    def test_a_tape_dir_under_web_public_gives_its_url(self) -> None:
        for tape_dir, url in (("web/public/data-tape", "/data-tape"), ("web/public/tapes/demo", "/tapes/demo")):
            with self.subTest(tape_dir=tape_dir):
                with tempfile.TemporaryDirectory() as tmp:
                    write_stub(tmp, "npm", "import os, sys\nprint(os.environ['NEXT_PUBLIC_CULL_TAPE_URL'], *sys.argv[1:])\n")
                    env = {**os.environ, "PATH": f"{tmp}:{os.environ['PATH']}"}
                    done = subprocess.run(["make", "-s", "-C", str(ROOT), "pages", f"TAPE_DIR={tape_dir}"], env=env, capture_output=True, text=True)
                self.assertEqual(done.returncode, 0, done.stderr)
                self.assertIn(f"{url} run build:pages\n", done.stdout)


@unittest.skipUnless(shutil.which("make"), "needs make")
class TapeTest(unittest.TestCase):
    def test_every_value_reaches_the_recorder_as_written_and_none_is_run(self) -> None:
        flags = {"TAPE_DIR": "--out", "CURATOR_URL": "--curator", "SCAN_ID": "--scan-id", "IMAGES": "--images", "LABELS": "--labels",
                 "NOTE": "--note", "ABOUT": "--about", "PROVENANCE": "--provenance-doc", "CURATOR_COMMIT": "--curator-commit"}
        with tempfile.TemporaryDirectory() as tmp:
            got, ran = Path(tmp) / "argv.json", Path(tmp) / "ran"
            python = write_stub(tmp, "python", f"import json, sys\njson.dump(sys.argv[1:], open({str(got)!r}, 'w'))\n")
            values = {name: f"{name} \"; touch {ran}; `touch {ran}` $(touch {ran}) $(shell touch {ran}) '" for name in flags}
            done = subprocess.run(["make", "-C", str(ROOT), "tape", f"PYTHON={python}"], env={**os.environ, **values}, capture_output=True, text=True)
            self.assertFalse(ran.exists(), done.stdout)
            self.assertEqual(done.returncode, 0, done.stderr)
            argv = json.loads(got.read_text())
        for name, flag in flags.items():
            with self.subTest(name=name):
                self.assertEqual(argv[argv.index(flag) + 1], values[name])


if __name__ == "__main__":
    unittest.main()
