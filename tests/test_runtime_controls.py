from __future__ import annotations

import json
from pathlib import Path
import tempfile
import unittest
from unittest import mock

from backend import runtime_controls


def _alsa_control_output(raw_value: int) -> str:
    return "\n".join(
        [
            "numid=1,iface=MIXER,name='IN Volume'",
            "  ; type=INTEGER,access=rw---R--,values=1,min=0,max=255,step=0",
            f"  : values={raw_value}",
            "  | dBscale-min=-127.50dB,step=0.50dB,mute=0",
        ]
    )


class FakeVirtualConfig:
    def __init__(self) -> None:
        self.values: dict[str, float] = {}
        self.set_calls: list[dict[str, float]] = []
        self.externally_muted_calls: list[bool] = []
        self.preview_calls: list[dict[str, float]] = []
        self.live_read_calls = 0
        self.cached_read_calls = 0

    def set_amp_head_parameters(
        self,
        values: dict[str, object],
        *,
        externally_muted: bool = False,
    ) -> dict[str, float]:
        applied = {str(key): float(value) for key, value in values.items()}
        self.values.update(applied)
        self.set_calls.append(applied)
        self.externally_muted_calls.append(bool(externally_muted))
        return dict(applied)

    def get_amp_head_parameters(self, parameter_names) -> dict[str, float]:
        self.live_read_calls += 1
        return {str(name): self.values.get(str(name), 0.0) for name in parameter_names}

    def cached_amp_head_parameters(self, parameter_names) -> dict[str, float]:
        self.cached_read_calls += 1
        return {str(name): self.values.get(str(name), 0.0) for name in parameter_names}

    def preview_amp_head_parameters(self, values: dict[str, object]) -> dict[str, float]:
        applied = {str(key): float(value) for key, value in values.items()}
        self.preview_calls.append(applied)
        return dict(applied)


class RuntimeControlsTests(unittest.TestCase):
    def _capture_text_commands(self) -> tuple[list[tuple[list[str], dict[str, object]]], object]:
        calls: list[tuple[list[str], dict[str, object]]] = []

        def fake_execute_text_commands(commands: list[str], **kwargs):
            calls.append((list(commands), dict(kwargs)))
            return {"commands": list(commands), **kwargs, "dryRun": True}

        return calls, mock.patch(
            "backend.runtime_controls.execute_text_commands",
            side_effect=fake_execute_text_commands,
        )

    def test_list_wifi_network_records_deduplicates_and_sorts_results(self) -> None:
        nmcli_output = "\n".join(
            [
                "Studio\\:5G:WPA2:61:*",
                "Studio\\:5G:WPA2:54: ",
                "Guest:--:40: ",
            ]
        )
        with mock.patch("backend.runtime_controls.shutil.which", return_value="/usr/bin/nmcli"):
            with mock.patch("backend.runtime_controls._run_command", return_value=(0, nmcli_output, "")):
                networks, error = runtime_controls.list_wifi_network_records()

        self.assertIsNone(error)
        self.assertEqual(len(networks), 2)
        self.assertEqual(networks[0]["ssid"], "Studio:5G")
        self.assertTrue(networks[0]["connected"])
        self.assertEqual(networks[1]["ssid"], "Guest")

    def test_set_brightness_clamps_to_minimum_percent(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            brightness_path = root / "brightness"
            max_brightness_path = root / "max_brightness"
            brightness_path.write_text("255\n", encoding="utf-8")
            max_brightness_path.write_text("255\n", encoding="utf-8")

            with mock.patch.dict("os.environ", {"HOUSTON_DATA_DIR": str(root)}), mock.patch(
                "backend.runtime_controls._backlight_nodes",
                return_value=(brightness_path, max_brightness_path),
            ):
                result = runtime_controls.set_brightness(0)
                written_value = int(brightness_path.read_text(encoding="utf-8").strip())
                saved = json.loads((root / "state/device/screen-brightness.json").read_text())

        self.assertEqual(result["brightness"], runtime_controls.MIN_BRIGHTNESS_PERCENT)
        self.assertEqual(written_value, 26)
        self.assertEqual(saved, {"brightness": 10})

    def test_set_led_brightness_persists_device_wide_limit(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            state_path = Path(temp_dir) / "state" / "device" / "led-brightness.json"
            with (
                mock.patch.dict(
                    "os.environ",
                    {"HOUSTON_LED_BRIGHTNESS_STATE_FILE": str(state_path)},
                    clear=False,
                ),
                mock.patch(
                    "backend.runtime_controls.set_native_led_brightness",
                    return_value={"brightness": 73, "appliedOp": 0x0B},
                ) as set_native,
            ):
                result = runtime_controls.set_led_brightness(73)
                persisted = json.loads(state_path.read_text(encoding="utf-8"))

        self.assertEqual(persisted, {"schemaVersion": 1, "brightness": 73})
        self.assertEqual(result["brightness"], 73)
        self.assertEqual(result["statePath"], str(state_path))
        set_native.assert_called_once_with(
            73,
            group="led",
            port=None,
            baudrate=None,
            timeout=0.25,
            source="Runtime LED Brightness",
        )

    def test_set_led_brightness_remains_persisted_when_firmware_is_unavailable(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            state_path = Path(temp_dir) / "state" / "device" / "led-brightness.json"
            with (
                mock.patch.dict(
                    "os.environ",
                    {"HOUSTON_LED_BRIGHTNESS_STATE_FILE": str(state_path)},
                    clear=False,
                ),
                mock.patch(
                    "backend.runtime_controls.set_native_led_brightness",
                    side_effect=RuntimeError("UART unavailable"),
                ),
            ):
                with self.assertRaisesRegex(RuntimeError, "UART unavailable"):
                    runtime_controls.set_led_brightness(0)
                persisted = json.loads(state_path.read_text(encoding="utf-8"))

        self.assertEqual(persisted, {"schemaVersion": 1, "brightness": 0})

    def test_set_mixer_virtual_loop_input_level_uses_rev_e_alsa_codec_control(self) -> None:
        with (
            mock.patch("backend.runtime_controls.shutil.which", return_value="/usr/bin/amixer"),
            mock.patch(
                "backend.runtime_controls._run_command",
                return_value=(0, _alsa_control_output(242), ""),
            ) as run_command,
        ):
            result = runtime_controls.set_mixer_strip_level("virtual-loop-in-1", 80)

        self.assertEqual(result["stripId"], "virtual-loop-in-1")
        self.assertEqual(result["level"], 79.69)
        self.assertEqual(result["db"], -6.5)
        self.assertEqual(result["alsaCard"], "CS4282P")
        self.assertEqual(result["alsaControl"], "IN1 Volume")
        run_command.assert_called_once_with(
            [
                "/usr/bin/amixer",
                "-c",
                "CS4282P",
                "cset",
                "name=IN1 Volume",
                "242",
            ],
            timeout=runtime_controls.ALSA_CODEC_TIMEOUT_SECONDS,
        )

    def test_preview_mixer_virtual_loop_input_level_updates_alsa_codec(self) -> None:
        with (
            mock.patch("backend.runtime_controls.shutil.which", return_value="/usr/bin/amixer"),
            mock.patch(
                "backend.runtime_controls._run_command",
                return_value=(0, _alsa_control_output(229), ""),
            ) as run_command,
        ):
            result = runtime_controls.set_mixer_strip_level(
                "virtual-loop-in-2",
                60,
                preview=True,
            )

        self.assertEqual(result["level"], 59.38)
        self.assertEqual(result["db"], -13.0)
        self.assertEqual(result["alsaControl"], "IN2 Volume")
        self.assertTrue(result["preview"])
        self.assertEqual(run_command.call_args.args[0][-2:], ["name=IN2 Volume", "229"])

    def test_preset_scene_can_skip_an_identical_applied_alsa_codec_level(self) -> None:
        cache_key = "CS4282P:IN1 Volume"
        with runtime_controls._ALSA_CODEC_LEVEL_CACHE_LOCK:
            runtime_controls._ALSA_CODEC_APPLIED_RAW_LEVELS.pop(cache_key, None)

        with (
            mock.patch("backend.runtime_controls.shutil.which", return_value="/usr/bin/amixer"),
            mock.patch(
                "backend.runtime_controls._run_command",
                return_value=(0, _alsa_control_output(242), ""),
            ) as run_command,
        ):
            first = runtime_controls.set_mixer_strip_level(
                "virtual-loop-in-1",
                80,
                skip_if_unchanged=True,
            )
            second = runtime_controls.set_mixer_strip_level(
                "virtual-loop-in-1",
                80,
                skip_if_unchanged=True,
            )

        self.assertFalse(first["skipped"])
        self.assertTrue(second["skipped"])
        self.assertEqual(second["rawValue"], 242)
        run_command.assert_called_once()

    def test_preset_output_level_uses_externally_muted_guitarix_transaction(self) -> None:
        config = FakeVirtualConfig()

        result = runtime_controls.set_mixer_strip_level(
            "virtual-loop-out-1",
            72,
            virtual_config_getter=lambda _stack_id: config,
            externally_muted=True,
        )

        self.assertEqual(result["control"], "guitarix")
        self.assertEqual(config.externally_muted_calls, [True])
        self.assertIn("amp.out_master", config.set_calls[0])

    def test_set_mixer_bus_level_uses_native_mixer_bridge(self) -> None:
        with mock.patch(
            "backend.runtime_controls.apply_native_mixer_set",
            return_value={"bus": "a", "attenuationDb": 10.2, "dryRun": True},
        ) as mixer_set:
            result = runtime_controls.set_mixer_strip_level("bus-a-gain", 83)

        mixer_set.assert_called_once()
        self.assertEqual(mixer_set.call_args.args[0], "a")
        self.assertEqual(mixer_set.call_args.kwargs["attenuation_db"], 10.2)
        self.assertIsNone(mixer_set.call_args.kwargs["mute"])
        self.assertEqual(mixer_set.call_args.kwargs["source"], "Mixer Bus Volume")
        self.assertEqual(result["db"], -10.2)
        self.assertEqual(result["bus"], "BUSA")

    def test_set_mixer_bus_mute_uses_native_mixer_bridge(self) -> None:
        with mock.patch(
            "backend.runtime_controls.apply_native_mixer_set",
            return_value={"bus": "b", "mute": True, "dryRun": True},
        ) as mixer_set:
            result = runtime_controls.set_mixer_strip_mute("bus-b-gain", True)

        mixer_set.assert_called_once()
        self.assertEqual(mixer_set.call_args.args[0], "b")
        self.assertTrue(mixer_set.call_args.kwargs["mute"])
        self.assertIsNone(mixer_set.call_args.kwargs["attenuation_db"])
        self.assertEqual(mixer_set.call_args.kwargs["source"], "Mixer Bus Mute")
        self.assertTrue(result["muted"])
        self.assertEqual(result["bus"], "BUSB")

    def test_mixer_global_mute_and_phase_use_route_bridge(self) -> None:
        coordinator = mock.Mock()
        coordinator.update_misc.side_effect = [
            {"routeState": {"routeMisc": 0x01}},
            {"routeState": {"routeMisc": 0x03}},
        ]
        mute_result = runtime_controls.set_mixer_global_mute(True, coordinator=coordinator)
        phase_result = runtime_controls.set_mixer_bus_b_phase_invert(True, coordinator=coordinator)

        self.assertEqual(coordinator.update_misc.call_args_list[0].kwargs["global_mute"], True)
        self.assertEqual(coordinator.update_misc.call_args_list[1].kwargs["bus_b_phase_invert"], True)
        self.assertEqual(coordinator.update_misc.call_args_list[0].kwargs["source"], "Mixer Global Mute")
        self.assertEqual(coordinator.update_misc.call_args_list[1].kwargs["source"], "Mixer Phase")
        self.assertTrue(mute_result["globalMute"])
        self.assertTrue(phase_result["busBPhaseInvert"])

    def test_apply_firmware_route_calls_native_route_helper(self) -> None:
        route = {
            "inputRouting": {"A": 1, "B": 2},
            "outputRouting": {"A": 1, "B": 2},
            "virtualLoop1Enabled": True,
            "virtualLoop2Enabled": True,
            "busASlots": [2, 4],
            "busBSlots": [1],
        }

        with mock.patch(
            "backend.runtime_controls.apply_native_route_state",
            return_value={"routeIov": 0x50, "routeSlots": 0x38, "routeMisc": 0},
        ) as apply_route:
            result = runtime_controls.apply_firmware_route(route, group="preset")

        apply_route.assert_called_once()
        self.assertEqual(apply_route.call_args.args[0], route)
        self.assertEqual(apply_route.call_args.kwargs["group"], "preset")
        self.assertEqual(result["group"], "preset")

    def test_partial_firmware_route_bypasses_full_route_coordinator(self) -> None:
        route = {
            "inputRouting": {"A": 1, "B": 2},
            "outputRouting": {"A": 1, "B": 2},
            "virtualLoop1Enabled": False,
            "virtualLoop2Enabled": False,
            "busASlots": [1, 2, 3],
            "busBSlots": [],
            "routeApplyMode": "iov",
        }
        coordinator = mock.Mock()
        coordinator.record_applied_route_fragment.return_value = {
            "desired": {"routeIov": 0x5A, "routeSlots": 0x0E, "routeMisc": 0}
        }

        with mock.patch(
            "backend.runtime_controls.apply_native_route_state",
            return_value={"routeIov": 0x5A, "routeSlots": 0, "routeMisc": 0},
        ) as apply_route:
            result = runtime_controls.apply_firmware_route(route, group="firmware", coordinator=coordinator)

        coordinator.apply_structured.assert_not_called()
        coordinator.record_applied_route_fragment.assert_called_once_with(
            route_iov=0x5A,
            route_slots=None,
            route_misc=0,
        )
        apply_route.assert_called_once()
        self.assertEqual(result["group"], "firmware")
        self.assertEqual(result["routeState"]["desired"]["routeIov"], 0x5A)

    def test_rev_e_partial_editor_edits_use_complete_position_coordinator(self) -> None:
        for mode in ("iov", "state"):
            with self.subTest(mode=mode):
                route = {
                    "routeApplyMode": mode, "virtualRoute": {"v1": 0, "v2": 2},
                    "physicalOrder": {"A": [5, 3, 1, 4, 2], "B": [1, 2, 3]},
                }
                coordinator = mock.Mock()
                coordinator.apply_structured.return_value = {"applied": route}
                with mock.patch("backend.runtime_controls.apply_native_route_state") as native:
                    runtime_controls.apply_firmware_route(route, coordinator=coordinator)
                native.assert_not_called()
                coordinator.record_applied_route_fragment.assert_not_called()
                self.assertEqual(coordinator.apply_structured.call_args.args, (route,))

    def test_full_editor_route_skips_an_identical_confirmed_route(self) -> None:
        route = {
            "routeIov": 0x5A,
            "routeSlots": 0x0E,
            "routeMisc": 0,
        }
        coordinator = mock.Mock()
        coordinator.apply_structured.return_value = {
            "applied": dict(route),
            "skipped": True,
            "skipReason": "route already applied",
        }

        result = runtime_controls.apply_firmware_route(
            route,
            group="firmware",
            coordinator=coordinator,
        )

        coordinator.apply_structured.assert_called_once_with(
            route,
            group="firmware",
            source="Preset FIRMWARE Firmware Route",
            port=None,
            baudrate=None,
            timeout=0.25,
            skip_if_unchanged=True,
        )
        self.assertTrue(result["skipped"])

    def test_preset_firmware_commands_use_native_text_fallback(self) -> None:
        with mock.patch(
            "backend.runtime_controls.execute_text_commands",
            return_value={"commands": ["GMUTE"], "commandText": "GMUTE\n"},
        ) as execute_text:
            result = runtime_controls.send_preset_firmware_commands(
                ["GMUTE"],
                group="firmware",
                unsafe_route_mutation=True,
            )

        execute_text.assert_called_once()
        self.assertEqual(execute_text.call_args.args[0], ["GMUTE"])
        self.assertEqual(result["group"], "firmware")

    def test_preset_firmware_commands_write_uart_history(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            history_path = Path(temp_dir) / "uart-history.jsonl"
            with mock.patch.dict(
                "os.environ",
                {
                    "HOUSTON_UART_HISTORY_LOG": str(history_path),
                    "HOUSTON_FIRMWARE_DRY_RUN": "1",
                },
                clear=False,
            ):
                runtime_controls.send_preset_firmware_commands(["GMUTE"], group="firmware", unsafe_route_mutation=True)
            entries = [
                json.loads(line)
                for line in history_path.read_text(encoding="utf-8").splitlines()
                if line.strip()
            ]

        self.assertEqual(entries[0]["event"], "firmware_text.begin")
        self.assertEqual(entries[-1]["event"], "firmware_text.dry_run")
        self.assertEqual(entries[-1]["commands"], ["GMUTE"])
        self.assertEqual(entries[-1]["group"], "firmware")

    def test_preset_midi_uses_native_preset_midi_helper(self) -> None:
        preset = {"metadata": {"ui_state": {"midi_send_page": {"channel": "3", "control_change": "74", "program_change": "12"}}}}
        with mock.patch(
            "backend.runtime_controls.send_native_preset_midi",
            return_value={"commands": ["MIDI CC 3 74 12"], "skipped": False},
        ) as send_midi:
            result = runtime_controls.send_preset_midi(preset, group="preset")

        send_midi.assert_called_once()
        self.assertEqual(send_midi.call_args.args[0], preset)
        self.assertEqual(result["group"], "preset")
        self.assertEqual(result["commands"], ["MIDI CC 3 74 12"])

    def test_mixer_solo_release_unmutes_only_the_opposite_bus(self) -> None:
        coordinator = mock.Mock()

        with mock.patch(
            "backend.runtime_controls.apply_native_mixer_set",
            return_value={"bus": "a", "mute": False, "dryRun": True},
        ) as mixer_set:
            result = runtime_controls.set_mixer_strip_solo("bus-b-gain", False, coordinator=coordinator)

        coordinator.update_virtual_loops.assert_not_called()
        mixer_set.assert_called_once()
        self.assertEqual(mixer_set.call_args.args[0], "a")
        self.assertFalse(mixer_set.call_args.kwargs["mute"])
        self.assertEqual(mixer_set.call_args.kwargs["source"], "Mixer Solo Release")
        self.assertFalse(result["solo"])
        self.assertEqual(result["inverseMuteBus"], "BUSA")

    def test_virtual_loop_mute_uses_serialized_audio_session_transition(self) -> None:
        coordinator = mock.Mock()
        transition = mock.Mock(return_value={"routeIov": 0x02})

        result = runtime_controls.set_mixer_virtual_loop_mute(
            "virtual-loop-in-1",
            False,
            coordinator=coordinator,
            virtual_loop_transition=transition,
        )

        transition.assert_called_once_with(True, None, "Mixer Virtual Loop Mute")
        coordinator.update_virtual_loops.assert_not_called()
        self.assertFalse(result["muted"])
        self.assertEqual(result["firmware"]["routeIov"], 0x02)

    def test_virtual_loop_bypass_sets_the_physical_relay_bit(self) -> None:
        coordinator = mock.Mock()
        transition = mock.Mock(return_value={"routeIov": 0x5A})

        result = runtime_controls.set_mixer_virtual_loop_mute(
            "virtual-loop-out-1",
            True,
            coordinator=coordinator,
            virtual_loop_transition=transition,
        )

        transition.assert_called_once_with(False, None, "Mixer Virtual Loop Mute")
        coordinator.update_virtual_loops.assert_not_called()
        self.assertTrue(result["muted"])
        self.assertEqual(result["virtualLoop"], 1)
        self.assertEqual(result["firmware"]["routeIov"] & 0x08, 0x08)

    def test_mixer_solo_mutes_only_the_opposite_bus(self) -> None:
        coordinator = mock.Mock()
        events: list[tuple[object, ...]] = []

        def transition(v1, v2, source):
            events.append(("route", v1, v2, source))
            return {"routeIov": 0x0A}

        with mock.patch(
            "backend.runtime_controls.apply_native_mixer_set",
            side_effect=lambda *_args, **_kwargs: events.append(("mixer",)),
        ):
            runtime_controls.set_mixer_strip_solo(
                "bus-b-gain",
                True,
                coordinator=coordinator,
                virtual_loop_transition=transition,
            )

        self.assertEqual(events, [("mixer",)])
        coordinator.update_virtual_loops.assert_not_called()

    def test_apply_mixer_zero_uses_baseline_levels(self) -> None:
        configs = {"primary": FakeVirtualConfig(), "secondary": FakeVirtualConfig()}
        coordinator = mock.Mock()
        coordinator.update_route_controls.return_value = {"routeIov": 0x50, "routeState": {"routeMisc": 0x00}}

        with (
            mock.patch(
                "backend.runtime_controls.apply_native_mixer_set",
                return_value={"dryRun": True},
            ) as mixer_set,
            mock.patch(
                "backend.runtime_controls._set_alsa_codec_strip_level",
                side_effect=lambda strip, level: {
                    "stripId": strip["strip_id"],
                    "level": level,
                    "alsaControl": strip["alsa_control"],
                },
            ) as alsa_set,
        ):
            result = runtime_controls.apply_mixer_zero(
                virtual_config_getter=lambda stack_id: configs[str(stack_id)],
                coordinator=coordinator,
            )

        self.assertEqual([call.args[0] for call in mixer_set.call_args_list], ["a", "b", "both"])
        self.assertEqual(mixer_set.call_args_list[0].kwargs["attenuation_db"], 0.0)
        self.assertEqual(mixer_set.call_args_list[1].kwargs["attenuation_db"], 0.0)
        self.assertFalse(mixer_set.call_args_list[2].kwargs["mute"])
        coordinator.update_route_controls.assert_called_once_with(
            virtual_loop_1_enabled=True,
            virtual_loop_2_enabled=True,
            global_mute=False,
            bus_b_phase_invert=False,
            source="Mixer Zero",
            timeout=runtime_controls.MIXER_UART_TIMEOUT_SECONDS,
            retries=runtime_controls.MIXER_UART_RETRIES,
            suppress_recovery_on_error=True,
        )
        self.assertEqual(
            [(call.args[0]["alsa_control"], call.args[1]) for call in alsa_set.call_args_list],
            [("IN1 Volume", 100.0), ("IN2 Volume", 100.0)],
        )
        self.assertEqual(configs["primary"].values["amp.out_master"], 0.0)
        self.assertEqual(configs["secondary"].values["amp.out_master"], 0.0)
        self.assertEqual(result["channels"][0]["level"], 100.0)
        self.assertEqual(len(result["alsaCodec"]), 2)
        self.assertEqual(result["channels"][2]["db"], 0.0)
        self.assertAlmostEqual(result["channels"][2]["level"], 100.0)
        self.assertEqual(result["channels"][4]["level"], 100.0)

    def test_mixer_runtime_status_reports_guitarix_averages_and_route_mutes(self) -> None:
        configs = {"primary": FakeVirtualConfig(), "secondary": FakeVirtualConfig()}
        configs["primary"].values.update({"amp.out_master": -5.0})
        configs["secondary"].values.update({"amp.out_master": -3.0})
        coordinator = mock.Mock()
        coordinator.status.return_value = {
            "desired": {"routeIov": 0x5A, "routeSlots": 0, "routeMisc": 0x43},
        }

        def read_alsa(strip):
            if strip["strip_id"] == "virtual-loop-in-1":
                return {"stripId": strip["strip_id"], "level": 80.0, "db": -25.5}
            return {"stripId": strip["strip_id"], "level": 60.0, "db": -51.0}

        with mock.patch(
            "backend.runtime_controls._read_alsa_codec_strip_level",
            side_effect=read_alsa,
        ):
            result = runtime_controls.mixer_runtime_status(
                virtual_config_getter=lambda stack_id: configs[str(stack_id)],
                coordinator=coordinator,
            )

        channels_by_strip = {channel["strip_id"]: channel for channel in result["channels"]}
        self.assertEqual(channels_by_strip["virtual-loop-in-1"]["db"], -25.5)
        self.assertEqual(channels_by_strip["virtual-loop-in-1"]["level"], 80.0)
        self.assertTrue(channels_by_strip["virtual-loop-in-1"]["mute"])
        self.assertTrue(channels_by_strip["virtual-loop-out-2"]["mute"])
        self.assertTrue(result["globalMute"])
        self.assertTrue(result["busBPhaseInvert"])
        self.assertFalse(result["physicalLoop1Enabled"])
        self.assertTrue(result["physicalLoop2Enabled"])
        self.assertEqual(sum(config.live_read_calls for config in configs.values()), 0)
        self.assertGreater(sum(config.cached_read_calls for config in configs.values()), 0)

    def test_mixer_runtime_status_defaults_to_safe_pair_bypasses(self) -> None:
        result = runtime_controls.mixer_runtime_status()

        self.assertFalse(result["virtualLoop1Enabled"])
        self.assertFalse(result["virtualLoop2Enabled"])
        self.assertFalse(result["physicalLoop1Enabled"])
        self.assertFalse(result["physicalLoop2Enabled"])


if __name__ == "__main__":
    unittest.main()
