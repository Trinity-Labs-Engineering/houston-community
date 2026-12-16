"""Device-wide NAM policy, fixed for the lifetime of the Houston process."""
from functools import lru_cache
import json
import os
from pathlib import Path

from .pedals.rpc.gtx import PORT, shared_socket_for_port
from .pedals.rpc.rpc import RpcRemoteError


def _startup_mode():
    configured = os.environ.get("LAUNCHPAD_SETTINGS_FILE")
    config_home = os.environ.get("XDG_CONFIG_HOME")
    if configured:
        path = Path(configured)
    elif config_home:
        path = Path(config_home) / "launchpad/settings.json"
    else:
        root = (os.getenv("LAUNCHPAD_HOUSTON_ROOT") or os.getenv("ARTEMIS_HOUSTON_ROOT")
                or os.getenv("HOUSTON_ROOT") or "/data/artemis/houston")
        data = Path(os.getenv("LAUNCHPAD_HOUSTON_DATA_DIR") or os.getenv("HOUSTON_DATA_DIR") or Path(root) / "data")
        path = Path(os.getenv("LAUNCHPAD_STATE_DIR", data / "launchpad")) / "settings.json"
    try:
        mode = json.loads(path.expanduser().read_text()).get("nam_mode")
    except (OSError, ValueError, AttributeError):
        return "legacy"
    return mode if mode in ("single", "lite") else "legacy"


MODE = _startup_mode()


@lru_cache(maxsize=2048)
def _probe(path, mtime_ns, size):
    # Both lanes use the same native library. Inspect an isolated graph on its
    # control thread without touching a selector or the currently audible DSP.
    port = int(os.getenv("HOUSTON_GUITARIX_PORT_A") or os.getenv("HOUSTON_GUITARIX_RPC_PORT") or PORT)
    sock = shared_socket_for_port(port, start_if_missing=False)
    try:
        result = sock.request("nam_has_lite_model", [path], timeout_seconds=15)
    except RpcRemoteError as exc:
        # A malformed asset stays incompatible until its file changes. A lost
        # connection must be retried once the engine is available.
        if isinstance(exc.error, dict) and exc.error.get("code") == -32602:
            return False
        raise
    return result.result is True


def has_lite(path):
    if not path:
        return False
    try:
        info = os.stat(path)
        return _probe(str(path), info.st_mtime_ns, info.st_size)
    except (OSError, RuntimeError, ValueError, AttributeError):
        return False


def amp_selection(saved):
    nam = dict(saved)
    if MODE == "single":
        nam.update(fileA=nam.get("fileA") or nam.get("fileB") or "", fileB="", dualMode=False)
    elif MODE == "lite":
        for key in ("fileA", "fileB"):
            if nam.get(key) and not has_lite(nam[key]):
                nam[key] = ""
    return nam


def block_reason(prefix, path):
    if MODE == "legacy" and prefix in ("snam", "inline_ir"):
        return "Available in Single and Lite modes"
    if prefix in ("nam", "snam") and path and not has_lite(path):
        return "Capture has no compatible A2 Lite variant"
    return ""
