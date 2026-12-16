from __future__ import annotations

import json
from pathlib import Path
import tempfile
import unittest

from models.objects.base.footswitch import Footswitch
from models.objects.base.mixer import Mixer


class FootswitchTests(unittest.TestCase):
    def test_footswitch_exposes_legacy_keyboard_tiers_and_default_bindings(self) -> None:
        switch = Footswitch(switch_id=3)

        self.assertEqual(
            switch.keyboard_mapping,
            {
                "tap": "3",
                "hold_1": "e",
                "hold_2": "d",
                "hold_3": "c",
            },
        )
        self.assertEqual(
            switch.binding_for("jam", "tap"),
            {
                "action": "activate_preset",
                "label": "Select Preset 3",
                "slot": 3,
            },
        )
        self.assertEqual(
            switch.binding_for("jam", "hold_1"),
            {
                "action": "toggle_recorder",
                "label": "Toggle Recorder",
            },
        )

    def test_footswitch_builds_led_packet_and_event_payloads(self) -> None:
        switch = Footswitch(switch_id=2)

        self.assertEqual(
            switch.build_led_request(seq=3),
            {
                "cmd": 0x52,
                "dest_id": 0x01,
                "seq": 0x03,
                "data": [0x02, 34, 197, 94],
                "cobs": True,
            },
        )
        self.assertEqual(switch.packets(seq=3)[0].hex(), "000b520601030222c55eff2800")
        self.assertEqual(
            Footswitch.decode_event_byte(switch.encode_event_byte(True)),
            {
                "switch_id": 2,
                "pressed": True,
                "edge": "PRESS",
                "key": "2",
            },
        )

    def test_footswitch_from_dict_accepts_simple_gui_shape(self) -> None:
        switch = Footswitch.from_dict(
            {
                "switch_id": 5,
                "assignment": "Tap Tempo",
                "ledColor": "cyan",
                "holdDurationSeconds": 1.5,
            }
        )

        self.assertEqual(switch.led_color, "cyan")
        self.assertEqual(switch.keyboard_mapping["hold_1"], "t")
        self.assertEqual(switch.binding_for("default", "tap")["label"], "Tap Tempo")
        self.assertEqual(switch.timing_profile["hold_3_ms"], 4500)


class MixerTests(unittest.TestCase):
    def test_mixer_builds_set_and_get_packets(self) -> None:
        mixer = Mixer(global_mute=True, use_ch1=True, use_ch2=False, ch1_atten_cb=1234, ch2_atten_cb=4321)

        self.assertEqual(
            mixer.build_set_request(seq=4),
            {
                "cmd": 0x60,
                "dest_id": 0x01,
                "seq": 0x04,
                "data": [0x03, 0xD2, 0x04, 0xE1, 0x10],
                "cobs": True,
            },
        )
        self.assertEqual(
            mixer.build_get_request(seq=9),
            {
                "cmd": 0x61,
                "dest_id": 0x01,
                "seq": 0x09,
                "data": [],
                "cobs": True,
            },
        )

    def test_mixer_syncs_hardware_channels_from_gui_channel_levels(self) -> None:
        mixer = Mixer()

        sync = mixer.sync_hardware_from_channels()

        expected_bus_attenuation = 0
        self.assertEqual(sync, {"ch1": expected_bus_attenuation, "ch2": expected_bus_attenuation})
        self.assertEqual(mixer.ch1_atten_cb, expected_bus_attenuation)
        self.assertEqual(mixer.ch2_atten_cb, expected_bus_attenuation)
        self.assertEqual(mixer.channel_by_name("Bus B")["id"], 4)

    def test_mixer_supports_legacy_array_shape_and_response_decode(self) -> None:
        mixer = Mixer.from_dict(
            {
                "faders": [10, 20, 30],
                "pans": [-10, 0, 10],
                "mutes": [True, False, False],
                "solos": [False, True, False],
                "phase": [False, False, True],
            }
        )

        self.assertEqual(mixer.channels[0]["level"], 10.0)
        self.assertEqual(mixer.channels[1]["solo"], True)
        self.assertEqual(mixer.channels[2]["phase"], True)
        self.assertEqual(
            Mixer.decode_get_data(bytes([0x01, 0x34, 0x12, 0x78, 0x56])),
            {
                "global_mute": True,
                "use_ch1": True,
                "use_ch2": True,
                "ch1_atten_cb": 0x1234,
                "ch2_atten_cb": 0x5678,
            },
        )

    def test_mixer_exposes_runtime_zero_baseline_channels(self) -> None:
        channels = Mixer.zero_baseline_channels()

        self.assertEqual(len(channels), 6)
        self.assertEqual(channels[0]["strip_id"], "virtual-loop-in-1")
        self.assertEqual(channels[0]["level"], 100.0)
        self.assertEqual(channels[2]["bus"], "BUSA")
        self.assertEqual(channels[2]["db"], 0.0)
        self.assertEqual(channels[4]["level"], 100.0)
        self.assertAlmostEqual(Mixer.display_db_to_level(0.0), 90.91)
        self.assertEqual(Mixer.level_to_display_db(70), -14.0)

    def test_schema_two_round_trips_all_six_levels_without_db_reinterpretation(self) -> None:
        levels = [17, 29, 41, 83, 67, 79]
        channels = Mixer.zero_baseline_channels()
        for channel, level in zip(channels, levels):
            channel["level"] = level
            # A stale derived field must not override schema 2's canonical
            # six-value vector.
            channel["db"] = 0.0

        stored = Mixer.from_dict(
            {
                "schema_version": "2.0",
                "channels": channels,
                "global_mute": False,
            }
        ).to_dict()
        reloaded = Mixer.from_dict(stored)

        self.assertEqual(stored["data"][0], levels)
        self.assertEqual([channel["level"] for channel in reloaded.channels], [float(value) for value in levels])
        self.assertEqual(
            [channel["db"] for channel in reloaded.channels],
            [-26.56, -22.72, -35.4, -10.2, -3.3, -2.1],
        )
        self.assertEqual(Mixer.runtime_level_to_display_db("bus-b-gain", 83), -10.2)

    def test_mixer_saves_compact_schema_two_and_hydrates_runtime_channels(self) -> None:
        channels = Mixer.zero_baseline_channels()
        channels[0].update({"mute": True, "solo": True})
        channels[3]["phase"] = True
        channels[4].update({"level": 25.0, "db": -7.5, "mute": True})
        legacy_payload = {
            "name": "Compact Mixer",
            "type": "Mixer",
            "channels": channels,
            "mixerChannels": channels,
            "faders": [channel["level"] for channel in channels],
            "pans": [channel["pan"] for channel in channels],
            "mutes": [channel["mute"] for channel in channels],
            "solos": [channel["solo"] for channel in channels],
            "phase": [channel["phase"] for channel in channels],
            "global_mute": True,
            "metadata": {"bus_b_phase_invert": True},
        }
        legacy_size = len(json.dumps(legacy_payload, indent=4).encode("utf-8"))

        with tempfile.TemporaryDirectory() as temp_dir:
            path = Path(temp_dir) / "mixer.json"
            Mixer.from_dict(legacy_payload).save(path)

            stored_text = path.read_text(encoding="utf-8")
            stored = json.loads(stored_text)
            self.assertLess(len(stored_text.encode("utf-8")), legacy_size * 0.1)
            self.assertEqual(stored["schema_version"], "2.0")
            self.assertEqual(len(stored["data"]), 2)
            self.assertEqual(len(stored["data"][0]), 6)
            self.assertIn("firm_data", stored)
            for duplicate in (
                "channels",
                "mixerChannels",
                "faders",
                "pans",
                "mutes",
                "solos",
                "phase",
                "c1",
                "c2",
                "hardware_bindings",
                "command_defaults",
            ):
                self.assertNotIn(duplicate, stored)

            loaded = Mixer.load(path)
            self.assertTrue(loaded.global_mute)
            self.assertTrue(loaded.channels[0]["mute"])
            self.assertTrue(loaded.channels[0]["solo"])
            self.assertTrue(loaded.channel_by_name("Bus B")["phase"])
            self.assertEqual(loaded.channels[4]["level"], 25.0)

            library = loaded.to_library_dict()
            self.assertEqual(len(library["channels"]), 6)
            self.assertTrue(library["metadata"]["bus_b_phase_invert"])
            self.assertNotIn("mixerChannels", library)

    def test_mixer_migrates_legacy_arrays_when_next_saved(self) -> None:
        mixer = Mixer.from_dict(
            {
                "schema_version": "1.0",
                "faders": [10, 20, 30, 40, 50, 60],
                "mutes": [True, False, True, False, True, False],
                "solos": [False, True, False, True, False, True],
                "phase": [True, True, True, True, True, True],
            }
        )

        stored = mixer.to_dict()

        self.assertEqual(stored["schema_version"], "2.0")
        self.assertEqual(stored["data"][0], [10, 20, 30, 40, 50, 60])
        migrated = Mixer.from_dict(stored)
        self.assertEqual(migrated.faders, [10.0, 20.0, 30.0, 40.0, 50.0, 60.0])
        self.assertFalse(migrated.channels[0]["phase"])
        self.assertTrue(migrated.channel_by_name("Bus B")["phase"])


if __name__ == "__main__":
    unittest.main()
