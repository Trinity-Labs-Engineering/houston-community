from __future__ import annotations

import json
from pathlib import Path
import tempfile
import unittest

from backend.midi_map import (
    DEVICE_PC_MAPPINGS,
    OBJECT_PAGE_CONTROLLERS,
    load_or_generate_midi_map,
    lookup_entry,
    read_midi_map,
    write_midi_map,
)


def _write_json(path: Path, payload: object) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload), encoding="utf-8")


class MidiMapTests(unittest.TestCase):
    def test_persisted_map_is_the_runtime_source_of_truth(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            map_path = root / "midi" / "map.md"
            map_path.parent.mkdir(parents=True)
            # Move the built-in FS1 action away from its generated PC address.
            map_path.write_text("99: FS1 Press\n", encoding="utf-8")

            result = load_or_generate_midi_map(root)
            self.assertFalse(result["updated"])
            self.assertEqual(map_path.read_text(encoding="utf-8"), "99: FS1 Press\n")
            self.assertEqual(result["entries"][0]["program"], 99)
            self.assertEqual(result["entries"][0]["action"], "footswitch_press")
            self.assertEqual(result["entries"][0]["targetIndex"], 0)
            self.assertIsNone(lookup_entry(root, message_type="pc", program=6))
            entry = lookup_entry(root, message_type="pc", program=99)
            self.assertIsNotNone(entry)
            assert entry is not None
            self.assertEqual(entry.action, "footswitch_press")

    def test_write_midi_map_generates_channel_less_rows_from_data_root(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            _write_json(
                root / "presets" / "clean" / "preset.json",
                {
                    "type": "Preset",
                    "name": "Clean",
                    "path": str(root / "presets" / "clean" / "preset.json"),
                    "createdAt": "2026-01-01T12:00:00Z",
                    "tags": ["core"],
                    "midi": {"midi_address": "1,12", "midi_out": []},
                },
            )
            _write_json(
                root / "songs" / "first-song.json",
                {
                    "type": "Song",
                    "name": "First Song",
                    "path": str(root / "songs" / "first-song.json"),
                    "createdAt": "2026-01-02T12:00:00Z",
                    "extra": {"midiIndex": 5},
                },
            )
            _write_json(
                root / "setlists" / "set.json",
                {
                    "type": "Setlist",
                    "name": "Main Set",
                    "path": str(root / "setlists" / "set.json"),
                    "createdAt": "2026-01-03T12:00:00Z",
                },
            )
            _write_json(
                root / "pedalboards" / "main-board.json",
                {
                    "type": "Pedalboard",
                    "id": "board-1",
                    "name": "Main Board",
                    "createdAt": "2026-01-04T12:00:00Z",
                },
            )

            result = write_midi_map(root)
            map_path = Path(result["path"])
            text = map_path.read_text(encoding="utf-8")

            self.assertIn("0: Toggle Tuner\n", text)
            self.assertIn("1: Preset 1\n", text)
            self.assertIn("6: FS1 Press\n", text)
            self.assertIn("11: FS1 Release\n", text)
            self.assertIn("16: Toggle Recorder\n", text)
            self.assertIn("27: Toggle Global Loop Bypass\n", text)
            self.assertNotIn("41: Send MIDI Mapping Over Bluetooth SysEx\n", text)
            self.assertNotIn("43: Acknowledge Heartbeat Packet For Bluetooth MIDI\n", text)
            self.assertNotIn("123,0: Toggle Recorder\n", text)
            self.assertNotIn("127,127: Acknowledge Heartbeat Packet For Bluetooth MIDI\n", text)
            # Legacy object-level address/index hints no longer affect the
            # contiguous creation-order receive map.
            self.assertIn("1,0: Load Preset: Clean\n", text)
            self.assertIn("61,0: Load Song: First Song\n", text)
            self.assertIn("122,0: Load Setlist: Main Set\n", text)
            self.assertNotIn("Load Pedalboard: Main Board", text)
            self.assertFalse(any(line.startswith("#") for line in text.splitlines()))
            self.assertTrue(
                any(
                    entry.get("program") == 6 and entry.get("action") == "footswitch_press"
                    for entry in result["entries"]
                )
            )
            self.assertTrue(
                any(
                    entry.get("program") == 11 and entry.get("action") == "footswitch_release"
                    for entry in result["entries"]
                )
            )

            entries = read_midi_map(root)
            self.assertTrue(any(entry.key == "pc:0" and entry.label == "Toggle Tuner" for entry in entries))
            self.assertTrue(any(entry.key == "cc:61,0" and entry.label == "Load Song: First Song" for entry in entries))
            self.assertTrue(any(
                entry.get("address") == "1,0" and entry.get("targetType") == "preset"
                for entry in result["entries"]
            ))

    def test_legacy_wireless_rows_survive_and_do_not_dispatch(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            path = Path(temp_dir, "midi/map.md")
            path.parent.mkdir()
            legacy = "41: Send MIDI Mapping Over Bluetooth SysEx"
            path.write_text(legacy + "\n99: FS1 Press\n")
            for _ in range(2):
                load_or_generate_midi_map(temp_dir)
                self.assertIsNone(lookup_entry(temp_dir, message_type="pc", program=41))
                self.assertIsNotNone(lookup_entry(temp_dir, message_type="pc", program=99))
                self.assertIn(legacy, path.read_text())
                self.assertIn("99: FS1 Press", path.read_text())
            write_midi_map(temp_dir)
            self.assertIn(legacy, path.read_text())

    def test_device_actions_fill_pc_16_through_40_and_preserve_operands(self) -> None:
        self.assertEqual([mapping[0] for mapping in DEVICE_PC_MAPPINGS], list(range(16, 41)))

        with tempfile.TemporaryDirectory() as temp_dir:
            entries = write_midi_map(temp_dir)["entries"]
            by_action_and_program = {
                (entry["action"], entry["program"]): entry
                for entry in entries
                if entry["messageType"] == "pc"
            }
            self.assertEqual(by_action_and_program[("remove_jam_preset", 17)]["targetIndex"], 1)
            self.assertEqual(by_action_and_program[("assign_active_preset_to_slot", 26)]["targetIndex"], 5)
            self.assertEqual(by_action_and_program[("toggle_virtual_amp_stage", 39)]["targetIndex"], 14)

    def test_existing_generated_device_cc_rows_are_migrated_to_pc(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            map_path = root / "midi" / "map.md"
            map_path.parent.mkdir(parents=True)
            map_path.write_text(
                "123,0: Toggle Recorder\n"
                "124,15: Toggle VL-2 Amp IR\n"
                "127,127: Acknowledge Heartbeat Packet For Bluetooth MIDI\n"
                "99: FS1 Press\n",
                encoding="utf-8",
            )

            result = load_or_generate_midi_map(root)
            text = map_path.read_text(encoding="utf-8")
            self.assertTrue(result["updated"])
            self.assertIn("16: Toggle Recorder\n", text)
            self.assertIn("40: Toggle VL-2 Amp IR\n", text)
            self.assertIn("127,127: Acknowledge Heartbeat Packet For Bluetooth MIDI\n", text)
            self.assertIn("99: FS1 Press\n", text)
            self.assertNotIn("123,0:", text)
            self.assertNotIn("124,15:", text)
            self.assertIn("127,127:", text)

    def test_object_ranges_and_new_entries_follow_creation_order(self) -> None:
        self.assertEqual(OBJECT_PAGE_CONTROLLERS["preset"], tuple(range(1, 61)))
        self.assertEqual(OBJECT_PAGE_CONTROLLERS["song"], tuple(range(61, 122)))
        self.assertEqual(OBJECT_PAGE_CONTROLLERS["setlist"], (122,))

        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            map_path = root / "midi" / "map.md"
            map_path.parent.mkdir(parents=True)
            map_path.write_text(
                "1,44: Load Preset: 000\n"
                "5,99: Load Preset: Removed Legacy Preset\n",
                encoding="utf-8",
            )
            _write_json(
                root / "presets" / "000" / "preset.json",
                {
                    "type": "Preset",
                    "name": "000",
                    "creation_time": "10:00_01-01-2026",
                    "midi": {"midi_address": "17,17"},
                },
            )

            # Reading an existing partition reconciles its generated object
            # rows, so upgrades do not require another object save.
            first_result = load_or_generate_midi_map(root)
            first_text = map_path.read_text(encoding="utf-8")
            self.assertIn("1,0: Load Preset: 000\n", first_text)
            self.assertNotIn("1,44: Load Preset: 000\n", first_text)
            self.assertNotIn("Removed Legacy Preset", first_text)

            _write_json(
                root / "presets" / "001" / "preset.json",
                {
                    "type": "Preset",
                    "name": "001",
                    "creation_time": "10:01_01-01-2026",
                },
            )
            second_result = write_midi_map(root)
            second_text = map_path.read_text(encoding="utf-8")
            self.assertIn("1,0: Load Preset: 000\n", second_text)
            self.assertIn("1,1: Load Preset: 001\n", second_text)
            self.assertTrue(first_result["updated"])
            self.assertTrue(second_result["updated"])

            entry = lookup_entry(root, message_type="cc", controller=1, value=1)
            self.assertIsNotNone(entry)
            assert entry is not None
            self.assertEqual(entry.action, "load_preset")
            self.assertEqual(entry.target_name, "001")


if __name__ == "__main__":
    unittest.main()
