"""Bridge the system power-button service to connected Houston screens."""

from __future__ import annotations

import logging
import socket
import threading

from .event_bus import BoundedEventPublisher

HOME_BUTTON_ADDRESS = "\0artemis-houston-home"


class HomeButtonService:
    def __init__(self, address: str = HOME_BUTTON_ADDRESS) -> None:
        self._socket = socket.socket(socket.AF_UNIX, socket.SOCK_DGRAM)
        try:
            self._socket.bind(address)
            self._socket.settimeout(0.25)
        except OSError:
            self._socket.close()
            raise
        self._events = BoundedEventPublisher("home-button", max_pending=4)
        self._stopping = threading.Event()
        self._thread = threading.Thread(target=self._run, name="houston-home-button", daemon=True)
        self._thread.start()

    def subscribe(self, callback):
        return self._events.subscribe(callback)

    def _run(self) -> None:
        while not self._stopping.is_set():
            try:
                payload = self._socket.recv(16)
            except socket.timeout:
                continue
            except OSError:
                return
            if payload == b"home":
                self._events.publish({"action": "home"})

    def shutdown_service(self) -> None:
        self._stopping.set()
        self._thread.join(timeout=1)
        self._socket.close()
        self._events.shutdown_service()


def start_home_button_service(context) -> None:
    with context.runtime_services_lock:
        if "home-button" in context.runtime_services:
            return
        try:
            context.runtime_services["home-button"] = HomeButtonService()
        except OSError as exc:
            # Development platforms or a second backend must still start.
            logging.warning("Home button listener unavailable: %s", exc)
