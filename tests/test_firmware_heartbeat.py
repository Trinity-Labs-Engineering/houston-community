from __future__ import annotations

import threading
import time
import unittest
from types import SimpleNamespace
from unittest import mock

from backend.firmware_heartbeat import FirmwareHeartbeat, start_firmware_heartbeat


class FirmwareHeartbeatTests(unittest.TestCase):
    def test_failed_ping_restarts_connection_and_reports_recovery(self) -> None:
        probe = mock.Mock(side_effect=RuntimeError("no ACP response"))
        restart = mock.Mock(return_value={"port": "/dev/test-uart"})
        heartbeat = FirmwareHeartbeat(interval_seconds=5, probe=probe, restart=restart)

        with mock.patch("backend.firmware_heartbeat.append_uart_history") as history:
            result = heartbeat.check_once()

        self.assertTrue(result)
        restart.assert_called_once_with()
        self.assertTrue(heartbeat.status()["responding"])
        self.assertEqual(heartbeat.status()["recoveries"], 1)
        self.assertEqual(
            [call.args[0] for call in history.call_args_list],
            ["firmware_heartbeat.unavailable", "firmware_heartbeat.recovered"],
        )

    def test_failed_restart_stays_offline_and_retries_on_next_check(self) -> None:
        probe = mock.Mock(side_effect=RuntimeError("no response"))
        restart = mock.Mock(side_effect=[RuntimeError("still offline"), {"port": "/dev/test-uart"}])
        heartbeat = FirmwareHeartbeat(interval_seconds=5, probe=probe, restart=restart)

        with mock.patch("backend.firmware_heartbeat.append_uart_history"):
            self.assertFalse(heartbeat.check_once())
            self.assertTrue(heartbeat.check_once())

        self.assertEqual(restart.call_count, 2)
        self.assertTrue(heartbeat.status()["responding"])
        self.assertEqual(heartbeat.status()["recoveries"], 1)

    def test_registered_service_stops_with_context_lifecycle(self) -> None:
        context = SimpleNamespace(runtime_services={}, runtime_services_lock=threading.RLock())
        with (
            mock.patch("backend.firmware_heartbeat.ping_firmware", return_value={}),
            mock.patch("backend.firmware_heartbeat.append_uart_history"),
        ):
            heartbeat = start_firmware_heartbeat(context)
            deadline = time.monotonic() + 1.0
            while heartbeat.status()["responding"] is None and time.monotonic() < deadline:
                time.sleep(0.01)
            heartbeat.shutdown_service()

        self.assertIs(context.runtime_services["firmware-heartbeat"], heartbeat)
        self.assertTrue(heartbeat.status()["responding"])


if __name__ == "__main__":
    unittest.main()
