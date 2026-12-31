"""docker-compose.yaml exposes nothing by default that has no login behind it.

The page asks for no credential unless CULL_PASSWORD is set, and the curator's reads never do, so each port
stays on loopback unless .env names its own address, and a published page needs the password; delete-any stays off unless .env turns it on; the labels one-shot never re-owns a
file through a symlink; and SingGuard does not start with its admin routes open, or on an image that
would ignore its settings.
"""

from __future__ import annotations

import http.server
import json
import os
import re
import signal
import subprocess
import sys
import tempfile
import threading
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import compose_labels  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
BLOCKS = compose_labels.services(compose_labels.COMPOSE.read_text())
# The `ports:` key, a trailing comment allowed.
PORTS_KEY = re.compile(r"^(\s*)ports:\s*(?:#.*)?$")
# A short-syntax port mapping, double-quoted, single-quoted or bare, a trailing comment allowed.
PORT = re.compile(r"""^\s*-\s*(?:"([^"]+)"|'([^']+)'|([^\s"'#]+))\s*(?:#.*)?$""")


def published(block: str) -> list[str]:
    """Every short-syntax mapping under each `ports:` key. Any other list item (the long syntax,
    `- target: 80`) raises rather than ends the list early, so no published port is missed."""
    lines = block.splitlines()
    out: list[str] = []
    for i, line in enumerate(lines):
        key = PORTS_KEY.match(line)
        if not key:
            continue
        for item in lines[i + 1 :]:
            if not item.strip() or item.lstrip().startswith("#"):
                continue
            if len(item) - len(item.lstrip()) <= len(key.group(1)) and not item.lstrip().startswith("-"):
                break  # The service's next key: the list is over.
            found = PORT.match(item)
            if not found:
                raise ValueError(f"cannot read the port entry {item.strip()!r}; write it as a short-syntax string")
            out.append(next(group for group in found.groups() if group))
    return out


def block_scalar(block: str, opener: str) -> str:
    """The text of the `|` block scalar that follows the line *opener* (stripped) in *block*."""
    lines = block.splitlines()
    start = next(i for i, line in enumerate(lines) if line.strip() == opener) + 1
    indent = len(lines[start]) - len(lines[start].lstrip())
    body = []
    for line in lines[start:]:
        if line.strip() and len(line) - len(line.lstrip()) < indent:
            break
        body.append(line[indent:])
    return "\n".join(body).rstrip() + "\n"


# Retina settings compose passes to SingGuard, by the name each had before retina 0.5.0.
SINGGUARD_SETTINGS = ("SINGGUARD_QUANT", "SINGGUARD_MAX_NEW_TOKENS", "SINGGUARD_MAX_NEW_TOKENS_FAST", "SINGGUARD_FORCE_THINKING")


class Published(unittest.TestCase):
    def test_reads_every_form_of_a_short_mapping(self) -> None:
        block = """    ports:  # on the host
      - "127.0.0.1:1:1"
      - '127.0.0.1:2:2'
      - 3:3
      # a comment
      - 127.0.0.1:4:4  # trailing
    environment:
      - X=1
"""
        self.assertEqual(published(block), ["127.0.0.1:1:1", "127.0.0.1:2:2", "3:3", "127.0.0.1:4:4"])

    def test_a_long_syntax_entry_fails_loudly(self) -> None:
        block = """    ports:
      - "127.0.0.1:1:1"
      - target: 80
        published: 8080
      - "0.0.0.0:2:2"
"""
        with self.assertRaises(ValueError):
            published(block)


class ComposeExposure(unittest.TestCase):
    def test_every_published_port_binds_loopback_unless_env_opts_in(self) -> None:
        ports = {name: published(block) for name, block in BLOCKS.items() if published(block)}
        self.assertEqual(set(ports), {"argus-curator", "singguard", "web"})
        self.assertEqual(ports["web"], ["${CULL_PUBLISH_IP:-127.0.0.1}:3000:3000"])
        # Its own setting: opening the page must not open the curator's reads, which need no credential.
        self.assertEqual(ports["argus-curator"], ["${CURATOR_PUBLISH_IP:-127.0.0.1}:${CURATOR_PORT:-8101}:8101"])
        for mapping in ports["singguard"]:
            self.assertTrue(mapping.startswith("127.0.0.1:"), mapping)

    def test_delete_any_is_off_unless_env_turns_it_on(self) -> None:
        self.assertIn("- ARGUS_CURATOR_ALLOW_DELETE=${ARGUS_CURATOR_ALLOW_DELETE:-${CURATOR_ALLOW_DELETE:-0}}\n", BLOCKS["argus-curator"])

    def publish_guard(self, **env: str) -> subprocess.CompletedProcess[str]:
        """The shared check, as the entrypoint of a container whose command says it started."""
        return subprocess.run(["sh", "-c", self.publish_check(), "publish-guard", "echo", "started"], env={"PATH": os.environ["PATH"], "PUBLISH": "127.0.0.1", "DELETE": "0", "MOVE": "0", "ACCEPTED": "0", "PASSWORD": "set", **env}, capture_output=True, text=True)

    def publish_check(self) -> str:
        text = compose_labels.COMPOSE.read_text().split("x-publish-check: &publish-check\n", 1)[1].split("\nservices:\n", 1)[0]
        return block_scalar(text, "- |").replace("$$", "$")

    def test_delete_any_on_ports_open_beyond_loopback_stops_the_start(self) -> None:
        for publish in ("0.0.0.0", "203.0.113.10", "::", "[::]"):
            for delete in ("1", "true", "yes", "on", "2"):
                refused = self.publish_guard(PUBLISH=publish, DELETE=delete)
                self.assertEqual((refused.returncode, refused.stdout), (1, ""), (publish, delete))
                self.assertIn("anyone who reaches it could delete source images", refused.stderr)
        # Either switch alone starts, in silence.
        for env in ({"PUBLISH": "0.0.0.0"}, {"PUBLISH": "0.0.0.0", "DELETE": "false"}, {"PUBLISH": "0.0.0.0", "DELETE": ""}, {"DELETE": "1"}, {"PUBLISH": "127.0.0.2", "DELETE": "1"}):
            ran = self.publish_guard(**env)
            self.assertEqual((ran.returncode, ran.stdout, ran.stderr), (0, "started\n", ""), env)
        accepted = self.publish_guard(PUBLISH="0.0.0.0", DELETE="1", ACCEPTED="1")
        self.assertEqual((accepted.returncode, accepted.stdout), (0, "started\n"))
        self.assertIn("WARNING", accepted.stderr)

    def test_a_published_page_with_no_password_stops_the_start(self) -> None:
        # `$ecret`, unquoted in .env, is an empty password by the time it gets here. No setting accepts it.
        for publish in ("0.0.0.0", "203.0.113.10", "::", "[::]"):
            for accepted in ("0", "1"):
                refused = self.publish_guard(PUBLISH=publish, PASSWORD="", ACCEPTED=accepted)
                self.assertEqual((refused.returncode, refused.stdout), (1, ""), (publish, accepted))
                self.assertIn("CULL_PASSWORD is empty", refused.stderr)
                self.assertIn("source image", refused.stderr)
        # A page on loopback needs no password.
        ran = self.publish_guard(PASSWORD="")
        self.assertEqual((ran.returncode, ran.stdout, ran.stderr), (0, "started\n", ""))

    def test_a_published_curator_port_starts_with_a_warning(self) -> None:
        for page in ("127.0.0.1", "0.0.0.0"):
            ran = self.publish_guard(PUBLISH=page, PUBLISH_CURATOR="203.0.113.10")
            self.assertEqual((ran.returncode, ran.stdout), (0, "started\n"))
            self.assertIn("reads need no credential", ran.stderr)
        for loopback in ("127.0.0.1", "localhost", "::1", "[::1]", ""):
            self.assertEqual(self.publish_guard(PUBLISH_CURATOR=loopback).stderr, "", loopback)

    def test_the_page_runs_the_publish_check_itself(self) -> None:
        # `docker compose restart web` and `up --no-deps web` wait for neither the one-shot nor curator.
        self.assertIn("    entrypoint: *publish-check\n    command: [\"npm\", \"run\", \"start:container\"]\n", BLOCKS["web"])
        self.assertIn("      - PUBLISH=${CULL_PUBLISH_IP:-127.0.0.1}\n", BLOCKS["web"])
        self.assertIn("      - PASSWORD=${CULL_PASSWORD:+set}\n", BLOCKS["web"])

    def test_move_on_ports_open_beyond_loopback_stops_the_start(self) -> None:
        for publish in ("0.0.0.0", "203.0.113.10", "::", "[::]"):
            for move in ("1", "true", "yes", "on", "2"):
                refused = self.publish_guard(PUBLISH=publish, MOVE=move)
                self.assertEqual((refused.returncode, refused.stdout), (1, ""), (publish, move))
                self.assertIn("ALLOW_MOVE", refused.stderr)
        for env in ({"PUBLISH": "0.0.0.0", "MOVE": "0"}, {"PUBLISH": "0.0.0.0", "MOVE": "false"}, {"PUBLISH": "0.0.0.0", "MOVE": ""}, {"MOVE": "1"}, {"PUBLISH": "127.0.0.2", "MOVE": "1"}):
            ran = self.publish_guard(**env)
            self.assertEqual((ran.returncode, ran.stdout, ran.stderr), (0, "started\n", ""), env)
        accepted = self.publish_guard(PUBLISH="0.0.0.0", MOVE="1", ACCEPTED="1")
        self.assertEqual((accepted.returncode, accepted.stdout), (0, "started\n"))
        self.assertIn("WARNING", accepted.stderr)
        both = self.publish_guard(PUBLISH="0.0.0.0", DELETE="1", MOVE="1")
        self.assertEqual((both.returncode, both.stdout), (1, ""))
        self.assertIn("ARGUS_CURATOR_ALLOW_DELETE", both.stderr)
        self.assertIn("ALLOW_MOVE", both.stderr)

    def test_the_publish_guard_reads_the_switches_compose_acts_on_and_curator_waits_for_it(self) -> None:
        # Curator runs the check itself too: `docker compose restart` starts it without waiting for the one-shot.
        for name in ("publish-guard", "argus-curator"):
            self.assertIn("    entrypoint: *publish-check\n", BLOCKS[name])
            self.assertIn("      - PUBLISH=${CULL_PUBLISH_IP:-127.0.0.1}\n", BLOCKS[name])
            self.assertIn("      - PUBLISH_CURATOR=${CURATOR_PUBLISH_IP:-127.0.0.1}\n", BLOCKS[name])
            self.assertIn("      - DELETE=${ARGUS_CURATOR_ALLOW_DELETE:-${CURATOR_ALLOW_DELETE:-0}}\n", BLOCKS[name])
            self.assertIn("      - MOVE=${ALLOW_MOVE:-${ARGUS_CURATOR_ALLOW_MOVE:-${CURATOR_ALLOW_MOVE:-0}}}\n", BLOCKS[name])
            self.assertIn("      - ACCEPTED=${CULL_LAN_DELETE_OK:-0}\n", BLOCKS[name])
            self.assertIn("      - PASSWORD=${CULL_PASSWORD:+set}\n", BLOCKS[name])
        self.assertIn('    command: ["argus-curator", "serve", "--host", "0.0.0.0", "--port", "8101", "--cors"]\n', BLOCKS["argus-curator"])
        # Not `required: false`: a guard that failed must stop curator, and web waits for curator.
        self.assertRegex(BLOCKS["argus-curator"], r"      publish-guard:\n        condition: service_completed_successfully\n(?!        required)")
        self.assertRegex(BLOCKS["web"], r"      argus-curator:\n        condition: service_started\n(?!        required)")

    def test_the_suite_file_cannot_turn_delete_any_on_past_the_publish_guard(self) -> None:
        # Curator takes DEVMODE as delete-any too, and reads the suite file for whatever its environment leaves unset.
        self.assertIn("      - ARGUS_CURATOR_DEVMODE=0\n", BLOCKS["argus-curator"])

    def test_the_example_env_holds_the_broker_token_to_the_plain_http_rule(self) -> None:
        text = (ROOT / ".env.example").read_text()
        broker = text.split("# The GPU. The URL and token of argus-iris", 1)[1].split("# ARGUS_GPU_BROKER_TOKEN=", 1)[0]
        self.assertIn("ARGUS_PLAIN_HTTP_KEY_HOSTS lists <GPU_BROKER_HOST>:8120", broker)
        self.assertIn("cleartext", broker)

    def test_singguard_gets_no_folder_name_or_caption_unless_env_adds_them(self) -> None:
        """Both are the owner's own text, and the SingGuard server may be another machine."""
        name = "ARGUS_CURATOR_SINGGUARD_CONTEXT"
        self.assertIn(f"- {name}=${{{name}-age,scene}}\n", BLOCKS["argus-curator"])
        self.assertEqual(re.findall(rf"(?m)^#?\s*{name}=(.*)$", (ROOT / ".env.example").read_text()), ["age,scene"])

    def test_the_curators_caches_are_where_its_user_can_reach(self) -> None:
        # Its image runs as uid 1000 (HOME=/home/curator), which cannot enter /root: there it has no cache or models.
        self.assertNotIn("/root", "\n".join(line.split("#", 1)[0] for line in BLOCKS["argus-curator"].splitlines()))
        self.assertIn(":/home/curator/.cache/argus_curator\n", BLOCKS["argus-curator"])

    def test_the_page_server_knows_the_origins_the_page_may_be_opened_at(self) -> None:
        line = "- ARGUS_CURATOR_CORS_ORIGINS=${ARGUS_CURATOR_CORS_ORIGINS:-${CURATOR_CORS_ORIGINS:-}}\n"
        self.assertIn(line, BLOCKS["web"])
        self.assertIn(line, BLOCKS["argus-curator"])  # the two must agree on who may call

    def test_the_containers_get_only_curators_new_names(self) -> None:
        # Curator logs a warning for each old name it is given; an old one in .env is still read as a fallback.
        for name in ("argus-curator", "web"):
            self.assertNotRegex(BLOCKS[name], r"(?m)^\s*- CURATOR_[A-Z_]+=")
        self.assertIn("${ARGUS_CURATOR_TRUSTED_HOSTS:-${CURATOR_TRUSTED_HOSTS:-}}\n", BLOCKS["argus-curator"])
        self.assertIn("${ALLOW_MOVE:-${ARGUS_CURATOR_ALLOW_MOVE:-${CURATOR_ALLOW_MOVE:-0}}}\n", BLOCKS["argus-curator"])

    def test_the_detectors_get_only_retinas_new_names(self) -> None:
        # From retina 0.5.0. An old name in .env is still read as a fallback, and blank is the image's own default.
        for name in ("nudenet", "erax", "watermark", "singguard"):
            self.assertIn(f"image: ghcr.io/smk762/argus-retina-{name}:${{RETINA_TAG:-0.5.0}}\n", BLOCKS[name])
            self.assertNotRegex(BLOCKS[name], r"(?m)^\s*- (NUDENET|ERAX|WATERMARK|SINGGUARD)_[A-Z_]+=")
        for name in SINGGUARD_SETTINGS:
            self.assertIn(f"- ARGUS_RETINA_{name}=${{ARGUS_RETINA_{name}:-${{{name}:-}}}}\n", BLOCKS["singguard"])
        # A pin copied from the example would keep a deployment on the image it named.
        self.assertNotRegex((ROOT / ".env.example").read_text(), r"(?m)^RETINA_TAG=")

    def test_singguard_refuses_an_image_too_old_to_read_its_settings(self) -> None:
        # Retina before 0.5.0 ignores ARGUS_RETINA_*: it would judge in another mode or size and say nothing.
        script = block_scalar(BLOCKS["singguard"], "- |").replace("$$", "$")
        with tempfile.TemporaryDirectory() as tmp:
            python = Path(tmp) / "python"

            def run(declared: bool, extra: dict[str, str]) -> subprocess.CompletedProcess[str]:
                """The entrypoint with a python that can, or cannot, import argus_retina.declared."""
                python.write_text(f'#!/bin/sh\n[ "$2" = "import argus_retina.declared" ] && exit {0 if declared else 1}\nexit 9\n')
                python.chmod(0o755)
                env = {"PATH": f"{tmp}:{os.environ['PATH']}", "ARGUS_ADMIN_TOKEN": "t", **extra}
                return subprocess.run(["sh", "-c", script, "singguard", "echo", "started"], env=env, capture_output=True, text=True)

            blank = {f"ARGUS_RETINA_{name}": "" for name in SINGGUARD_SETTINGS}
            self.assertEqual(run(False, blank).stdout, "started\n")  # nothing set, so nothing is lost
            for name in SINGGUARD_SETTINGS:
                setting = {**blank, f"ARGUS_RETINA_{name}": "x"}
                refused = run(False, setting)
                self.assertEqual((refused.returncode, refused.stdout), (1, ""), name)
                self.assertIn("RETINA_TAG", refused.stderr)
                self.assertEqual(run(True, setting).stdout, "started\n", name)

    def test_the_readme_says_what_publishing_the_ports_exposes(self) -> None:
        text = (ROOT / "README.md").read_text()
        # The reads carry the source images: publishing the curator's port hands them to the network, token or not.
        self.assertIn("not token-gated", text)
        self.assertIn("can fetch every image in the source folder, full size, with no credential", text)
        self.assertIn("stays on loopback whatever `CULL_PUBLISH_IP` says", text)

    def test_the_cleartext_token_hop_stays_on_the_projects_own_network(self) -> None:
        adr = (ROOT / "docs/adr/0011-send-curator-writes-through-the-page-server-with-the-service-token.md").read_text()
        self.assertIn("cleartext", adr)
        self.assertIn("argus-curator:8101", adr)
        # The compensating control ADR 0011 records: no service joins a network another project or the host is on.
        self.assertIn("this compose project's own default network", adr)
        compose = (ROOT / "docker-compose.yaml").read_text()
        keys = [line.split("#", 1)[0].strip() for line in compose.splitlines()]
        for key in ("networks:", "network_mode:"):
            self.assertFalse([line for line in keys if line.startswith(key)], f"docker-compose.yaml sets {key} see ADR 0011")

    def test_a_page_started_by_hand_listens_on_loopback(self) -> None:
        # Nothing runs the publish check there, and the page's server hands on the source images.
        scripts = json.loads((ROOT / "web/package.json").read_text())["scripts"]
        for name in ("dev", "start"):
            self.assertIn(" -H 127.0.0.1", scripts[name], name)
        self.assertIn(" -H 0.0.0.0", scripts["start:container"])
        self.assertIn('CMD ["npm", "run", "start:container"]', (ROOT / "Dockerfile").read_text())

    def test_container_start_refuses_unauthenticated_all_interfaces(self) -> None:
        # A plain `docker run -p 3000:3000` bypasses compose's publish-guard; start:container must fail closed.
        cmd = json.loads((ROOT / "web/package.json").read_text())["scripts"]["start:container"]
        with tempfile.TemporaryDirectory() as tmp:
            stub = Path(tmp) / "next"
            stub.write_text('#!/bin/sh\nprintf "started:%s\\n" "$*"\n')
            stub.chmod(0o755)
            base_env = {"PATH": f"{tmp}:{os.environ['PATH']}"}

            def run(extra: dict[str, str]) -> subprocess.CompletedProcess[str]:
                return subprocess.run(["sh", "-c", cmd], cwd=ROOT / "web", env={**base_env, **extra}, capture_output=True, text=True)

            refused = run({})
            self.assertNotEqual(refused.returncode, 0)
            self.assertEqual(refused.stdout, "")
            self.assertIn("CULL_PASSWORD", refused.stderr)

            # PUBLISH says nothing about `docker run -p`: `-e PUBLISH=127.0.0.1 -p 3000:3000` is open to the network.
            for publish in ("0.0.0.0", "127.0.0.1", "localhost", "::1"):
                refused_open = run({"PUBLISH": publish})
                self.assertNotEqual(refused_open.returncode, 0, publish)
                self.assertEqual(refused_open.stdout, "", publish)

            started = (0, "started:start -H 0.0.0.0 -p 3000\n")
            for allowed_env in ({"CULL_PASSWORD": "secret"}, {"CULL_ALLOW_UNAUTHENTICATED": "1"}):
                ran = run(allowed_env)
                self.assertEqual((ran.returncode, ran.stdout), started, allowed_env)

            def compose_web(extra: dict[str, str]) -> tuple[int, str]:
                """The web service's start: compose's publish check, then the start script."""
                ran = subprocess.run(["sh", "-c", self.publish_check(), "publish-guard", "sh", "-c", cmd], cwd=ROOT / "web", env={**base_env, **extra}, capture_output=True, text=True)
                return ran.returncode, ran.stdout

            self.assertEqual(compose_web({"PUBLISH": "127.0.0.1", "CULL_PASSWORD": ""}), started)  # the default stack
            self.assertEqual(compose_web({"PUBLISH": "0.0.0.0", "PASSWORD": "set", "CULL_PASSWORD": "secret"}), started)
            self.assertEqual(compose_web({"PUBLISH": "0.0.0.0", "CULL_PASSWORD": ""}), (1, ""))
            # The check passed on PASSWORD alone, off loopback: the start script still asks for the password itself.
            self.assertEqual(compose_web({"PUBLISH": "0.0.0.0", "PASSWORD": "set", "CULL_PASSWORD": ""}), (1, ""))

    def test_container_start_exits_as_the_server_did(self) -> None:
        # Docker and systemd read a crash or a stop from the exit status, so a signal must not become a plain 1.
        cmd = json.loads((ROOT / "web/package.json").read_text())["scripts"]["start:container"]
        with tempfile.TemporaryDirectory() as tmp:
            stub = Path(tmp) / "next"
            env = {"PATH": f"{tmp}:{os.environ['PATH']}", "CULL_PASSWORD": "secret"}
            for ends, status in (("kill -TERM $$", 128 + signal.SIGTERM), ("kill -KILL $$", 128 + signal.SIGKILL), ("exit 3", 3), ("exit 0", 0)):
                with self.subTest(ends=ends):
                    stub.write_text(f"#!/bin/sh\n{ends}\n")
                    stub.chmod(0o755)
                    ran = subprocess.run(["sh", "-c", cmd], cwd=ROOT / "web", env=env, capture_output=True, text=True, timeout=30)
                    self.assertEqual(ran.returncode, status, ran.stderr)

    def test_container_start_hands_a_stop_to_the_server_and_reports_it(self) -> None:
        cmd = json.loads((ROOT / "web/package.json").read_text())["scripts"]["start:container"]
        with tempfile.TemporaryDirectory() as tmp:
            stub = Path(tmp) / "next"
            stub.write_text("#!/bin/sh\necho up\nexec sleep 30\n")
            stub.chmod(0o755)
            env = {"PATH": f"{tmp}:{os.environ['PATH']}", "CULL_PASSWORD": "secret"}
            with subprocess.Popen(["sh", "-c", f"exec {cmd}"], cwd=ROOT / "web", env=env, stdout=subprocess.PIPE, text=True) as proc:
                assert proc.stdout is not None
                self.assertEqual(proc.stdout.readline(), "up\n")
                proc.send_signal(signal.SIGTERM)
                self.assertEqual(proc.wait(timeout=20), 128 + signal.SIGTERM)

    def test_nothing_hands_the_browser_a_curator_address(self) -> None:
        for name in ("docker-compose.yaml", ".env.example", "Dockerfile"):
            self.assertNotIn("NEXT_PUBLIC_CURATOR_URL", (ROOT / name).read_text(), name)

    def test_a_missing_cohorts_file_stops_the_start_instead_of_becoming_a_folder(self) -> None:
        block = BLOCKS["web"]
        self.assertNotIn(":/config/cohorts.json", block)  # the short form creates a missing host path
        mount = block.split("target: /config/cohorts.json\n", 1)[1].split("\n      #", 1)[0]
        self.assertIn("create_host_path: false", mount)
        self.assertIn("read_only: true", mount)

    def test_the_example_env_says_what_the_token_guards_and_what_it_does_not(self) -> None:
        text = " ".join(line.removeprefix("#").strip() for line in (ROOT / ".env.example").read_text().splitlines())
        self.assertIn("The token guards the curator's port, not the page", text)
        self.assertNotIn("Any client that reaches the curator's port can use it", text)
        self.assertNotIn("Neither the page nor the curator has a login", text)

    def test_the_page_password_reaches_the_page_and_the_docs_say_what_it_leaves_open(self) -> None:
        self.assertIn("      - CULL_PASSWORD=${CULL_PASSWORD-}\n", BLOCKS["web"])
        # No other container needs it, the curator's included.
        self.assertEqual([name for name, block in BLOCKS.items() if "${CULL_PASSWORD" in block.replace("${CULL_PASSWORD:+set}", "")], ["web"])
        self.assertIn("`CULL_PASSWORD` does not cover that port", (ROOT / "README.md").read_text())
        example = " ".join(line.removeprefix("#").strip() for line in (ROOT / ".env.example").read_text().splitlines())
        self.assertIn("CULL_PASSWORD does not cover them", example)
        # Unquoted, `$ecret` reaches the page as an empty password, which is none.
        self.assertIn("# CULL_PASSWORD='...'\n", (ROOT / ".env.example").read_text())
        self.assertIn("in single quotes", example)

    def labels_owner_script(self) -> str:
        line = next(line for line in BLOCKS["labels-owner"].splitlines() if line.strip().startswith("command:"))
        # One flow sequence on one line; a multi-line command fails here rather than being half read.
        command = json.loads(line.split("command:", 1)[1])
        self.assertEqual(command[:2], ["sh", "-c"])
        return command[2].replace("$$", "$")  # compose's escape for $

    def run_labels_owner(self, uid: str, gid: str) -> tuple[int, list[str]]:
        """The script under sh, with a find that records its arguments instead of running."""
        with tempfile.TemporaryDirectory() as tmp:
            stub, log = Path(tmp) / "find", Path(tmp) / "args"
            stub.write_text(f'#!/bin/sh\nfor a in "$@"; do printf "%s\\n" "$a"; done > {log}\n')
            stub.chmod(0o755)
            env = {"PATH": f"{tmp}:{os.environ['PATH']}", "CULL_UID": uid, "CULL_GID": gid}
            code = subprocess.run(["sh", "-c", self.labels_owner_script()], env=env, capture_output=True).returncode
            return code, log.read_text().splitlines() if log.exists() else []

    def test_the_labels_owner_never_follows_a_symlink(self) -> None:
        # One find whose own predicates skip links and feed chown -h: nothing after it, no pipe or comment.
        self.assertRegex(self.labels_owner_script(), r'; find /labels ! -type l(?: [^;|&#]*?)? -exec chown -h "\$CULL_UID:\$CULL_GID" \{\} \+$')
        self.assertEqual(self.labels_owner_script().count("chown"), 1)
        self.assertEqual(self.run_labels_owner("1001", "1002"),
                         (0, ["/labels", "!", "-type", "l", "!", "-user", "1001", "(", "-type", "d", "-o", "-links", "1", ")", "-exec", "chown", "-h", "1001:1002", "{}", "+"]))

    def test_the_labels_owner_never_re_owns_a_file_through_a_hard_link(self) -> None:
        # chown changes the inode: a hard link in the folder to a host file outside it would hand that file over.
        # The script's own find runs on a real folder here; chown is a stand-in that records what it was given.
        uid = str(os.getuid() + 1)  # not the owner of what this test makes, so find's `! -user` passes every file
        with tempfile.TemporaryDirectory() as tmp:
            root, labels, bin_dir = Path(tmp), Path(tmp) / "labels", Path(tmp) / "bin"
            (labels / "set").mkdir(parents=True)
            bin_dir.mkdir()
            (root / "host-file").write_text("not a label")
            os.link(root / "host-file", labels / "set" / "linked.json")
            (labels / "set" / "own.json").write_text("{}")
            (labels / "set" / "link").symlink_to(root / "host-file")
            log = root / "chowned"
            (bin_dir / "chown").write_text(f'#!/bin/sh\nshift 2\nfor a in "$@"; do printf "%s\\n" "$a"; done >> {log}\n')
            (bin_dir / "chown").chmod(0o755)
            script = self.labels_owner_script().replace("/labels", str(labels))
            env = {"PATH": f"{bin_dir}:{os.environ['PATH']}", "CULL_UID": uid, "CULL_GID": uid}
            ran = subprocess.run(["sh", "-c", script], env=env, capture_output=True, text=True)
            chowned = sorted(log.read_text().splitlines()) if log.exists() else []
        self.assertEqual(ran.returncode, 0, ran.stderr)
        self.assertEqual(chowned, sorted(str(path) for path in (labels, labels / "set", labels / "set" / "own.json")))
        # The skipped file is named, so a label file hard-linked on purpose is not left unwritable in silence.
        self.assertIn("another hard link", ran.stdout)
        self.assertIn(str(labels / "set" / "linked.json"), ran.stdout)
        self.assertNotIn("own.json", ran.stdout)

    def test_the_labels_owner_hands_the_folder_to_the_web_user(self) -> None:
        # The same ids, defaulting to the image's node user, so a host uid other than 1000 keeps its files (#172).
        self.assertIn("- CULL_UID=${CULL_UID:-1000}\n", BLOCKS["labels-owner"])
        self.assertIn("- CULL_GID=${CULL_GID:-1000}\n", BLOCKS["labels-owner"])
        self.assertIn('user: "${CULL_UID:-1000}:${CULL_GID:-1000}"\n', BLOCKS["web"])

    def test_the_labels_owner_refuses_an_id_that_is_not_a_number(self) -> None:
        for uid, gid in (("", "1000"), ("1000", ""), ("smk", "1000"), ("1000", "0 /etc"), ("1:2", "3"), ("-1", "1000"), ("1000", "$(id)")):
            self.assertEqual(self.run_labels_owner(uid, gid), (1, []), (uid, gid))

    def test_a_failed_watermark_download_leaves_no_partial_file(self) -> None:
        # The one-shot's own script, pointed at a temp folder and at a server that drops the reply part way.
        class Dropped(http.server.BaseHTTPRequestHandler):
            def do_GET(self) -> None:
                self.send_response(200)
                self.send_header("Content-Length", "1000000")
                self.end_headers()
                self.wfile.write(b"half a weights file")

            def log_message(self, *args: object) -> None:
                pass

        script = block_scalar(BLOCKS["watermark-weights"], "- |")
        self.assertIn('"/models/watermark.pt"', script)
        server = http.server.HTTPServer(("127.0.0.1", 0), Dropped)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            with tempfile.TemporaryDirectory() as tmp:
                env = {"PATH": os.environ["PATH"], "URL": f"http://127.0.0.1:{server.server_port}/w.pt", "SHA256": "0" * 64}
                ran = subprocess.run([sys.executable, "-c", script.replace("/models/watermark.pt", f"{tmp}/watermark.pt")], env=env, capture_output=True, text=True, timeout=60)
                left = sorted(path.name for path in Path(tmp).iterdir())
        finally:
            server.shutdown()
            server.server_close()
            thread.join()
        self.assertNotEqual(ran.returncode, 0)
        self.assertIn("ContentTooShortError", ran.stderr)
        self.assertEqual(left, [])

    def test_a_stalled_watermark_download_fails_instead_of_hanging(self) -> None:
        release = threading.Event()

        class Stalled(http.server.BaseHTTPRequestHandler):
            def do_GET(self) -> None:
                self.send_response(200)
                self.send_header("Content-Length", "1000000")
                self.end_headers()
                self.wfile.write(b"half a weights file")
                self.wfile.flush()
                release.wait(60)

            def log_message(self, *args: object) -> None:
                pass

        # The script's own timeout, cut from a minute to a second.
        script = block_scalar(BLOCKS["watermark-weights"], "- |").replace("setdefaulttimeout(60)", "setdefaulttimeout(1)")
        server = http.server.HTTPServer(("127.0.0.1", 0), Stalled)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            with tempfile.TemporaryDirectory() as tmp:
                env = {"PATH": os.environ["PATH"], "URL": f"http://127.0.0.1:{server.server_port}/w.pt", "SHA256": "0" * 64}
                command = [sys.executable, "-c", script.replace("/models/watermark.pt", f"{tmp}/watermark.pt")]
                try:
                    ran = subprocess.run(command, env=env, capture_output=True, text=True, timeout=20)
                except subprocess.TimeoutExpired:
                    self.fail("the download was still waiting on a stalled server after 20 s")
                left = sorted(path.name for path in Path(tmp).iterdir())
        finally:
            release.set()
            server.shutdown()
            server.server_close()
            thread.join()
        self.assertNotEqual(ran.returncode, 0)
        self.assertIn("TimeoutError", ran.stderr)
        self.assertEqual(left, [])

    def test_singguard_refuses_to_start_without_an_admin_token(self) -> None:
        block = BLOCKS["singguard"]
        # The entrypoint script as sh runs it ($$ is compose's escape for $), with a stand-in for the command.
        script = block_scalar(block, "- |").replace("$$", "$")
        env = {key: value for key, value in os.environ.items() if key != "ARGUS_ADMIN_TOKEN"}

        def run(extra: dict[str, str]) -> subprocess.CompletedProcess[str]:
            return subprocess.run(["sh", "-c", script, "singguard", "echo", "started"], env={**env, **extra}, capture_output=True, text=True)

        refused = run({})
        self.assertNotEqual(refused.returncode, 0)
        self.assertNotIn("started", refused.stdout)
        self.assertNotIn("started", run({"ARGUS_ADMIN_TOKEN": ""}).stdout)
        allowed = run({"ARGUS_ADMIN_TOKEN": "t"})
        self.assertEqual((allowed.returncode, allowed.stdout), (0, "started\n"))
        # Setting an entrypoint clears the image's CMD, so the command is named again.
        self.assertIn('command: ["python", "-m", "uvicorn", "argus_retina.singguard:app"', block)


if __name__ == "__main__":
    unittest.main()
