from __future__ import annotations

import threading
import unittest

from backend.priority_lock import PriorityRLock


class PriorityLockTests(unittest.TestCase):
    def test_routes_pass_queued_cosmetics_and_preserve_fifo(self):
        lock = PriorityRLock()
        applied = []
        workers = []

        def command(name, route):
            lock.acquire(route=route)
            try:
                applied.append(name)
                # Nested ACP borrowing must never deadlock even with pending
                # priority requests from other threads.
                with lock:
                    pass
            finally:
                lock.release()

        with lock:
            for name, route in (("led", False), ("display", False),
                                ("prepare", True), ("commit", True)):
                worker = threading.Thread(target=command, args=(name, route), daemon=True)
                workers.append(worker)
                worker.start()
                with lock._condition:
                    self.assertTrue(lock._condition.wait_for(
                        lambda: len(lock._routes) + len(lock._ordinary) == len(workers),
                        timeout=2,
                    ))
            # The current owner may reenter despite pending route commands.
            with lock.route():
                self.assertEqual(applied, [])
        for worker in workers:
            worker.join(timeout=2)
            self.assertFalse(worker.is_alive())
        self.assertEqual(applied, ["prepare", "commit", "led", "display"])

    def test_failed_command_releases_lock_and_unowned_release_is_rejected(self):
        lock = PriorityRLock()
        with self.assertRaisesRegex(RuntimeError, "failed command"):
            with lock.route():
                raise RuntimeError("failed command")
        with lock:
            pass
        with self.assertRaisesRegex(RuntimeError, "unowned"):
            lock.release()
