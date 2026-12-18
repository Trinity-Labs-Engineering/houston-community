from __future__ import annotations

import os
import unittest
from unittest import mock

from bin.launch import jack_graph


class FakeLibJackBindings:
    def __init__(
        self,
        *,
        flags: dict[str, int],
        routes: set[tuple[str, str]] | None = None,
        connect_results: dict[tuple[str, str], int] | None = None,
    ) -> None:
        self.flags = dict(flags)
        self.routes = set(routes or ())
        self.connect_results = dict(connect_results or {})
        self.connect_calls: list[tuple[str, str]] = []
        self.open_calls: list[str] = []
        self.close_calls: list[object] = []
        self.client = object()

    def open_client(self, name: str):
        self.open_calls.append(name)
        return self.client

    def close_client(self, client) -> int:
        self.close_calls.append(client)
        return 0

    def port_names(self, _client) -> tuple[str, ...]:
        return tuple(self.flags)

    def port_flags(self, _client, port_name: str) -> int | None:
        return self.flags.get(port_name)

    def connections(self, _client, port_name: str) -> tuple[str, ...]:
        peers = {
            target
            for source, target in self.routes
            if source == port_name
        }
        peers.update(
            source
            for source, target in self.routes
            if target == port_name
        )
        return tuple(sorted(peers))

    def connected_to(self, _client, source_port: str, target_port: str) -> bool:
        return (source_port, target_port) in self.routes

    def disconnect(self, _client, source_port, target_port):
        self.routes.remove((source_port, target_port))
        return 0

    def connect(self, _client, source_port: str, target_port: str) -> int:
        route = (source_port, target_port)
        self.connect_calls.append(route)
        result = self.connect_results.get(route)
        if result is not None:
            return result
        if route in self.routes:
            return 17
        self.routes.add(route)
        return 0


def _managed_graph_flags() -> dict[str, int]:
    inputs = (
        "system:playback_1",
        "system:playback_2",
        "houston_vl1_amp:in_0",
        "houston_vl1_fx:in_0",
        "houston_vl2_amp:in_0",
        "houston_vl2_fx:in_0",
    )
    outputs = (
        "system:capture_1",
        "system:capture_2",
        "houston_vl1_amp:out_0",
        "houston_vl1_fx:out_0",
        "houston_vl2_amp:out_0",
        "houston_vl2_fx:out_0",
    )
    return {
        **{name: jack_graph.JACK_PORT_IS_INPUT for name in inputs},
        **{name: jack_graph.JACK_PORT_IS_OUTPUT for name in outputs},
    }


def _managed_graph_routes() -> tuple[tuple[str, str], ...]:
    return (
        ("system:capture_1", "houston_vl1_amp:in_0"),
        ("houston_vl1_amp:out_0", "houston_vl1_fx:in_0"),
        ("houston_vl1_fx:out_0", "system:playback_1"),
        ("system:capture_2", "houston_vl2_amp:in_0"),
        ("houston_vl2_amp:out_0", "houston_vl2_fx:in_0"),
        ("houston_vl2_fx:out_0", "system:playback_2"),
    )


class JackGraphTests(unittest.TestCase):
    def test_connection_map_includes_live_peers_and_unconnected_ports(self):
        bindings = FakeLibJackBindings(flags={"source:out": 2, "dest:in": 1},
                                      routes={("source:out", "dest:in")})
        with jack_graph.FastJackGraphClient(bindings=bindings) as client:
            first = client.connection_map()
            for port in bindings.flags:
                self.assertEqual(first[port], list(bindings.connections(None, port)))
            bindings.flags["new-client:in"] = 1
            self.assertEqual(client.connection_map()["new-client:in"], [])
            self.assertNotIn("new-client:in", first)

    def test_capture_uses_pre_dac_and_post_adc_restoring_every_return_on_failure(self):
        original = set(_managed_graph_routes()) | {("player:output", "system:playback_1")}
        bindings = FakeLibJackBindings(flags=_managed_graph_flags(), routes=original)
        with jack_graph.FastJackGraphClient(bindings=bindings) as graph:
            with self.assertRaisesRegex(RuntimeError, "interrupted"), graph.capture_codec_ports() as ports:
                self.assertEqual(ports, ("system:playback_1", "system:capture_2", "system:playback_2"))
                self.assertEqual(bindings.routes, {edge for edge in original if "system:playback" not in edge[1]})
                raise RuntimeError("interrupted")
            self.assertEqual(bindings.routes, original)

    def test_recording_borrows_period_only_while_outputs_are_isolated(self):
        original = set(_managed_graph_routes())
        for frames in (32, 64, 256, 512):
            for interrupted in (False, True):
                with self.subTest(frames=frames, interrupted=interrupted):
                    bindings = FakeLibJackBindings(flags=_managed_graph_flags(), routes=original)
                    bindings.buffer_size = mock.Mock(return_value=frames)
                    def resize(client, size):
                        self.assertIs(client, bindings.client)
                        self.assertFalse(any(dst.startswith("system:playback") for _, dst in bindings.routes))
                        bindings.buffer_size.return_value = size
                        return 0
                    bindings.set_buffer_size = mock.Mock(side_effect=resize)
                    with jack_graph.FastJackGraphClient(bindings=bindings) as graph:
                        with graph.capture_codec_ports(include_input=True):
                            bindings.set_buffer_size.assert_not_called()
                        try:
                            with graph.capture_codec_ports(recording=True):
                                self.assertEqual(bindings.buffer_size.return_value, max(frames, 256))
                                if interrupted:
                                    raise InterruptedError("cancelled")
                        except InterruptedError:
                            self.assertTrue(interrupted)
                        else:
                            self.assertFalse(interrupted)
                    self.assertEqual(bindings.routes, original)
                    self.assertEqual(bindings.buffer_size.return_value, frames)
                    self.assertEqual([c.args[1] for c in bindings.set_buffer_size.call_args_list],
                                     [256, frames] if frames < 256 else [])

    def test_recording_requires_verified_period_and_restores_partial_setup(self):
        for fault in ("no change", "changed on error", "retry", "stuck", "invalid"):
            with self.subTest(fault=fault):
                original = set(_managed_graph_routes())
                bindings = FakeLibJackBindings(flags=_managed_graph_flags(), routes=original)
                bindings.buffer_size = mock.Mock(return_value=0 if fault == "invalid" else 64)
                calls = []
                def resize(client, size):
                    calls.append(size)
                    if size == 64 and (fault == "stuck" or (fault == "retry" and len(calls) == 2)):
                        return 1
                    if fault != "no change":
                        bindings.buffer_size.return_value = size
                    return int(size == 256 and fault == "changed on error")
                bindings.set_buffer_size = resize
                with jack_graph.FastJackGraphClient(bindings=bindings) as graph:
                    if fault == "retry":
                        with graph.capture_codec_ports(recording=True):
                            self.assertEqual(bindings.buffer_size.return_value, 256)
                        self.assertEqual(calls, [256, 64, 64])
                    else:
                        with self.assertRaisesRegex(jack_graph.JackGraphError,
                                                    "restore" if fault == "stuck" else "read|switch"):
                            with graph.capture_codec_ports(recording=True):
                                self.assertEqual(fault, "stuck")
                self.assertEqual(bindings.routes, original)
                self.assertEqual(bindings.buffer_size.return_value,
                                 {"invalid": 0, "stuck": 256}.get(fault, 64))

    def test_model_comparison_monitors_vl1_and_restores_codec_outputs(self):
        original = set(_managed_graph_routes())
        bindings = FakeLibJackBindings(flags=_managed_graph_flags(), routes=original.copy())
        with jack_graph.FastJackGraphClient(bindings=bindings) as graph:
            with graph.capture_codec_ports(include_input=True, model_return=True) as ports:
                self.assertEqual(ports, ("system:playback_1", "system:capture_2",
                                         "system:playback_2", "system:capture_1", "houston_vl1_fx:out_0"))
            self.assertEqual(bindings.routes, original)

    def test_pipelined_post_aligns_both_inputs_and_parallel_dacs_only_at_32(self):
        flags = _managed_graph_flags()
        for i in (1, 2):
            flags[f"houston_vl{i}_amp:split_in"] = jack_graph.JACK_PORT_IS_INPUT
            flags[f"houston_vl{i}_fx:post_return"] = jack_graph.JACK_PORT_IS_INPUT
            flags[f"houston_vl{i}_fx:post_send"] = jack_graph.JACK_PORT_IS_OUTPUT
        base = set(_managed_graph_routes())
        bindings = FakeLibJackBindings(flags=flags, routes=base)
        bindings.buffer_size = mock.Mock(return_value=32)
        with jack_graph.FastJackGraphClient(bindings=bindings) as graph:
            graph.set_split_taps({2: ("pre", "post")}, parallel_buses=True)
            self.assertEqual(bindings.routes - base, {
                ("system:capture_1", "houston_vl2_fx:post_return"),
                ("houston_vl1_fx:post_send", "houston_vl2_fx:post_return"),
            })
            self.assertEqual(set(graph.snapshot_managed_guitarix_routes()), base)
            graph.set_split_taps({1: ("post",)})
            self.assertEqual(bindings.routes - base, {("houston_vl2_fx:out_0", "houston_vl1_fx:post_return")})
            graph.set_split_taps({1: ("pre",)})
            self.assertEqual(bindings.routes - base, {("system:capture_2", "houston_vl1_amp:split_in")})
            bindings.buffer_size.return_value = 64
            graph.set_split_taps({2: ("post",)}, parallel_buses=True)
            self.assertEqual(bindings.routes - base, {("houston_vl1_fx:out_0", "houston_vl2_amp:split_in")})

    def test_pre_and_post_feed_the_split_port_and_do_not_change_the_base_graph(self):
        flags = _managed_graph_flags()
        for i in (1, 2):
            flags[f"houston_vl{i}_amp:split_in"] = jack_graph.JACK_PORT_IS_INPUT
        base = set(_managed_graph_routes())
        bindings = FakeLibJackBindings(flags=flags, routes=base)
        with jack_graph.FastJackGraphClient(bindings=bindings) as graph:
            graph.set_split_taps({2: ("pre", "post")})
            self.assertEqual(bindings.routes - base, {
                ("system:capture_1", "houston_vl2_amp:split_in"),
                ("houston_vl1_fx:out_0", "houston_vl2_amp:split_in"),
            })
            self.assertEqual(set(graph.snapshot_managed_guitarix_routes()), base)
            graph.set_split_taps({1: ("post",)})
            self.assertEqual(bindings.routes - base, {("houston_vl2_fx:out_0", "houston_vl1_amp:split_in")})
            graph.set_split_taps({})
            self.assertEqual(bindings.routes, base)

    def test_split_readback_tolerates_publication_delay_and_reports_timeout(self):
        port = "houston_vl2_amp:split_in"
        flags = {**_managed_graph_flags(), port: jack_graph.JACK_PORT_IS_INPUT}
        for timeout in (False, True):
            with self.subTest(timeout=timeout):
                bindings = FakeLibJackBindings(flags=flags)
                after_connect = [(), () if timeout else ("system:capture_1",)]
                bindings.connections = mock.Mock(side_effect=[(), *after_connect])
                clock = mock.Mock(side_effect=[0, 0.001, 0.021])
                with jack_graph.FastJackGraphClient(bindings=bindings, monotonic=clock) as graph, \
                     mock.patch.object(jack_graph.time, "sleep") as sleep:
                    if timeout:
                        with self.assertRaisesRegex(jack_graph.JackGraphError, "did not match"):
                            graph.set_split_taps({2: ("pre",)})
                    else:
                        self.assertEqual(graph.set_split_taps({2: ("pre",)}), {2})
                    sleep.assert_called_once()

    def test_native_client_derives_canonical_routes_from_inactive_ports(self) -> None:
        flags = {
            **_managed_graph_flags(),
            "houston_meter_pre:post_in_l": jack_graph.JACK_PORT_IS_INPUT,
            "houston_meter_pre:post_in_r": jack_graph.JACK_PORT_IS_INPUT,
            "houston_meter_post:post_in_l": jack_graph.JACK_PORT_IS_INPUT,
            "houston_meter_post:post_in_r": jack_graph.JACK_PORT_IS_INPUT,
        }
        bindings = FakeLibJackBindings(flags=flags)
        client = jack_graph.FastJackGraphClient(bindings=bindings)
        self.addCleanup(client.close)

        self.assertEqual(
            client.default_houston_routes(),
            tuple(sorted(_managed_graph_routes())),
        )
        self.assertEqual(bindings.connect_calls, [])

    def test_managed_service_rejects_live_buffer_resize(self) -> None:
        with mock.patch.dict(os.environ, {"ARTEMIS_JACK_SERVICE_MANAGED": "1"}, clear=False):
            with mock.patch("bin.launch.jack_graph._run") as run:
                resized = jack_graph.request_buffer_size(128)

        self.assertFalse(resized)
        run.assert_not_called()

    def test_jack_client_commands_never_autostart_a_server(self) -> None:
        completed = jack_graph.subprocess.CompletedProcess(["jack_lsp"], 0, stdout="", stderr="")
        with mock.patch("bin.launch.jack_graph.subprocess.run", return_value=completed) as run:
            jack_graph._run(["jack_lsp"])

        self.assertEqual(run.call_args.kwargs["env"]["JACK_NO_START_SERVER"], "1")

    def test_named_guitarix_chains_are_discovered_before_legacy_defaults(self) -> None:
        ports = [
            "gx_head_amp:in_0",
            "gx_head_amp:out_0",
            "gx_head_fx:in_0",
            "gx_head_fx:out_0",
            "houston_vl2_amp:in_0",
            "houston_vl2_amp:out_0",
            "houston_vl2_fx:in_0",
            "houston_vl2_fx:out_0",
            "houston_vl1_amp:in_0",
            "houston_vl1_amp:out_0",
            "houston_vl1_fx:in_0",
            "houston_vl1_fx:out_0",
        ]

        chains = jack_graph.discover_guitarix_chains(ports)

        self.assertGreaterEqual(len(chains), 2)
        self.assertEqual(chains[0].amp_client, "houston_vl1_amp")
        self.assertEqual(chains[0].fx_client, "houston_vl1_fx")
        self.assertEqual(chains[1].amp_client, "houston_vl2_amp")
        self.assertEqual(chains[1].fx_client, "houston_vl2_fx")

    def test_dual_guitarix_routes_follow_rev_e_codec_channel_identity(self) -> None:
        ports = [
            "system:capture_1",
            "system:capture_2",
            "system:playback_1",
            "system:playback_2",
            "houston_vl2_amp:in_0",
            "houston_vl2_amp:out_0",
            "houston_vl2_fx:in_0",
            "houston_vl2_fx:out_0",
            "houston_vl1_amp:in_0",
            "houston_vl1_amp:out_0",
            "houston_vl1_fx:in_0",
            "houston_vl1_fx:out_0",
        ]

        routes = jack_graph.dual_guitarix_routes(ports)

        self.assertEqual(
            routes,
            (
                ("system:capture_1", "houston_vl1_amp:in_0"),
                ("houston_vl1_amp:out_0", "houston_vl1_fx:in_0"),
                ("houston_vl1_fx:out_0", "system:playback_1"),
                ("system:capture_2", "houston_vl2_amp:in_0"),
                ("houston_vl2_amp:out_0", "houston_vl2_fx:in_0"),
                ("houston_vl2_fx:out_0", "system:playback_2"),
            ),
        )

    def test_single_named_vl1_keeps_codec_channel_1_identity(self) -> None:
        ports = [
            "system:capture_1",
            "system:capture_2",
            "system:playback_1",
            "system:playback_2",
            "houston_vl1_amp:in_0",
            "houston_vl1_amp:out_0",
            "houston_vl1_fx:in_0",
            "houston_vl1_fx:out_0",
        ]

        self.assertEqual(
            jack_graph.dual_guitarix_routes(ports),
            (
                ("system:capture_1", "houston_vl1_amp:in_0"),
                ("houston_vl1_amp:out_0", "houston_vl1_fx:in_0"),
                ("houston_vl1_fx:out_0", "system:playback_1"),
            ),
        )

    def test_single_named_vl2_keeps_codec_channel_2_identity(self) -> None:
        ports = [
            "system:capture_1",
            "system:capture_2",
            "system:playback_1",
            "system:playback_2",
            "houston_vl2_amp:in_0",
            "houston_vl2_amp:out_0",
            "houston_vl2_fx:in_0",
            "houston_vl2_fx:out_0",
        ]

        self.assertEqual(
            jack_graph.dual_guitarix_routes(ports),
            (
                ("system:capture_2", "houston_vl2_amp:in_0"),
                ("houston_vl2_amp:out_0", "houston_vl2_fx:in_0"),
                ("houston_vl2_fx:out_0", "system:playback_2"),
            ),
        )

    def test_tascam_single_input_feeds_both_virtual_loops(self) -> None:
        ports = [
            "system:capture_1",
            "system:capture_2",
            "system:playback_1",
            "system:playback_2",
            "alsa_input.us-1x2:capture_FL",
            "alsa_input.us-1x2:capture_FR",
            "houston_vl2_amp:in_0",
            "houston_vl2_amp:out_0",
            "houston_vl2_fx:in_0",
            "houston_vl2_fx:out_0",
            "houston_vl1_amp:in_0",
            "houston_vl1_amp:out_0",
            "houston_vl1_fx:in_0",
            "houston_vl1_fx:out_0",
        ]

        with mock.patch.dict(os.environ, {}, clear=True):
            routes = jack_graph.dual_guitarix_routes(ports)

        self.assertEqual(routes[0], ("alsa_input.us-1x2:capture_FR", "houston_vl1_amp:in_0"))
        self.assertEqual(routes[3], ("alsa_input.us-1x2:capture_FR", "houston_vl2_amp:in_0"))

    def test_guitarix_instance_names_can_be_overridden(self) -> None:
        with mock.patch.dict(
            os.environ,
            {
                "HOUSTON_GUITARIX_JACK_NAME_A": "custom_a",
                "HOUSTON_GUITARIX_JACK_NAME_B": "custom_b",
            },
        ):
            self.assertEqual(jack_graph.guitarix_instance_names(), ("custom_a", "custom_b"))

    def test_meter_routes_are_parallel_taps_and_leave_outputs_unused(self) -> None:
        ports = [
            "system:capture_1",
            "system:capture_2",
            "system:playback_1",
            "system:playback_2",
            "houston_vl2_amp:in_0",
            "houston_vl2_amp:out_0",
            "houston_vl2_fx:in_0",
            "houston_vl2_fx:out_0",
            "houston_vl1_amp:in_0",
            "houston_vl1_amp:out_0",
            "houston_vl1_fx:in_0",
            "houston_vl1_fx:out_0",
            "houston_meter_pre:post_in_l",
            "houston_meter_pre:post_in_r",
            "houston_meter_pre:post_out_l",
            "houston_meter_pre:post_out_r",
            "houston_meter_post:post_in_l",
            "houston_meter_post:post_in_r",
            "houston_meter_post:post_out_l",
            "houston_meter_post:post_out_r",
        ]

        routes = jack_graph.meter_tap_routes(ports)

        self.assertEqual(
            routes,
            (
                ("system:capture_1", "houston_meter_pre:post_in_l"),
                ("system:capture_2", "houston_meter_pre:post_in_r"),
                ("houston_vl1_fx:out_0", "houston_meter_post:post_in_l"),
                ("houston_vl2_fx:out_0", "houston_meter_post:post_in_r"),
            ),
        )
        self.assertFalse(any("post_out_" in port for route in routes for port in route))

    def test_native_snapshot_captures_each_directed_managed_edge_once(self) -> None:
        expected = _managed_graph_routes()
        bindings = FakeLibJackBindings(
            flags=_managed_graph_flags(),
            routes=set(expected),
        )

        with jack_graph.FastJackGraphClient(bindings=bindings) as graph_client:
            actual = graph_client.snapshot_managed_guitarix_routes()

        self.assertEqual(actual, tuple(sorted(expected)))
        self.assertEqual(bindings.open_calls, ["houston_graph_ctl"])
        self.assertEqual(bindings.close_calls, [bindings.client])

    def test_native_snapshot_rejects_a_partial_managed_signal_path(self) -> None:
        routes = set(_managed_graph_routes())
        routes.remove(
            ("houston_vl1_fx:out_0", "system:playback_1")
        )
        bindings = FakeLibJackBindings(
            flags=_managed_graph_flags(),
            routes=routes,
        )

        with (
            jack_graph.FastJackGraphClient(bindings=bindings) as graph_client,
            self.assertRaisesRegex(
                jack_graph.JackGraphError,
                "missing mandatory routes",
            ),
        ):
            graph_client.snapshot_managed_guitarix_routes()

    def test_native_bulk_restore_uses_no_jack_command_subprocesses(self) -> None:
        expected = _managed_graph_routes()
        bindings = FakeLibJackBindings(flags=_managed_graph_flags())

        with (
            mock.patch("bin.launch.jack_graph._run") as run,
            jack_graph.FastJackGraphClient(bindings=bindings) as graph_client,
        ):
            result = jack_graph.restore_routes_fast(
                expected,
                graph_client=graph_client,
            )

        run.assert_not_called()
        self.assertEqual(bindings.connect_calls, list(sorted(expected)))
        self.assertEqual(bindings.routes, set(expected))
        self.assertEqual(result["requested"], 6)
        self.assertEqual(result["connected"], 6)
        self.assertEqual(result["added"], 6)
        self.assertEqual(result["alreadyConnected"], 0)
        self.assertEqual(result["missing"], ())
        self.assertGreaterEqual(result["elapsedMs"], 0.0)

    def test_native_bulk_restore_tolerates_existing_edge_after_verification(self) -> None:
        route = _managed_graph_routes()[0]
        bindings = FakeLibJackBindings(
            flags=_managed_graph_flags(),
            routes={route},
        )

        with jack_graph.FastJackGraphClient(bindings=bindings) as graph_client:
            result = graph_client.restore_routes_fast([route])

        self.assertEqual(result["connected"], 1)
        self.assertEqual(result["added"], 0)
        self.assertEqual(result["alreadyConnected"], 1)

    def test_native_bulk_restore_rejects_stale_ports_before_partial_change(self) -> None:
        first, second = _managed_graph_routes()[:2]
        flags = _managed_graph_flags()
        flags.pop(second[1])
        bindings = FakeLibJackBindings(flags=flags)

        with (
            jack_graph.FastJackGraphClient(bindings=bindings) as graph_client,
            self.assertRaisesRegex(
                jack_graph.JackGraphError,
                "Required JACK port is unavailable",
            ),
        ):
            graph_client.restore_routes_fast([first, second])

        self.assertEqual(bindings.connect_calls, [])
        self.assertEqual(bindings.routes, set())

    def test_native_bulk_restore_reports_failed_edge_after_single_verification(self) -> None:
        first, second = _managed_graph_routes()[:2]
        bindings = FakeLibJackBindings(
            flags=_managed_graph_flags(),
            connect_results={second: 5},
        )

        with (
            jack_graph.FastJackGraphClient(bindings=bindings) as graph_client,
            self.assertRaisesRegex(
                jack_graph.JackGraphError,
                r"houston_vl1_amp:out_0 -> houston_vl1_fx:in_0 \(rc=5\)",
            ),
        ):
            graph_client.restore_routes_fast([first, second])

        self.assertIn(first, bindings.routes)
        self.assertNotIn(second, bindings.routes)

    def test_native_bulk_restore_rejects_unexpected_managed_edges(self) -> None:
        expected = _managed_graph_routes()
        unexpected = ("houston_vl1_fx:out_0", "external_monitor:in_0")
        flags = {
            **_managed_graph_flags(),
            unexpected[1]: jack_graph.JACK_PORT_IS_INPUT,
        }
        bindings = FakeLibJackBindings(
            flags=flags,
            routes={unexpected},
        )

        with (
            jack_graph.FastJackGraphClient(bindings=bindings) as graph_client,
            self.assertRaisesRegex(
                jack_graph.JackGraphError,
                "unexpected houston_vl1_fx:out_0 -> external_monitor:in_0",
            ),
        ):
            graph_client.restore_routes_fast(expected)

    def test_native_bulk_restore_ignores_parallel_meter_taps(self) -> None:
        expected = _managed_graph_routes()
        meter_taps = {
            ("houston_vl1_fx:out_0", "houston_meter_post:post_in_l"),
            ("houston_vl2_fx:out_0", "houston_meter_post:post_in_r"),
        }
        flags = {
            **_managed_graph_flags(),
            "houston_meter_post:post_in_l": jack_graph.JACK_PORT_IS_INPUT,
            "houston_meter_post:post_in_r": jack_graph.JACK_PORT_IS_INPUT,
        }
        bindings = FakeLibJackBindings(
            flags=flags,
            routes={*expected, *meter_taps},
        )

        with jack_graph.FastJackGraphClient(bindings=bindings) as graph_client:
            restored = graph_client.restore_routes_fast(expected)
            verified = graph_client.verify_routes_exact(expected)
            snapshot = graph_client.snapshot_managed_guitarix_routes()

        self.assertEqual(restored["unexpected"], ())
        self.assertEqual(verified["unexpected"], ())
        self.assertEqual(snapshot, tuple(sorted(expected)))
        self.assertTrue(meter_taps.issubset(bindings.routes))


if __name__ == "__main__":
    unittest.main()
