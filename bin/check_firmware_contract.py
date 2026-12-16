#!/usr/bin/env python3
"""Validate Houston's vendored Artemis route contract against a firmware checkout."""

from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import pwd
import sys

REPO_ROOT = Path(__file__).resolve().parents[1]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from models.objects.base.route_contract import compare_firmware_contract


def _clean_text(value: object) -> str:
    return str(value or "").strip()


def _default_artemis_home() -> Path:
    configured = _clean_text(os.environ.get("ARTEMIS_HOME"))
    if configured:
        return Path(configured).expanduser()

    home = Path.home()
    if home.name != "root":
        return home

    try:
        return Path(pwd.getpwnam("artemis").pw_dir).expanduser()
    except KeyError:
        return home


def default_firmware_root() -> Path:
    for env_name in ("HOUSTON_ARTEMIS_FW_ROOT", "ARTEMIS_FW_ROOT"):
        configured = _clean_text(os.environ.get(env_name))
        if configured:
            return Path(configured).expanduser()

    candidates = (
        _default_artemis_home() / "artemis-fw",
        REPO_ROOT.parent / "artemis-fw",
    )
    for candidate in candidates:
        if candidate.exists():
            return candidate
    return candidates[0]


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--firmware-root",
        default=str(default_firmware_root()),
        help="Artemis firmware root (defaults to HOUSTON_ARTEMIS_FW_ROOT, ARTEMIS_FW_ROOT, ARTEMIS_HOME/artemis-fw, or the repo sibling).",
    )
    args = parser.parse_args()
    result = compare_firmware_contract(Path(args.firmware_root))
    print(json.dumps(result, indent=2))
    return 0 if result["valid"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
