"""bombadil/instrumentable.mjs strips the CSP for a Bombadil run, from a copy of the build and never the build,
and must not look successful when it did not."""

from __future__ import annotations

import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SCRIPT = ROOT / "web" / "bombadil" / "instrumentable.mjs"
CSP = '<meta http-equiv="Content-Security-Policy" content="default-src \'self\'">'
PAGE = f"<!doctype html><html><head>{CSP}</head><body></body></html>\n"
MARKER = ".bombadil-instrumented"


def run(*args: Path | str, cwd: Path | None = None) -> subprocess.CompletedProcess[str]:
    return subprocess.run(["node", str(SCRIPT), *map(str, args)], capture_output=True, text=True, cwd=cwd)


def tree(folder: Path) -> dict[str, str]:
    return {str(path.relative_to(folder)): path.read_text() for path in sorted(folder.rglob("*")) if path.is_file()}


class InstrumentableTest(unittest.TestCase):
    def test_every_csp_page_is_instrumented_and_marked(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            out, copy = Path(tmp) / "out", Path(tmp) / "out-bombadil"
            out.mkdir()
            (out / "index.html").write_text(PAGE)
            # Single-quoted http-equiv: still a CSP meta, and not the pattern the script replaces.
            (out / "odd.html").write_text("<html><head><meta http-equiv='Content-Security-Policy' content=\"default-src 'self'\"></head></html>\n")
            done = run(out, copy)
            self.assertEqual(done.returncode, 1, done.stderr)
            self.assertIn("odd.html", done.stderr)
            self.assertIn("Content-Security-Policy", (out / "odd.html").read_text())
            # Nothing half-instrumented is left to serve.
            self.assertFalse(copy.exists())

    def test_a_second_csp_meta_next_to_a_matching_one_is_caught(self) -> None:
        # The first meta matches the pattern and is replaced; the second has content before http-equiv,
        # so it does not match. The page must be reported, not counted as instrumented.
        with tempfile.TemporaryDirectory() as tmp:
            out, copy = Path(tmp) / "out", Path(tmp) / "out-bombadil"
            out.mkdir()
            page = (
                "<!doctype html><html><head>"
                f"{CSP}"
                '<meta content="default-src \'none\'" http-equiv="Content-Security-Policy">'
                "</head><body></body></html>\n"
            )
            (out / "double.html").write_text(page)
            done = run(out, copy)
            self.assertEqual(done.returncode, 1, done.stdout + done.stderr)
            self.assertIn("double.html", done.stderr)
            self.assertEqual((out / "double.html").read_text(), page)
            self.assertFalse((out / MARKER).exists())
            self.assertFalse(copy.exists())

    def test_the_copy_loses_its_csp_and_carries_the_marker(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            out, copy = Path(tmp) / "out", Path(tmp) / "out-bombadil"
            (out / "docs").mkdir(parents=True)
            (out / "index.html").write_text(PAGE)
            (out / "docs" / "index.html").write_text(PAGE)
            (out / "app.js").write_text("console.log(1)\n")
            done = run(out, copy)
            self.assertEqual(done.returncode, 0, done.stderr)
            for page in ("index.html", "docs/index.html"):
                text = (copy / page).read_text()
                self.assertNotIn("Content-Security-Policy", text)
                self.assertIn("getAttribute", text)
                self.assertNotIn("a.href", text)
            self.assertEqual((copy / "app.js").read_text(), "console.log(1)\n")
            self.assertTrue((copy / MARKER).is_file())

    def test_the_build_is_never_changed(self) -> None:
        # The folder a deploy uploads: every page keeps its CSP, and no marker lands in it.
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "out"
            (out / "docs").mkdir(parents=True)
            (out / "index.html").write_text(PAGE)
            (out / "docs" / "index.html").write_text(PAGE)
            before = tree(out)
            # As the Bombadil job runs it (`node bombadil/instrumentable.mjs out out-bombadil`), and with no second
            # argument, where the copy is `<outDir>-bombadil`.
            for args in (("out", "out-bombadil"), ("out",), ("out/",)):
                with self.subTest(args=args):
                    done = run(*args, cwd=Path(tmp))
                    self.assertEqual(done.returncode, 0, done.stderr)
                    self.assertEqual(tree(out), before)
                    self.assertTrue((Path(tmp) / "out-bombadil" / MARKER).is_file())
            self.assertEqual(sorted(path.name for path in Path(tmp).iterdir()), ["out", "out-bombadil"])

    def test_the_copy_may_not_be_the_build_or_inside_it_or_around_it(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "site" / "out"
            out.mkdir(parents=True)
            (out / "index.html").write_text(PAGE)
            (Path(tmp) / "link").symlink_to(out, target_is_directory=True)
            before = tree(out)
            for copy in (out, f"{out}/", out / "bombadil", out.parent, Path(tmp) / "link"):
                with self.subTest(copy=str(copy)):
                    done = run(out, copy)
                    self.assertEqual(done.returncode, 1, done.stdout)
                    self.assertIn("apart from the build", done.stderr)
                    self.assertEqual(tree(out), before)

    def test_a_folder_that_is_not_an_earlier_copy_is_not_replaced(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            out, other = Path(tmp) / "out", Path(tmp) / "notes"
            out.mkdir()
            other.mkdir()
            (out / "index.html").write_text(PAGE)
            (other / "keep.txt").write_text("mine\n")
            done = run(out, other)
            self.assertEqual(done.returncode, 1, done.stdout)
            self.assertIn("not a copy this script made", done.stderr)
            self.assertEqual(tree(other), {"keep.txt": "mine\n"})

    def test_a_build_that_is_missing_fails_and_leaves_no_copy(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            done = run(Path(tmp) / "out", Path(tmp) / "out-bombadil")
            self.assertEqual(done.returncode, 1, done.stdout)
            self.assertIn("does not exist", done.stderr)
            self.assertEqual(list(Path(tmp).iterdir()), [])


if __name__ == "__main__":
    unittest.main()
