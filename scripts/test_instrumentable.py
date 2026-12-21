"""bombadil/instrumentable.mjs strips the CSP for a Bombadil run and must not look successful when it did not."""

from __future__ import annotations

import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SCRIPT = ROOT / "web" / "bombadil" / "instrumentable.mjs"
CSP = '<meta http-equiv="Content-Security-Policy" content="default-src \'self\'">'
PAGE = f"<!doctype html><html><head>{CSP}</head><body></body></html>\n"


class InstrumentableTest(unittest.TestCase):
    def test_every_csp_page_is_instrumented_and_marked(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            (out / "index.html").write_text(PAGE)
            # Single-quoted http-equiv: still a CSP meta, and not the pattern the script replaces.
            (out / "odd.html").write_text("<html><head><meta http-equiv='Content-Security-Policy' content=\"default-src 'self'\"></head></html>\n")
            done = subprocess.run(["node", str(SCRIPT), str(out)], capture_output=True, text=True)
            self.assertEqual(done.returncode, 1, done.stderr)
            self.assertIn("odd.html", done.stderr)
            self.assertIn("Content-Security-Policy", (out / "odd.html").read_text())

    def test_a_second_csp_meta_next_to_a_matching_one_is_caught(self) -> None:
        # The first meta matches the pattern and is replaced; the second has content before http-equiv,
        # so it does not match. The page must be reported, not counted as instrumented.
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            page = (
                "<!doctype html><html><head>"
                f"{CSP}"
                '<meta content="default-src \'none\'" http-equiv="Content-Security-Policy">'
                "</head><body></body></html>\n"
            )
            (out / "double.html").write_text(page)
            done = subprocess.run(["node", str(SCRIPT), str(out)], capture_output=True, text=True)
            self.assertEqual(done.returncode, 1, done.stdout + done.stderr)
            self.assertIn("double.html", done.stderr)
            self.assertIn("Content-Security-Policy", (out / "double.html").read_text())
            self.assertFalse((out / ".bombadil-instrumented").exists())

    def test_a_matching_page_loses_its_csp_and_writes_the_marker(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            (out / "index.html").write_text(PAGE)
            done = subprocess.run(["node", str(SCRIPT), str(out)], capture_output=True, text=True)
            self.assertEqual(done.returncode, 0, done.stderr)
            text = (out / "index.html").read_text()
            self.assertNotIn("Content-Security-Policy", text)
            self.assertIn("getAttribute", text)
            self.assertNotIn("a.href", text)
            self.assertTrue((out / ".bombadil-instrumented").is_file())


if __name__ == "__main__":
    unittest.main()
