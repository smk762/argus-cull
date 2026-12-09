"""No tracked file silences semgrep's agpl-import rule (CI job `licence` runs this).

The detectors are argus-retina's AGPL-3.0 images, reached over HTTP. suite-rules' agpl-import
catches an import of nudenet or ultralytics; this catches a semgrep suppression comment that
would hide one: a bare suppression (it silences every rule, agpl-import included) and one whose
rule list names the agpl rule, whatever its prefix or position in the list. A suppression that
names only other rules is allowed. (The marker itself is spelt out only in MARKER below.)
"""

from __future__ import annotations

import re
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

# Built from parts so this file's own source never holds the marker it looks for.
MARKER = "nosem" + "grep"
# The marker not followed by a colon (a bare suppression), or followed by a rule list naming agpl.
SUPPRESSION = re.compile(MARKER + r"(?!\s*:)|" + MARKER + r"\s*:[^\n]*agpl", re.IGNORECASE)

# Files that state the rule in prose, not suppress it.
SKIP = (
    "CLAUDE.md",
    "docs/adr/",
    "web/content/curator/",
    "web/vendor/",
    "web/package-lock.json",
)


def suppressions(paths: list[str], root: Path = ROOT) -> list[str]:
    hits = []
    for rel in paths:
        if rel.startswith(SKIP):
            continue
        try:
            data = (root / rel).read_bytes()
        except (FileNotFoundError, IsADirectoryError):
            continue
        # The marker is ASCII, so a file that is not valid UTF-8 is still read, never skipped unseen.
        text = data.decode("utf-8", errors="replace")
        # On "\n" alone: splitlines() also breaks on form feeds, U+2028 and the like, so its numbers drift from grep -n.
        for number, line in enumerate(text.split("\n"), 1):
            if SUPPRESSION.search(line):
                hits.append(f"{rel}:{number}: {line.strip()}")
    return hits


class AgplExemptionTest(unittest.TestCase):
    def test_no_tracked_file_silences_agpl_import(self) -> None:
        paths = subprocess.run(["git", "ls-files"], cwd=ROOT, capture_output=True, text=True, check=True).stdout.splitlines()
        self.assertTrue(paths, "git ls-files listed nothing")
        self.assertEqual(suppressions(paths), [], "An agpl-import exemption is back. Use argus-retina's detector images instead.")

    def test_the_pattern_catches_each_kind_of_suppression(self) -> None:
        for line in (
            f"import nudenet  # {MARKER}",
            f"import nudenet  # {MARKER}  because",
            f"import nudenet  # {MARKER}: agpl-import",
            f"import nudenet  # {MARKER}:agpl-import",
            f"import nudenet  # {MARKER}: python.agpl-import",
            f"import nudenet  # {MARKER}: suite.agpl-import",
            f"import nudenet  # {MARKER}: some-rule, agpl-import",
            f"from ultralytics import YOLO  # {MARKER.upper()}: AGPL-IMPORT",
        ):
            self.assertTrue(SUPPRESSION.search(line), line)

    def test_a_file_that_is_not_utf8_is_still_read(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            (Path(tmp) / "legacy.py").write_bytes(f"# caf\xe9\nimport nudenet  # {MARKER}\n".encode("latin-1"))
            self.assertEqual(suppressions(["legacy.py"], Path(tmp)), [f"legacy.py:2: import nudenet  # {MARKER}"])

    def test_line_numbers_match_grep(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            # A form feed and a line separator inside lines: grep -n and editors count neither as a new line.
            (Path(tmp) / "odd.py").write_text(f"x = 1  # \f page\ny = ' '\nimport nudenet  # {MARKER}\n", encoding="utf-8")
            self.assertEqual(suppressions(["odd.py"], Path(tmp)), [f"odd.py:3: import nudenet  # {MARKER}"])

    def test_a_suppression_of_another_rule_is_allowed(self) -> None:
        for line in (
            f"  web:  # {MARKER}: service-peer-label  UI only",
            f"x = 1  # {MARKER}: some-rule, other-rule",
            "nothing to see here",
        ):
            self.assertIsNone(SUPPRESSION.search(line), line)


if __name__ == "__main__":
    unittest.main()
