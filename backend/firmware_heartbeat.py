"""Periodic ACP sign-of-life checks and shared UART recovery."""

from __future__ import annotations

import os
import threading
import time
from copy import deepcopy
from typing import Any, Callable

from .artemis_acp_runtime import ping_firmware, restart_firmware_connection
from .uart_history import append_uart_history


def _env_float(name: str, default: float, minimum: float, maximum: float) -> float:
    try:
        value = float(os.getenv(name, str(default)))
    except (TypeError, ValueError):
        value = float(default)
    return max(minimum, min(maximum, value))


def _env_int(name: str, default: int, minimum: int, maximum: int) -> int:
    try:
        value = int(os.getenv(name, str(default)))
    except (TypeError, ValueError):
        value = int(default)
    return max(minimum, min(maximum, value))


class FirmwareHeartbeat:
    """PING firmware regularly and recreate the UART owner when it stops."""

    def __init__(
        self,
        *,
        interval_seconds: float | None = None,
        probe: Callable[[], Any] | None = None,
        restart: Callable[[], Any] | None = None,
    ) -> None:
        self._interval_seconds = (
            _env_float("HOUSTON_FIRMWARE_HEARTBEAT_SECONDS", 5.0, 1.0, 300.0)
            if interval_seconds is None
            else max(0.01, float(interval_seconds))
        )
        timeout = _env_float("HOUSTON_FIRMWARE_HEARTBEAT_TIMEOUT_SECONDS", 0.25, 0.05, 5.0)
        retries = _env_int("HOUSTON_FIRMWARE_HEARTBEAT_RETRIES", 1, 0, 5)
        self._probe = probe or (lambda: ping_firmware(timeout=timeout, retries=retries, history=False))
        self._restart = restart or (
            lambda: restart_firmware_connection(timeout=timeout, retries=retries)
        )
        self._stop = threading.Event()
        self._lock = threading.RLock()
        self._thread: threading.Thread | None = None
        self._status: dict[str, Any] = {
            "responding": None,
            "checkedAt": 0.0,
            "lastError": "",
            "recoveries": 0,
            "intervalSeconds": self._interval_seconds,
        }

    def status(self) -> dict[str, Any]:
        with self._lock:
            return deepcopy(self._status)

    def check_once(self) -> bool:
        try:
            self._probe()
        except Exception as first_error:
            with self._lock:
                was_responding = self._status["responding"]
                self._status.update(
                    responding=False,
                    checkedAt=time.time(),
                    lastError=str(first_error),
                )
            if was_responding is not False:
                append_uart_history("firmware_heartbeat.unavailable", error=str(first_error))

            try:
                self._restart()
            except Exception as recovery_error:
                with self._lock:
                    self._status.update(
                        responding=False,
                        checkedAt=time.time(),
                        lastError=str(recovery_error),
                    )
                return False

            with self._lock:
                self._status.update(
                    responding=True,
                    checkedAt=time.time(),
                    lastError="",
                    recoveries=int(self._status["recoveries"]) + 1,
                )
                recoveries = int(self._status["recoveries"])
            append_uart_history("firmware_heartbeat.recovered", recoveries=recoveries)
            return True

        with self._lock:
            recovered_without_reset = self._status["responding"] is False
            self._status.update(responding=True, checkedAt=time.time(), lastError="")
        if recovered_without_reset:
            append_uart_history("firmware_heartbeat.online")
        return True

    def _run(self) -> None:
        while not self._stop.is_set():
            started = time.monotonic()
            self.check_once()
            remaining = self._interval_seconds - (time.monotonic() - started)
            self._stop.wait(max(0.0, remaining))

    def start(self) -> None:
        with self._lock:
            if self._thread is not None and self._thread.is_alive():
                return
            self._stop.clear()
            self._thread = threading.Thread(
                target=self._run,
                name="houston-firmware-heartbeat",
                daemon=True,
            )
            self._thread.start()

    def shutdown_service(self) -> None:
        self._stop.set()
        with self._lock:
            thread = self._thread
            self._thread = None
        if thread is not None and thread is not threading.current_thread():
            thread.join(timeout=2.0)


def start_firmware_heartbeat(context: Any) -> FirmwareHeartbeat:
    """Register one heartbeat in the BackendContext service lifecycle."""

    service_key = "firmware-heartbeat"
    with context.runtime_services_lock:
        existing = context.runtime_services.get(service_key)
        if isinstance(existing, FirmwareHeartbeat):
            return existing
        heartbeat = FirmwareHeartbeat()
        context.runtime_services[service_key] = heartbeat
    heartbeat.start()
    return heartbeat
