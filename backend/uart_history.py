"""Bounded, asynchronously writable UART command history logging."""

from __future__ import annotations

import json
import os
import time
from contextlib import contextmanager
from contextvars import ContextVar
from datetime import datetime
from pathlib import Path
from queue import Empty, Full, Queue
from threading import Event, Lock, Thread
from typing import Any

REPO_ROOT = Path(__file__).resolve().parents[1]
DEFAULT_UART_HISTORY_FILE = REPO_ROOT / "data" / "logs" / "uart-command-history.jsonl"


def _env_int(name: str, default: int) -> int:
    try:
        return int(os.environ.get(name, str(default)))
    except (TypeError, ValueError):
        return int(default)


UART_HISTORY_QUEUE_SIZE = max(16, _env_int("HOUSTON_UART_HISTORY_QUEUE_SIZE", 512))
UART_HISTORY_MAX_BYTES = max(
    64 * 1024,
    _env_int("HOUSTON_UART_HISTORY_MAX_BYTES", 4 * 1024 * 1024),
)
UART_HISTORY_BACKUP_COUNT = max(
    0,
    min(16, _env_int("HOUSTON_UART_HISTORY_BACKUP_COUNT", 3)),
)
UART_HISTORY_ENTRY_MAX_BYTES = max(
    1024,
    min(
        UART_HISTORY_MAX_BYTES,
        _env_int("HOUSTON_UART_HISTORY_ENTRY_MAX_BYTES", 64 * 1024),
    ),
)
_history_queue: Queue[tuple[Path | None, dict[str, Any] | None, Event | None]] = Queue(
    maxsize=UART_HISTORY_QUEUE_SIZE
)
_history_worker_lock = Lock()
_history_file_lock = Lock()
_history_worker: Thread | None = None
_transition_context: ContextVar[dict[str, Any] | None] = ContextVar(
    "uart_transition_context", default=None
)


@contextmanager
def transition_history_context(**fields: Any):
    """Attach a transition to events before they enter the logging queue."""
    token = _transition_context.set({**(_transition_context.get() or {}), **fields})
    try:
        yield
    finally:
        _transition_context.reset(token)


def _clean_text(value: Any) -> str:
    return str(value or "").strip()


def uart_history_log_path(log_dir: Path | str | None = None) -> Path:
    configured_file = _clean_text(os.environ.get("HOUSTON_UART_HISTORY_LOG"))
    if configured_file:
        return Path(configured_file).expanduser().resolve()

    configured_dir = _clean_text(log_dir) or _clean_text(os.environ.get("HOUSTON_UART_LOG_DIR"))
    if not configured_dir:
        configured_dir = _clean_text(os.environ.get("HOUSTON_AUDIO_LOG_DIR"))
    if configured_dir:
        return Path(configured_dir).expanduser().resolve() / "uart-command-history.jsonl"

    return DEFAULT_UART_HISTORY_FILE


def _history_entry(event: str, fields: dict[str, Any]) -> dict[str, Any]:
    return {
        "timestamp": datetime.now().astimezone().isoformat(timespec="milliseconds"),
        "monotonicNs": time.monotonic_ns(),
        "event": event,
        **(_transition_context.get() or {}),
        **fields,
    }


def _serialise_entry(entry: dict[str, Any]) -> str:
    line = json.dumps(entry, sort_keys=True, default=str) + "\n"
    encoded_bytes = len(line.encode("utf-8"))
    if encoded_bytes <= UART_HISTORY_ENTRY_MAX_BYTES:
        return line
    # Keep the log valid JSON and strictly bounded even if an unexpected caller
    # supplies a very large diagnostic payload.
    compact = {
        "timestamp": entry.get("timestamp", time.strftime("%Y-%m-%dT%H:%M:%S%z")),
        "event": entry.get("event", "uart.history"),
        "transitionId": entry.get("transitionId"),
        "monotonicNs": entry.get("monotonicNs"),
        "historyEntryTruncated": True,
        "originalBytes": encoded_bytes,
    }
    return json.dumps(compact, sort_keys=True, default=str) + "\n"


def _rotate_history(log_path: Path, incoming_bytes: int) -> None:
    try:
        current_bytes = log_path.stat().st_size
    except FileNotFoundError:
        return
    except OSError:
        return
    if current_bytes + max(0, int(incoming_bytes)) <= UART_HISTORY_MAX_BYTES:
        return

    if UART_HISTORY_BACKUP_COUNT <= 0:
        with open(log_path, "w", encoding="utf-8"):
            pass
        return

    oldest = Path(f"{log_path}.{UART_HISTORY_BACKUP_COUNT}")
    try:
        oldest.unlink(missing_ok=True)
    except OSError:
        pass
    for index in range(UART_HISTORY_BACKUP_COUNT - 1, 0, -1):
        source = Path(f"{log_path}.{index}")
        destination = Path(f"{log_path}.{index + 1}")
        try:
            if source.exists():
                source.replace(destination)
        except OSError:
            pass
    try:
        log_path.replace(Path(f"{log_path}.1"))
    except OSError:
        # If rotation fails, truncate rather than allowing an appliance log to
        # grow without bound indefinitely.
        try:
            with open(log_path, "w", encoding="utf-8"):
                pass
        except OSError:
            pass


def _write_entry(log_path: Path, entry: dict[str, Any]) -> None:
    line = _serialise_entry(entry)
    encoded_bytes = len(line.encode("utf-8"))
    with _history_file_lock:
        log_path.parent.mkdir(parents=True, exist_ok=True)
        _rotate_history(log_path, encoded_bytes)
        with open(log_path, "a", encoding="utf-8") as log:
            log.write(line)


def _history_writer() -> None:
    while True:
        log_path, entry, flushed = _history_queue.get()
        try:
            if log_path is not None and entry is not None:
                _write_entry(log_path, entry)
        except Exception:
            pass
        finally:
            if flushed is not None:
                flushed.set()
            _history_queue.task_done()


def _ensure_history_worker() -> None:
    global _history_worker
    with _history_worker_lock:
        if _history_worker is not None and _history_worker.is_alive():
            return
        _history_worker = Thread(target=_history_writer, name="houston-uart-history", daemon=True)
        _history_worker.start()


def append_uart_history(event: str, *, log_dir: Path | str | None = None, **fields: Any) -> None:
    """Best-effort synchronous JSONL history for low-rate UART activity."""
    try:
        log_path = uart_history_log_path(log_dir)
        _write_entry(log_path, _history_entry(event, fields))
    except Exception:
        pass


def append_uart_history_async(event: str, *, log_dir: Path | str | None = None, **fields: Any) -> None:
    """Queue high-rate UART history without filesystem work on the caller."""
    try:
        _ensure_history_worker()
        item = (uart_history_log_path(log_dir), _history_entry(event, fields), None)
        try:
            _history_queue.put_nowait(item)
        except Full:
            # History is diagnostic. Prefer recent state over blocking a control
            # path when storage cannot keep up.
            try:
                _history_queue.get_nowait()
                _history_queue.task_done()
            except Empty:
                pass
            try:
                _history_queue.put_nowait(item)
            except Full:
                pass
    except Exception:
        pass


def flush_uart_history(timeout: float = 2.0) -> bool:
    """Wait until queued history before this marker has been written."""
    try:
        _ensure_history_worker()
        flushed = Event()
        _history_queue.put((None, None, flushed), timeout=max(0.0, float(timeout)))
        return flushed.wait(max(0.0, float(timeout)))
    except Exception:
        return False
