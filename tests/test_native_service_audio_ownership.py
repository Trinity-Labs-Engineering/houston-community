from __future__ import annotations

import subprocess
import signal
import tempfile
import threading
import unittest
from pathlib import Path
from unittest import mock

from plugins.native_service import NativeServiceBridge
from plugins.tuner.bridge import TunerServiceBridge


def _noop(*_args, **_kwargs):  # type: ignore[no-untyped-def]
    return None


def _empty(*_args, **_kwargs):  # type: ignore[no-untyped-def]
    return []


class _TestBridge(NativeServiceBridge):
    binary_env_var = "HOUSTON_TEST_BINARY"
    service_label = "test service"

    def __init__(self, root: Path) -> None:
        super().__init__(
            root,
            root / "logs",
            1.0,
            host_env_var="HOUSTON_TEST_HOST",
            port_env_var="HOUSTON_TEST_PORT",
            default_port=7799,
            log_filename="test.log",
        )

    def _launch_command(self) -> list[str]:
        return ["/bin/true"]


class NativeServiceAudioOwnershipTests(unittest.TestCase):
    def test_concurrent_ensure_requests_launch_only_one_process(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            bridge = _TestBridge(Path(temp_dir))
            process = mock.Mock(pid=12345)
            process.poll.return_value = None
            first_launch_entered = threading.Event()
            second_launch_entered = threading.Event()
            release_first_launch = threading.Event()
            service_ready = threading.Event()
            launch_count = 0
            launch_count_lock = threading.Lock()

            def popen(*_args, **_kwargs):  # type: ignore[no-untyped-def]
                nonlocal launch_count
                with launch_count_lock:
                    launch_count += 1
                    current_launch = launch_count
                if current_launch == 1:
                    first_launch_entered.set()
                    self.assertTrue(release_first_launch.wait(timeout=1.0))
                else:
                    second_launch_entered.set()
                service_ready.set()
                return process

            def healthcheck(*_args, **_kwargs):  # type: ignore[no-untyped-def]
                return {"ok": True} if service_ready.is_set() else None

            results: list[dict[str, object]] = []
            errors: list[BaseException] = []

            def ensure() -> None:
                try:
                    results.append(bridge.ensure_service())
                except BaseException as exc:  # pragma: no cover - surfaced below
                    errors.append(exc)

            with (
                mock.patch.object(bridge, "healthcheck", side_effect=healthcheck),
                mock.patch.object(subprocess, "Popen", side_effect=popen),
            ):
                first = threading.Thread(target=ensure)
                second = threading.Thread(target=ensure)
                first.start()
                self.assertTrue(first_launch_entered.wait(timeout=1.0))
                second.start()
                self.assertFalse(
                    second_launch_entered.wait(timeout=0.15),
                    "a concurrent ensure launched a second native process",
                )
                release_first_launch.set()
                first.join(timeout=1.0)
                second.join(timeout=1.0)

            self.assertFalse(first.is_alive() or second.is_alive())
            self.assertEqual(errors, [])
            self.assertEqual(launch_count, 1)
            self.assertEqual(len(results), 2)
            bridge._process = None
            bridge._close_log()

    def test_startup_timeout_terminates_partial_process_group(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            bridge = _TestBridge(Path(temp_dir))
            bridge._plugin_startup_timeout_seconds = 0.0
            process = mock.Mock(pid=12345)
            process.poll.return_value = None
            process.wait.return_value = 0
            with (
                mock.patch.object(bridge, "healthcheck", return_value=None),
                mock.patch.object(subprocess, "Popen", return_value=process),
                mock.patch("plugins.native_service.os.killpg") as killpg,
            ):
                with self.assertRaisesRegex(RuntimeError, "did not become ready"):
                    bridge.ensure_service()

            self.assertEqual(killpg.call_args_list, [
                mock.call(12345, signal.SIGTERM),
                mock.call(12345, signal.SIGKILL),
            ])
            self.assertIsNone(bridge.process)
            self.assertIsNone(bridge._log_handle)

    def test_shutdown_terminates_wrapper_and_service_process_group(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            bridge = _TestBridge(Path(temp_dir))
            process = mock.Mock(pid=12345)
            process.poll.return_value = None
            process.wait.side_effect = [subprocess.TimeoutExpired("xvfb-run", 3), 0]
            bridge._process = process
            with (
                mock.patch("plugins.native_service.urllib.request.urlopen", side_effect=OSError),
                mock.patch("plugins.native_service.os.killpg") as killpg,
            ):
                bridge.shutdown_service()
            self.assertEqual(killpg.call_args_list, [
                mock.call(12345, signal.SIGTERM),
                mock.call(12345, signal.SIGKILL),
            ])
            self.assertIsNone(bridge.process)

    def test_reaping_exited_wrapper_cleans_up_surviving_children(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            bridge = _TestBridge(Path(temp_dir))
            bridge._process = mock.Mock(pid=12345)
            bridge._process.poll.return_value = 0
            with mock.patch("plugins.native_service.os.killpg") as killpg:
                bridge.reap_process()
            killpg.assert_called_once_with(12345, signal.SIGKILL)
            self.assertIsNone(bridge.process)

    def test_tuner_command_cannot_autostart_jack(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            tuner = TunerServiceBridge(
                root,
                root / "logs",
                1.0,
                jack_port_exists=lambda _name: True,
                jack_connections=_empty,
                jack_connect_if_needed=_noop,
                jack_disconnect_if_needed=_noop,
                pre_guitarix_entry_ports=_empty,
                preferred_pre_guitarix_input_sources=_empty,
            )
            with mock.patch.object(
                tuner,
                "_resolve_binary_path",
                return_value=Path("/tmp/native-audio-service"),
            ):
                command = tuner._launch_command()
            self.assertNotIn("--autostart-jack", command)

    def test_native_child_environment_always_disables_jack_autostart(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            bridge = _TestBridge(Path(temp_dir))
            process = mock.Mock()
            process.poll.return_value = None
            with mock.patch.object(
                bridge,
                "healthcheck",
                side_effect=[None, {"ok": True}],
            ):
                with mock.patch.object(subprocess, "Popen", return_value=process) as popen:
                    result = bridge.ensure_service()

            self.assertTrue(result["health"]["ok"])
            self.assertEqual(popen.call_args.kwargs["env"]["JACK_NO_START_SERVER"], "1")
            bridge._close_log()

    def test_tuner_is_a_side_tap_not_a_guitarix_predecessor(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            available_ports = {
                "houston_tuner:signal_in",
                "houston_vl1_amp:in_0",
                "houston_vl2_amp:in_0",
            }
            connections = {
                "houston_tuner:signal_in": [],
                "houston_vl1_amp:in_0": ["houston_tuner:signal_out"],
                "houston_vl2_amp:in_0": ["houston_tuner:signal_out"],
            }

            def connect(source: str, target: str) -> None:
                connections.setdefault(target, [])
                if source not in connections[target]:
                    connections[target].append(source)

            def disconnect(source: str, target: str) -> None:
                if source in connections.get(target, []):
                    connections[target].remove(source)

            tuner = TunerServiceBridge(
                root,
                root / "logs",
                1.0,
                # The current analyser is input-only; no signal_out port exists.
                jack_port_exists=lambda name: name in available_ports,
                jack_connections=lambda target: list(connections.get(target, [])),
                jack_connect_if_needed=connect,
                jack_disconnect_if_needed=disconnect,
                pre_guitarix_entry_ports=lambda: [
                    "houston_vl1_amp:in_0",
                    "houston_vl2_amp:in_0",
                ],
                preferred_pre_guitarix_input_sources=lambda _excluded: [
                    "system:capture_1",
                    "system:capture_2",
                ],
            )
            with mock.patch.object(tuner, "healthcheck", return_value={"jack_client_name": "houston_tuner"}):
                routing = tuner.apply_routing()

            self.assertEqual(routing["topology"], "side-tap")
            self.assertFalse(routing["outputInCriticalPath"])
            self.assertNotIn("outputPort", routing)
            self.assertEqual(
                connections["houston_tuner:signal_in"],
                ["system:capture_1", "system:capture_2"],
            )
            self.assertEqual(connections["houston_vl1_amp:in_0"], ["system:capture_1"])
            self.assertEqual(connections["houston_vl2_amp:in_0"], ["system:capture_2"])

            # Real scenes can have crossed codec lanes and more than one
            # recorder playback input. A tuner must leave all of them intact.
            connections["houston_vl1_amp:in_0"] = ["system:capture_2", "recorder8:out_1"]
            connections["houston_vl2_amp:in_0"] = ["system:capture_1", "recorder8:out_2"]
            with mock.patch.object(tuner, "healthcheck", return_value={"jack_client_name": "houston_tuner"}):
                tuner.apply_routing()
                tuner._before_shutdown()
            self.assertEqual(connections["houston_vl1_amp:in_0"], ["system:capture_2", "recorder8:out_1"])
            self.assertEqual(connections["houston_vl2_amp:in_0"], ["system:capture_1", "recorder8:out_2"])


if __name__ == "__main__":
    unittest.main()
