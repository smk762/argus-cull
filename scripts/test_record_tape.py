import argparse
import email.message
import http.client
import importlib.util
import io
import json
import os
import sys
import tempfile
import tracemalloc
import unittest
from unittest import mock
import urllib.error
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import record_tape  # noqa: E402


def _args(**overrides: object) -> argparse.Namespace:
    base: dict[str, object] = {
        "mode": "saved",
        "out": None,
        "images": None,
        "labels": None,
        "captions": None,
        "cohorts": None,
        "run_stats": None,
        "curator_commit": None,
        "note": None,
        "about": None,
        "provenance_doc": None,
        "sample": True,
        "scan": None,
        "health": None,
        "detectors": None,
        "policies": None,
        "select": None,
        "source_root": None,
        "curator_version": None,
    }
    base.update(overrides)
    return argparse.Namespace(**base)


class ReadCaptionTest(unittest.TestCase):
    def test_a_dotted_name_reads_its_own_sidecar(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            images = Path(tmp)
            (images / "portrait.v2.txt").write_text("the v2 caption")
            (images / "portrait.txt").write_text("someone else's caption")
            caption = record_tape.read_caption(images, "portrait.v2.jpg")
        self.assertEqual(caption, {"text": "the v2 caption", "keywords": []})

    def test_a_dotted_name_does_not_borrow_another_images_sidecar(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            images = Path(tmp)
            (images / "portrait.txt").write_text("portrait.jpg's caption")
            self.assertIsNone(record_tape.read_caption(images, "portrait.v1.jpg"))

    def test_a_file_is_never_read_as_its_own_sidecar(self) -> None:
        # A scan can list notes.txt or scan.xmp as an image: swapping the suffix gives the file itself back.
        with tempfile.TemporaryDirectory() as tmp:
            images = Path(tmp)
            (images / "notes.txt").write_text("the file's own bytes, not a caption")
            (images / "scan.xmp").write_text("<dc:description>the file's own bytes</dc:description>")
            self.assertIsNone(record_tape.read_caption(images, "notes.txt"))
            self.assertIsNone(record_tape.read_caption(images, "scan.xmp"))
            # The other sidecar is still the file's caption.
            (images / "scan.txt").write_text("a caption for scan.xmp")
            self.assertEqual(record_tape.read_caption(images, "scan.xmp"), {"text": "a caption for scan.xmp", "keywords": []})
            self.assertEqual(record_tape.read_caption(images, "scan.txt"), {"text": "the file's own bytes", "keywords": []})

    def test_a_rel_path_that_names_no_file_is_refused_with_a_message(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            for rel in ("", "."):
                with self.subTest(rel=rel), self.assertRaises(SystemExit) as raised:
                    record_tape.read_caption(Path(tmp), rel)
                self.assertIn("names no file", str(raised.exception))

    def test_only_the_head_of_a_huge_sidecar_is_read(self) -> None:
        size = 8 * 1024 * 1024
        with tempfile.TemporaryDirectory() as tmp:
            images = Path(tmp)
            (images / "a.txt").write_bytes(b"caption " + b"x" * size)
            (images / "a.xmp").write_bytes(b"<dc:description>from xmp</dc:description>" + b" " * size)
            tracemalloc.start()
            try:
                caption = record_tape.read_caption(images, "a.jpg")
                _, peak = tracemalloc.get_traced_memory()
            finally:
                tracemalloc.stop()
        self.assertEqual(caption, {"text": "caption " + "x" * (65536 - 8) + "\nfrom xmp", "keywords": []})
        # The 64 KiB that is used, some copies of it and a read buffer: nowhere near either 8 MiB file.
        self.assertLess(peak, size // 8)

    def test_a_sidecar_outside_the_images_folder_is_refused(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            images = root / "images"
            images.mkdir()
            (root / "secret.txt").write_text("not for the tape")
            (images / "linked.txt").symlink_to(root / "secret.txt")
            for rel in ("../secret.jpg", str(root / "secret.jpg"), "linked.jpg"):
                with self.assertRaisesRegex(SystemExit, "leaves --images", msg=rel):
                    record_tape.read_caption(images, rel)


class CuratorTokenTest(unittest.TestCase):
    TOKEN = "made-up-token-value"

    def test_no_token_sends_nothing(self) -> None:
        self.assertEqual(record_tape.auth_headers("http://localhost:8101/x", {}), {})
        self.assertEqual(record_tape.auth_headers("http://localhost:8101/x", {"ARGUS_CURATOR_API_TOKEN": " "}), {})

    def test_loopback_https_and_listed_hosts_get_the_token(self) -> None:
        env = {"ARGUS_CURATOR_API_TOKEN": self.TOKEN}
        bearer = {"Authorization": f"Bearer {self.TOKEN}"}
        for url in ("http://localhost:8101/x", "http://127.0.0.1:8101/x", "http://[::1]:8101/x", "https://curator.example/x"):
            self.assertEqual(record_tape.auth_headers(url, env), bearer, url)
        for listed in ("curator.lan:8101", "curator.lan", " other, curator.lan:8101 ", "http://curator.lan:8101"):
            self.assertEqual(record_tape.auth_headers("http://curator.lan:8101/x", {**env, "ARGUS_PLAIN_HTTP_KEY_HOSTS": listed}), bearer, listed)

    def test_plain_http_to_an_unlisted_host_keeps_it_back(self) -> None:
        env = {"ARGUS_CURATOR_API_TOKEN": self.TOKEN}
        with mock.patch("sys.stderr", new_callable=io.StringIO) as err, mock.patch.object(record_tape, "_withheld", set()):
            self.assertEqual(record_tape.auth_headers("http://curator.lan:8101/x", env), {})
            self.assertEqual(record_tape.auth_headers("http://curator.lan:8101/x", {**env, "ARGUS_PLAIN_HTTP_KEY_HOSTS": "curator.lan:9"}), {})
            self.assertEqual(record_tape.auth_headers("http://curator.lan:8101/x", {**env, "ARGUS_PLAIN_HTTP_KEY_HOSTS": "https://curator.lan:8101"}), {})
        self.assertEqual(err.getvalue().count("curator.lan:8101"), 1)  # said once, not for each image
        self.assertNotIn(self.TOKEN, err.getvalue())

    def test_the_select_post_and_an_image_carry_the_token_and_other_reads_do_not(self) -> None:
        sent: list[urllib.request.Request] = []

        def fake_open(request: urllib.request.Request, timeout: float) -> io.BytesIO:
            sent.append(request)
            return io.BytesIO(b"{}")

        curator = record_tape.Curator("http://localhost:8101")
        with mock.patch.dict(os.environ, {"ARGUS_CURATOR_API_TOKEN": self.TOKEN}), mock.patch.object(record_tape.HTTP_ONLY, "open", fake_open):
            curator.json("/health")
            curator.json("/scan/s/select", {"a": 1})
            curator.image("s", "set/a.jpg")
        self.assertIsNone(sent[0].get_header("Authorization"))
        for request in sent[1:]:
            self.assertEqual(request.get_header("Authorization"), f"Bearer {self.TOKEN}")
            self.assertNotIn(self.TOKEN, request.full_url)

    def test_an_image_is_fetched_with_no_token_configured(self) -> None:
        sent: list[urllib.request.Request] = []

        def fake_open(request: urllib.request.Request, timeout: float) -> io.BytesIO:
            sent.append(request)
            return io.BytesIO(b"bytes")

        with mock.patch.dict(os.environ, {"ARGUS_CURATOR_API_TOKEN": ""}), mock.patch.object(record_tape.HTTP_ONLY, "open", fake_open):
            self.assertEqual(record_tape.Curator("http://localhost:8101").image("s", "set/a.jpg"), b"bytes")
        self.assertIsNone(sent[0].get_header("Authorization"))

    def test_a_redirect_does_not_carry_the_token(self) -> None:
        sent: list[urllib.request.Request] = []

        def fake_open(request: urllib.request.Request, timeout: float) -> io.BytesIO:
            sent.append(request)
            return io.BytesIO(b"{}")

        with mock.patch.dict(os.environ, {"ARGUS_CURATOR_API_TOKEN": self.TOKEN}), mock.patch.object(record_tape.HTTP_ONLY, "open", fake_open):
            record_tape.Curator("http://localhost:8101").json("/scan/s/select", {"a": 1})
            record_tape.Curator("http://localhost:8101").image("s", "a.jpg")
        for request in sent:
            followed = urllib.request.HTTPRedirectHandler().redirect_request(request, None, 302, "Found", {}, "http://other.example/")
            self.assertIsNone(followed.get_header("Authorization"))


class CuratorFailureTest(unittest.TestCase):
    """A curator that is down, slow, or not a curator ends the run with one line, not a traceback."""

    def _failing(self, error: BaseException) -> mock._patch:
        def fake_open(request: urllib.request.Request, timeout: float) -> io.BytesIO:
            raise error

        return mock.patch.object(record_tape.HTTP_ONLY, "open", fake_open)

    def test_a_curator_that_cannot_be_reached_ends_the_run_with_a_message(self) -> None:
        curator = record_tape.Curator("http://localhost:8101")
        failures = (
            urllib.error.URLError(ConnectionRefusedError(111, "Connection refused")),
            TimeoutError("timed out"),
            ConnectionResetError(104, "Connection reset by peer"),
            http.client.IncompleteRead(b"{"),
        )
        for error in failures:
            with self.subTest(error=type(error).__name__), self._failing(error):
                for call in (lambda: curator.json("/health"), lambda: curator.image("s", "a.jpg")):
                    with self.assertRaises(SystemExit) as raised:
                        call()
                    self.assertIn("could not reach the curator at http://localhost:8101", str(raised.exception))

    def test_a_reply_that_is_not_json_ends_the_run_with_a_message(self) -> None:
        curator = record_tape.Curator("http://localhost:8101")
        for body in (b"<html>502 Bad Gateway</html>", b"", b"\xff\xfe"):
            with self.subTest(body=body), mock.patch.object(record_tape.HTTP_ONLY, "open", lambda request, timeout, body=body: io.BytesIO(body)):
                with self.assertRaises(SystemExit) as raised:
                    curator.json("/health")
                self.assertIn("/health: the reply from http://localhost:8101 is not JSON", str(raised.exception))

    def test_an_image_the_curator_refuses_is_named(self) -> None:
        gone = urllib.error.HTTPError("http://localhost:8101/image", 404, "Not Found", email.message.Message(), None)
        with self._failing(gone), self.assertRaises(SystemExit) as raised:
            record_tape.Curator("http://localhost:8101").image("s", "set/a.jpg")
        self.assertEqual(str(raised.exception), "/image 'set/a.jpg': HTTP 404 Not Found")

    def test_a_missing_optional_route_is_still_none_and_any_other_status_still_ends_the_run(self) -> None:
        curator = record_tape.Curator("http://localhost:8101")
        for code, reason in ((404, "Not Found"), (500, "Internal Server Error")):
            error = urllib.error.HTTPError("http://localhost:8101/guard/policies", code, reason, email.message.Message(), None)
            with self._failing(error):
                if code == 404:
                    self.assertIsNone(curator.json("/guard/policies", missing_ok=True))
                with self.assertRaises(SystemExit) as raised:
                    curator.json("/guard/policies", missing_ok=code != 404)
                self.assertEqual(str(raised.exception), f"/guard/policies: HTTP {code} {reason}")

    def test_a_live_recording_against_a_stopped_curator_exits_and_keeps_the_previous_tape(self) -> None:
        # The way in: `record_tape.py live`, whose first call is GET /health.
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "tape"
            out.mkdir()
            (out / "tape.json").write_text('{"previous": true}\n')
            refused = urllib.error.URLError(ConnectionRefusedError(111, "Connection refused"))
            with self._failing(refused), self.assertRaises(SystemExit) as raised:
                record_tape.record(_args(mode="live", curator="http://localhost:8101", scan_id=None, out=str(out)))
            self.assertIn("/health: could not reach the curator", str(raised.exception))
            self.assertEqual(json.loads((out / "tape.json").read_text()), {"previous": True})


class SelectFromScanTest(unittest.TestCase):
    def test_an_empty_keep_reason_is_kept(self) -> None:
        summary = {
            "scan_id": "s",
            "results": [
                {"rel_path": "a.jpg", "abs_path": "/x/a.jpg", "keep_reason": ""},
                {"rel_path": "b.jpg", "abs_path": "/x/b.jpg", "keep_reason": "below-score"},
            ],
        }
        select = record_tape.select_from_scan(summary)
        self.assertEqual(select["kept"], 1)
        self.assertEqual([row["kept"] for row in select["rows"]], [True, False])

    def test_a_missing_keep_reason_is_not_counted_as_kept(self) -> None:
        summary = {"scan_id": "s", "results": [{"rel_path": "a.jpg", "abs_path": "/x/a.jpg"}]}
        select = record_tape.select_from_scan(summary)
        self.assertEqual(select["kept"], 0)
        self.assertNotEqual(select["rows"][0]["keep_reason"], "")
        self.assertIs(select["rows"][0]["kept"], False)

    def test_a_result_with_no_abs_path_still_gets_its_row(self) -> None:
        select = record_tape.select_from_scan({"scan_id": "s", "results": [{"rel_path": "a.jpg", "keep_reason": ""}]})
        self.assertEqual(select["rows"], [{"rel_path": "a.jpg", "abs_path": "", "kept": True, "keep_reason": ""}])


class RecordTest(unittest.TestCase):
    def test_a_failed_fetch_leaves_the_previous_tape_in_place(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            out = root / "tape"
            out.mkdir()
            (out / "tape.json").write_text('{"previous": true}\n')
            images = root / "images"
            images.mkdir()
            scan = root / "scan.json"
            # The image the scan names is not in --images, so its fetch fails.
            scan.write_text(json.dumps({
                "scan_id": "s",
                "folder": str(images),
                "results": [{"rel_path": "gone.jpg", "abs_path": str(images / "gone.jpg"), "keep_reason": ""}],
            }))
            with self.assertRaises(FileNotFoundError):
                record_tape.record(_args(out=str(out), images=str(images), scan=str(scan)))
            self.assertEqual(json.loads((out / "tape.json").read_text()), {"previous": True})
            self.assertEqual(sorted(path.name for path in root.iterdir()), ["images", "scan.json", "tape"])

    def test_a_saved_scan_without_abs_path_is_read_as_far_as_its_images(self) -> None:
        # The way in: `record_tape.py saved --scan` with no --select, so the keep set comes from the scan itself.
        # The scan's results carry no abs_path; record() writes each one under the tape's folder anyway.
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            images = root / "images"
            images.mkdir()
            scan = root / "scan.json"
            scan.write_text(json.dumps({"scan_id": "s", "folder": str(images), "results": [{"rel_path": "gone.jpg", "keep_reason": ""}]}))
            # Past the keep set and on to the image, which is not there: no KeyError on the way.
            with self.assertRaises(FileNotFoundError):
                record_tape.record(_args(out=str(root / "tape"), images=str(images), scan=str(scan)))

    def test_a_bad_blur_score_fails_before_anything_is_fetched_or_written(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            images = root / "images"
            images.mkdir()
            scan = root / "scan.json"
            # The image is missing too: reaching the fetch would raise FileNotFoundError, not the blur error.
            scan.write_text(json.dumps({
                "scan_id": "s",
                "folder": str(images),
                "results": [{"rel_path": "gone.jpg", "abs_path": str(images / "gone.jpg"), "keep_reason": ""}],
            }))
            with mock.patch.dict(record_tape.os.environ, {"ARGUS_CULL_BLUR_EXPOSED_SCORE": "high"}):
                with self.assertRaises(SystemExit) as raised:
                    record_tape.record(_args(out=str(root / "tape"), images=str(images), scan=str(scan)))
            self.assertIn("ARGUS_CULL_BLUR_EXPOSED_SCORE", str(raised.exception))
            self.assertEqual(sorted(path.name for path in root.iterdir()), ["images", "scan.json"])

    def test_the_blur_score_is_read_as_the_page_reads_it(self) -> None:
        read = record_tape.blur_exposed_score
        self.assertEqual(read({}), 0.25)
        self.assertEqual(read({"ARGUS_CULL_BLUR_EXPOSED_SCORE": "  "}), 0.25)
        self.assertEqual(read({"ARGUS_CULL_BLUR_EXPOSED_SCORE": "0.4"}), 0.4)
        self.assertEqual(read({"ARGUS_CULL_BLUR_EXPOSED_SCORE": "2"}), 1.0)
        self.assertEqual(read({"ARGUS_CULL_BLUR_EXPOSED_SCORE": "-1"}), 0.0)
        for bad in ("nan", "inf", "0,4"):
            with self.assertRaises(SystemExit):
                read({"ARGUS_CULL_BLUR_EXPOSED_SCORE": bad})

    def test_an_interrupted_swap_keeps_the_only_good_tape(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            # A swap died after `tape` became `tape.old` and before `tape.tmp` became `tape`.
            old = root / "tape.old"
            old.mkdir()
            (old / "tape.json").write_text('{"previous": true}\n')
            out = root / "tape"
            images = root / "images"
            images.mkdir()
            scan = root / "scan.json"
            scan.write_text(json.dumps({
                "scan_id": "s",
                "folder": str(images),
                "results": [{"rel_path": "gone.jpg", "abs_path": str(images / "gone.jpg"), "keep_reason": ""}],
            }))
            with self.assertRaises(FileNotFoundError):
                record_tape.record(_args(out=str(out), images=str(images), scan=str(scan)))
            self.assertEqual(json.loads((out / "tape.json").read_text()), {"previous": True})
            self.assertEqual(sorted(path.name for path in root.iterdir()), ["images", "scan.json", "tape"])

    def test_a_rel_path_outside_the_images_folder_is_refused(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            images = root / "images"
            images.mkdir()
            (root / "secret.jpg").write_bytes(b"not for the tape")
            out = root / "tape"
            for rel in ("../secret.jpg", str(root / "secret.jpg")):
                scan = root / "scan.json"
                scan.write_text(json.dumps({
                    "scan_id": "s",
                    "folder": str(images),
                    "results": [{"rel_path": rel, "abs_path": str(images / rel), "keep_reason": ""}],
                }))
                with self.assertRaisesRegex(SystemExit, "leaves --images"):
                    record_tape.record(_args(out=str(out), images=str(images), scan=str(scan)))
                self.assertFalse(out.exists())


class InsideTest(unittest.TestCase):
    def test_a_relative_or_symlinked_images_folder_still_admits_its_own_files(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            images = root / "images"
            images.mkdir()
            (images / "a.jpg").write_bytes(b"a")
            (root / "link").symlink_to(images, target_is_directory=True)
            self.assertEqual(record_tape.inside(root / "link", "a.jpg"), images / "a.jpg")
            here = Path.cwd()
            os.chdir(root)
            try:
                self.assertEqual(record_tape.inside(Path("images"), "a.jpg"), images / "a.jpg")
                with self.assertRaisesRegex(SystemExit, "leaves --images"):
                    record_tape.inside(Path("images"), "../secret.jpg")
            finally:
                os.chdir(here)


class WriteVeilsTest(unittest.TestCase):
    def test_the_output_folder_is_made_when_it_does_not_exist_yet(self) -> None:
        with tempfile.TemporaryDirectory() as tmp, mock.patch.object(record_tape, "veil", return_value=b"veil"):
            out = Path(tmp) / "tape"
            record_tape.write_veils(out, "a", b"frame")
            made = sorted(path.name for path in (out / "veils").iterdir())
            self.assertEqual(made, sorted(f"a-{strength}.webp" for strength in record_tape.VEIL_CELLS))


def _png(image: "object", **params: object) -> bytes:
    out = io.BytesIO()
    image.save(out, "PNG", **params)
    return out.getvalue()


class ScrubberTest(unittest.TestCase):
    def test_a_root_that_prefixes_the_source_mount_is_swapped_once(self) -> None:
        folder, scrub = record_tape.scrubber("/data", "/data/x")
        self.assertEqual(folder, "/data/images/x")
        self.assertEqual(scrub({"abs_path": "/data/x/a.jpg", "other": "/data/y/b.jpg"}), {"abs_path": "/data/images/x/a.jpg", "other": "/data/images/y/b.jpg"})

    def test_a_path_already_under_the_mount_is_left_alone(self) -> None:
        _, scrub = record_tape.scrubber("/home/someone/pics", "/home/someone/pics/set")
        self.assertEqual(scrub("/home/someone/pics/set/a.jpg"), "/data/images/set/a.jpg")
        self.assertEqual(scrub("/data/images/set/a.jpg"), "/data/images/set/a.jpg")

    def test_only_whole_path_components_are_swapped(self) -> None:
        _, scrub = record_tape.scrubber("/data", "/data/x")
        self.assertEqual(scrub("/database/y"), "/database/y")
        self.assertEqual(scrub("http://host/data/y"), "http://host/data/y")
        self.assertEqual(scrub('see "/data/y"'), 'see "/data/images/y"')
        _, scrub = record_tape.scrubber(None, "/home/someone/pics")
        self.assertEqual(scrub("/home/someone/pics2/a.jpg"), "/home/someone/pics2/a.jpg")
        self.assertEqual(scrub("/home/someone/pics"), "/data/images/pics")
        # A file URL names the host path itself.
        _, scrub = record_tape.scrubber("/mnt/nas", "/mnt/nas/pics")
        self.assertEqual(scrub("file:///mnt/nas/pics/a.jpg"), "file:///data/images/pics/a.jpg")

    def test_a_relative_folder_or_root_is_not_swapped_as_a_word(self) -> None:
        folder, scrub = record_tape.scrubber(".", "pics")
        self.assertEqual(folder, "/data/images/pics")
        self.assertEqual(scrub({"pics": "my pics here", "dot": "end ."}), {"pics": "my pics here", "dot": "end ."})
        # An absolute root still swaps when the folder is relative.
        _, scrub = record_tape.scrubber("/home/someone", "pics")
        self.assertEqual(scrub("/home/someone/a.jpg pics"), "/data/images/a.jpg pics")

    def test_keys_are_scrubbed_too(self) -> None:
        _, scrub = record_tape.scrubber(None, "/home/someone/pics")
        self.assertEqual(scrub({"/home/someone/pics/a.jpg": {"/home/someone/pics/b.jpg": 1}, 2: "x"}), {"/data/images/pics/a.jpg": {"/data/images/pics/b.jpg": 1}, 2: "x"})


class PublicHealthTest(unittest.TestCase):
    def test_endpoints_are_dropped_at_any_depth_and_under_any_name(self) -> None:
        health = {
            "status": "ok",
            "faces": True,
            "version": "0.15.1",
            "ai_backend": "http://10.0.0.5:11434",
            "qdrant": {"endpoint": "qdrant:6333", "ok": True},
            "backends": {"lens": {"url": "http://lens:8102", "ready": True}, "retina": "retina.internal:8000"},
            "peers": ["https://a.example/x", "kept"],
            "uptime": "12:30",
        }
        out = record_tape.public_health(health)
        self.assertEqual(out["qdrant"], {"ok": True})
        self.assertEqual(out["backends"], {"lens": {"ready": True}})
        self.assertEqual(out["peers"], ["kept"])
        self.assertNotIn("ai_backend", out)
        self.assertEqual((out["faces"], out["version"], out["uptime"]), (True, "0.15.1", "12:30"))
        self.assertNotRegex(json.dumps(out), r"://|:\d{4}")


NEEDS_PILLOW = unittest.skipUnless(importlib.util.find_spec("PIL"), "needs Pillow")


@NEEDS_PILLOW
class EncodeTest(unittest.TestCase):
    def test_a_palette_image_keeps_its_transparency(self) -> None:
        from PIL import Image

        image = Image.new("P", (8, 8), 0)
        image.putpalette([0, 0, 0, 255, 0, 0] + [0] * 762)
        image.putpixel((0, 0), 1)
        with Image.open(io.BytesIO(record_tape.encode(_png(image, transparency=0), 480, 80))) as out:
            self.assertEqual(out.mode, "RGBA")
            self.assertEqual(out.getpixel((4, 4))[3], 0)

    def test_an_rgb_image_with_a_transparency_key_keeps_it(self) -> None:
        from PIL import Image

        image = Image.new("RGB", (8, 8), (0, 0, 0))
        with Image.open(io.BytesIO(record_tape.encode(_png(image, transparency=(0, 0, 0)), 480, 80))) as out:
            self.assertEqual(out.mode, "RGBA")
            self.assertEqual(out.getpixel((4, 4))[3], 0)

    def test_a_grayscale_image_with_a_transparency_key_keeps_it(self) -> None:
        from PIL import Image

        image = Image.new("L", (8, 8), 0)
        with Image.open(io.BytesIO(record_tape.encode(_png(image, transparency=0), 480, 80))) as out:
            self.assertEqual(out.mode, "RGBA")
            self.assertEqual(out.getpixel((4, 4))[3], 0)


@NEEDS_PILLOW
class VeilTest(unittest.TestCase):
    def test_a_frame_under_the_cell_count_is_never_enlarged(self) -> None:
        from PIL import Image

        for size in ((10, 6), (28, 28)):
            with Image.open(io.BytesIO(record_tape.veil(_png(Image.new("RGB", size, (90, 40, 20))), 28))) as out:
                self.assertEqual(out.size, size)

    def test_a_large_frame_is_cut_to_the_cell_count(self) -> None:
        from PIL import Image

        with Image.open(io.BytesIO(record_tape.veil(_png(Image.new("RGB", (800, 400))), 28))) as out:
            self.assertEqual(out.size, (28, 14))

    def _tape(self, root: Path, files: dict[str, str]) -> Path:
        from PIL import Image

        out = root / "tape"
        (out / "images").mkdir(parents=True)
        (out / "veils").mkdir()
        (out / "veils" / "old-heavy.webp").write_bytes(b"old veil")
        for ident in files.values():
            (out / "images" / f"{ident}.webp").write_bytes(_png(Image.new("RGB", (64, 64), (90, 40, 20))))
        (out / "tape.json").write_text(json.dumps({"files": files}))
        return out

    def test_rederiving_veils_with_a_missing_image_leaves_the_tape_as_it_was(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            out = self._tape(Path(tmp), {"a.jpg": "a"})
            tape = json.loads((out / "tape.json").read_text())
            tape["files"]["gone.jpg"] = "gone"
            (out / "tape.json").write_text(json.dumps(tape))
            before = (out / "tape.json").read_text()
            with self.assertRaises(FileNotFoundError):
                record_tape.rederive_veils(argparse.Namespace(out=str(out)))
            self.assertEqual((out / "veils" / "old-heavy.webp").read_bytes(), b"old veil")
            self.assertEqual((out / "tape.json").read_text(), before)
            self.assertFalse((out / "veils.tmp").exists())

    def test_rederiving_veils_swaps_in_a_veil_for_every_image(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            out = self._tape(Path(tmp), {"a.jpg": "a", "b.jpg": "b"})
            record_tape.rederive_veils(argparse.Namespace(out=str(out)))
            made = sorted(path.name for path in (out / "veils").iterdir())
            self.assertEqual(made, sorted(f"{ident}-{strength}.webp" for ident in "ab" for strength in record_tape.VEIL_CELLS))
            self.assertEqual(json.loads((out / "tape.json").read_text())["veils"], record_tape.VEIL_CELLS)
            self.assertEqual(sorted(path.name for path in out.iterdir()), ["images", "tape.json", "veils"])


class VeilsSwapTest(unittest.TestCase):
    """Needs no Pillow: the run stops at the missing image, before a veil is drawn."""

    def test_a_veils_swap_that_died_between_its_renames_gets_its_old_veils_back(self) -> None:
        # What a kill between the two renames leaves: no veils/, the old ones in veils.old, the new in veils.tmp.
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "tape"
            for folder in ("images", "veils.old", "veils.tmp"):
                (out / folder).mkdir(parents=True)
            (out / "veils.old" / "a-medium.webp").write_bytes(b"old veil")
            (out / "veils.tmp" / "a-medium.webp").write_bytes(b"half-swapped veil")
            # The tape names an image that is gone, so this run fails too: the old veils must outlive it.
            (out / "tape.json").write_text(json.dumps({"files": {"gone.jpg": "gone"}}))
            with self.assertRaises(FileNotFoundError):
                record_tape.rederive_veils(argparse.Namespace(out=str(out)))
            self.assertEqual((out / "veils" / "a-medium.webp").read_bytes(), b"old veil")
            self.assertEqual(sorted(path.name for path in out.iterdir()), ["images", "tape.json", "veils"])


class CuratorUrlTest(unittest.TestCase):
    def test_only_an_http_curator_url_is_opened(self) -> None:
        for base in ("file:///etc", "ftp://host/", "localhost:8101"):
            with self.assertRaises(SystemExit):
                record_tape.Curator(base)
        self.assertEqual(record_tape.Curator("http://localhost:8101/").base, "http://localhost:8101")
        self.assertEqual(record_tape.Curator("https://curator.example").base, "https://curator.example")

    def test_open_rejects_a_non_http_scheme_itself(self) -> None:
        # The constructor already refuses these. _open checks again, so a base swapped afterwards
        # never reaches the opener (which would otherwise read a file: URL).
        curator = record_tape.Curator("http://localhost:8101")
        called: list[object] = []

        def boom(*args: object, **kwargs: object) -> None:
            called.append(args)
            raise AssertionError("opener must not run for a non-http scheme")

        original = record_tape.HTTP_ONLY.open
        record_tape.HTTP_ONLY.open = boom
        try:
            for base in ("file:///etc", "ftp://host", "data:text/plain,hi"):
                curator.base = base
                with self.assertRaises(SystemExit):
                    curator._open("/x")
        finally:
            record_tape.HTTP_ONLY.open = original
        self.assertEqual(called, [])

    def test_the_opener_honours_an_http_proxy_and_no_other_scheme(self) -> None:
        env = {"http_proxy": "http://proxy.example:3128", "https_proxy": "http://proxy.example:3129", "ftp_proxy": "http://proxy.example:3130"}
        with mock.patch.dict(os.environ, env):
            opener = record_tape._http_only_opener()
        proxy = next(handler for handler in opener.handlers if isinstance(handler, urllib.request.ProxyHandler))
        self.assertEqual(proxy.proxies, {"http": "http://proxy.example:3128", "https": "http://proxy.example:3129"})
        with self.assertRaisesRegex(urllib.error.URLError, "unknown url type"):
            opener.open("ftp://files.example/x")

    def test_open_uses_the_http_only_opener(self) -> None:
        names = {type(handler).__name__ for handler in record_tape.HTTP_ONLY.handlers}
        self.assertTrue({"UnknownHandler", "HTTPHandler", "HTTPSHandler"} <= names)
        self.assertFalse(names & {"FileHandler", "FTPHandler"})
        curator = record_tape.Curator("https://curator.example")
        seen: dict[str, object] = {}

        class _Body:
            def read(self) -> bytes:
                return b'{"ok":true}'

            def __enter__(self) -> "_Body":
                return self

            def __exit__(self, *exc: object) -> bool:
                return False

        def fake(request: urllib.request.Request, timeout: float) -> _Body:
            seen["url"] = request.full_url
            seen["timeout"] = timeout
            return _Body()

        original = record_tape.HTTP_ONLY.open
        record_tape.HTTP_ONLY.open = fake
        try:
            self.assertEqual(curator._open("/health"), b'{"ok":true}')
        finally:
            record_tape.HTTP_ONLY.open = original
        self.assertEqual(seen, {"url": "https://curator.example/health", "timeout": 120})


class WithoutEndpointsTest(unittest.TestCase):
    def test_an_endpoint_segment_is_dropped_and_a_word_that_only_contains_one_is_not(self) -> None:
        health = {
            "ok": True,
            "nudenet_url": "http://nudenet:8000",
            "security": "on",
            "address_space": "local",
            "ghost": 1,
            "curiosity": "kept",
            "detectors": {"host": "nudenet"},
        }
        out = record_tape.without_endpoints(health)
        self.assertNotIn("nudenet_url", out)
        self.assertNotIn("host", out["detectors"])
        self.assertEqual(out["security"], "on")
        self.assertEqual(out["address_space"], "local")
        self.assertEqual(out["ghost"], 1)
        self.assertEqual(out["curiosity"], "kept")

    def test_a_plural_or_camel_case_endpoint_key_is_dropped_whatever_its_value(self) -> None:
        # Bare names: no scheme and no port, so only the key says these are endpoints.
        named = ("urls", "hosts", "endpoints", "uris", "addrs", "hostname", "hostnames", "retina_urls", "peer-hosts", "HOSTS",
                 "baseUrl", "peerHosts", "peerURLs", "nudenetURL", "apiEndpoints")
        kept = ("ghosts", "curls", "security", "address_space", "hostile", "curiosity", "burial", "Hostile", "ok")
        health = {key: ["retina.internal", "erax"] for key in named} | {key: "kept" for key in kept}
        out = record_tape.without_endpoints({"detectors": health, **health})
        self.assertEqual(sorted(out["detectors"]), sorted(kept))
        self.assertEqual(sorted(key for key in out if key != "detectors"), sorted(kept))

    def test_health_in_the_tape_names_no_host_under_a_plural_key(self) -> None:
        out = record_tape.public_health({"status": "ok", "retina": {"hosts": ["retina-a", "retina-b"], "ready": True}, "urls": {"nudenet": "nudenet"}})
        self.assertEqual(out["retina"], {"ready": True})
        self.assertNotIn("urls", out)
        self.assertNotIn("retina-a", json.dumps(out))


if __name__ == "__main__":
    unittest.main()
