"""argus-cull talks to argus-curator, never to ComfyUI or voluptas.

The suite gives the ComfyUI runtime to voluptas, and argus-cull has no call edge to it.
This fails on any tracked file that names a COMFYUI or VOLUPTAS setting, ComfyUI's
default port, or a ComfyUI API path (/prompt, /queue, /history, /object_info,
/interrupt). If the page needs generation, it goes through argus-curator.
"""

import os
import re
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

COUPLING = re.compile(
    r"comfy|voluptas|:8188\b|[\"'`}]/(?:prompt|queue|history|object_info|interrupt)\b",
    re.IGNORECASE,
)

# Imported curator docs (they name ComfyUI as a GPU neighbour), the dh vendor copy,
# the lockfile, and the files that state this rule.
SKIP = (
    "web/content/curator/",
    "web/vendor/",
    "web/package-lock.json",
    "CLAUDE.md",
    ".github/workflows/ci.yml",
    "scripts/test_runtime_coupling.py",
)


def offending_lines(paths: list[str]) -> list[str]:
    hits = []
    for rel in paths:
        if rel.startswith(SKIP):
            continue
        try:
            text = (ROOT / rel).read_text(encoding="utf-8")
        except (UnicodeDecodeError, FileNotFoundError, IsADirectoryError):
            continue
        for number, line in enumerate(text.splitlines(), 1):
            if COUPLING.search(line):
                hits.append(f"{rel}:{number}: {line.strip()}")
    return hits


class RuntimeCouplingTest(unittest.TestCase):
    def test_no_tracked_file_couples_to_comfyui_or_voluptas(self) -> None:
        # NUL-separated: without -z, git quotes a non-ASCII path into one that does not exist, and the scan skips it.
        listed = subprocess.run(["git", "ls-files", "-z"], cwd=ROOT, capture_output=True, check=True).stdout
        paths = [os.fsdecode(path) for path in listed.split(b"\0") if path]
        self.assertTrue(paths, "git ls-files listed nothing")
        self.assertEqual(offending_lines(paths), [])

    def test_the_pattern_catches_each_kind_of_coupling(self) -> None:
        for line in (
            "COMFYUI_URL=http://gpu:8188",
            "ARGUS_VOLUPTAS_URL=",
            'fetch(`${base}/prompt`, { method: "POST" })',
            "requests.get(url + '/history/' + pid)",
            'await fetch("/queue")',
        ):
            self.assertRegex(line, COUPLING)
        for line in ("queue-microtask", "a prompt for the caption", "fetch(`${curatorUrl()}/scans`)"):
            self.assertNotRegex(line, COUPLING)


if __name__ == "__main__":
    unittest.main()
