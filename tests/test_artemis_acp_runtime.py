from __future__ import annotations

from pathlib import Path
import tempfile
import threading
from types import SimpleNamespace
import unittest
from unittest import mock

from backend import artemis_acp_runtime


class FakeClient:
    instances: list["FakeClient"] = []
    route_get_value = (0x50, 0x7B, 0x00)
    ctrl_get_value = {"ctrl1_closed": False, "ctrl2_closed": False}
    feature_bits = 0

    def __init__(self, port: str, baud: int, timeout: float, retries: int) -> None:
        self.port = port
        self.baud = baud
        self.timeout = timeout
        self.retries = retries
        self.route_sets: list[tuple[int, int, int]] = []
        self.route_mixer_commands: list[tuple[object, ...]] = []
        self.route_prepares: list[tuple[int, int, int]] = []
        self.route_prepare_mixer_commands: list[tuple[object, ...]] = []
        self.route_commits: list[int] = []
        self.virtual_route_sets: list[tuple[int, int]] = []
        self.virtual_route_prepares: list[tuple[int, int]] = []
        self.route_events: list[tuple] = []
        self.get_caps_count = 0
        self.mixer_sets: list[tuple[str, float | None, bool | None]] = []
        self.led_sets: list[tuple[int, tuple[int, int, int] | None]] = []
        self.led_brightness_values: list[int] = []
        self.led_white_balance_values: list[tuple[int, int, int]] = []
        self.led_save_animation_called = False
        self.ctrl_sets: list[tuple[bool, bool]] = []
        self.text_commands: list[str] = []
        self.ping_called = False
        self.footswitch_callback = None
        self.expression_callback = None
        self.midi_callback = None
        self.listener_started = False
        self.expression_listener_started = False
        self.midi_listener_started = False
        self.closed = False
        FakeClient.instances.append(self)

    def __enter__(self) -> "FakeClient":
        return self

    def __exit__(self, exc_type, exc, tb) -> None:
        self.closed = True
        return None

    def close(self) -> None:
        self.closed = True

    def start_footswitch_listener(self, callback=None, *, expression_callback=None, midi_callback=None, line_callback=None) -> None:
        self.footswitch_callback = callback
        if expression_callback is not None:
            self.expression_callback = expression_callback
            self.expression_listener_started = True
        if midi_callback is not None:
            self.midi_callback = midi_callback
            self.midi_listener_started = True
        self.listener_started = True

    def start_expression_listener(self, callback=None, *, line_callback=None) -> None:
        self.expression_callback = callback
        self.expression_listener_started = True

    def start_midi_listener(self, callback=None, *, line_callback=None) -> None:
        self.midi_callback = callback
        self.midi_listener_started = True

    def route_set(
        self,
        route_iov: int,
        route_slots: int,
        route_misc: int,
        *,
        mixer_commands=(),
    ) -> tuple[int, int, int]:
        self.route_events.append(("set", route_iov, route_slots, route_misc))
        self.route_sets.append((route_iov, route_slots, route_misc))
        self.route_mixer_commands.append(tuple(mixer_commands))
        return route_iov, route_slots, route_misc

    def route_get(self) -> tuple[int, int, int]:
        return FakeClient.route_get_value

    def get_caps(self) -> dict[str, int]:
        self.get_caps_count += 1
        return {"feature_bits": FakeClient.feature_bits}

    def route_prepare(
        self,
        route_iov: int,
        route_slots: int,
        route_misc: int,
        *,
        mixer_commands=(),
    ) -> tuple[int, int, int, int]:
        self.route_events.append(("prepare", route_iov, route_slots, route_misc))
        self.route_prepares.append((route_iov, route_slots, route_misc))
        self.route_prepare_mixer_commands.append(tuple(mixer_commands))
        return route_iov, route_slots, route_misc | 0x01, 0x2A

    def route_commit(self, guard: int) -> tuple[int, int, int, int]:
        self.route_events.append(("commit", guard))
        self.route_commits.append(guard)
        route_iov, route_slots, route_misc = self.route_prepares[-1]
        return route_iov, route_slots, route_misc, guard

    def virtual_route_get(self) -> tuple[int, int]:
        return self.virtual_route_sets[-1] if self.virtual_route_sets else (0, 0)

    def virtual_route_set(self, v1: int, v2: int) -> tuple[int, int]:
        self.virtual_route_sets.append((v1, v2))
        self.route_events.append(("virtual-set", v1, v2))
        return v1, v2

    def virtual_route_prepare(self, v1: int, v2: int) -> tuple[int, int, int]:
        self.virtual_route_prepares.append((v1, v2))
        self.route_events.append(("virtual-prepare", v1, v2))
        return v1, v2, 0x2B

    def ping(self) -> None:
        self.ping_called = True

    def text_exec(self, command: str) -> SimpleNamespace:
        self.text_commands.append(command)
        return SimpleNamespace(output="", output_id=0, total_len=0, truncated=False)

    def set_midi_receive_mode(self, mode: str) -> SimpleNamespace:
        self.text_commands.append(f"MIDI MON {mode}")
        return SimpleNamespace(output="OK\n", output_id=0, total_len=3, truncated=False)

    def mixer_set(self, bus: str, *, attenuation_db: float | None = None, mute: bool | None = None) -> int:
        self.mixer_sets.append((bus, attenuation_db, mute))
        return 0x13

    def led_set(self, led_op: int, rgb: tuple[int, int, int] | None = None) -> int:
        self.led_sets.append((led_op, rgb))
        return led_op

    def led_brightness(self, brightness: int) -> int:
        self.led_brightness_values.append(brightness)
        return 0x0B

    def led_white_balance(self, red: int, green: int, blue: int) -> int:
        self.led_white_balance_values.append((red, green, blue))
        return 0x08

    def led_save_animation(self) -> int:
        self.led_save_animation_called = True
        return 0x0A

    def ctrl_set(self, ctrl1: bool, ctrl2: bool) -> dict[str, bool]:
        self.ctrl_sets.append((ctrl1, ctrl2))
        return {"ctrl1_closed": ctrl1, "ctrl2_closed": ctrl2}

    def ctrl_get(self) -> dict[str, bool]:
        return dict(FakeClient.ctrl_get_value)


class NativeAcpRuntimeTests(unittest.TestCase):
    def setUp(self) -> None:
        artemis_acp_runtime.stop_footswitch_listener()
        FakeClient.instances = []
        FakeClient.route_get_value = (0x50, 0x7B, 0x00)
        FakeClient.ctrl_get_value = {"ctrl1_closed": False, "ctrl2_closed": False}
        FakeClient.feature_bits = 0

    def _fake_acp(self):
        real_acp = artemis_acp_runtime.artemis_acp()
        return type(
            "FakeAcp",
            (),
            {
                "AcpClient": FakeClient,
                "MixerSetCommand": real_acp.MixerSetCommand,
                "build_route_iov": staticmethod(real_acp.build_route_iov),
                "route_slot_for_state": staticmethod(real_acp.route_slot_for_state),
            },
        )

    def test_route_conversion_defaults_swaps_mix_and_empty_loops(self) -> None:
        default = artemis_acp_runtime.route_state_from_ui(
            {
                "inputRouting": {"A": 1, "B": 2},
                "outputRouting": {"A": 1, "B": 2},
                "virtualLoop1Enabled": True,
                "virtualLoop2Enabled": True,
                "busASlots": [],
                "busBSlots": [],
            }
        )
        swapped = artemis_acp_runtime.route_state_from_ui(
            {
                **{
                    "inputRouting": {"A": 1, "B": 2},
                    "virtualLoop1Enabled": True,
                    "virtualLoop2Enabled": True,
                    "busASlots": [],
                    "busBSlots": [],
                },
                "outputRouting": {"A": 2, "B": 1},
            }
        )
        mixed = artemis_acp_runtime.route_state_from_ui(
            {
                **{
                    "inputRouting": {"A": 1, "B": 2},
                    "virtualLoop1Enabled": True,
                    "virtualLoop2Enabled": True,
                    "busASlots": [],
                    "busBSlots": [],
                },
                "outputRouting": {"A": 1, "B": 1},
            }
        )

        self.assertEqual(default["route_iov"], 0x5A)
        self.assertEqual(default["route_slots"], 0x01)
        self.assertEqual(default["route_misc"], 0xC0)
        self.assertEqual(swapped["route_iov"], 0x6A)
        self.assertEqual(mixed["route_iov"], 0x5F)
        self.assertEqual(mixed["left"], "MIX")
        self.assertEqual(mixed["right"], "MIX")
        self.assertEqual(mixed["output_base_pair"], "BUSA/BUSB")

        fixed_bypasses = artemis_acp_runtime.route_state_from_ui(
            {
                "inputRouting": {"A": 1, "B": 2},
                "outputRouting": {"A": 1, "B": 2},
                "virtualLoop1Enabled": True,
                "virtualLoop2Enabled": True,
                "busASlots": [],
                "busBSlots": [],
                "fixedLoop6Bypassed": True,
                "fixedLoop7Bypassed": True,
            }
        )
        self.assertEqual(fixed_bypasses["route_misc"], 0xF0)

        mixed_swapped_base = artemis_acp_runtime.route_state_from_ui(
            {
                **{
                    "inputRouting": {"A": 1, "B": 2},
                    "virtualLoop1Enabled": True,
                    "virtualLoop2Enabled": True,
                    "busASlots": [],
                    "busBSlots": [],
                },
                "outputRouting": {"A": "MIX", "B": "MIX"},
                "outputBasePair": "BUSB/BUSA",
                "routeIov": 0x65,
            }
        )
        self.assertEqual(mixed_swapped_base["route_iov"], 0x6F)
        self.assertEqual(mixed_swapped_base["output_base_pair"], "BUSB/BUSA")

        inferred_swapped_base = artemis_acp_runtime.route_state_from_ui(
            {
                "inputRouting": {"A": 1, "B": 2},
                "outputRouting": {"A": "MIX", "B": "MIX"},
                "routeIov": 0x65,
                "virtualLoop1Enabled": True,
                "virtualLoop2Enabled": True,
                "busASlots": [],
                "busBSlots": [],
            }
        )
        self.assertEqual(inferred_swapped_base["output_base_pair"], "BUSB/BUSA")

        with self.assertRaisesRegex(ValueError, "does not match"):
            artemis_acp_runtime.route_state_from_ui(
                {
                    "inputRouting": {"A": 1, "B": 2},
                    "outputRouting": {"A": "MIX", "B": "MIX"},
                    "outputBasePair": "BUSB/BUSA",
                    "routeIov": 0x55,
                    "virtualLoop1Enabled": True,
                    "virtualLoop2Enabled": True,
                    "busASlots": [],
                    "busBSlots": [],
                }
            )

        safe_default = artemis_acp_runtime.route_state_from_ui(
            {
                "inputRouting": {"A": 1, "B": 2},
                "outputRouting": {"A": 1, "B": 2},
                "busASlots": [],
                "busBSlots": [],
            }
        )
        self.assertEqual(safe_default["route_iov"], 0x5A)

    def test_route_conversion_preserves_physical_loop_state_code(self) -> None:
        state = artemis_acp_runtime.route_state_from_ui(
            {
                "inputRouting": {"A": 1, "B": 2},
                "outputRouting": {"A": 1, "B": 2},
                "virtualLoop1Enabled": True,
                "virtualLoop2Enabled": True,
                "busASlots": [4, 5, 3],
                "busBSlots": [1, 2],
            }
        )

        self.assertEqual(state["state_code"], "45300120")
        self.assertEqual(state["route_slots"], 0xBC)

    def test_route_conversion_uses_new_artemis_mapping_location(self) -> None:
        class FakeAcp:
            mapping_path: Path | None = None

            @staticmethod
            def build_route_iov(*args, **kwargs) -> int:
                return 0x5A

            @staticmethod
            def route_slot_for_state(state: str, *, mapping_path: Path | None = None) -> int:
                FakeAcp.mapping_path = mapping_path
                if mapping_path is None or not mapping_path.exists():
                    raise FileNotFoundError(mapping_path)
                return 0x2A

        with tempfile.TemporaryDirectory() as temp_dir:
            fw_root = Path(temp_dir) / "artemis-fw"
            mapping_path = fw_root / "DOCS" / "state_codes" / "8bit_code_mapping.json"
            mapping_path.parent.mkdir(parents=True)
            mapping_path.write_text('{"00000000": "00000000"}', encoding="ascii")

            with mock.patch("backend.artemis_acp_runtime.artemis_acp", return_value=FakeAcp):
                state = artemis_acp_runtime.route_state_from_ui(
                    {
                        "inputRouting": {"A": 1, "B": 2},
                        "outputRouting": {"A": 1, "B": 2},
                        "busASlots": [],
                        "busBSlots": [],
                    },
                    fw_root=fw_root,
                )

        self.assertEqual(FakeAcp.mapping_path, mapping_path.resolve())
        self.assertEqual(state["route_slots"], 0x2A)

    def test_loop_state_code_compacts_bypassed_physical_loops(self) -> None:
        state_code = artemis_acp_runtime.loop_state_code(
            [1, 2, 3, 4, 5],
            [],
            {"3": True},
        )

        self.assertEqual(state_code, "12450000")

    def test_loop_state_code_retains_bypassed_pair_anchors(self) -> None:
        state_code = artemis_acp_runtime.loop_state_code(
            [3, 2, 1, 4],
            [],
            {"1": True, "2": True, "3": True},
        )

        self.assertEqual(state_code, "21400000")

    def test_route_command_text_preserves_all_misc_controls(self) -> None:
        self.assertEqual(
            artemis_acp_runtime.route_command_text(
                route_iov=0x5A,
                state_code="21000000",
                route_misc=0xF3,
                full_route=True,
            ),
            "route --full-route --iov 0x5A --state 21000000 --misc 0x33 "
            "--l1-physical-bypass --l2-physical-bypass",
        )

    def test_sparse_state_code_is_compacted_per_bus(self) -> None:
        self.assertEqual(artemis_acp_runtime._state_code_from_value("02000013"), "20000130")

    def test_dedicated_sparse_physical_states_use_one_native_route_set(self) -> None:
        for state_code, bus_a_slots, expected_slot, expected_iov, expected_misc in (
            ("30000000", [3], 0xE9, 0x5A, 0xC0),
            ("32000000", [3, 2], 0xEA, 0x58, 0x40),
            ("40000000", [4], 0xEB, 0x5A, 0xC0),
        ):
            with self.subTest(state_code=state_code):
                artemis_acp_runtime.stop_footswitch_listener()
                FakeClient.instances = []
                route = {
                    "inputRouting": {"A": 1, "B": 2},
                    "outputRouting": {"A": 1, "B": 2},
                    "virtualLoop1Enabled": True,
                    "virtualLoop2Enabled": True,
                    "busASlots": bus_a_slots,
                    "busBSlots": [],
                    "stateCode": state_code,
                }

                with mock.patch("backend.artemis_acp_runtime.artemis_acp", return_value=self._fake_acp()):
                    with mock.patch("backend.artemis_acp_runtime.append_uart_history"):
                        result = artemis_acp_runtime.apply_route_state(route, port="/dev/test-uart")

                self.assertEqual(len(FakeClient.instances), 1)
                self.assertEqual(FakeClient.instances[0].route_sets, [(expected_iov, expected_slot, expected_misc)])
                self.assertEqual(FakeClient.instances[0].text_commands, [])
                self.assertEqual(result["routeSlots"], expected_slot)
                self.assertEqual(result["stateCode"], state_code)

    def test_extended_physical_state_uses_one_logical_route_index(self) -> None:
        route = {
            "inputRouting": {"A": 1, "B": 2},
            "outputRouting": {"A": 1, "B": 2},
            "virtualLoop1Enabled": True,
            "virtualLoop2Enabled": True,
            "busASlots": [2],
            "busBSlots": [3],
            "stateCode": "20000300",
        }

        with mock.patch("backend.artemis_acp_runtime.artemis_acp", return_value=self._fake_acp()):
            with mock.patch("backend.artemis_acp_runtime.append_uart_history"):
                result = artemis_acp_runtime.apply_route_state(route, port="/dev/test-uart")

        self.assertEqual(len(FakeClient.instances), 1)
        self.assertEqual(FakeClient.instances[0].route_sets, [(0x58, 317, 0x40)])
        self.assertEqual(FakeClient.instances[0].text_commands, [])
        self.assertEqual(result["routeSlots"], 317)
        self.assertEqual(result["routeHex"], "583D44")

    def test_iov_only_route_uses_slot_zero_to_preserve_loop_state(self) -> None:
        route = {
            "inputRouting": {"A": 1, "B": 2},
            "outputRouting": {"A": 1, "B": 2},
            "virtualLoop1Enabled": False,
            "virtualLoop2Enabled": False,
            "busASlots": [1, 2, 3, 4, 5],
            "busBSlots": [],
            "routeApplyMode": "iov",
        }

        with mock.patch("backend.artemis_acp_runtime.artemis_acp", return_value=self._fake_acp()):
            with mock.patch("backend.artemis_acp_runtime.append_uart_history"):
                result = artemis_acp_runtime.apply_route_state(route, port="/dev/test-uart")

        self.assertEqual(FakeClient.instances[0].route_sets, [(0x5A, 0x00, 0x00)])
        self.assertEqual(FakeClient.instances[0].text_commands, [])
        self.assertEqual(result["routeApplyMode"], "iov")
        self.assertEqual(result["routeCommand"], "route --iov 0x5A")

    def test_mapped_state_full_route_uses_one_native_route_set(self) -> None:
        route = {
            "inputRouting": {"A": 1, "B": 1},
            "outputRouting": {"A": 1, "B": 2},
            "virtualLoop1Enabled": True,
            "virtualLoop2Enabled": True,
            "busASlots": [4, 5],
            "busBSlots": [1, 2, 3],
            "stateCode": "45000123",
            "routeIov": 0x10,
        }

        with mock.patch("backend.artemis_acp_runtime.artemis_acp", return_value=self._fake_acp()):
            with mock.patch("backend.artemis_acp_runtime.append_uart_history"):
                result = artemis_acp_runtime.apply_route_state(route, port="/dev/test-uart")

        client = FakeClient.instances[0]
        self.assertEqual(client.route_sets, [(0x10, 0xB1, 0x00)])
        self.assertEqual(client.text_commands, [])
        self.assertEqual(result["routeSlots"], 0xB1)
        self.assertEqual(result["routeCommand"], "route --full-route --iov 0x10 --state 45000123")

    def test_route_state_concatenates_mixer_targets(self) -> None:
        route = {
            "inputRouting": {"A": 1, "B": 2},
            "outputRouting": {"A": 1, "B": 2},
            "virtualLoop1Enabled": True,
            "virtualLoop2Enabled": True,
            "busASlots": [2],
            "busBSlots": [3],
            "stateCode": "20000300",
            "mixerTargets": [
                {"bus": "a", "attenuationDb": 1.25, "mute": False},
                {"bus": "BUSB", "attenuation_db": 2.5, "muted": True},
            ],
        }

        with mock.patch("backend.artemis_acp_runtime.artemis_acp", return_value=self._fake_acp()):
            with mock.patch("backend.artemis_acp_runtime.append_uart_history"):
                result = artemis_acp_runtime.apply_route_state(route, port="/dev/test-uart")

        client = FakeClient.instances[0]
        self.assertEqual(client.route_sets, [(0x58, 317, 0x40)])
        self.assertEqual(len(client.route_mixer_commands), 1)
        self.assertEqual([(command.bus, command.attenuation_db, command.mute) for command in client.route_mixer_commands[0]], [
            ("a", 1.25, False),
            ("b", 2.5, True),
        ])
        self.assertEqual(result["mixerTargets"], [
            {"bus": "a", "attenuationDb": 1.25, "mute": False},
            {"bus": "b", "attenuationDb": 2.5, "mute": True},
        ])

    def test_apply_route_uses_acp_client_route_set(self) -> None:
        with mock.patch("backend.artemis_acp_runtime.artemis_acp", return_value=self._fake_acp()):
            with mock.patch("backend.artemis_acp_runtime.append_uart_history"):
                result = artemis_acp_runtime.apply_route_bytes(
                    0x50,
                    0x01,
                    0x00,
                    port="/dev/test-uart",
                    baudrate=57600,
                    timeout=0.4,
                    retries=3,
                )

        client = FakeClient.instances[0]
        self.assertEqual((client.port, client.baud, client.timeout, client.retries), ("/dev/test-uart", 57600, 0.4, 3))
        self.assertEqual(client.route_sets, [(0x5A, 0x01, 0xC0)])
        self.assertEqual(result["applied"], {"routeIov": 0x5A, "routeSlots": 0x01, "routeMisc": 0xC0})

    def test_guarded_route_capability_is_cached_on_shared_client(self) -> None:
        FakeClient.feature_bits = artemis_acp_runtime.FEATURE_AUDIO_ROUTE_PREPARE_COMMIT
        with mock.patch("backend.artemis_acp_runtime.artemis_acp", return_value=self._fake_acp()):
            first = artemis_acp_runtime.supports_guarded_route_activation(port="/dev/test-uart")
            with mock.patch.object(
                artemis_acp_runtime._firmware_rpc_lock,
                "acquire",
                side_effect=AssertionError("cached capability must not acquire UART"),
            ):
                second = artemis_acp_runtime.supports_guarded_route_activation(
                    port="/dev/test-uart", timeout=0.5, retries=4
                )

        self.assertTrue(first)
        self.assertTrue(second)
        self.assertEqual(len(FakeClient.instances), 1)
        self.assertEqual(FakeClient.instances[0].get_caps_count, 1)

    def test_guarded_route_capability_is_invalidated_with_connection(self) -> None:
        for replacement in ("different-port", "closed", "reader-failed"):
            with self.subTest(replacement=replacement):
                artemis_acp_runtime.stop_footswitch_listener()
                FakeClient.instances = []
                FakeClient.feature_bits = artemis_acp_runtime.FEATURE_AUDIO_ROUTE_PREPARE_COMMIT
                with mock.patch("backend.artemis_acp_runtime.artemis_acp", return_value=self._fake_acp()):
                    self.assertTrue(artemis_acp_runtime.supports_guarded_route_activation(port="/dev/test-uart"))
                    first = FakeClient.instances[0]
                    next_port = "/dev/test-uart"
                    if replacement == "different-port":
                        next_port = "/dev/other-uart"
                    elif replacement == "closed":
                        first.closed = True
                    else:
                        first._reader_error = OSError("UART disconnected")
                        first._reader_active = lambda: False
                    FakeClient.feature_bits = 0
                    self.assertFalse(artemis_acp_runtime.supports_guarded_route_activation(port=next_port))
                self.assertEqual(len(FakeClient.instances), 2)
                self.assertEqual([client.get_caps_count for client in FakeClient.instances], [1, 1])

    def test_client_policy_only_reconfigures_serial_when_values_change(self) -> None:
        class SerialPolicy:
            is_open = True

            def __init__(self):
                self._timeout = 0.25
                self._write_timeout = 0.25
                self.writes = []

            @property
            def timeout(self):
                return self._timeout

            @timeout.setter
            def timeout(self, value):
                self.writes.append(("timeout", value))
                self._timeout = value

            @property
            def write_timeout(self):
                return self._write_timeout

            @write_timeout.setter
            def write_timeout(self, value):
                self.writes.append(("write_timeout", value))
                self._write_timeout = value

        for requested_timeout, fail_request in ((0.25, False), (0.1, False), (0.1, True)):
            with self.subTest(timeout=requested_timeout, fail_request=fail_request):
                serial = SerialPolicy()
                client = SimpleNamespace(timeout=0.25, retries=2, ser=serial)
                config = ("/tmp/fw", "/dev/test-uart", 460800, requested_timeout, 0)
                with mock.patch.object(artemis_acp_runtime, "_ensure_event_client", return_value=client):
                    try:
                        with artemis_acp_runtime._AcpClientContext(config) as borrowed:
                            self.assertIs(borrowed, client)
                            self.assertEqual((client.timeout, client.retries), (requested_timeout, 0))
                            self.assertEqual((serial.timeout, serial.write_timeout), (requested_timeout, requested_timeout))
                            if fail_request:
                                raise RuntimeError("recoverable request failure")
                    except RuntimeError:
                        self.assertTrue(fail_request)
                self.assertEqual((client.timeout, client.retries), (0.25, 2))
                self.assertEqual((serial.timeout, serial.write_timeout), (0.25, 0.25))
                self.assertEqual(serial.writes, [] if requested_timeout == 0.25 else [
                    ("timeout", 0.1), ("write_timeout", 0.1),
                    ("timeout", 0.25), ("write_timeout", 0.25),
                ])

    def test_guarded_virtual_route_does_not_mutate_bus_pads_before_prepare(self) -> None:
        FakeClient.feature_bits = artemis_acp_runtime.FEATURE_AUDIO_ROUTE_PREPARE_COMMIT
        route = artemis_acp_runtime.route_state_from_ui(
            {
                "inputRouting": {"A": 1, "B": 2},
                "outputRouting": {"A": 1, "B": 2},
                "virtualLoop1Enabled": True,
                "virtualLoop2Enabled": True,
                "busASlots": [1, 2],
                "busBSlots": [],
            }
        )
        with mock.patch("backend.artemis_acp_runtime.artemis_acp", return_value=self._fake_acp()), mock.patch(
            "backend.artemis_acp_runtime.append_uart_history"
        ):
            artemis_acp_runtime.prepare_route_bytes(
                route["route_iov"],
                route["route_slots"],
                route["route_misc"],
                port="/dev/test-uart",
            )

        client = FakeClient.instances[0]
        self.assertEqual(client.text_commands, [])
        self.assertEqual(
            client.route_prepares,
            [(route["route_iov"], route["route_slots"], route["route_misc"])],
        )

    def test_guarded_prepare_and_commit_use_native_ops_without_route_set(self) -> None:
        FakeClient.feature_bits = artemis_acp_runtime.FEATURE_AUDIO_ROUTE_PREPARE_COMMIT
        targets = [{"bus": "a", "attenuationDb": 1.25, "mute": False}]
        with mock.patch("backend.artemis_acp_runtime.artemis_acp", return_value=self._fake_acp()), mock.patch(
            "backend.artemis_acp_runtime.append_uart_history"
        ), mock.patch.object(
            artemis_acp_runtime._firmware_rpc_lock,
            "acquire",
            wraps=artemis_acp_runtime._firmware_rpc_lock.acquire,
        ) as acquire_uart:
            prepared = artemis_acp_runtime.prepare_route_bytes(
                0x50,
                1,
                0,
                port="/dev/test-uart",
                mixer_targets=targets,
            )
            committed = artemis_acp_runtime.commit_route_guard(
                prepared["guard"],
                route_iov=0x5A,
                route_slots=1,
                route_misc=0xC0,
                port="/dev/test-uart",
            )

        client = FakeClient.instances[0]
        self.assertEqual(acquire_uart.call_args_list, [mock.call(route=True), mock.call(route=True)])
        self.assertEqual(client.route_sets, [])
        self.assertEqual(client.route_prepares, [(0x5A, 1, 0xC0)])
        self.assertEqual(client.route_commits, [0x2A])
        self.assertEqual(prepared["applied"], {"routeIov": 0x5A, "routeSlots": 1, "routeMisc": 0xC1})
        self.assertEqual(committed["applied"], {"routeIov": 0x5A, "routeSlots": 1, "routeMisc": 0xC0})
        command = client.route_prepare_mixer_commands[0][0]
        self.assertEqual((command.bus, command.attenuation_db, command.mute), ("a", 1.25, False))

    def test_guarded_prepare_refuses_missing_capability_before_transmit(self) -> None:
        with mock.patch("backend.artemis_acp_runtime.artemis_acp", return_value=self._fake_acp()), mock.patch(
            "backend.artemis_acp_runtime.append_uart_history"
        ):
            with self.assertRaises(artemis_acp_runtime.GuardedRouteNotSupported):
                artemis_acp_runtime.prepare_route_bytes(
                    0x5A,
                    1,
                    0xC0,
                    port="/dev/test-uart",
                )

        client = FakeClient.instances[0]
        self.assertEqual(client.route_prepares, [])
        self.assertEqual(client.route_sets, [])

    def test_houston_disables_unconsumed_acp_compatibility_event_queues(self) -> None:
        captured: dict[str, object] = {}

        class QueueAwareClient:
            def __init__(self, port, **kwargs):
                captured["port"] = port
                captured.update(kwargs)

        config = ("/tmp/fw", "/dev/test-uart", 460800, 0.25, 2)
        with mock.patch(
            "backend.artemis_acp_runtime.artemis_acp",
            return_value=SimpleNamespace(AcpClient=QueueAwareClient),
        ):
            artemis_acp_runtime._open_client_for_config(config)

        self.assertEqual(captured["event_queue_size"], 0)
        self.assertEqual(captured["callback_queue_size"], 256)

    def test_update_route_misc_rejects_legacy_partial_updates(self) -> None:
        with self.assertRaisesRegex(RuntimeError, "not deterministic"):
            artemis_acp_runtime.update_route_misc(global_mute=True, bus_b_phase_invert=True)

    def test_ping_and_mixer_use_acp_client(self) -> None:
        with mock.patch("backend.artemis_acp_runtime.artemis_acp", return_value=self._fake_acp()):
            with mock.patch("backend.artemis_acp_runtime.append_uart_history"):
                with mock.patch("backend.artemis_acp_runtime.append_uart_history_async"):
                    ping = artemis_acp_runtime.ping_firmware(port="/dev/test-uart", baudrate=57600)
                    mixer = artemis_acp_runtime.mixer_set("a", attenuation_db=12.5, mute=False)

        self.assertTrue(FakeClient.instances[0].ping_called)
        self.assertEqual(FakeClient.instances[1].mixer_sets, [("a", 12.5, False)])
        self.assertFalse(ping["dryRun"])
        self.assertEqual(mixer["appliedFlags"], 0x13)

    def test_mixer_preview_burst_reuses_one_zero_retry_client(self) -> None:
        with mock.patch("backend.artemis_acp_runtime.artemis_acp", return_value=self._fake_acp()):
            first = artemis_acp_runtime.mixer_set(
                "a",
                attenuation_db=12.5,
                retries=0,
                preview=True,
                history=False,
            )
            second = artemis_acp_runtime.mixer_set(
                "a",
                attenuation_db=8.0,
                retries=0,
                preview=True,
                history=False,
            )

        self.assertEqual(len(FakeClient.instances), 1)
        client = FakeClient.instances[0]
        self.assertEqual(client.retries, 0)
        self.assertEqual(client.mixer_sets, [("a", 12.5, None), ("a", 8.0, None)])
        self.assertFalse(client.closed)
        self.assertEqual(first["appliedFlags"], 0x13)
        self.assertEqual(second["appliedFlags"], 0x13)

    def test_route_mixer_cache_skips_equal_targets_but_honours_live_edits(self) -> None:
        with mock.patch("backend.artemis_acp_runtime.artemis_acp", return_value=self._fake_acp()):
            artemis_acp_runtime.apply_route_bytes(21, 242, 192, mixer_targets=[
                {"bus": "both", "attenuationDb": 6.0, "mute": False},
            ])
            client = FakeClient.instances[-1]
            for bus in ("a", "b"):
                result = artemis_acp_runtime.mixer_set(bus, attenuation_db=6, mute=False, skip_if_unchanged=True)
                self.assertTrue(result["skipped"])
            self.assertEqual(client.mixer_sets, [])
            artemis_acp_runtime.mixer_set("a", attenuation_db=12)
            artemis_acp_runtime.mixer_set("a", attenuation_db=6, mute=False, skip_if_unchanged=True)
            self.assertEqual(client.mixer_sets, [("a", 12, None), ("a", 6, False)])
            client.closed = True
            artemis_acp_runtime.mixer_set("a", attenuation_db=6, mute=False, skip_if_unchanged=True)
            self.assertEqual(FakeClient.instances[-1].mixer_sets, [("a", 6, False)])

    def test_gain_only_scene_requires_guard_in_both_directions(self) -> None:
        with mock.patch("backend.artemis_acp_runtime.artemis_acp", return_value=self._fake_acp()):
            artemis_acp_runtime.apply_route_bytes(21, 242, 192, mixer_targets=[
                {"bus": "both", "attenuationDb": 12.0, "mute": False},
            ])
            client = FakeClient.instances[-1]
            for attenuation, mute in ((0, False), (27.6, False), (12, True), (12, False)):
                with self.subTest(attenuation=attenuation, mute=mute):
                    retained = artemis_acp_runtime.prepare_retained_route_mixer(
                        {"mixerTargets": [{"bus": "a", "attenuationDb": attenuation, "mute": mute}]},
                        connection=client,
                    )
                    self.assertEqual(retained, attenuation == 12 and not mute)
                    self.assertEqual(client.mixer_sets, [])
            client._houston_mixer_targets.clear()
            self.assertFalse(artemis_acp_runtime.prepare_retained_route_mixer(
                {"mixerTargets": [{"bus": "a", "attenuationDb": 12.0}]}, connection=client,
            ))
            self.assertEqual(client.mixer_sets, [])

    def test_uncertain_mixer_ack_invalidates_cached_fields(self) -> None:
        with mock.patch("backend.artemis_acp_runtime.artemis_acp", return_value=self._fake_acp()):
            artemis_acp_runtime.mixer_set("a", attenuation_db=6, mute=False)
            client = FakeClient.instances[-1]
            with mock.patch.object(client, "mixer_set", side_effect=RuntimeError("lost ACK")):
                with self.assertRaisesRegex(RuntimeError, "lost ACK"):
                    artemis_acp_runtime.mixer_set("a", attenuation_db=12)
            result = artemis_acp_runtime.mixer_set("a", attenuation_db=6, mute=False, skip_if_unchanged=True)
            self.assertFalse(result.get("skipped", False))
            self.assertEqual(len(client.mixer_sets), 2)

    def test_guarded_route_ack_seeds_mixer_cache(self) -> None:
        FakeClient.feature_bits = artemis_acp_runtime.FEATURE_AUDIO_ROUTE_PREPARE_COMMIT
        with mock.patch("backend.artemis_acp_runtime.artemis_acp", return_value=self._fake_acp()):
            transaction = artemis_acp_runtime.prepare_route_bytes(21, 242, 192, mixer_targets=[
                {"bus": "a", "attenuationDb": 6.0, "mute": False},
            ])
            artemis_acp_runtime.commit_route_guard(transaction["guard"], route_iov=21, route_slots=242, route_misc=192)
            result = artemis_acp_runtime.mixer_set("a", attenuation_db=6, mute=False, skip_if_unchanged=True)
            self.assertTrue(result["skipped"])
            self.assertEqual(FakeClient.instances[-1].mixer_sets, [])

    def test_mixer_result_reports_only_explicit_uart_acknowledgement_timing(self) -> None:
        with mock.patch("backend.artemis_acp_runtime.artemis_acp", return_value=self._fake_acp()), mock.patch(
            "backend.artemis_acp_runtime.monotonic",
            side_effect=[10.0, 10.12],
        ):
            result = artemis_acp_runtime.mixer_set(
                "a",
                attenuation_db=8.0,
                history=False,
            )

        self.assertTrue(result["uartAcknowledged"])
        self.assertAlmostEqual(result["uartAcknowledgementMs"], 120.0)
        self.assertEqual(result["uartAcknowledgedMonotonicSeconds"], 10.12)

        with mock.patch("backend.artemis_acp_runtime.monotonic", return_value=20.0):
            dry_run = artemis_acp_runtime.mixer_set(
                "a",
                attenuation_db=8.0,
                history=False,
                dry_run=True,
            )
        self.assertFalse(dry_run["uartAcknowledged"])
        self.assertIsNone(dry_run["uartAcknowledgementMs"])

    def test_led_runtime_helpers_use_acp_client(self) -> None:
        with mock.patch("backend.artemis_acp_runtime.artemis_acp", return_value=self._fake_acp()):
            with mock.patch("backend.artemis_acp_runtime.append_uart_history"):
                colors = artemis_acp_runtime.set_led_colors(
                    [
                        {"led": 1, "rgb": [255, 0, 0]},
                        {"led": 5, "r": 1, "g": 2, "b": 3},
                    ],
                    port="/dev/test-uart",
                )
                brightness = artemis_acp_runtime.set_led_brightness(96, port="/dev/test-uart")
                white_balance = artemis_acp_runtime.set_led_white_balance(32, 28, 12, port="/dev/test-uart")
                save = artemis_acp_runtime.run_led_operation("save", port="/dev/test-uart")

        self.assertEqual(FakeClient.instances[0].led_sets, [(1, (255, 0, 0)), (5, (1, 2, 3))])
        self.assertEqual(len(FakeClient.instances), 1)
        self.assertEqual(FakeClient.instances[0].led_brightness_values, [96])
        self.assertEqual(FakeClient.instances[0].led_white_balance_values, [(32, 28, 12)])
        self.assertTrue(FakeClient.instances[0].led_save_animation_called)
        self.assertEqual(colors["applied"][1], {"led": 5, "op": 5, "rgb": [1, 2, 3]})
        self.assertEqual(brightness["appliedOp"], 0x0B)
        self.assertEqual(white_balance["appliedOp"], 0x08)
        self.assertEqual(white_balance["whiteBalance"], [32, 28, 12])
        self.assertEqual(save["appliedOp"], 0x0A)

    def test_led_runtime_helpers_validate_unsupported_operation(self) -> None:
        with self.assertRaisesRegex(ValueError, "0x09"):
            artemis_acp_runtime.run_led_operation(0x09, dry_run=True)

    def test_ctrl_runtime_helpers_use_atomic_acp_state(self) -> None:
        FakeClient.ctrl_get_value = {"ctrl1_closed": False, "ctrl2_closed": True}
        with mock.patch("backend.artemis_acp_runtime.artemis_acp", return_value=self._fake_acp()):
            with mock.patch("backend.artemis_acp_runtime.append_uart_history"):
                applied = artemis_acp_runtime.set_ctrl_outputs(True, False, port="/dev/test-uart")
                current = artemis_acp_runtime.get_ctrl_outputs(port="/dev/test-uart")

        self.assertEqual(FakeClient.instances[0].ctrl_sets, [(True, False)])
        self.assertEqual(applied["states"], {"1": True, "2": False})
        self.assertEqual(applied["stateByte"], 0x01)
        self.assertEqual(current["states"], {"1": False, "2": True})
        self.assertEqual(current["stateByte"], 0x02)

    def test_ctrl_dry_run_does_not_open_client(self) -> None:
        with mock.patch("backend.artemis_acp_runtime.append_uart_history"):
            result = artemis_acp_runtime.set_ctrl_outputs(True, True, dry_run=True)

        self.assertEqual(FakeClient.instances, [])
        self.assertEqual(result["stateByte"], 0x03)
        self.assertTrue(result["dryRun"])

    def test_route_dry_run_does_not_open_client(self) -> None:
        with mock.patch("backend.artemis_acp_runtime.append_uart_history"):
            result = artemis_acp_runtime.apply_route_bytes(0x50, 0x01, 0x00, dry_run=True)

        self.assertEqual(FakeClient.instances, [])
        self.assertTrue(result["dryRun"])

    def test_preset_midi_builds_command_from_ui_state(self) -> None:
        command = artemis_acp_runtime.midi_send_command_from_preset(
            {
                "metadata": {
                    "ui_state": {
                        "midi_send_page": {
                            "channel": "3",
                            "control_change": "74",
                            "program_change": "12",
                        }
                    }
                }
            }
        )

        self.assertEqual(command, "MIDI CC 3 74 12")

    def test_preset_midi_builds_multiple_cc_and_pc_commands_from_messages(self) -> None:
        commands = artemis_acp_runtime.midi_send_commands_from_preset(
            {
                "metadata": {
                    "ui_state": {
                        "midi_send_page": {
                            "messages": [
                                {"channel": "3", "control_change": "74", "program_change": "12"},
                                {"channel": "4", "control_change": "", "program_change": "9"},
                                {"channel": "", "control_change": "", "program_change": ""},
                            ],
                        }
                    }
                }
            }
        )

        self.assertEqual(commands, ["MIDI CC 3 74 12", "MIDI PC 4 9"])

    def test_preset_midi_builds_commands_from_schema_two_compact_values(self) -> None:
        commands = artemis_acp_runtime.midi_send_commands_from_preset(
            {"midi": {"midi_address": "1,12", "midi_out": ["3,74,12", "4,9"]}}
        )

        self.assertEqual(commands, ["MIDI CC 3 74 12", "MIDI PC 4 9"])

    def test_typed_midi_messages_honor_type_and_skip_incomplete_cc(self) -> None:
        commands = artemis_acp_runtime.midi_send_commands_from_preset({"midi_send_page": {"messages": [
            {"type": "cc", "channel": "1", "controlChange": "", "programChange": "7"},
            {"type": "pc", "channel": "2", "controlChange": "69", "programChange": "0"},
            {"type": "cc", "channel": "3", "controlChange": "69", "programChange": "7"},
        ]}})
        self.assertEqual(commands, ["MIDI PC 2 0", "MIDI CC 3 69 7"])

    def test_invalid_explicit_midi_type_and_prefix_are_rejected(self) -> None:
        for preset in [
            {"midi_send_page": {"messages": [{"type": "note", "channel": "1", "programChange": "2"}]}},
            {"midi": {"midi_out": ["CC:1,2"]}},
            {"midi": {"midi_out": ["PC:1,2,3"]}},
        ]:
            with self.subTest(preset=preset), self.assertRaises(ValueError):
                artemis_acp_runtime.midi_send_commands_from_preset(preset)

    def test_send_preset_midi_uses_text_exec(self) -> None:
        preset = {
            "metadata": {
                "ui_state": {
                    "midi_send_page": {
                        "messages": [
                            {"channel": "3", "control_change": "74", "program_change": "12"},
                            {"channel": "4", "control_change": "", "program_change": "9"},
                        ],
                    }
                }
            }
        }
        with mock.patch("backend.artemis_acp_runtime.artemis_acp", return_value=self._fake_acp()):
            with mock.patch("backend.artemis_acp_runtime.append_uart_history"):
                result = artemis_acp_runtime.send_preset_midi(preset, port="/dev/test-uart")

        self.assertEqual(FakeClient.instances[0].text_commands, ["MIDI CC 3 74 12", "MIDI PC 4 9"])
        self.assertEqual(result["commands"], ["MIDI CC 3 74 12", "MIDI PC 4 9"])
        self.assertFalse(result["skipped"])

    def test_send_preset_midi_uses_pc_when_legacy_control_change_is_empty(self) -> None:
        result = artemis_acp_runtime.send_preset_midi(
            {
                "metadata": {
                    "ui_state": {
                        "midi_send_page": {
                            "channel": "3",
                            "control_change": "None",
                            "program_change": "12",
                        }
                    }
                }
            },
            dry_run=True,
        )

        self.assertEqual(result["commands"], ["MIDI PC 3 12"])
        self.assertFalse(result["skipped"])

    def test_send_preset_midi_skips_empty_message_rows(self) -> None:
        result = artemis_acp_runtime.send_preset_midi(
            {
                "metadata": {
                    "ui_state": {
                        "midi_send_page": {
                            "messages": [
                                {"channel": "", "control_change": "", "program_change": ""},
                                {"channel": "3", "control_change": "12", "program_change": ""},
                            ],
                        }
                    }
                }
            },
            dry_run=True,
        )

        self.assertEqual(FakeClient.instances, [])
        self.assertTrue(result["skipped"])

    def test_footswitch_subscription_reuses_listener_client_for_commands(self) -> None:
        events: list[dict[str, object]] = []
        with mock.patch("backend.artemis_acp_runtime.artemis_acp", return_value=self._fake_acp()):
            with mock.patch("backend.artemis_acp_runtime.append_uart_history"):
                unsubscribe = artemis_acp_runtime.subscribe_footswitch_events(events.append, port="/dev/test-uart")
                client = FakeClient.instances[0]
                self.assertTrue(client.listener_started)
                self.assertIsNotNone(client.footswitch_callback)

                client.footswitch_callback(
                    SimpleNamespace(switch=4, pressed=True, action="PRESS", line="FSW4 PRESS", timestamp=12.5)
                )
                result = artemis_acp_runtime.apply_route_bytes(0x50, 0x01, 0x00, port="/dev/test-uart")

                unsubscribe()
                artemis_acp_runtime.stop_footswitch_listener()

        self.assertEqual(len(FakeClient.instances), 1)
        self.assertEqual(client.route_sets, [(0x5A, 0x01, 0xC0)])
        self.assertEqual(result["applied"], {"routeIov": 0x5A, "routeSlots": 0x01, "routeMisc": 0xC0})
        self.assertEqual(events[0]["switchId"], 4)
        self.assertEqual(events[0]["key"], "4")
        self.assertTrue(events[0]["pressed"])
        self.assertTrue(client.closed)

    def test_restart_replaces_uart_owner_and_preserves_event_subscriptions(self) -> None:
        events: list[dict[str, object]] = []
        with mock.patch("backend.artemis_acp_runtime.artemis_acp", return_value=self._fake_acp()):
            with mock.patch("backend.artemis_acp_runtime.append_uart_history"):
                unsubscribe = artemis_acp_runtime.subscribe_footswitch_events(
                    events.append,
                    port="/dev/test-uart",
                )
                first = FakeClient.instances[0]
                result = artemis_acp_runtime.restart_firmware_connection(port="/dev/test-uart")
                replacement = FakeClient.instances[1]
                replacement.footswitch_callback(
                    SimpleNamespace(switch=5, pressed=True, action="PRESS", line="FSW5 PRESS", timestamp=9.0)
                )
                unsubscribe()
                artemis_acp_runtime.stop_footswitch_listener()

        self.assertTrue(first.closed)
        self.assertTrue(replacement.listener_started)
        self.assertTrue(replacement.ping_called)
        self.assertEqual(result["port"], "/dev/test-uart")
        self.assertEqual(events[0]["switchId"], 5)

    def test_listener_preview_and_commit_share_one_uart_owner(self) -> None:
        with mock.patch("backend.artemis_acp_runtime.artemis_acp", return_value=self._fake_acp()):
            with mock.patch("backend.artemis_acp_runtime.append_uart_history"):
                with mock.patch("backend.artemis_acp_runtime.append_uart_history_async"):
                    unsubscribe = artemis_acp_runtime.subscribe_footswitch_events(
                        lambda _event: None,
                        port="/dev/test-uart",
                        retries=2,
                    )
                    preview = artemis_acp_runtime.mixer_set(
                        "a",
                        attenuation_db=12.5,
                        port="/dev/test-uart",
                        retries=0,
                        preview=True,
                        history=False,
                    )
                    commit = artemis_acp_runtime.mixer_set(
                        "a",
                        attenuation_db=8.0,
                        port="/dev/test-uart",
                        retries=2,
                    )
                    client = FakeClient.instances[0]
                    unsubscribe()
                    artemis_acp_runtime.stop_footswitch_listener()

        self.assertEqual(len(FakeClient.instances), 1)
        self.assertEqual(client.mixer_sets, [("a", 12.5, None), ("a", 8.0, None)])
        self.assertEqual(client.retries, 2)
        self.assertEqual(preview["appliedFlags"], 0x13)
        self.assertEqual(commit["appliedFlags"], 0x13)
        self.assertTrue(client.closed)

    def test_policy_setup_failure_releases_uart_lock_and_replaces_owner(self) -> None:
        class FailingSerialPolicy:
            write_timeout = 0.25

            @property
            def timeout(self) -> float:
                return 0.25

            @timeout.setter
            def timeout(self, _value: float) -> None:
                raise OSError("serial port disconnected")

        broken = FakeClient("/dev/test-uart", 460800, 0.25, 2)
        broken.ser = FailingSerialPolicy()
        healthy = FakeClient("/dev/test-uart", 460800, 0.25, 2)
        outcome: dict[str, object] = {}

        with mock.patch(
            "backend.artemis_acp_runtime._open_client_for_config",
            side_effect=[broken, healthy],
        ):
            with mock.patch("backend.artemis_acp_runtime.append_uart_history_async"):
                with self.assertRaisesRegex(OSError, "disconnected"):
                    artemis_acp_runtime.mixer_set("a", attenuation_db=12.5, timeout=0.1, history=False)

                def run_next_request() -> None:
                    try:
                        outcome["result"] = artemis_acp_runtime.mixer_set(
                            "a",
                            attenuation_db=8.0,
                            history=False,
                        )
                    except BaseException as exc:  # pragma: no cover - assertion reports it
                        outcome["error"] = exc

                worker = threading.Thread(target=run_next_request, daemon=True)
                worker.start()
                worker.join(timeout=1.0)

        self.assertFalse(worker.is_alive(), "UART lock remained owned after __enter__ failed")
        self.assertNotIn("error", outcome)
        self.assertEqual(outcome["result"]["appliedFlags"], 0x13)
        self.assertTrue(broken.closed)
        self.assertEqual(healthy.mixer_sets, [("a", 8.0, None)])

    def test_fatal_uart_failure_discards_owner_and_restores_subscriptions(self) -> None:
        events: list[dict[str, object]] = []
        with mock.patch("backend.artemis_acp_runtime.artemis_acp", return_value=self._fake_acp()):
            with mock.patch("backend.artemis_acp_runtime.append_uart_history"):
                unsubscribe = artemis_acp_runtime.subscribe_footswitch_events(
                    events.append,
                    port="/dev/test-uart",
                )
                failed_client = FakeClient.instances[0]
                failed_client.mixer_set = mock.Mock(side_effect=OSError("serial port disconnected"))

                with self.assertRaisesRegex(OSError, "disconnected"):
                    artemis_acp_runtime.mixer_set(
                        "a",
                        attenuation_db=12.5,
                        port="/dev/test-uart",
                        history=False,
                    )

                result = artemis_acp_runtime.mixer_set(
                    "a",
                    attenuation_db=8.0,
                    port="/dev/test-uart",
                    history=False,
                )
                replacement = FakeClient.instances[1]
                replacement.footswitch_callback(
                    SimpleNamespace(switch=2, pressed=True, action="PRESS", line="FSW2 PRESS", timestamp=21.0)
                )
                unsubscribe()
                artemis_acp_runtime.stop_footswitch_listener()

        self.assertTrue(failed_client.closed)
        self.assertTrue(replacement.listener_started)
        self.assertEqual(replacement.mixer_sets, [("a", 8.0, None)])
        self.assertEqual(result["appliedFlags"], 0x13)
        self.assertEqual(events[0]["switchId"], 2)
        self.assertTrue(replacement.closed)

    def test_expression_subscription_reuses_listener_client_for_commands(self) -> None:
        events: list[dict[str, object]] = []
        with mock.patch("backend.artemis_acp_runtime.artemis_acp", return_value=self._fake_acp()):
            with mock.patch("backend.artemis_acp_runtime.append_uart_history"):
                unsubscribe = artemis_acp_runtime.subscribe_expression_events(events.append, port="/dev/test-uart")
                client = FakeClient.instances[0]
                self.assertTrue(client.expression_listener_started)
                self.assertIsNotNone(client.expression_callback)
                self.assertEqual(artemis_acp_runtime.latest_expression_events(), [])

                client.expression_callback(
                    SimpleNamespace(pedal=2, value=115, line="EXP2 115", timestamp=15.5)
                )
                self.assertEqual(artemis_acp_runtime.latest_expression_events(), events)
                result = artemis_acp_runtime.apply_route_bytes(0x50, 0x01, 0x00, port="/dev/test-uart")

                unsubscribe()
                artemis_acp_runtime.stop_footswitch_listener()

        self.assertEqual(artemis_acp_runtime.latest_expression_events(), [])
        self.assertEqual(len(FakeClient.instances), 1)
        self.assertEqual(client.route_sets, [(0x5A, 0x01, 0xC0)])
        self.assertEqual(result["applied"], {"routeIov": 0x5A, "routeSlots": 0x01, "routeMisc": 0xC0})
        self.assertEqual(events[0]["pedal"], 2)
        self.assertEqual(events[0]["expressionId"], "EXP2")
        self.assertEqual(events[0]["value"], 115)
        self.assertTrue(client.closed)

    def test_midi_receive_mode_thru_selects_firmware_thru(self) -> None:
        with mock.patch("backend.artemis_acp_runtime.artemis_acp", return_value=self._fake_acp()):
            with mock.patch("backend.artemis_acp_runtime.append_uart_history"):
                result = artemis_acp_runtime.set_midi_receive_mode("thru", port="/dev/test-uart")

        self.assertEqual(result["mode"], "thru")
        self.assertEqual(result["firmwareMode"], "thru")
        self.assertEqual(FakeClient.instances[0].text_commands, ["MIDI MON thru"])

    def test_midi_receive_mode_off_disables_firmware_input(self) -> None:
        with mock.patch("backend.artemis_acp_runtime.artemis_acp", return_value=self._fake_acp()):
            with mock.patch("backend.artemis_acp_runtime.append_uart_history"):
                result = artemis_acp_runtime.set_midi_receive_mode("off", port="/dev/test-uart")

        self.assertEqual(result["mode"], "off")
        self.assertEqual(result["firmwareMode"], "off")
        self.assertEqual(FakeClient.instances[0].text_commands, ["MIDI MON off"])

    def test_midi_receive_mode_receive_includes_realtime_without_thru(self) -> None:
        with mock.patch("backend.artemis_acp_runtime.artemis_acp", return_value=self._fake_acp()):
            with mock.patch("backend.artemis_acp_runtime.append_uart_history"):
                result = artemis_acp_runtime.set_midi_receive_mode("receive", port="/dev/test-uart")

        self.assertEqual(result["mode"], "receive")
        self.assertEqual(result["firmwareMode"], "all")
        self.assertEqual(FakeClient.instances[0].text_commands, ["MIDI MON all"])

    def test_midi_realtime_send_uses_firmware_command_without_history(self) -> None:
        with mock.patch("backend.artemis_acp_runtime.artemis_acp", return_value=self._fake_acp()):
            result = artemis_acp_runtime.send_midi_realtime("clock", port="/dev/test-uart")

        self.assertEqual(result["event"], "CLOCK")
        self.assertEqual(result["command"], "MIDI CLOCK")
        self.assertEqual(FakeClient.instances[0].text_commands, ["MIDI CLOCK"])

    def test_midi_subscription_reuses_listener_client_for_commands(self) -> None:
        events: list[dict[str, object]] = []
        with mock.patch("backend.artemis_acp_runtime.artemis_acp", return_value=self._fake_acp()):
            with mock.patch("backend.artemis_acp_runtime.append_uart_history"):
                unsubscribe = artemis_acp_runtime.subscribe_midi_events(events.append, port="/dev/test-uart")
                client = FakeClient.instances[0]
                self.assertTrue(client.midi_listener_started)
                self.assertIsNotNone(client.midi_callback)

                client.midi_callback(
                    SimpleNamespace(
                        kind="ProgramChange",
                        channel=1,
                        status=0xC0,
                        fields={"ch": 1, "program": 2},
                        data=(0xC0, 2),
                        line="MIDI RX ProgramChange ch=1 program=2",
                        timestamp=18.25,
                    )
                )
                result = artemis_acp_runtime.apply_route_bytes(0x50, 0x01, 0x00, port="/dev/test-uart")

                unsubscribe()
                artemis_acp_runtime.stop_footswitch_listener()

        self.assertEqual(len(FakeClient.instances), 1)
        self.assertEqual(client.route_sets, [(0x5A, 0x01, 0xC0)])
        self.assertEqual(result["applied"], {"routeIov": 0x5A, "routeSlots": 0x01, "routeMisc": 0xC0})
        self.assertEqual(events[0]["kind"], "ProgramChange")
        self.assertEqual(events[0]["channel"], 1)
        self.assertEqual(events[0]["fields"], {"ch": 1, "program": 2})
        self.assertEqual(events[0]["bytes"], [0xC0, 2])
        self.assertTrue(client.closed)



class IndependentVirtualRoutingTests(unittest.TestCase):
    setUp = NativeAcpRuntimeTests.setUp
    _fake_acp = NativeAcpRuntimeTests._fake_acp

    def _supported(self):
        FakeClient.feature_bits = 0x0300
        return mock.patch.object(artemis_acp_runtime, "artemis_acp", return_value=self._fake_acp())

    def test_capture_preview_sets_mix_outputs_and_restores_bus_levels_after_interruption(self):
        from backend.capture_audio import capture_route
        from backend.firmware_route_state import FirmwareRouteCoordinator

        original = {"routeIov": 0x5A, "routeSlots": 1, "routeMisc": 0xC0}
        mixer = {
            "bus_a_atten_db": 18.0, "bus_a_muted": True,
            "bus_b_atten_db": 4.5, "bus_b_muted": False,
        }
        with (
            tempfile.TemporaryDirectory() as directory,
            self._supported(),
            mock.patch.object(FakeClient, "mixer_get", create=True, return_value=mixer) as read_mixer,
        ):
            coordinator = FirmwareRouteCoordinator(directory)
            coordinator.apply_structured(original, dry_run=True)
            with self.assertRaisesRegex(RuntimeError, "interrupted"):
                with coordinator.temporary_capture_route(capture_route([3], input_channel=2)):
                    client = FakeClient.instances[-1]
                    self.assertEqual(client.route_prepares[-1][0], 0xDF)  # Input 2, Mix / Mix, physical VL bypass bits.
                    self.assertEqual(client.virtual_route_prepares[-1], (1, 3))
                    # The output mute and both fixed insert relays must be off.
                    self.assertEqual(coordinator.status()["applied"]["routeMisc"] & 0x31, 0)
                    raise RuntimeError("interrupted")

            read_mixer.assert_called_once_with()
            mixer_commands = [
                [(command.bus, command.attenuation_db, command.mute) for command in commands]
                for commands in client.route_prepare_mixer_commands
            ]
            self.assertEqual(mixer_commands, [
                [("a", 0, False), ("b", None, True)],
                [("a", 18, True), ("b", 4.5, False)],
            ])
            self.assertEqual(coordinator.status()["applied"], original)

    def test_route_command_log_describes_physical_and_virtual_prepare(self):
        command = artemis_acp_runtime.route_command_text(
            route_iov=0x52, state_code="00000000", route_misc=0xC0,
            full_route=True, virtual_route=(2, 6),
        )
        self.assertEqual(command, "route-prepare --full-route --iov 0x5A --state 00000000 --l1-physical-bypass --l2-physical-bypass; virtual-prepare A_MID OFF; route-commit <latest-guard>")

    def test_all_positions_work_without_physical_loop_anchors(self):
        with self._supported():
            for v1 in range(7):
                for v2 in range(7):
                    with self.subTest(v1=v1, v2=v2):
                        result = artemis_acp_runtime.apply_route_bytes(
                            0x50, 1, 0xC0, virtual_route={"v1": v1, "v2": v2}, dry_run=False,
                        )
                        client = FakeClient.instances[-1]
                        self.assertEqual(client.route_prepares[-1], (0x5A, 1, 0xC0))
                        if (v1, v2) == client.virtual_route_get():
                            self.assertEqual(client.route_commits[-1], 0x2A)
                        else:
                            self.assertEqual(client.virtual_route_prepares[-1], (v1, v2))
                            self.assertEqual(client.route_commits[-1], 0x2B)
                        self.assertEqual(result["applied"]["virtualRoute"], {"v1": v1, "v2": v2})
                        self.assertEqual(result["applied"]["effectiveVirtualRoute"], {"v1": v1, "v2": v2})
                        self.assertEqual(result["applied"]["routeIov"], 0x50 | (0x08 if v1 == 0 else 0) | (0x02 if v2 == 0 else 0))

    def test_independent_editor_iov_change_preserves_topology_and_positions(self):
        with self._supported():
            result = artemis_acp_runtime.apply_route_state({
                "inputRouting": {"A": 2, "B": 1},
                "outputRouting": {"A": 1, "B": 2},
                "virtualLoop1Enabled": True,
                "virtualLoop2Enabled": False,
                "virtualRoute": {"v1": 2, "v2": 6},
                "stateCode": "10000200",
                "busASlots": [1],
                "busBSlots": [2],
                "routeApplyMode": "iov",
            }, dry_run=False)

        client = FakeClient.instances[-1]
        self.assertEqual(client.route_events, [
            ("prepare", 0x9A, 242, 0),
            ("virtual-prepare", 2, 0),
            ("commit", 0x2B),
        ])
        self.assertEqual(result["routeApplyMode"], "full")
        self.assertEqual(result["applied"], {
            "routeIov": 0x92,
            "routeSlots": 242,
            "routeMisc": 0,
            "virtualRoute": {"v1": 2, "v2": 6},
            "effectiveVirtualRoute": {"v1": 2, "v2": 0},
        })
        self.assertIn("--full-route --iov 0x9A --state 10000200", result["routeCommand"])

    def test_prepare_keeps_mute_and_commits_latest_virtual_guard(self):
        with self._supported():
            result = artemis_acp_runtime.prepare_route_bytes(
                0x52, 1, 0xC0, virtual_route={"v1": 2, "v2": 6}, dry_run=False,
            )
            client = FakeClient.instances[-1]
            self.assertEqual(client.route_events, [("prepare", 0x5A, 1, 0xC0), ("virtual-prepare", 2, 0)])
            self.assertEqual(result["guard"], 0x2B)
            self.assertEqual(result["applied"]["routeMisc"], 0xC1)
            self.assertEqual(result["applied"]["routeIov"], 0x52)
            self.assertEqual(result["applied"]["virtualRoute"], {"v1": 2, "v2": 6})
            artemis_acp_runtime.commit_route_guard(
                result["guard"], route_iov=0x52, route_slots=1, route_misc=0xC0,
                virtual_route={"v1": 2, "v2": 6}, dry_run=False,
            )
            self.assertEqual(client.route_events[-1], ("commit", 0x2B))

    def test_same_live_insertions_keep_the_acknowledged_physical_guard(self):
        with self._supported(), mock.patch.object(FakeClient, "virtual_route_get", return_value=(3, 6)):
            result = artemis_acp_runtime.apply_route_bytes(
                0x50, 1, 0xC0, virtual_route=(3, 6), dry_run=False,
            )
        client = FakeClient.instances[-1]
        self.assertEqual(client.route_events, [("prepare", 0x5A, 1, 0xC0), ("commit", 0x2A)])
        self.assertEqual(result["applied"]["effectiveVirtualRoute"], {"v1": 3, "v2": 6})

    def test_muted_route_uses_virtual_set_without_releasing_mute(self):
        with self._supported():
            artemis_acp_runtime.apply_route_bytes(0x50, 1, 0xC1, virtual_route=(1, 5), dry_run=False)
        self.assertEqual(FakeClient.instances[-1].route_events, [("set", 0x5A, 1, 0xC1), ("virtual-set", 1, 5)])

    def test_incompatible_firmware_rejected_before_physical_mutation(self):
        with mock.patch.object(artemis_acp_runtime, "artemis_acp", return_value=self._fake_acp()):
            with self.assertRaisesRegex(artemis_acp_runtime.VirtualRoutingNotSupported, "Incompatible firmware"):
                artemis_acp_runtime.apply_route_bytes(0x50, 1, 0xC0, virtual_route=(1, 6), dry_run=False)
        self.assertEqual(FakeClient.instances[-1].route_events, [])

    def test_missing_host_command_rejected_before_physical_mutation(self):
        with self._supported(), mock.patch.object(FakeClient, "virtual_route_prepare", None):
            with self.assertRaisesRegex(artemis_acp_runtime.VirtualRoutingNotSupported, "host tools"):
                artemis_acp_runtime.prepare_route_bytes(0x50, 1, 0xC0, virtual_route=(1, 6), dry_run=False)
            self.assertFalse(artemis_acp_runtime.firmware_route_capabilities()["independentVirtualRouting"])
        self.assertEqual(FakeClient.instances[-1].route_events, [])

    def test_failed_virtual_prepare_never_commits_or_falls_back(self):
        with self._supported(), mock.patch.object(FakeClient, "virtual_route_prepare", side_effect=TimeoutError("lost virtual acknowledgement")):
            with self.assertRaises(TimeoutError):
                artemis_acp_runtime.apply_route_bytes(0x50, 1, 0xC0, virtual_route=(2, 5), dry_run=False)
        client = FakeClient.instances[-1]
        self.assertEqual(client.route_events, [("prepare", 0x5A, 1, 0xC0)])
        self.assertEqual(client.route_sets, [])
        self.assertEqual(client.route_commits, [])

    def test_virtual_ack_mismatch_keeps_prepared_route_muted(self):
        with self._supported(), mock.patch.object(FakeClient, "virtual_route_prepare", return_value=(0, 0, 43)):
            with self.assertRaisesRegex(RuntimeError, "different prepared virtual"):
                artemis_acp_runtime.apply_route_bytes(0x50, 1, 0xC0, virtual_route=(2, 5), dry_run=False)
        self.assertEqual(FakeClient.instances[-1].route_commits, [])

    def test_legacy_physical_only_route_clears_previous_virtual_positions(self):
        with self._supported(), mock.patch.object(FakeClient, "virtual_route_get", return_value=(3, 6)):
            result = artemis_acp_runtime.apply_route_bytes(0x5A, 1, 0xC0, dry_run=False)
        self.assertEqual(FakeClient.instances[-1].virtual_route_prepares, [(0, 0)])
        self.assertNotIn("virtualRoute", result["applied"])

    def test_legacy_paired_virtual_route_requires_migration_on_rev_e(self):
        with self._supported():
            with self.assertRaisesRegex(artemis_acp_runtime.VirtualRoutingNotSupported, "legacy virtual loops"):
                artemis_acp_runtime.apply_route_bytes(0x50, 123, 0, dry_run=False)
        self.assertEqual(FakeClient.instances[-1].route_events, [])

    def test_active_route_reads_independent_sites_and_logical_enable_state(self):
        FakeClient.route_get_value = (0x5A, 1, 0xC0)
        with self._supported():
            artemis_acp_runtime.apply_route_bytes(0x52, 1, 0xC1, virtual_route=(3, 6), dry_run=False)
            result = artemis_acp_runtime.get_active_route()
        self.assertEqual(result, {"route_iov": 0x52, "route_slots": 1, "route_misc": 0xC0, "virtual_route": {"v1": 3, "v2": 0}})

    def test_invalid_virtual_position_rejected_before_connecting(self):
        for value in ({"v1": 1}, {"v1": 7, "v2": 0}, {"v1": True, "v2": 1}):
            with self.subTest(value=value), self.assertRaises(ValueError):
                artemis_acp_runtime.apply_route_bytes(0x50, 1, 0xC0, virtual_route=value, dry_run=False)
        self.assertEqual(FakeClient.instances, [])

if __name__ == "__main__":
    unittest.main()
