"""`make sync-curator` stops before it installs anything when it has no curator commit to move to."""

from __future__ import annotations

import shutil
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def dry_run(*args: str) -> subprocess.CompletedProcess[str]:
    """`make -n`: the recipe is expanded and printed, and nothing in it runs."""
    return subprocess.run(["make", "-n", "-C", str(ROOT), *args], capture_output=True, text=True)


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

    def test_a_given_commit_is_the_one_installed_and_recorded(self) -> None:
        sha = "0123456789abcdef0123456789abcdef01234567"
        done = dry_run("sync-curator", f"COMMIT={sha}")
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertIn(f"argus-curator@{sha}", done.stdout)
        self.assertIn(f"record_fixture.py --commit {sha}", done.stdout)


if __name__ == "__main__":
    unittest.main()
