"""docker-compose.yaml exposes nothing by default that has no login behind it.

Neither the page nor the curator authenticates, so their ports stay on loopback unless .env names
CULL_PUBLISH_IP; delete-any stays off unless .env turns it on; the labels one-shot never re-owns a
file through a symlink; and SingGuard does not start with its admin routes open.
"""

from __future__ import annotations

import re
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import compose_labels  # noqa: E402

BLOCKS = compose_labels.services(compose_labels.COMPOSE.read_text())
# A short-syntax port mapping: "- "<host side>:<container port>"".
PORT = re.compile(r'^\s*-\s*"([^"]+)"\s*$')


def published(block: str) -> list[str]:
    lines = block.splitlines()
    out: list[str] = []
    for i, line in enumerate(lines):
        if line.strip() != "ports:":
            continue
        for item in lines[i + 1 :]:
            if not item.strip() or item.lstrip().startswith("#"):
                continue
            found = PORT.match(item)
            if not found:
                break
            out.append(found.group(1))
    return out


class ComposeExposure(unittest.TestCase):
    def test_every_published_port_binds_loopback_unless_env_opts_in(self) -> None:
        ports = {name: published(block) for name, block in BLOCKS.items() if published(block)}
        self.assertEqual(set(ports), {"argus-curator", "singguard", "web"})
        for name, mappings in ports.items():
            for mapping in mappings:
                self.assertRegex(mapping, r"^(127\.0\.0\.1|\$\{CULL_PUBLISH_IP:-127\.0\.0\.1\}):", f"{name} publishes {mapping!r} on every interface")

    def test_delete_any_is_off_unless_env_turns_it_on(self) -> None:
        self.assertIn("- CURATOR_ALLOW_DELETE=${CURATOR_ALLOW_DELETE:-0}\n", BLOCKS["argus-curator"])

    def test_the_labels_owner_never_follows_a_symlink(self) -> None:
        command = next(line for line in BLOCKS["labels-owner"].splitlines() if line.strip().startswith("command:"))
        self.assertIn("! -type l", command)
        self.assertIn("chown -h", command)

    def test_singguard_refuses_to_start_without_an_admin_token(self) -> None:
        block = BLOCKS["singguard"]
        self.assertIn('if [ -z "$${ARGUS_ADMIN_TOKEN}" ]; then', block)
        self.assertIn('exec "$$@"', block)
        # Setting an entrypoint clears the image's CMD, so the command is named again.
        self.assertIn('command: ["python", "-m", "uvicorn", "argus_retina.singguard:app"', block)


if __name__ == "__main__":
    unittest.main()
