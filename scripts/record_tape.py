"""Record a curator scan as the static demo's data tape (web/public/data-tape by default).

    # From a running curator: the newest finished scan, or --scan-id
    python scripts/record_tape.py live --curator http://localhost:8101 [--scan-id ID] [--images DIR] [--labels FILE]

    # Offline: a saved scan (GET /scan/{id} as JSON) and the folder it scanned
    python scripts/record_tape.py saved --scan scan.json --images DIR [--health …] [--detectors …] [--policies …] [--select …]

The tape is what `make pages` (CULL_STATIC=1) serves instead of the curator and
the page's API routes:

    tape.json          provenance (kind, curator version, generated_at), the scan
                       config, run stats, /health, /detectors, /guard/policies, the
                       blur policy, the scan list, the recorded keep set, and the
                       rel_path -> file id map
    scan.json          the scan summary (GET /scan/{id}) with every detector field and
                       verdict, minus the detail-only fields below
    detail/<id>.json   per image: score_breakdown and the NudeNet / EraX boxes, read
                       when the detail view opens
    cohorts.json       the cohort rules (the repo's cohorts.json unless --cohorts)
    captions.json      caption sidecars by abs_path, from --images or --captions
    labels.json        the labels file for the scanned folder (--labels), or empty
    run_stats.json     the page's Run stats download, when --run-stats names one
    PROVENANCE.md      where the images came from (--provenance-doc), linked from the
                       sidebar's About this tape beside the --about summary
    thumbs/<id>.webp   480 px thumbnails;  images/<id>.webp  1600 px views
    veils/<id>-<s>.webp the veil: the frame averaged down to a few dozen pixels on
                       its long side (one strength, medium), which the page scales up as
                       a mosaic, so a veiled frame never loads its thumbnail or view

    # Re-derive the veils of an existing tape from its images/, with no rescan
    python scripts/record_tape.py veils [--out DIR]

Paths are rewritten under /data/images (the container's source mount), so no
host path, user name or host name lands in the tape; the script fails if one
still looks like it did. Needs Pillow. Set CULL_TAPE_DIR or --out to write
elsewhere (the page reads NEXT_PUBLIC_CULL_TAPE_URL, /data-tape by default).
"""

from __future__ import annotations

import argparse
import hashlib
import html
import http.client
import io
import ipaddress
import json
import math
import os
import re
import shutil
import sys
import urllib.error
import urllib.parse
import urllib.request
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Mapping

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_OUT = ROOT / "web" / "public" / "data-tape"
SOURCE = "/data/images"
EXPORT = "/data/out"
FORMAT = "argus-cull-tape"
VERSION = 1
THUMB_PX = 480
IMAGE_PX = 1600
# Veil mosaics: cells across the long side. One strength for every veiled frame, held or flagged, so one
# veil file per frame. web/src/lib/veil.ts holds the same number for the live page, and
# web/src/lib/veil.test.ts holds the two to each other.
VEIL_CELLS = {"medium": 28}
# The curator's select body for the page's default filters: selectBody(DEFAULT_FILTER, …) in web/src/lib/select.ts.
# web/src/lib/tape.test.ts holds the two to each other.
DEFAULT_SELECT: dict[str, Any] = {
    "min_score": 0.6,
    "keep_similar": False,
    "face_clusters": None,
    "face_poses": None,
    "face_genders": None,
    "face_ages": None,
    "min_age_years": None,
    "max_age_years": None,
    "min_attribute_conf": 0,
    "scenes": None,
    "scene_environments": None,
    "min_scene_conf": 0.1,
    "garments": None,
    "exclude_garments": None,
    "min_garment_conf": 0.5,
    "garments_uncropped": False,
    "nsfw_threshold": None,
    "nsfw_label_thresholds": None,
    "content_ratings": None,
    "guard_unsafe": False,
    "guard_rules": None,
}
CONFIG_KEYS = ("faces_config", "scenes_config", "garments_config", "nsfw_config", "erax_config", "guard_config", "prefilter_config", "crop_config", "target_profile")
# Looks like something that identifies a machine or a person: a home directory, a private address, a .local/.lan host.
LEAKS = re.compile(r"/home/|/Users/|\\Users\\|\b(?:10\.\d+|127\.\d+|192\.168|172\.(?:1[6-9]|2\d|3[01]))\.\d+\.\d+\b|\b[\w-]+\.(?:local|lan|internal)\b")


def file_id(rel_path: str) -> str:
    return hashlib.sha256(rel_path.encode()).hexdigest()[:16]


# ---------------------------------------------------------------- sources


def _http_only_opener() -> urllib.request.OpenerDirector:
    """An opener with handlers for http(s) alone: urlopen's default one also opens file://, ftp:// and data:.

    UnknownHandler makes any other scheme raise "unknown url type"; without it the opener returns None.
    A redirect is fetched by this same opener, so it cannot switch scheme either.
    """
    opener = urllib.request.OpenerDirector()
    # http_proxy / https_proxy as urlopen honoured them. Only those two: a ProxyHandler for ftp_proxy would
    # add ftp_open and let that scheme back in.
    proxies = {scheme: url for scheme, url in urllib.request.getproxies().items() if scheme in ("http", "https")}
    opener.add_handler(urllib.request.ProxyHandler(proxies))
    for handler in (
        urllib.request.UnknownHandler,
        urllib.request.HTTPHandler,
        urllib.request.HTTPSHandler,
        urllib.request.HTTPDefaultErrorHandler,
        urllib.request.HTTPRedirectHandler,
        urllib.request.HTTPErrorProcessor,
    ):
        opener.add_handler(handler())
    return opener


HTTP_ONLY = _http_only_opener()


# The curator's service token (argus-cortex ADR-0012): curator wants it on every write, and `/scan/{id}/select` is a
# POST. A newer one wants it on `/image` too (its ADR 0017). Stdlib only, so this mirrors cortex's peers.peer_auth_headers("curator", url) instead of importing it.
TOKEN_VAR = "ARGUS_CURATOR_API_TOKEN"
PLAIN_HTTP_KEY_HOSTS_VAR = "ARGUS_PLAIN_HTTP_KEY_HOSTS"


def _plain_http_host(url: str, allow: str) -> str | None:
    """``host:port`` when *url* is plain http to a host neither loopback nor in *allow*: no token goes there."""
    parts = urllib.parse.urlsplit(url)
    if parts.scheme.lower() != "http":
        return None
    host = (parts.hostname or "").lower().rstrip(".")
    try:
        port = parts.port or 80
    except ValueError:
        return host or "?"
    if host == "localhost":
        return None
    try:
        if ipaddress.ip_address(host).is_loopback:
            return None
    except ValueError:
        pass
    for entry in allow.split(","):
        entry = entry.strip().lower().rstrip(".")
        if "://" in entry:
            listed = urllib.parse.urlsplit(entry)
            if listed.scheme == "http" and listed.hostname == host and (listed.port or 80) == port:
                return None
            continue
        name, _, listed_port = entry.rpartition(":") if entry.count(":") == 1 else (entry, "", "")
        if entry and name == host and (not listed_port or listed_port == str(port)):
            return None
    return f"{host}:{port}"


_withheld: set[str] = set()


def auth_headers(url: str, env: Mapping[str, str]) -> dict[str, str]:
    """``{"Authorization": "Bearer …"}`` for *url* from ``ARGUS_CURATOR_API_TOKEN``, or ``{}``.

    Kept back, with a warning, over plain http to a host that is neither loopback nor in ``ARGUS_PLAIN_HTTP_KEY_HOSTS``.
    """
    token = (env.get(TOKEN_VAR) or "").strip()
    if not token:
        return {}
    if host := _plain_http_host(url, env.get(PLAIN_HTTP_KEY_HOSTS_VAR) or ""):
        if host not in _withheld:  # once, not once an image
            _withheld.add(host)
            print(f"record_tape: not sending {TOKEN_VAR} to {host} over plain http; use https, or add the host to {PLAIN_HTTP_KEY_HOSTS_VAR}", file=sys.stderr)
        return {}
    return {"Authorization": f"Bearer {token}"}


class Curator:
    def __init__(self, base: str) -> None:
        # urllib also opens file:// and ftp://; the curator is only ever reached over HTTP.
        if urllib.parse.urlsplit(base).scheme not in ("http", "https"):
            raise SystemExit(f"--curator {base!r} is not an http(s) URL")
        self.base = base.rstrip("/")

    def _open(self, path: str, body: Any = None, token: bool = False) -> bytes:
        # Checked on the request itself, not only when the curator is constructed, so a changed base
        # never reaches an opener that can read file:, ftp: or data:.
        url = f"{self.base}{path}"
        if urllib.parse.urlsplit(url).scheme not in ("http", "https"):
            raise SystemExit(f"refusing a non-http(s) URL: {url!r}")
        data = None if body is None else json.dumps(body).encode()
        request = urllib.request.Request(url, data=data, headers={"Content-Type": "application/json"} if data else {})
        if data or token:
            # Unredirected: urllib copies ordinary headers onto a redirect, to whatever host it names.
            for name, value in auth_headers(url, os.environ).items():
                request.add_unredirected_header(name, value)
        try:
            with HTTP_ONLY.open(request, timeout=120) as response:
                return response.read()
        except urllib.error.HTTPError:
            raise  # an answer from the curator: json() and image() say which one
        except (OSError, http.client.HTTPException) as err:
            # No answer: the curator is down or unreachable (URLError), slow (TimeoutError), or hung up mid-reply.
            raise SystemExit(f"{path}: could not reach the curator at {self.base}: {getattr(err, 'reason', None) or err!r}") from err

    def json(self, path: str, body: Any = None, missing_ok: bool = False) -> Any:
        try:
            raw = self._open(path, body)
        except urllib.error.HTTPError as err:
            if missing_ok and err.code == 404:
                return None
            raise SystemExit(f"{path}: HTTP {err.code} {err.reason}") from err
        try:
            return json.loads(raw)
        except ValueError as err:  # not JSON, or not text at all: something else answers on that port
            raise SystemExit(f"{path}: the reply from {self.base} is not JSON; is that the curator?") from err

    def image(self, scan_id: str, rel_path: str) -> bytes:
        try:
            return self._open("/image?" + urllib.parse.urlencode({"path": rel_path, "scan_id": scan_id}), token=True)
        except urllib.error.HTTPError as err:
            raise SystemExit(f"/image {rel_path!r}: HTTP {err.code} {err.reason}") from err


def read_json(path: str | None) -> Any:
    return None if path is None else json.loads(Path(path).read_text())


def strip_ns(text: str) -> str:
    return html.unescape(re.sub(r"<[^>]+>", "", text)).strip()


def parse_xmp(xml: str) -> tuple[list[str], str]:
    """Keywords and description, the way web/src/lib/captionStore.ts reads them."""
    keywords: list[str] = []
    subject = re.search(r"<dc:subject>([\s\S]*?)</dc:subject>", xml, re.I)
    if subject:
        keywords = [word for word in (strip_ns(item) for item in re.findall(r"<rdf:li[^>]*>([\s\S]*?)</rdf:li>", subject.group(1), re.I)) if word]
    description = ""
    desc = re.search(r"<dc:description>([\s\S]*?)</dc:description>", xml, re.I)
    if desc:
        first = re.search(r"<rdf:li[^>]*>([\s\S]*?)</rdf:li>", desc.group(1), re.I)
        description = strip_ns(first.group(1) if first else desc.group(1))
    return keywords, description


def read_head(path: Path, limit: int = 65536) -> str:
    """The first *limit* characters of a sidecar, without reading the rest: a huge .txt or .xmp costs no more."""
    with path.open(errors="replace") as file:
        return file.read(limit)


def read_caption(images: Path, rel_path: str) -> dict | None:
    # The image's own suffix swapped, as web/src/lib/captionStore.ts does: portrait.v2.jpg -> portrait.v2.txt.
    # Both the image and its sidecars must stay in the folder: a rel_path, or a sidecar that is a link out of it,
    # would publish another file's text in captions.json.
    image = inside(images, rel_path)
    try:
        sidecars = [Path(rel_path).with_suffix(suffix) for suffix in (".txt", ".xmp")]
    except ValueError as err:  # "" or ".": inside() takes it as the folder itself, and it has no name to swap a suffix on
        raise SystemExit(f"rel_path {rel_path!r} names no file; refusing to read it into the tape") from err
    # A rel_path that itself ends in .txt or .xmp swaps to its own name: the file is not its own sidecar, and its
    # bytes are not a caption.
    txt, xmp = (path if path != image and path.is_file() else None for path in (inside(images, str(sidecar)) for sidecar in sidecars))
    text = read_head(txt).strip() if txt else ""
    keywords, description = parse_xmp(read_head(xmp)) if xmp else ([], "")
    if not txt and not xmp:
        return None
    return {"text": "\n".join(part for part in (text, description) if part), "keywords": keywords}


# ---------------------------------------------------------------- shaping


def scrubber(root: str | None, folder: str) -> tuple[str, Callable[[Any], Any]]:
    """The folder under /data/images, and a function that rewrites host paths in any JSON value."""
    root = (root or "").rstrip("/")
    folder = folder.rstrip("/")
    if root and (folder == root or folder.startswith(root + "/")):
        rel = folder[len(root) :].strip("/")
    else:
        rel = Path(folder).name
    new_folder = f"{SOURCE}/{rel}" if rel else SOURCE
    # Absolute paths only: a relative folder or root ("pics", ".") names no host path, and swapping it would
    # rewrite that bare word wherever it appears, in captions and keys too.
    swaps = {old: new for old, new in ((folder, new_folder), *(((root, SOURCE),) if root else ())) if old.startswith("/") and old != new}
    # One pass, longest first, so text a swap wrote is never matched again: with root /data,
    # /data/x -> /data/images/x must not then have its /data swapped a second time.
    # Whole path components only: with root /data, /database and http://host/data are not it, and
    # with folder /x/pics the sibling /x/pics2 is not either. A file:// URL's path is the path itself,
    # so file:///x/pics/a.jpg is swapped: its third slash is the path's own.
    alternatives = "|".join(re.escape(old) for old in sorted(swaps, key=len, reverse=True))
    pattern = re.compile(rf"(?:(?<=file://)|(?<![\w.~/-]))(?:{alternatives})(?![\w.~-])") if swaps else None

    def scrub(value: Any) -> Any:
        if isinstance(value, str):
            return pattern.sub(lambda match: swaps[match.group(0)], value) if pattern else value
        if isinstance(value, list):
            return [scrub(item) for item in value]
        if isinstance(value, dict):
            return {scrub(key) if isinstance(key, str) else key: scrub(item) for key, item in value.items()}
        return value

    return new_folder, scrub


# A key that names an endpoint, or a value that is one (a URL, or host:port).
# A whole word of the key, one or many, so "security" (contains "uri") and "address_space" (contains "addr")
# stay. Words are the runs of letters, and the words of a camelCase one: retina_urls, peer-hosts, baseUrl, peerURLs.
ENDPOINT_WORDS = frozenset(
    word + plural for word in ("url", "uri", "host", "hostname", "addr", "endpoint") for plural in ("", "s")
)
KEY_WORDS = re.compile(r"[A-Za-z]+")
CAMEL_WORDS = re.compile(r"[A-Z]+s?(?![a-z])|[A-Z]?[a-z]+")


def names_endpoint(key: str) -> bool:
    """Whether a word of *key* is an endpoint's name."""
    runs = KEY_WORDS.findall(key)
    words = {run.lower() for run in runs} | {word.lower() for run in runs for word in CAMEL_WORDS.findall(run)}
    return not ENDPOINT_WORDS.isdisjoint(words)


ENDPOINT_VALUE = re.compile(
    r"""[a-z][a-z0-9+.-]*://                                 # a URL, anywhere in the string
      | ^\s*(?:\[[0-9a-f:]+\]                                # or the whole value is host:port: [ipv6]
            | \d{1,3}(?:\.\d{1,3}){3}                         #   an IPv4 address
            | [a-z0-9-]*[a-z][a-z0-9-]*(?:\.[a-z0-9-]+)*         #   a name (one letter at least, so 12:30 is not one)
        ):\d{1,5}(?:/\S*)?\s*$""",
    re.I | re.X,
)


def without_endpoints(value: Any) -> Any:
    """*value* with every endpoint dropped, at any depth: keys that name one, and strings that are one."""
    if isinstance(value, dict):
        return {key: without_endpoints(item) for key, item in value.items() if not names_endpoint(str(key)) and not (isinstance(item, str) and ENDPOINT_VALUE.search(item))}
    if isinstance(value, list):
        return [without_endpoints(item) for item in value if not (isinstance(item, str) and ENDPOINT_VALUE.search(item))]
    return value


def public_health(health: dict | None) -> dict:
    """/health as the demo shows it: no URLs or hosts at any depth, paths under the container mounts."""
    out = without_endpoints(health or {})
    out["status"] = out.get("status", "ok")
    out["source_root"] = SOURCE
    out["export_root"] = EXPORT if out.get("export_root") else None
    return out


def split_detail(result: dict) -> tuple[dict, dict]:
    """The grid's copy of a result, and the fields only the detail view reads."""
    slim = json.loads(json.dumps(result))
    detail: dict[str, Any] = {}
    if "score_breakdown" in slim:
        detail["score_breakdown"] = slim.pop("score_breakdown")
    for key in ("nsfw", "erax"):
        block = slim.get(key)
        if isinstance(block, dict) and block.get("detections"):
            detail.setdefault(key, {})["detections"] = block["detections"]
            block["detections"] = []
    return slim, detail


def run_stats(summary: dict, select: dict | None) -> dict:
    results = summary.get("results", [])
    reasons = Counter(image.get("reject_reason") or "unknown" for image in results if not image.get("passed", True))
    flagged: Counter[str] = Counter()
    for image in results:
        guard = image.get("guard")
        official = (guard or {}).get("policy") or (summary.get("guard_config") or {}).get("policy") or "official"
        if guard and guard.get("safe") is False:
            flagged[official] += 1
        for name, verdict in (image.get("guard_variants") or {}).items():
            # Curator repeats the official verdict among the variants; count it once.
            if name == official:
                continue
            if verdict and verdict.get("safe") is False:
                flagged[name] += 1
    return {
        "total": summary.get("total", len(results)),
        "passed": summary.get("passed"),
        "rejected": summary.get("rejected"),
        "duplicates": summary.get("duplicates"),
        "reject_reasons": dict(sorted(reasons.items())),
        "kept": select.get("kept") if select else None,
        "faces": sum(1 for image in results if image.get("face_count")),
        "nudenet_checked": sum(1 for image in results if image.get("nsfw") is not None),
        "flagged_by_policy": dict(sorted(flagged.items())),
    }


def select_from_scan(summary: dict) -> dict:
    """Without a curator to ask: the keep reasons the scan recorded, which are its default filters.

    Each row carries ``kept``, as curator's SelectRow does, so the page reads the same field from a
    recording as from a live select. A scan result's empty keep_reason means kept and a non-empty one
    is why the frame was left out. A result with no keep_reason at all is left out ("unknown"), not
    counted as kept: without curator's selection to say so, the tape does not keep it.

    ``abs_path`` is carried over when the scan has it and left empty when it does not: record() writes
    every row's own, under the tape's folder, after this.
    """
    rows = []
    for image in summary["results"]:
        reason = image.get("keep_reason", "unknown")
        rows.append({"rel_path": image["rel_path"], "abs_path": image.get("abs_path", ""), "kept": reason == "", "keep_reason": reason})
    return {"scan_id": summary["scan_id"], "total": len(rows), "kept": sum(1 for row in rows if row["kept"]), "rows": rows}


def encode(data: bytes, longest: int, quality: int) -> bytes:
    from PIL import Image, ImageOps

    with Image.open(io.BytesIO(data)) as image:
        image = ImageOps.exif_transpose(image)
        if image.mode != "RGBA":
            # A palette or keyed image (GIF, 8-bit PNG, RGB or L with tRNS) carries its transparency in info, not a band.
            has_alpha = "A" in image.getbands() or "transparency" in image.info
            image = image.convert("RGBA" if has_alpha else "RGB")
        image.thumbnail((longest, longest))
        out = io.BytesIO()
        # No EXIF or XMP is carried over: a photo's metadata can name its camera, place and owner.
        image.save(out, "WEBP", quality=quality, method=6)
        return out.getvalue()


def veil(data: bytes, cells: int) -> bytes:
    """The frame averaged into *cells* across its long side: a mosaic with no detail left to recover."""
    from PIL import Image, ImageOps

    with Image.open(io.BytesIO(data)) as image:
        image = ImageOps.exif_transpose(image).convert("RGB")
        w, h = image.size
        # Only ever reduce: a frame already at or under *cells* is kept as it is, never enlarged.
        scale = min(1.0, cells / max(w, h))
        size = (max(1, round(w * scale)), max(1, round(h * scale)))
        # BOX averages every source pixel into its cell, so no single pixel (an edge, an eye) survives.
        small = image.resize(size, Image.Resampling.BOX)
        out = io.BytesIO()
        small.save(out, "WEBP", lossless=True, method=6)
        return out.getvalue()


def write_veils(out: Path, ident: str, data: bytes, folder: str = "veils") -> None:
    (out / folder).mkdir(parents=True, exist_ok=True)
    for strength, cells in VEIL_CELLS.items():
        (out / folder / f"{ident}-{strength}.webp").write_bytes(veil(data, cells))


def rederive_veils(args: argparse.Namespace) -> None:
    """Veils for a tape recorded before they existed, from its own images/: no curator and no rescan."""
    out = Path(args.out or os.environ.get("CULL_TAPE_DIR") or DEFAULT_OUT).resolve()
    tape_path = out / "tape.json"
    tape = json.loads(tape_path.read_text())
    # Built beside the old veils and swapped in only once every image has its veils, so a missing
    # or broken image leaves the tape as it was.
    fresh, old = out / "veils.tmp", out / "veils.old"
    if old.exists() and not (out / "veils").exists():
        # A swap died between its two renames: `veils.old` holds the only veils. Put them back before anything else.
        os.replace(old, out / "veils")
    for stale in (fresh, old):
        if stale.exists():
            shutil.rmtree(stale)
    try:
        for rel, ident in tape["files"].items():
            write_veils(out, ident, (out / "images" / f"{ident}.webp").read_bytes(), folder=fresh.name)
            print(f"  {rel}", file=sys.stderr)
    except BaseException:
        shutil.rmtree(fresh, ignore_errors=True)
        raise
    fresh.mkdir(exist_ok=True)  # a tape with no files still gets an empty veils folder
    tape["veils"] = VEIL_CELLS
    tape_tmp = tape_path.with_name(tape_path.name + ".tmp")
    tape_tmp.write_text(json.dumps(tape, indent=1) + "\n")
    if (out / "veils").exists():
        os.replace(out / "veils", old)
    os.replace(fresh, out / "veils")
    os.replace(tape_tmp, tape_path)
    shutil.rmtree(old, ignore_errors=True)
    print(f"veils: {len(tape['files'])} images, one veil each {VEIL_CELLS} -> {out / 'veils'}")


def blur_exposed_score(env: Mapping[str, str]) -> float:
    """ARGUS_CULL_BLUR_EXPOSED_SCORE as the page reads it (blurFromEnv): blank is 0.25, a number is clamped to 0-1.

    Where the page falls back to 0.25 for a value it cannot read, this refuses it: a tape is published, so a
    typo must not quietly record another blur line. Read before anything is fetched or written.
    """
    raw = env.get("ARGUS_CULL_BLUR_EXPOSED_SCORE", "").strip()
    if not raw:
        return 0.25
    try:
        value = float(raw)
    except ValueError:
        value = math.nan
    if not math.isfinite(value):
        raise SystemExit(f"ARGUS_CULL_BLUR_EXPOSED_SCORE={raw!r} is not a number; set a score from 0 to 1 or leave it blank for 0.25")
    return min(1.0, max(0.0, value))


def inside(images_dir: Path, rel: str) -> Path:
    """images_dir / rel, refused unless it stays in images_dir: a saved scan's rel_path must not pull other files into the tape."""
    base = images_dir.resolve()
    path = (base / rel).resolve()
    if Path(rel).is_absolute() or not path.is_relative_to(base):
        raise SystemExit(f"rel_path {rel!r} leaves --images; refusing to read it into the tape")
    return path


def check_leaks(out: Path) -> None:
    for path in sorted([*out.rglob("*.json"), *out.rglob("*.md")]):
        found = LEAKS.search(path.read_text())
        if found:
            raise SystemExit(f"{path.relative_to(out)} still names {found.group(0)!r}; scrub it before publishing the tape")


# ---------------------------------------------------------------- main


def record(args: argparse.Namespace) -> None:
    blur_exposed_score(os.environ)  # a bad value fails here, before the curator is called or a file written
    out = Path(args.out or os.environ.get("CULL_TAPE_DIR") or DEFAULT_OUT).resolve()
    images_dir = Path(args.images).resolve() if args.images else None
    if args.mode == "live":
        curator = Curator(args.curator)
        health = curator.json("/health")
        detectors = curator.json("/detectors")
        policies = curator.json("/guard/policies", missing_ok=True)
        scan_id = args.scan_id
        if not scan_id:
            listed = curator.json("/scans", missing_ok=True) or {}
            rows = [row for row in listed.get("scans", []) if row.get("scan_id") != (listed.get("active") or {}).get("scan_id")]
            if not rows:
                raise SystemExit("the curator holds no finished scan; scan a folder first or pass --scan-id")
            scan_id = max(rows, key=lambda row: row.get("updated_at", ""))["scan_id"]
        summary = curator.json(f"/scan/{urllib.parse.quote(scan_id)}")
        select = curator.json(f"/scan/{urllib.parse.quote(scan_id)}/select", DEFAULT_SELECT)
        fetch: Callable[[str], bytes] = lambda rel: curator.image(scan_id, rel)  # noqa: E731
        source = "curator"
        root = health.get("source_root")
        curator_version = health.get("version")
    else:
        if images_dir is None:
            raise SystemExit("saved: --images names the folder the scan read")
        summary = read_json(args.scan)
        health = read_json(args.health) or {}
        detectors = read_json(args.detectors) or {}
        policies = read_json(args.policies)
        select = read_json(args.select) or select_from_scan(summary)
        fetch = lambda rel: inside(images_dir, rel).read_bytes()  # noqa: E731
        source = "saved-scan"
        root = args.source_root or health.get("source_root")
        curator_version = args.curator_version or health.get("version")

    folder, scrub = scrubber(root, summary["folder"])
    summary = scrub(summary)
    summary["folder"] = folder
    for image in summary["results"]:
        image["abs_path"] = f"{folder}/{image['rel_path']}"
    select = scrub(select)
    for row in select["rows"]:
        row["abs_path"] = f"{folder}/{row['rel_path']}"
    policies = scrub(policies)

    captions: dict[str, Any] = {}
    given = read_json(args.captions) or {}
    for image in summary["results"]:
        rel = image["rel_path"]
        caption = given.get(rel) if rel in given else (read_caption(images_dir, rel) if images_dir else None)
        captions[image["abs_path"]] = caption

    labels_in = read_json(args.labels) or {}
    labels = {"folder": folder, "labels": labels_in.get("labels", {})}
    cohorts = json.loads(Path(args.cohorts or ROOT / "cohorts.json").read_text())
    about = read_json(args.about)
    if about is not None and not (isinstance(about, list) and all(isinstance(row, dict) and {"label", "text"} <= row.keys() for row in about)):
        raise SystemExit("--about must be a JSON list of {label, text}")
    now = datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")

    # Build beside the old tape and swap it in only once it is whole: a fetch that fails partway
    # (the curator down, an image gone) leaves the previous tape as it was.
    final = out
    old = final.with_name(final.name + ".old")
    if old.exists() and not final.exists():
        # A swap died between its two renames: `.old` is the only good tape. Put it back before anything else.
        os.replace(old, final)
    out = final.with_name(final.name + ".tmp")
    if out.exists():
        shutil.rmtree(out)
    try:
        write_tape(out, args, summary, select, fetch, captions, labels, cohorts, about, health, detectors, policies, source, curator_version, folder, scrub, now)
    except BaseException:
        shutil.rmtree(out, ignore_errors=True)
        raise
    if old.exists():
        shutil.rmtree(old)
    if final.exists():
        os.replace(final, old)
    os.replace(out, final)
    shutil.rmtree(old, ignore_errors=True)
    tape = json.loads((final / "tape.json").read_text())
    print(f"tape: {len(tape['files'])} images, {tape['provenance']['kind']}, curator {curator_version or 'unknown'} -> {final}")


def write_tape(
    out: Path,
    args: argparse.Namespace,
    summary: dict,
    select: dict,
    fetch: Callable[[str], bytes],
    captions: dict[str, Any],
    labels: dict,
    cohorts: Any,
    about: Any,
    health: dict,
    detectors: Any,
    policies: Any,
    source: str,
    curator_version: str | None,
    folder: str,
    scrub: Callable[[Any], Any],
    now: str,
) -> None:
    """Every tape file under *out*, a fresh folder; raises SystemExit if one still names a host path."""
    for sub in ("thumbs", "images", "detail", "veils"):
        (out / sub).mkdir(parents=True)

    files: dict[str, str] = {}
    slim_results = []
    for image in summary["results"]:
        rel = image["rel_path"]
        ident = file_id(rel)
        files[rel] = ident
        slim, detail = split_detail(image)
        slim_results.append(slim)
        (out / "detail" / f"{ident}.json").write_text(json.dumps(detail, separators=(",", ":")))
        data = fetch(rel)
        (out / "thumbs" / f"{ident}.webp").write_bytes(encode(data, THUMB_PX, 72))
        (out / "images" / f"{ident}.webp").write_bytes(encode(data, IMAGE_PX, 80))
        write_veils(out, ident, data)
        print(f"  {rel}", file=sys.stderr)

    # As the page reads it (blurFromEnv): blank is unset, and only an off-value turns policy blur off.
    policy_blur = os.environ.get("ARGUS_CULL_POLICY_BLUR", "").strip().lower() not in ("0", "false", "off", "no")
    tape = {
        "format": FORMAT,
        "version": VERSION,
        "generated_at": now,
        "provenance": {
            "kind": "sample" if args.sample else "recorded",
            "source": source,
            "curator": {"version": curator_version, "commit": args.curator_commit},
            "note": args.note,
            # Short label/text lines for About this tape, and the full provenance beside the tape.
            "about": about,
            "document": "PROVENANCE.md" if args.provenance_doc else None,
        },
        "scan_config": {key: summary[key] for key in CONFIG_KEYS if key in summary},
        "stats": run_stats(summary, select),
        "health": public_health(health),
        "detectors": detectors,
        "guard_policies": policies,
        "display": {"exposedScore": blur_exposed_score(os.environ), "policyBlur": policy_blur},
        "scans": {"active": None, "scans": [{"scan_id": summary["scan_id"], "folder": folder, "total": summary.get("total", len(slim_results)), "updated_at": now}]},
        "select": {"request": DEFAULT_SELECT, "result": select},
        "files": files,
        # Cells across the long side of veils/<id>-<strength>.webp.
        "veils": VEIL_CELLS,
    }
    write = lambda name, body: (out / name).write_text(json.dumps(body, indent=1 if name == "tape.json" else None, separators=None if name == "tape.json" else (",", ":")) + "\n")  # noqa: E731
    write("tape.json", tape)
    write("scan.json", {**summary, "results": slim_results})
    write("cohorts.json", cohorts)
    write("captions.json", captions)
    write("labels.json", labels)
    if args.run_stats:
        write("run_stats.json", scrub(read_json(args.run_stats)))
    if args.provenance_doc:
        shutil.copyfile(args.provenance_doc, out / "PROVENANCE.md")
    check_leaks(out)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    sub = parser.add_subparsers(dest="mode", required=True)
    for name in ("live", "saved"):
        p = sub.add_parser(name)
        p.add_argument("--out", help="tape folder (default $CULL_TAPE_DIR or web/public/data-tape)")
        p.add_argument("--images", help="the scanned folder: caption sidecars (both modes) and the images (saved)")
        p.add_argument("--labels", help="the page's labels file for this folder (CULL_LABELS_PATH/<folder>-<digest>.json)")
        p.add_argument("--captions", help="captions JSON by rel_path, instead of reading sidecars")
        p.add_argument("--cohorts", help="cohort rules (default: the repo's cohorts.json)")
        p.add_argument("--run-stats", help="a Run stats download of the same scan, kept beside the tape")
        p.add_argument("--curator-commit", help="the curator commit, when known")
        p.add_argument("--note", default=None, help="one line on what the set is, shown on the page")
        p.add_argument("--about", help="JSON list of {label, text}: what the set is, for the sidebar's About this tape")
        p.add_argument("--provenance-doc", help="a public provenance document (Markdown), copied beside the tape as PROVENANCE.md")
        p.add_argument("--sample", action="store_true", help="hand-written or synthetic results: the page says Sample data, not Recorded")
    live = sub.choices["live"]
    live.add_argument("--curator", default="http://localhost:8101")
    live.add_argument("--scan-id")
    saved = sub.choices["saved"]
    saved.add_argument("--scan", required=True, help="GET /scan/{id} saved as JSON")
    saved.add_argument("--health")
    saved.add_argument("--detectors")
    saved.add_argument("--policies", help="GET /guard/policies saved as JSON")
    saved.add_argument("--select", help="POST /scan/{id}/select with the default body, saved as JSON")
    saved.add_argument("--source-root", help="the curator's source root, when --health does not say")
    saved.add_argument("--curator-version")
    veils = sub.add_parser("veils", help="re-derive veils/ for an existing tape from its images/")
    veils.add_argument("--out", help="tape folder (default $CULL_TAPE_DIR or web/public/data-tape)")
    args = parser.parse_args()
    if args.mode == "veils":
        rederive_veils(args)
    else:
        record(args)


if __name__ == "__main__":
    main()
