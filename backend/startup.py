"""Timestamped startup spans and atomic, cross-process loading status."""
from __future__ import annotations

from contextlib import contextmanager
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import time

_STARTED = time.monotonic()


def event(stage: str, state: str, **fields) -> None:
    print(json.dumps({"event": "houston.startup", "timestamp": datetime.now(timezone.utc).isoformat(),
                      "pid": os.getpid(), "elapsedMs": round((time.monotonic() - _STARTED) * 1000, 2),
                      "stage": stage, "state": state, **fields}), flush=True)


@contextmanager
def span(stage: str):
    started = time.monotonic()
    event(stage, "started")
    try:
        yield
    except BaseException as exc:
        event(stage, "failed", durationMs=round((time.monotonic() - started) * 1000, 2), error=str(exc))
        raise
    else:
        event(stage, "finished", durationMs=round((time.monotonic() - started) * 1000, 2))


def status_path() -> Path:
    return Path(os.environ.get("HOUSTON_LOADING_SCREEN_STATUS_FILE") or
                str(Path(os.environ.get("HOUSTON_DATA_DIR", "/data/artemis/houston/data")) /
                    "state/houston/loading_screen_status.json"))


def read_status(path: Path | None = None) -> dict:
    try:
        payload = json.loads((path or status_path()).read_text(encoding="utf-8"))
        return payload if isinstance(payload, dict) else {}
    except (OSError, ValueError):
        return {}


def write_status(*, path: Path | None = None, reset: bool = False, **fields) -> None:
    target = path or status_path()
    payload = {} if reset else read_status(target)
    payload.update(fields, updatedAt=datetime.now(timezone.utc).isoformat())
    target.parent.mkdir(parents=True, exist_ok=True)
    temporary = target.with_name(f".{target.name}.{os.getpid()}.tmp")
    temporary.write_text(json.dumps(payload), encoding="utf-8")
    os.replace(temporary, target)


def publish_recovered_audio_readiness(session: dict, *, path: Path | None = None) -> bool:
    """Release a failed startup gate only after the resident graph recovers.

    This updates display readiness only. The firmware boot mute stays in place
    until the user selects a preset through the normal activation path.
    """
    if not all(session.get(key) is True for key in ("ready", "outputReady", "callbacksActive")):
        return False
    if session.get("lastError") or session.get("closed"):
        return False
    state = read_status(path)
    if state.get("backendReady") is not True or state.get("engineReady") is not False:
        return False
    try:
        write_status(path=path, engineReady=True, message="Houston Ready", detail="",
                     completed=state.get("total", 6), progress=1.0)
    except OSError as exc:
        # A display-status write must not turn a successful audio recovery into
        # another graph rebuild and stack replay.
        event("audio.recovered-readiness", "failed", error=str(exc))
        return False
    event("audio.recovered-readiness", "ready")
    return True


if __name__ == "__main__":
    write_status(reset=True, message="Starting Houston", detail="Preparing Audio and Routing.",
                 engineReady=False, backendReady=False)
    event("launcher", "started")
