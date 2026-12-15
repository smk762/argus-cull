"""No tracked file silences semgrep's agpl-import rule (CI job `licence` runs this).

The detectors are argus-retina's AGPL-3.0 images, reached over HTTP. suite-rules' agpl-import
catches an import of nudenet or ultralytics; this catches a semgrep suppression comment that
would hide one: a bare suppression (it silences every rule, agpl-import included) and one whose
rule list names the agpl rule, whatever its prefix or position in the list. A suppression that
names only other rules is allowed. (The marker itself is spelt out only in MARKER below.)
"""

from __future__ import annotations

import os
import re
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

# Built from parts so this file's own source never holds the marker it looks for.
ALIAS = "no" + "sem"  # semgrep takes this short form too
MARKER = ALIAS + "grep"
# The marker, long or short, not followed by a colon (a bare suppression), or followed by a rule list naming agpl.
# The marker must end there, so the short one never matches inside the long one or another word.
SUPPRESSION = re.compile(rf"\b{ALIAS}(?:grep)?\b(?:(?!\s*:)|\s*:[^\n]*agpl)", re.IGNORECASE)

# The exact files that state the rule in prose, not suppress it. Whole trees are never skipped:
# a suppression in code under docs/, web/vendor/ or the imported curator docs is still caught (#171).
SKIP = frozenset({
    "CLAUDE.md",
    "docs/adr/0006-run-detectors-from-argus-retina-never-import-agpl-code.md",
})


def tracked(root: Path = ROOT) -> list[str]:
    """Every tracked path. NUL-separated: without -z, git quotes a non-ASCII path into one that does not exist."""
    out = subprocess.run(["git", "ls-files", "-z"], cwd=root, capture_output=True, check=True).stdout
    return [os.fsdecode(path) for path in out.split(b"\0") if path]


def decoded(path: Path) -> str:
    """Same read as the scanner: a non-UTF-8 file is not a reason to skip the check."""
    return path.read_bytes().decode("utf-8", errors="replace")


def suppressions(paths: list[str], root: Path = ROOT) -> list[str]:
    hits = []
    for rel in paths:
        if rel in SKIP:
            continue
        try:
            data = (root / rel).read_bytes()
        except IsADirectoryError:  # a submodule, or a link to a folder: reported, so a marker inside it is not silent
            hits.append(f"{rel}: tracked, but is a directory (submodule or link); not scanned")
            continue
        except FileNotFoundError:  # reported, not skipped: a path that cannot be read was not checked
            hits.append(f"{rel}: tracked, but cannot be read")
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
        paths = tracked()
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
            f"import nudenet  # {ALIAS}",
            f"import nudenet  # {ALIAS}: agpl-import",
        ):
            self.assertTrue(SUPPRESSION.search(line), line)

    def test_a_path_git_would_quote_is_still_read(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            names = ["caf\u00e9.py", 'quo"te.py', "tab\there.py"]
            for name in names:
                (Path(tmp) / name).write_text(f"import nudenet  # {MARKER}\n", encoding="utf-8")
            subprocess.run(["git", "init", "-q"], cwd=tmp, check=True)
            subprocess.run(["git", "add", "."], cwd=tmp, check=True)
            self.assertEqual(sorted(suppressions(tracked(Path(tmp)), Path(tmp))), sorted(f"{name}:1: import nudenet  # {MARKER}" for name in names))

    def test_a_tracked_directory_is_reported_not_skipped(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            (Path(tmp) / "vendor").mkdir()
            self.assertEqual(suppressions(["vendor"], Path(tmp)), ["vendor: tracked, but is a directory (submodule or link); not scanned"])

    def test_a_path_that_cannot_be_read_is_reported(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            self.assertEqual(suppressions(["gone.py"], Path(tmp)), ["gone.py: tracked, but cannot be read"])

    def test_a_file_that_is_not_utf8_is_still_read(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            (Path(tmp) / "legacy.py").write_bytes(f"# caf\xe9\nimport nudenet  # {MARKER}\n".encode("latin-1"))
            self.assertEqual(suppressions(["legacy.py"], Path(tmp)), [f"legacy.py:2: import nudenet  # {MARKER}"])

    def test_line_numbers_match_grep(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            # A form feed and a line separator inside lines: grep -n and editors count neither as a new line.
            (Path(tmp) / "odd.py").write_text(f"x = 1  # \f page\ny = ' '\nimport nudenet  # {MARKER}\n", encoding="utf-8")
            self.assertEqual(suppressions(["odd.py"], Path(tmp)), [f"odd.py:3: import nudenet  # {MARKER}"])

    def test_only_the_named_files_are_skipped_not_their_trees(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            line = f"import nudenet  # {MARKER}"
            rels = ["CLAUDE.md", "docs/adr/0099-other.md", "web/vendor/dh/helper.js", "web/content/curator/x.md", "web/package-lock.json"]
            for rel in rels:
                (Path(tmp) / rel).parent.mkdir(parents=True, exist_ok=True)
                (Path(tmp) / rel).write_text(line + "\n", encoding="utf-8")
            self.assertEqual(suppressions(rels, Path(tmp)), [f"{rel}:1: {line}" for rel in rels[1:]])

    def test_each_skipped_file_exists_and_still_names_the_rule(self) -> None:
        # A skip that no longer matches anything would hide a later suppression in that file; drop it instead.
        for rel in sorted(SKIP):
            self.assertTrue(suppressions([rel], ROOT) == [] and SUPPRESSION.search(decoded(ROOT / rel)), rel)

    def test_the_skip_check_reads_a_file_that_is_not_utf8(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "legacy.md"
            path.write_bytes(b"# caf\xe9\n")
            self.assertIn("caf", decoded(path))

    def test_a_suppression_of_another_rule_is_allowed(self) -> None:
        for line in (
            f"  web:  # {MARKER}: service-peer-label  UI only",
            f"x = 1  # {MARKER}: some-rule, other-rule",
            f"x = 1  # {ALIAS}: some-rule",
            "nothing to see here",
        ):
            self.assertIsNone(SUPPRESSION.search(line), line)


if __name__ == "__main__":
    unittest.main()
