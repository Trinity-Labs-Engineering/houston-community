from __future__ import annotations

from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest
from unittest import mock

from backend import rpc as backend_rpc
from backend.rpc import BackendContext
from plugins.compressor import CompressorServiceBridge


def make_bridge(root: Path, **overrides) -> CompressorServiceBridge:
    values = {
        "jack_list_ports": lambda: [],
        "jack_connections": lambda _port: [],
        "jack_connect_if_needed": lambda _source, _target: None,
        "jack_disconnect_if_needed": lambda _source, _target: None,
        "source_ports": lambda: ([], "test"),
    }
    values.update(overrides)
    return CompressorServiceBridge(root, root / "logs", 5.0, **values)


class CompressorBridgeTests(unittest.TestCase):
    def test_stop_is_registered_and_idempotent(self) -> None:
        context = BackendContext(data_root=tempfile.mkdtemp())
        self.assertIn("plugins.compressor.ensure", backend_rpc.METHODS)
        self.assertIn("plugins.compressor.stop", backend_rpc.METHODS)
        result = backend_rpc._method_plugin_compressor_stop(context, {})
        self.assertEqual(result, {"compressor": {"stopped": True, "wasRunning": False}})

    def test_service_identity_and_port_are_isolated(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_dir:
            bridge = make_bridge(Path(temporary_dir))
            self.assertEqual(bridge._port, 7717)
            with mock.patch.object(
                bridge,
                "healthcheck",
                return_value={"ok": True, "service": "artemis-spectrum"},
            ):
                with self.assertRaisesRegex(RuntimeError, "artemis-spectrum.*artemis-compressor"):
                    bridge.ensure_service()

    def test_routes_selected_loop_as_a_non_critical_side_tap(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_dir:
            connected: list[tuple[str, str]] = []
            disconnected: list[tuple[str, str]] = []
            connections = {
                "Artemis Compressor:in_1": ["gx-vl1:out"],
                "Artemis Compressor:in_2": ["gx-vl2:out"],
            }
            bridge = make_bridge(
                Path(temporary_dir),
                jack_list_ports=lambda: ["Artemis Compressor:in_2", "Artemis Compressor:in_1"],
                jack_connections=lambda port: list(connections.get(port, [])),
                jack_connect_if_needed=lambda source, target: connected.append((source, target)),
                jack_disconnect_if_needed=lambda source, target: disconnected.append((source, target)),
            )

            routing = bridge.apply_routing(
                source_override=(["gx-vl2:out"], "post-guitarix-secondary-side-tap")
            )

            self.assertFalse(routing["outputInCriticalPath"])
            self.assertEqual(routing["sourcePorts"], ["gx-vl2:out"])
            self.assertEqual(connected, [("gx-vl2:out", "Artemis Compressor:in_1")])
            self.assertEqual(disconnected, [
                ("gx-vl2:out", "Artemis Compressor:in_2"),
                ("gx-vl1:out", "Artemis Compressor:in_1"),
            ])

    def test_selected_meter_source_is_before_the_guitarix_fx_chain(self) -> None:
        context = BackendContext(data_root=tempfile.mkdtemp())
        chains = [
            SimpleNamespace(fx_in="vl1-fx:in_0", amp_out="vl1-amp:out_0"),
            SimpleNamespace(fx_in="vl2-fx:in_0", amp_out="vl2-amp:out_0"),
        ]
        with (
            mock.patch("backend.rpc._jack_list_ports", return_value=["vl1-amp:out_0", "vl2-amp:out_0"]),
            mock.patch("backend.rpc.jack_graph.discover_guitarix_chains", return_value=chains),
            mock.patch("backend.rpc._jack_connections", side_effect=lambda port: {
                "vl1-fx:in_0": ["vl1-amp:out_0"],
                "vl2-fx:in_0": ["vl2-amp:out_0"],
            }.get(port, [])),
        ):
            sources, topology = backend_rpc._compressor_source_ports(context, "secondary")

        self.assertEqual(sources, ["vl2-amp:out_0"])
        self.assertEqual(topology, "pre-guitarix-fx-secondary-side-tap")

    def test_targeted_rpc_returns_endpoint_even_while_routing_settles(self) -> None:
        context = BackendContext(data_root=tempfile.mkdtemp())
        service = mock.Mock()
        service.ensure_service.return_value = {
            "apiUrl": "http://127.0.0.1:7717",
            "health": {"ok": True},
        }
        service.configure_routing.side_effect = RuntimeError("JACK inputs are still settling")
        with (
            mock.patch("backend.rpc._compressor_service", return_value=service),
            mock.patch(
                "backend.rpc._compressor_source_ports",
                return_value=(["gx-vl2-amp:out"], "pre-guitarix-fx-secondary-side-tap"),
            ) as source_ports,
        ):
            result = backend_rpc._method_plugin_compressor_ensure(context, {"stackId": "loop2"})

        source_ports.assert_called_once_with(context, "secondary")
        self.assertEqual(result["compressor"]["apiUrl"], "http://127.0.0.1:7717")
        self.assertEqual(result["compressor"]["routingError"], "JACK inputs are still settling")

    def test_launch_is_headless(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_dir:
            root = Path(temporary_dir)
            binary = root / "Artemis Compressor"
            binary.touch(mode=0o755)
            bridge = make_bridge(root)
            with mock.patch.object(bridge, "_resolve_binary_path", return_value=binary):
                command = bridge._launch_command()
            self.assertIn("ARTEMIS_COMPRESSOR_HEADLESS=1", command)
            self.assertEqual(command[-1], str(binary))


if __name__ == "__main__":
    unittest.main()
