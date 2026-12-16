"""Bounded latest-value dispatch for high-rate UI control previews."""

from __future__ import annotations

from collections import OrderedDict, deque
from dataclasses import dataclass
from threading import Condition, Event, Thread
from time import monotonic
from typing import Any, Callable


_CONTROL_INTERACTION_ID_CHARS = 128
_CONTROL_ERROR_CHARS = 512


@dataclass
class _ControlJob:
    key: str
    action: Callable[[], Any]
    submitted_at: float
    interaction_id: str = ""
    sequence: int = 0
    done: Event | None = None


class LatestValueDispatcher:
    """Run at most one action plus one replacement for each control key."""

    def __init__(
        self,
        name: str,
        *,
        minimum_interval: float = 0.05,
        max_keys: int = 64,
        status_callback: Callable[[dict[str, Any]], None] | None = None,
    ) -> None:
        self.name = str(name or "controls")
        self.minimum_interval = max(0.0, float(minimum_interval))
        self.max_keys = max(1, int(max_keys))
        self._condition = Condition()
        self._pending: OrderedDict[str, _ControlJob] = OrderedDict()
        self._active_key = ""
        self._committing: set[str] = set()
        self._retired_interactions: dict[str, OrderedDict[str, int]] = {}
        self._latest_sequences: dict[str, OrderedDict[str, int]] = {}
        self._last_dispatch_at: dict[str, float] = {}
        self._last_status: dict[str, dict[str, Any]] = {}
        # Keep authoritative outcomes separate from the high-rate preview
        # status map.  A subsequent gesture preview may replace ``last`` for a
        # key, but it must not erase the evidence used by release audits.
        self._authoritative_history: deque[dict[str, Any]] = deque(
            maxlen=max(2, self.max_keys * 2)
        )
        self._history_keys: OrderedDict[str, None] = OrderedDict()
        self._accepted = 0
        self._dispatched = 0
        self._applied = 0  # Reserved for a future engine acknowledgement path.
        self._superseded = 0
        self._failed = 0
        self._committed = 0
        self._status_callback = status_callback
        self._stopping = False
        self._thread = Thread(target=self._run, name=f"houston-{self.name}", daemon=True)
        self._thread.start()

    def _touch_history_key_locked(self, key: str) -> None:
        self._history_keys.pop(key, None)
        self._history_keys[key] = None
        history_limit = self.max_keys * 2
        while len(self._history_keys) > history_limit:
            evicted = next(
                (
                    candidate
                    for candidate in self._history_keys
                    if candidate != self._active_key
                    and candidate not in self._pending
                    and candidate not in self._committing
                ),
                None,
            )
            if evicted is None:
                break
            self._history_keys.pop(evicted, None)
            self._retired_interactions.pop(evicted, None)
            self._latest_sequences.pop(evicted, None)
            self._last_dispatch_at.pop(evicted, None)
            self._last_status.pop(evicted, None)

    def _emit_terminal_status(self, status: dict[str, Any]) -> None:
        callback = self._status_callback
        if callback is None or not status.get("interactionId"):
            return
        try:
            callback(dict(status))
        except Exception:
            # Status reporting is diagnostic and must not fail a control.
            pass

    def _record_commit_rejection(
        self,
        key: str,
        interaction_id: str,
        sequence: int,
        error: str,
        requested_at: float,
    ) -> None:
        now = monotonic()
        terminal_status = {
            "key": key,
            "lane": self.name,
            "interactionId": interaction_id,
            "sequence": sequence,
            "state": "failed",
            "authoritative": True,
            "deliveryConfirmed": False,
            "error": str(error)[:_CONTROL_ERROR_CHARS],
            "dispatchMs": 0.0,
            "queueDelayMs": round((now - requested_at) * 1000.0, 3),
            "totalMs": round((now - requested_at) * 1000.0, 3),
            "monotonicSeconds": now,
        }
        with self._condition:
            self._failed += 1
            self._touch_history_key_locked(key)
            self._last_status[key] = terminal_status
            self._authoritative_history.append(dict(terminal_status))
            self._condition.notify_all()
        self._emit_terminal_status(terminal_status)

    def submit(
        self,
        key: str,
        action: Callable[[], Any],
        *,
        interaction_id: str = "",
        sequence: int = 0,
    ) -> dict[str, Any]:
        safe_key = str(key or "").strip()
        if not safe_key:
            raise ValueError("control queue key is required")
        job = _ControlJob(
            key=safe_key,
            action=action,
            submitted_at=monotonic(),
            interaction_id=str(interaction_id or "")[:_CONTROL_INTERACTION_ID_CHARS],
            sequence=max(0, int(sequence)),
        )
        with self._condition:
            if self._stopping:
                raise RuntimeError(f"{self.name} dispatcher is stopped")
            self._touch_history_key_locked(safe_key)
            retired = self._retired_interactions.get(safe_key, {})
            stale_interaction = bool(job.interaction_id and job.interaction_id in retired)
            latest_sequences = self._latest_sequences.get(safe_key, {})
            latest_sequence = latest_sequences.get(job.interaction_id) if job.interaction_id else None
            stale_sequence = latest_sequence is not None and job.sequence <= latest_sequence
            if safe_key in self._committing or stale_interaction or stale_sequence:
                self._superseded += 1
                self._last_status[safe_key] = {
                    "key": safe_key,
                    "interactionId": job.interaction_id,
                    "sequence": job.sequence,
                    "state": "superseded",
                    "error": "",
                    "queueDelayMs": 0.0,
                }
                return {
                    "accepted": False,
                    "lane": self.name,
                    "key": safe_key,
                    "active": False,
                    "pending": False,
                    "pendingCount": len(self._pending),
                    "interactionId": job.interaction_id,
                    "sequence": job.sequence,
                    "state": "superseded",
                }
            if job.interaction_id:
                latest = self._latest_sequences.setdefault(safe_key, OrderedDict())
                latest.pop(job.interaction_id, None)
                latest[job.interaction_id] = job.sequence
                while len(latest) > 32:
                    latest.popitem(last=False)
            previous = self._pending.pop(safe_key, None)
            if previous is not None:
                self._superseded += 1
                if previous.done is not None:
                    previous.done.set()
            elif len(self._pending) >= self.max_keys:
                _, evicted = self._pending.popitem(last=False)
                self._superseded += 1
                if evicted.done is not None:
                    evicted.done.set()
            self._pending[safe_key] = job
            self._accepted += 1
            self._condition.notify_all()
            return {
                "accepted": True,
                "lane": self.name,
                "key": safe_key,
                "active": self._active_key == safe_key,
                "pending": True,
                "pendingCount": len(self._pending),
                "interactionId": job.interaction_id,
                "sequence": job.sequence,
            }

    def _next_job(self) -> tuple[_ControlJob | None, float | None]:
        now = monotonic()
        next_wait: float | None = None
        for key, job in self._pending.items():
            due_at = self._last_dispatch_at.get(key, 0.0) + self.minimum_interval
            if due_at <= now:
                self._pending.pop(key)
                return job, None
            wait = max(0.0, due_at - now)
            next_wait = wait if next_wait is None else min(next_wait, wait)
        return None, next_wait

    def _run(self) -> None:
        while True:
            with self._condition:
                while not self._pending and not self._stopping:
                    self._condition.wait()
                if self._stopping and not self._pending:
                    return
                job, wait = self._next_job()
                if job is None:
                    self._condition.wait(timeout=wait)
                    continue
                self._active_key = job.key

            error = ""
            started_at = monotonic()
            try:
                job.action()
            except Exception as exc:
                error = str(exc)[:_CONTROL_ERROR_CHARS]

            finished_at = monotonic()
            with self._condition:
                self._last_dispatch_at[job.key] = finished_at
                self._active_key = ""
                self._touch_history_key_locked(job.key)
                if error:
                    self._failed += 1
                else:
                    self._dispatched += 1
                terminal_status = {
                    "key": job.key,
                    "lane": self.name,
                    "interactionId": job.interaction_id,
                    "sequence": job.sequence,
                    "state": "failed" if error else "dispatched",
                    "authoritative": False,
                    "deliveryConfirmed": False,
                    "error": error,
                    "queueDelayMs": round((started_at - job.submitted_at) * 1000.0, 3),
                    "dispatchMs": round((finished_at - started_at) * 1000.0, 3),
                    "monotonicSeconds": finished_at,
                }
                self._last_status[job.key] = terminal_status
                if job.done is not None:
                    job.done.set()
                self._condition.notify_all()
            self._emit_terminal_status(terminal_status)

    def status(self) -> dict[str, Any]:
        with self._condition:
            return {
                "lane": self.name,
                "activeKey": self._active_key,
                "committingKeys": sorted(self._committing),
                "pendingKeys": list(self._pending.keys()),
                "pendingCount": len(self._pending),
                "accepted": self._accepted,
                "dispatched": self._dispatched,
                "applied": self._applied,
                "committed": self._committed,
                "superseded": self._superseded,
                "failed": self._failed,
                "trackedKeyCount": len(self._history_keys),
                "last": dict(self._last_status),
                "recentAuthoritative": [dict(item) for item in self._authoritative_history],
            }

    def wait_idle(self, timeout: float = 2.0) -> bool:
        deadline = monotonic() + max(0.0, float(timeout))
        with self._condition:
            while self._active_key or self._pending or self._committing:
                remaining = deadline - monotonic()
                if remaining <= 0:
                    return False
                self._condition.wait(timeout=remaining)
            return True

    def run_commit(
        self,
        key: str,
        action: Callable[[], Any],
        *,
        interaction_id: str = "",
        sequence: int = 0,
        timeout: float | None = None,
    ) -> Any:
        """Fence previews, run one authoritative action, then reopen the key."""
        safe_key = str(key or "").strip()
        if not safe_key:
            raise ValueError("control queue key is required")
        deadline = None if timeout is None else monotonic() + max(0.0, float(timeout))
        safe_interaction_id = str(interaction_id or "")[:_CONTROL_INTERACTION_ID_CHARS]
        safe_sequence = max(0, int(sequence))
        requested_at = monotonic()
        with self._condition:
            if self._stopping:
                raise RuntimeError(f"{self.name} dispatcher is stopped")
            self._touch_history_key_locked(safe_key)
            while safe_key in self._committing:
                if deadline is None:
                    self._condition.wait()
                    continue
                remaining = deadline - monotonic()
                if remaining <= 0:
                    message = f"Timed out waiting for control commit: {safe_key}"
                    self._record_commit_rejection(
                        safe_key, safe_interaction_id, safe_sequence, message, requested_at
                    )
                    raise TimeoutError(message)
                self._condition.wait(timeout=remaining)
            retired = self._retired_interactions.get(safe_key, {})
            if safe_interaction_id and safe_interaction_id in retired:
                message = f"Control interaction is already committed: {safe_key} ({safe_interaction_id})"
                self._record_commit_rejection(
                    safe_key, safe_interaction_id, safe_sequence, message, requested_at
                )
                raise ValueError(message)
            latest_sequence = self._latest_sequences.get(safe_key, {}).get(safe_interaction_id)
            if latest_sequence is not None and safe_sequence < latest_sequence:
                message = f"Stale control commit sequence for {safe_key}: {safe_sequence} < {latest_sequence}"
                self._record_commit_rejection(
                    safe_key, safe_interaction_id, safe_sequence, message, requested_at
                )
                raise ValueError(message)
            self._committing.add(safe_key)
            pending = self._pending.pop(safe_key, None)
            if pending is not None:
                self._superseded += 1
                if pending.done is not None:
                    pending.done.set()
            while self._active_key == safe_key:
                if deadline is None:
                    self._condition.wait()
                    continue
                remaining = deadline - monotonic()
                if remaining <= 0:
                    self._committing.discard(safe_key)
                    self._condition.notify_all()
                    message = f"Timed out draining preview control: {safe_key}"
                    self._record_commit_rejection(
                        safe_key, safe_interaction_id, safe_sequence, message, requested_at
                    )
                    raise TimeoutError(message)
                self._condition.wait(timeout=remaining)

        error = ""
        succeeded = False
        result: Any = None
        started_at = monotonic()
        try:
            result = action()
            succeeded = True
            return result
        except BaseException as exc:
            error = (str(exc) or type(exc).__name__)[:_CONTROL_ERROR_CHARS]
            raise
        finally:
            finished_at = monotonic()
            uart_acknowledged = False
            uart_acknowledgement_ms: float | None = None
            uart_acknowledged_at: float | None = None
            if succeeded and isinstance(result, dict):
                firmware_result = result.get("firmware")
                candidates = (
                    [firmware_result]
                    if isinstance(firmware_result, dict)
                    else firmware_result
                    if isinstance(firmware_result, list)
                    else [result]
                )
                acknowledgements = [
                    item
                    for item in candidates
                    if isinstance(item, dict) and item.get("uartAcknowledged") is True
                ]
                acknowledgement_values = [
                    float(item["uartAcknowledgementMs"])
                    for item in acknowledgements
                    if isinstance(item.get("uartAcknowledgementMs"), (int, float))
                    and not isinstance(item.get("uartAcknowledgementMs"), bool)
                ]
                acknowledgement_times = [
                    float(item["uartAcknowledgedMonotonicSeconds"])
                    for item in acknowledgements
                    if isinstance(item.get("uartAcknowledgedMonotonicSeconds"), (int, float))
                    and not isinstance(item.get("uartAcknowledgedMonotonicSeconds"), bool)
                ]
                uart_acknowledged = bool(acknowledgements) and len(acknowledgements) == len(candidates)
                if uart_acknowledged and len(acknowledgement_values) == len(acknowledgements):
                    uart_acknowledgement_ms = max(acknowledgement_values)
                if uart_acknowledged and len(acknowledgement_times) == len(acknowledgements):
                    uart_acknowledged_at = max(acknowledgement_times)
            with self._condition:
                self._committing.discard(safe_key)
                self._touch_history_key_locked(safe_key)
                if safe_interaction_id:
                    retired = self._retired_interactions.setdefault(safe_key, OrderedDict())
                    retired.pop(safe_interaction_id, None)
                    retired[safe_interaction_id] = safe_sequence
                    while len(retired) > 16:
                        retired.popitem(last=False)
                    latest = self._latest_sequences.setdefault(safe_key, OrderedDict())
                    latest.pop(safe_interaction_id, None)
                    latest[safe_interaction_id] = safe_sequence
                    while len(latest) > 32:
                        latest.popitem(last=False)
                if not succeeded:
                    self._failed += 1
                else:
                    self._committed += 1
                    self._dispatched += 1
                terminal_status = {
                    "key": safe_key,
                    "lane": self.name,
                    "interactionId": safe_interaction_id,
                    "sequence": safe_sequence,
                    "state": "dispatched" if succeeded else "failed",
                    "authoritative": True,
                    # Only an explicit ACP response confirms delivery.  A
                    # successful Guitarix RPC remains truthfully "dispatched"
                    # and is never relabelled as engine-applied.
                    "deliveryConfirmed": uart_acknowledged,
                    "error": error,
                    "queueDelayMs": round((started_at - requested_at) * 1000.0, 3),
                    "dispatchMs": round((finished_at - started_at) * 1000.0, 3),
                    "totalMs": round((finished_at - requested_at) * 1000.0, 3),
                    "uartAcknowledged": uart_acknowledged,
                    "uartAcknowledgementMs": uart_acknowledgement_ms,
                    "uartAcknowledgedMonotonicSeconds": uart_acknowledged_at,
                    "monotonicSeconds": finished_at,
                }
                self._last_status[safe_key] = terminal_status
                self._authoritative_history.append(dict(terminal_status))
                self._condition.notify_all()
            self._emit_terminal_status(terminal_status)

    def discard_and_wait(self, key: str, timeout: float = 1.0) -> bool:
        """Compatibility fence used by older callers and tests."""
        try:
            self.run_commit(key, lambda: None, timeout=timeout)
            return True
        except TimeoutError:
            return False

    def shutdown_service(self) -> None:
        with self._condition:
            self._pending.clear()
            self._stopping = True
            self._condition.notify_all()
        # Guitarix has a one-second transaction deadline; allow the active
        # action to observe that deadline and unwind before declaring shutdown.
        self._thread.join(timeout=2.0)
