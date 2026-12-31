"""docker-compose.yaml says so when the suite file's detector URLs lose to the bundled detectors.

Compose fills ARGUS_CURATOR_{NUDENET,ERAX,WATERMARK}_URL with the bundled service before curator reads
/etc/argus/suite.env, so a URL set only in the suite file is not used. The suite-detectors one-shot warns
about each one. Its own script runs here, against a stand-in suite file.
"""

from __future__ import annotations

import itertools
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import compose_labels  # noqa: E402

BLOCK = compose_labels.services(compose_labels.COMPOSE.read_text()).get("suite-detectors", "")
SUITE_FILE = "/etc/argus/suite.env"
READ_CALL = f'read_suite_file("{SUITE_FILE}")'

# Host tests run before curator (and so argus-cortex) is installed. The stub is the same
# call the one-shot makes; a later run with cortex installed uses the real reader.
_STUB_SETTINGS = '''\
from pathlib import Path

class SettingsRefused(Exception):
    pass

def read_suite_file(path):
    text = Path(path).read_text()
    values = {}
    for raw in text.splitlines():
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        if line.startswith("export "):
            line = line[7:].lstrip()
        name, sep, value = line.partition("=")
        if not sep:
            continue
        stripped = value.strip()
        if len(stripped) >= 2 and stripped[0] == stripped[-1] and stripped[0] in (chr(34), chr(39)):
            value = stripped[1:-1]
        else:
            value = value.split(" #", 1)[0].strip()
        values[name.strip()] = value
    return values
'''


def block_script(block: str) -> str:
    """The `|` block scalar under a service's command, as python gets it.

    As YAML reads it: the first non-blank line after `- |` sets the indent (a blank line has none to give), and
    the scalar ends at the first non-blank line indented less, whatever follows that line."""
    lines = block.splitlines()
    body = lines[next(i for i, line in enumerate(lines) if line.strip() == "- |") + 1 :]
    first = next((line for line in body if line.strip()), "")
    indent = len(first) - len(first.lstrip())
    inside = itertools.takewhile(lambda line: not line.strip() or len(line) - len(line.lstrip()) >= indent, body)
    return "\n".join(line[indent:] for line in inside)


def script() -> str:
    return block_script(BLOCK)


def _pythonpath(tmp: Path) -> str:
    """Real cortex when this interpreter has it; otherwise a stub so the scripts' tests stay stdlib-only."""
    try:
        import argus_cortex.settings  # noqa: F401
    except ImportError:
        root = tmp / "stub"
        pkg = root / "argus_cortex"
        pkg.mkdir(parents=True)
        (pkg / "__init__.py").write_text("")
        (pkg / "settings.py").write_text(_STUB_SETTINGS)
        return str(root)
    return os.environ.get("PYTHONPATH", "")


def run(suite: str | None, *, at: str | None = None, mode: int = 0o600, **env: str) -> subprocess.CompletedProcess[str]:
    """The one-shot's script, reading a stand-in suite file; *at* names a path to read in its place."""
    with tempfile.TemporaryDirectory() as tmp:
        tmp_path = Path(tmp)
        path = tmp_path / "suite.env"
        if suite is not None:
            path.write_text(suite)
            path.chmod(mode)
        code = script()
        assert READ_CALL in code
        stand_in = at if at is not None else repr(str(path))
        env_run = {"PATH": os.environ["PATH"], "PYTHONPATH": _pythonpath(tmp_path), **env}
        return subprocess.run(
            [sys.executable, "-c", code.replace(f'"{SUITE_FILE}"', stand_in)],
            env=env_run,
            capture_output=True,
            text=True,
        )


class SuiteDetectors(unittest.TestCase):
    def test_a_suite_url_the_bundled_detector_overrides_is_named(self) -> None:
        ran = run("ARGUS_NUDENET_URL=http://retina.example:8130\nexport ARGUS_CURATOR_WATERMARK_URL='http://retina.example:8132'\nARGUS_SINGGUARD_URL=http://guard.example:9150\n")
        self.assertEqual(ran.returncode, 0, ran.stderr)
        warnings = ran.stderr.splitlines()
        self.assertEqual(len(warnings), 2, ran.stderr)
        self.assertIn("/etc/argus/suite.env sets ARGUS_NUDENET_URL, but this stack uses its bundled nudenet detector", warnings[0])
        self.assertIn("sets ARGUS_CURATOR_WATERMARK_URL, but this stack uses its bundled watermark detector", warnings[1])
        # SingGuard has no bundled default, so the suite's URL reaches it; and no URL or host is ever printed.
        self.assertNotIn("SINGGUARD", ran.stderr)
        self.assertNotIn("retina.example", ran.stdout + ran.stderr)
        self.assertNotIn("Best effort", ran.stderr)

    def test_a_later_blank_line_unsets_the_suite_url_and_is_not_warned_about(self) -> None:
        ran = run("ARGUS_NUDENET_URL=http://retina.example:8130\nARGUS_NUDENET_URL=\n")
        self.assertEqual((ran.returncode, ran.stdout, ran.stderr), (0, "", ""))

    def test_a_detector_env_names_itself_is_not_warned_about(self) -> None:
        suite = "ARGUS_NUDENET_URL=http://retina.example:8130\nARGUS_ERAX_URL=http://retina.example:8131\n"
        ran = run(suite, NUDENET="http://other.example:8130", ERAX=" ")
        self.assertEqual(ran.returncode, 0, ran.stderr)
        self.assertNotIn("NUDENET", ran.stderr)
        self.assertIn("ARGUS_ERAX_URL", ran.stderr)  # blank is unset, as compose's `:-` reads it

    def test_nothing_is_said_without_a_suite_file_or_a_detector_url_in_it(self) -> None:
        for suite in (None, "", "# ARGUS_NUDENET_URL=http://retina.example:8130\nARGUS_ERAX_URL=\nARGUS_WATERMARK_URL=\nMY_ARGUS_NUDENET_URL=x\nARGUS_NUDENET_URL_OLD=x\n"):
            with self.subTest(suite=suite):
                ran = run(suite)
                self.assertEqual((ran.returncode, ran.stdout, ran.stderr), (0, "", ""))

    @unittest.skipIf(os.geteuid() == 0, "root can read a mode-0 file")
    def test_an_unreadable_suite_file_is_named_by_the_errors_kind_only(self) -> None:
        ran = run("ARGUS_NUDENET_URL=http://retina.example:8130\n", mode=0)
        self.assertEqual(ran.returncode, 0, ran.stderr)
        self.assertEqual(ran.stdout, "")
        self.assertRegex(ran.stderr, r"^suite-detectors: could not read /etc/argus/suite\.env \([A-Za-z]+Error\)\n$")
        self.assertNotIn("retina.example", ran.stderr)
        self.assertNotIn("ARGUS_NUDENET_URL", ran.stderr)

    def test_a_folder_where_the_suite_file_should_be_is_reported_too(self) -> None:
        # Docker makes one when it bind-mounts a file that is missing. No user can read it as a file, root included.
        with tempfile.TemporaryDirectory() as folder:
            ran = run(None, at=repr(folder))
        self.assertEqual((ran.returncode, ran.stdout), (0, ""), ran.stderr)
        self.assertEqual(ran.stderr, "suite-detectors: could not read /etc/argus/suite.env (IsADirectoryError)\n")

    def test_the_one_shot_gets_what_env_set_and_reads_the_suite_file_read_only_without_root(self) -> None:
        for peer in ("NUDENET", "ERAX", "WATERMARK"):
            # Empty unless .env or the shell names one: the bundled default is not in it.
            self.assertIn(f"- {peer}=${{ARGUS_CURATOR_{peer}_URL:-${{ARGUS_{peer}_URL:-}}}}\n", BLOCK)
        self.assertIn("- /etc/argus:/etc/argus:ro\n", BLOCK)
        self.assertIn('user: "65534:8120"\n', BLOCK)
        self.assertIn('restart: "no"\n', BLOCK)
        self.assertRegex(BLOCK, r"(?m)^    image: argus-curator:dev-[0-9a-f]+\n")
        self.assertIn("pull_policy: never\n", BLOCK)
        self.assertIn("from argus_cortex.settings import read_suite_file", script())
        self.assertNotIn("python:3.12-slim", BLOCK)

    def test_curator_waits_for_the_one_shot_so_up_wait_passes_and_it_can_never_stop_the_start(self) -> None:
        # `docker compose up --wait` exits 1 when a one-shot no service depends on has exited, even with 0.
        curator = compose_labels.services(compose_labels.COMPOSE.read_text())["argus-curator"]
        self.assertIn("      suite-detectors:\n        condition: service_completed_successfully\n        required: false\n", curator)
        self.assertIn("image: argus-curator:dev-", curator)
        # It can only finish with 0: it names no exit, and everything after the stdlib import sits under one try.
        self.assertNotIn("exit(", script())
        tops = [line for line in script().splitlines() if line and not line[0].isspace()]
        self.assertEqual(
            tops,
            [
                "import os, sys",
                "try:",
                "except FileNotFoundError:",
                "except OSError as err:  # present but unreadable: the override check did not run",
                "except Exception as err:  # it only warns: curator waits for this to exit 0, so nothing in it may stop the start",
            ],
        )
        self.assertEqual(run("ARGUS_ERAX_URL=\x00\xff not text \n", ERAX="").returncode, 0)

    def test_a_failure_the_script_did_not_foresee_still_exits_0_and_names_only_its_kind(self) -> None:
        # Any error that is not an OSError stands in for one: here the path itself fails to evaluate. Uncaught,
        # that is exit 1, and curator, which waits for this service to complete successfully, would not start.
        ran = run(None, at="1 / 0")
        self.assertEqual((ran.returncode, ran.stdout), (0, ""), ran.stderr)
        self.assertEqual(ran.stderr, "suite-detectors: could not check /etc/argus/suite.env (ZeroDivisionError)\n")

    def test_an_image_without_cortexs_reader_still_exits_0(self) -> None:
        # docker-compose.local-curator.yaml builds whatever curator checkout is there, one before the reader included.
        with tempfile.TemporaryDirectory() as tmp:
            package = Path(tmp) / "argus_cortex"
            package.mkdir()
            (package / "__init__.py").write_text("")
            (package / "settings.py").write_text("")
            ran = subprocess.run([sys.executable, "-c", script()], env={"PATH": os.environ["PATH"], "PYTHONPATH": tmp}, capture_output=True, text=True)
        self.assertEqual((ran.returncode, ran.stdout), (0, ""), ran.stderr)
        self.assertEqual(ran.stderr, "suite-detectors: could not check /etc/argus/suite.env (ImportError)\n")


class BlockScript(unittest.TestCase):
    """block_script reads a `|` block as YAML does, so the tests above run the script compose runs."""

    def test_a_blank_first_line_does_not_set_the_indent(self) -> None:
        block = "    command:\n      - python\n      - -c\n      - |\n\n        import sys\n        if True:\n            sys.exit(0)\n"
        self.assertEqual(block_script(block), "\nimport sys\nif True:\n    sys.exit(0)")

    def test_the_block_ends_at_the_first_line_indented_less(self) -> None:
        # The healthcheck's list sits as deep as the script: only the dedent before it says the script is over.
        block = "    command:\n      - -c\n      - |\n        import sys\n\n        sys.exit(0)\n    healthcheck:\n      test:\n        - CMD\n        - true\n"
        self.assertEqual(block_script(block), "import sys\n\nsys.exit(0)")


if __name__ == "__main__":
    unittest.main()
