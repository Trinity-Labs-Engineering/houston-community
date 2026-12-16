from __future__ import annotations

from pathlib import Path
import tempfile
import unittest
from unittest import mock

from backend import rpc as backend_rpc
from backend.rpc import BackendContext
from plugins.spectrum import SpectrumServiceBridge


class SpectrumBridgeTests(unittest.TestCase):
    def test_meter_port_collision_cannot_start_or_stop_the_meter(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_dir:
            root = Path(temporary_dir)
            bridge = SpectrumServiceBridge(
                root, root / "logs", 5.0,
                jack_list_ports=lambda: [], jack_connections=lambda _port: [],
                jack_connect_if_needed=lambda _source, _target: None,
                jack_disconnect_if_needed=lambda _source, _target: None,
                source_ports=lambda: ([], "test"),
            )
            with (
                mock.patch.object(bridge, "healthcheck", return_value={"ok": True, "service": "houston-meter"}),
                mock.patch("plugins.native_service.subprocess.Popen") as popen,
                mock.patch("plugins.native_service.urllib.request.urlopen") as urlopen,
            ):
                with self.assertRaisesRegex(RuntimeError, "houston-meter.*artemis-spectrum"):
                    bridge.ensure_service()
                bridge.shutdown_service()
            popen.assert_not_called()
            urlopen.assert_not_called()

    def test_spectrum_default_does_not_collide_with_audio_meters(self) -> None:
        from bin.launch.audio_stack import DEFAULT_METER_PORT_PRE, DEFAULT_METER_PORT_POST
        with tempfile.TemporaryDirectory() as temporary_dir:
            root = Path(temporary_dir)
            bridge = SpectrumServiceBridge(
                root, root / "logs", 5.0,
                jack_list_ports=lambda: [], jack_connections=lambda _port: [],
                jack_connect_if_needed=lambda _source, _target: None,
                jack_disconnect_if_needed=lambda _source, _target: None,
                source_ports=lambda: ([], "test"),
            )
            self.assertNotIn(bridge._port, (DEFAULT_METER_PORT_PRE, DEFAULT_METER_PORT_POST, 7714, 7715))

    def test_http_readiness_does_not_wait_for_audio_before_routing(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_dir:
            root = Path(temporary_dir)
            bridge = SpectrumServiceBridge(
                root, root / "logs", 5.0,
                jack_list_ports=lambda: [], jack_connections=lambda _port: [],
                jack_connect_if_needed=lambda _source, _target: None,
                jack_disconnect_if_needed=lambda _source, _target: None,
                source_ports=lambda: ([], "test"),
            )
            with mock.patch("plugins.native_service.urllib.request.urlopen") as urlopen:
                urlopen.return_value.__enter__.return_value.read.return_value = b'{"ok": true}'
                self.assertEqual(bridge.healthcheck(), {"ok": True})
            self.assertEqual(urlopen.call_count, 1)
            self.assertEqual(urlopen.call_args.args[0].full_url, "http://127.0.0.1:7716/health")

    def test_routing_failure_does_not_hide_healthy_service_endpoint(self) -> None:
        service = mock.Mock()
        service.ensure_service.return_value = {
            "apiUrl": "http://127.0.0.1:7716",
            "health": {"ok": True},
        }
        service.configure_routing.side_effect = RuntimeError("JACK inputs are still settling")
        with mock.patch("backend.rpc._spectrum_service", return_value=service):
            result = backend_rpc._method_plugin_spectrum_ensure(BackendContext(data_root=tempfile.mkdtemp()), {})

        self.assertEqual(result["spectrum"]["apiUrl"], "http://127.0.0.1:7716")
        self.assertTrue(result["spectrum"]["health"]["ok"])
        self.assertEqual(result["spectrum"]["routingError"], "JACK inputs are still settling")

    def test_uses_active_virtual_outputs_when_virtuals_are_enabled(self) -> None:
        context = BackendContext(data_root=tempfile.mkdtemp())
        session = mock.Mock()
        session.status.return_value = {"virtualLoop1Enabled": False, "virtualLoop2Enabled": True}
        with (
            mock.patch("backend.rpc.resident_audio_session", return_value=session),
            mock.patch("backend.rpc._post_guitarix_output_ports", return_value=["gx-vl1:out", "gx-vl2:out"]),
        ):
            sources, topology = backend_rpc._spectrum_source_ports(context)

        self.assertEqual(sources, ["gx-vl2:out"])
        self.assertEqual(topology, "post-guitarix-side-tap")

    def test_can_target_one_virtual_output_while_both_are_enabled(self) -> None:
        context = BackendContext(data_root=tempfile.mkdtemp())
        session = mock.Mock()
        session.status.return_value = {"virtualLoop1Enabled": True, "virtualLoop2Enabled": True}
        with (
            mock.patch("backend.rpc.resident_audio_session", return_value=session),
            mock.patch("backend.rpc._post_guitarix_output_ports", return_value=["gx-vl1:out", "gx-vl2:out"]),
        ):
            sources, topology = backend_rpc._spectrum_source_ports(context, "secondary")

        self.assertEqual(sources, ["gx-vl2:out"])
        self.assertEqual(topology, "post-guitarix-secondary-side-tap")

    def test_targeted_ensure_passes_one_loop_source_to_the_bridge(self) -> None:
        context = BackendContext(data_root=tempfile.mkdtemp())
        service = mock.Mock()
        service.ensure_service.return_value = {
            "apiUrl": "http://127.0.0.1:7716",
            "health": {"ok": True},
        }
        service.configure_routing.return_value = {"topology": "test"}
        with (
            mock.patch("backend.rpc._spectrum_service", return_value=service),
            mock.patch(
                "backend.rpc._spectrum_source_ports",
                return_value=(["gx-vl1:out"], "post-guitarix-primary-side-tap"),
            ) as source_ports,
        ):
            backend_rpc._method_plugin_spectrum_ensure(context, {"stackId": "loop1"})

        source_ports.assert_called_once_with(context, "primary")
        service.configure_routing.assert_called_once_with(
            source_override=(["gx-vl1:out"], "post-guitarix-primary-side-tap"),
        )

    def test_uses_system_inputs_when_virtuals_are_disabled(self) -> None:
        context = BackendContext(data_root=tempfile.mkdtemp())
        session = mock.Mock()
        session.status.return_value = {"virtualLoop1Enabled": False, "virtualLoop2Enabled": False}
        with (
            mock.patch("backend.rpc.resident_audio_session", return_value=session),
            mock.patch(
                "backend.rpc._preferred_pre_guitarix_input_sources",
                return_value=["system:capture_1", "system:capture_2"],
            ),
        ):
            sources, topology = backend_rpc._spectrum_source_ports(context)

        self.assertEqual(sources, ["system:capture_1", "system:capture_2"])
        self.assertEqual(topology, "system-input-side-tap")

    def test_routes_final_sources_as_a_side_tap(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_dir:
            root = Path(temporary_dir)
            connections = {
                "Artemis Spectrum:in_1": ["system:capture_1"],
                "Artemis Spectrum:in_2": [],
                "Artemis Spectrum:out_1": ["system:playback_2"],
            }
            connected: list[tuple[str, str]] = []
            disconnected: list[tuple[str, str]] = []
            bridge = SpectrumServiceBridge(
                root,
                root / "logs",
                5.0,
                jack_list_ports=lambda: [
                    "gx_head_fx:out_0",
                    "gx_head_fx:out_1",
                    "Artemis Spectrum:in_2",
                    "Artemis Spectrum:out_1",
                    "Artemis Spectrum:in_1",
                ],
                jack_connections=lambda port: list(connections.get(port, [])),
                jack_connect_if_needed=lambda source, target: connected.append((source, target)),
                jack_disconnect_if_needed=lambda source, target: disconnected.append((source, target)),
                source_ports=lambda: (["gx_head_fx:out_0", "gx_head_fx:out_1"], "post-guitarix-side-tap"),
            )

            routing = bridge.apply_routing()

            self.assertEqual(routing["topology"], "post-guitarix-side-tap")
            self.assertFalse(routing["outputInCriticalPath"])
            self.assertEqual(
                connected,
                [
                    ("gx_head_fx:out_0", "Artemis Spectrum:in_1"),
                    ("gx_head_fx:out_1", "Artemis Spectrum:in_2"),
                ],
            )
            self.assertEqual(disconnected, [
                ("Artemis Spectrum:out_1", "system:playback_2"),
                ("system:capture_1", "Artemis Spectrum:in_1"),
            ])
            self.assertEqual(routing["disconnectedOutputRoutes"], [
                ["Artemis Spectrum:out_1", "system:playback_2"],
            ])

    def test_targeted_routing_disconnects_the_unused_analyser_input(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_dir:
            root = Path(temporary_dir)
            connections = {
                "Artemis Spectrum:in_1": ["gx-vl1:out"],
                "Artemis Spectrum:in_2": ["gx-vl2:out"],
            }
            connected: list[tuple[str, str]] = []
            disconnected: list[tuple[str, str]] = []
            bridge = SpectrumServiceBridge(
                root,
                root / "logs",
                5.0,
                jack_list_ports=lambda: ["Artemis Spectrum:in_1", "Artemis Spectrum:in_2"],
                jack_connections=lambda port: list(connections.get(port, [])),
                jack_connect_if_needed=lambda source, target: connected.append((source, target)),
                jack_disconnect_if_needed=lambda source, target: disconnected.append((source, target)),
                source_ports=lambda: (["gx-vl1:out", "gx-vl2:out"], "all-loops"),
            )

            routing = bridge.apply_routing(
                source_override=(["gx-vl2:out"], "post-guitarix-secondary-side-tap"),
            )

            self.assertEqual(connected, [("gx-vl2:out", "Artemis Spectrum:in_1")])
            self.assertEqual(disconnected, [
                ("gx-vl2:out", "Artemis Spectrum:in_2"),
                ("gx-vl1:out", "Artemis Spectrum:in_1"),
            ])
            self.assertEqual(routing["sourcePorts"], ["gx-vl2:out"])
            self.assertEqual(routing["inputPorts"], ["Artemis Spectrum:in_1"])

    def test_launch_is_headless(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_dir:
            root = Path(temporary_dir)
            binary = root / "Artemis Spectrum"
            binary.touch(mode=0o755)
            bridge = SpectrumServiceBridge(
                root,
                root / "logs",
                5.0,
                jack_list_ports=lambda: [],
                jack_connections=lambda _port: [],
                jack_connect_if_needed=lambda _source, _target: None,
                jack_disconnect_if_needed=lambda _source, _target: None,
                source_ports=lambda: ([], "system-input-side-tap"),
            )

            with mock.patch.object(bridge, "_resolve_binary_path", return_value=binary):
                command = bridge._launch_command()

            self.assertIn("ARTEMIS_SPECTRUM_HEADLESS=1", command)
            self.assertEqual(command[-1], str(binary))


if __name__ == "__main__":
    unittest.main()
