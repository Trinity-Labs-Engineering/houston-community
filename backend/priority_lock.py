"""Reentrant UART ownership with priority for queued audio route commands."""

from collections import deque
from contextlib import contextmanager
from threading import Condition, get_ident


class PriorityRLock:
    """Serialize commands, serving queued routes before ordinary UART work.

    An in-flight command always finishes. Reentry by its owner cannot wait on
    another thread: legacy callers also take this lock around the ACP context.
    Waiters of the same priority are served in arrival order.
    """

    def __init__(self) -> None:
        self._condition = Condition()
        self._owner: int | None = None
        self._depth = 0
        self._routes: deque[object] = deque()
        self._ordinary: deque[object] = deque()

    def acquire(self, *, route: bool = False) -> bool:
        owner = get_ident()
        with self._condition:
            if self._owner == owner:
                self._depth += 1
                return True
            queue = self._routes if route else self._ordinary
            ticket = object()
            queue.append(ticket)
            # Notify observers as well as owners waiting on this condition.
            self._condition.notify_all()
            try:
                while (
                    self._owner is not None
                    or queue[0] is not ticket
                    or (not route and self._routes)
                ):
                    self._condition.wait()
                queue.popleft()
                self._owner = owner
                self._depth = 1
                return True
            except BaseException:
                queue.remove(ticket)
                self._condition.notify_all()
                raise

    def release(self) -> None:
        with self._condition:
            if self._owner != get_ident():
                raise RuntimeError("cannot release unowned UART lock")
            self._depth -= 1
            if not self._depth:
                self._owner = None
                self._condition.notify_all()

    def __enter__(self):
        self.acquire()
        return self

    def __exit__(self, *_exc) -> None:
        self.release()

    @contextmanager
    def route(self):
        self.acquire(route=True)
        try:
            yield self
        finally:
            self.release()
