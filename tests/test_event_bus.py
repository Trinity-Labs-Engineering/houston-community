from __future__ import annotations

import threading
import time
import unittest

from backend.event_bus import BoundedEventPublisher


class BoundedEventPublisherTests(unittest.TestCase):
    def test_authoritative_outcome_displaces_preview_when_queue_is_full(self) -> None:
        publisher = BoundedEventPublisher("test-priority", max_pending=2)
        callback_started = threading.Event()
        release_callback = threading.Event()
        delivered: list[str] = []

        def subscriber(event):  # type: ignore[no-untyped-def]
            delivered.append(str(event["name"]))
            if event["name"] == "blocker":
                callback_started.set()
                release_callback.wait(1.0)

        publisher.subscribe(subscriber)
        publisher.publish({"name": "blocker", "authoritative": False})
        self.assertTrue(callback_started.wait(0.5))
        publisher.publish({"name": "old-preview", "authoritative": False})
        publisher.publish({"name": "commit", "authoritative": True})
        publisher.publish({"name": "latest-preview", "authoritative": False})
        release_callback.set()
        deadline = time.monotonic() + 0.5
        while len(delivered) < 3 and time.monotonic() < deadline:
            time.sleep(0.005)
        status = publisher.status()
        publisher.shutdown_service()

        self.assertEqual(delivered, ["blocker", "commit", "latest-preview"])
        self.assertEqual(status["droppedAuthoritative"], 0)
        self.assertEqual(status["droppedNonAuthoritative"], 1)


if __name__ == "__main__":
    unittest.main()
