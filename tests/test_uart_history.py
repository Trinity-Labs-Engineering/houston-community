from __future__ import annotations

import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest import mock

from backend import uart_history


class UartHistoryTests(unittest.TestCase):
    def test_async_entries_capture_nested_transition_context_before_queueing(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            log_path = Path(temp_dir) / "uart-history.jsonl"
            with mock.patch.dict(os.environ, {"HOUSTON_UART_HISTORY_LOG": str(log_path)}):
                with uart_history.transition_history_context(transitionId="switch-1", slot=2):
                    uart_history.append_uart_history_async("activation.begin")
                    with uart_history.transition_history_context(activationId=7):
                        uart_history.append_uart_history_async("firmware_route_prepare.begin")
                    uart_history.append_uart_history_async("activation.end")
                uart_history.append_uart_history_async("unrelated")
                self.assertTrue(uart_history.flush_uart_history(timeout=2.0))
            entries = [json.loads(line) for line in log_path.read_text().splitlines()]
            self.assertEqual([e.get("transitionId") for e in entries],
                             ["switch-1", "switch-1", "switch-1", None])
            self.assertEqual([e.get("activationId") for e in entries], [None, 7, None, None])
            self.assertTrue(all(isinstance(e["monotonicNs"], int) for e in entries))

    def test_history_rotates_to_a_bounded_number_of_bounded_files(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            log_path = Path(temp_dir) / "uart-history.jsonl"
            with mock.patch.dict(os.environ, {"HOUSTON_UART_HISTORY_LOG": str(log_path)}):
                with mock.patch.object(uart_history, "UART_HISTORY_MAX_BYTES", 1024):
                    with mock.patch.object(uart_history, "UART_HISTORY_BACKUP_COUNT", 2):
                        with mock.patch.object(uart_history, "UART_HISTORY_ENTRY_MAX_BYTES", 512):
                            for index in range(40):
                                uart_history.append_uart_history(
                                    "firmware_mixer.success",
                                    sequence=index,
                                    detail="x" * 120,
                                )

            files = [log_path, Path(f"{log_path}.1"), Path(f"{log_path}.2")]
            self.assertTrue(all(path.exists() for path in files))
            self.assertFalse(Path(f"{log_path}.3").exists())
            for path in files:
                self.assertLessEqual(path.stat().st_size, 1024)
                for line in path.read_text(encoding="utf-8").splitlines():
                    self.assertIsInstance(json.loads(line), dict)

    def test_flush_waits_for_async_history_tail(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            log_path = Path(temp_dir) / "uart-history.jsonl"
            with mock.patch.dict(os.environ, {"HOUSTON_UART_HISTORY_LOG": str(log_path)}):
                uart_history.append_uart_history_async(
                    "firmware_mixer.success",
                    interactionId="gesture-final",
                )
                self.assertTrue(uart_history.flush_uart_history(timeout=1.0))

            records = [
                json.loads(line)
                for line in log_path.read_text(encoding="utf-8").splitlines()
            ]
            self.assertEqual(records[-1]["interactionId"], "gesture-final")


if __name__ == "__main__":
    unittest.main()
