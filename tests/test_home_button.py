from __future__ import annotations

import socket
import threading
import unittest
import uuid

from backend.home_button import HomeButtonService


class HomeButtonTests(unittest.TestCase):
    def test_delivers_only_home_datagrams_and_releases_address_on_shutdown(self):
        address = '\0houston-home-test-' + uuid.uuid4().hex
        service = HomeButtonService(address)
        received = []
        ready = threading.Event()
        unsubscribe = service.subscribe(lambda event: (received.append(event), ready.set()))
        try:
            with socket.socket(socket.AF_UNIX, socket.SOCK_DGRAM) as sender:
                sender.sendto(b'ignored', address)
                sender.sendto(b'home', address)
            self.assertTrue(ready.wait(1))
            self.assertEqual(received, [{'action': 'home'}])
            unsubscribe()
        finally:
            service.shutdown_service()
        replacement = HomeButtonService(address)
        replacement.shutdown_service()
