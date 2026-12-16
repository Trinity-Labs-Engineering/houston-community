"""Small bounded event publisher for non-critical runtime diagnostics."""

from __future__ import annotations

from collections import deque
from threading import Condition, Thread
from typing import Any, Callable


class BoundedEventPublisher:
    """Deliver events off producer threads while keeping memory strictly bounded."""

    def __init__(self, name: str, *, max_pending: int = 128) -> None:
        self.name = str(name or "events")
        self.max_pending = max(1, int(max_pending))
        self._condition = Condition()
        self._pending: deque[dict[str, Any]] = deque()
        self._subscribers: set[Callable[[dict[str, Any]], None]] = set()
        self._dropped = 0
        self._dropped_authoritative = 0
        self._dropped_non_authoritative = 0
        self._stopping = False
        self._thread = Thread(target=self._run, name=f"houston-{self.name}", daemon=True)
        self._thread.start()

    def publish(self, event: dict[str, Any]) -> None:
        payload = dict(event)
        with self._condition:
            if self._stopping:
                return
            if len(self._pending) >= self.max_pending:
                incoming_authoritative = payload.get("authoritative") is True
                replacement_index = next(
                    (
                        index
                        for index, queued in enumerate(self._pending)
                        if queued.get("authoritative") is not True
                    ),
                    None,
                )
                if replacement_index is None and not incoming_authoritative:
                    self._dropped += 1
                    self._dropped_non_authoritative += 1
                    return
                if replacement_index is None:
                    dropped = self._pending.popleft()
                else:
                    dropped = self._pending[replacement_index]
                    del self._pending[replacement_index]
                self._dropped += 1
                if dropped.get("authoritative") is True:
                    self._dropped_authoritative += 1
                else:
                    self._dropped_non_authoritative += 1
            self._pending.append(payload)
            self._condition.notify()

    def subscribe(self, callback: Callable[[dict[str, Any]], None]) -> Callable[[], None]:
        with self._condition:
            if self._stopping:
                return lambda: None
            self._subscribers.add(callback)

        def unsubscribe() -> None:
            with self._condition:
                self._subscribers.discard(callback)

        return unsubscribe

    def status(self) -> dict[str, int]:
        with self._condition:
            return {
                "pendingCount": len(self._pending),
                "subscriberCount": len(self._subscribers),
                "dropped": self._dropped,
                "droppedAuthoritative": self._dropped_authoritative,
                "droppedNonAuthoritative": self._dropped_non_authoritative,
            }

    def _run(self) -> None:
        while True:
            with self._condition:
                while not self._pending and not self._stopping:
                    self._condition.wait()
                if self._stopping:
                    return
                event = self._pending.popleft()
                subscribers = tuple(self._subscribers)
            for callback in subscribers:
                try:
                    callback(dict(event))
                except Exception:
                    # Diagnostic delivery must never delay or fail a control.
                    pass

    def shutdown_service(self) -> None:
        with self._condition:
            self._pending.clear()
            self._subscribers.clear()
            self._stopping = True
            self._condition.notify_all()
        self._thread.join(timeout=1.0)
