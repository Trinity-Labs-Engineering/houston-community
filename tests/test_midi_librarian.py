from __future__ import annotations

import json
import os
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest
from unittest import mock

from backend.midi_librarian import MidiLibrarian, _id
from backend.rpc import METHODS, RpcError
from models.objects.base.lib.real_library import (
    hydrate_pedalboard_state,
    load_pedalboard_library, save_pedalboard_library,
)
from models.objects.base.midi import MidiMessages


class MidiLibrarianTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.source = self.root / "upstream"
        self.data = self.root / "data"
        (self.source / "data").mkdir(parents=True)
        self.mapping = {"brands": [{"name": "Line 6", "value": "line6", "models": [{"name": "Helix LT", "value": "helixlt"}]}]}
        self.devices = {"line6": {"helixlt": {
            "midi_in": ["DIN5", "USB"], "midi_thru": True, "midi_clock": "Yes",
            "phantom_power": "No", "device_type": "guitar_processor",
            "midi_channel": {"instructions": "Set Global Settings > MIDI Base Channel."},
            "midi_mapping": "Factory mappings", "pc": {"description": "PC 0-127 recalls presets."},
            "url": "https://example.com/helix", "cc": [
                {"name": "Snapshot, select", "value": "69", "min": 0, "max": "127", "description": "Selects a snapshot", "type": "Parameter"},
                {"name": "Tap tempo", "value": 64, "min": 127, "max": 127, "description": "Tap", "type": "System"},
                {"name": "User assignment", "value": "User-defined", "description": "Assign on device", "type": "group"},
            ],
        }}}
        self.write_catalogue()
        self.library = MidiLibrarian(self.data, self.source)

    def write_catalogue(self) -> None:
        (self.source / "data" / "mapping.json").write_text(json.dumps(self.mapping), encoding="utf-8")
        (self.source / "data" / "all.json").write_text(json.dumps(self.devices), encoding="utf-8")

    def device(self) -> dict:
        return self.library.get(self.library.list()[0]["id"])

    def test_openmidi_support_and_complete_metadata(self) -> None:
        device = self.device()
        self.assertEqual(device["functionCount"], 3)
        snapshot, tap, user_defined = device["functions"]
        self.assertEqual(snapshot["controller"], 69)
        self.assertEqual(snapshot["name"], "Snapshot, select")
        self.assertEqual(snapshot["section"], "Parameter")
        self.assertEqual(snapshot["raw"]["description"], "Selects a snapshot")
        self.assertTrue(snapshot["supported"])
        self.assertEqual(tap["min"], 127)
        self.assertFalse(user_defined["supported"])
        self.assertNotIn("controller", user_defined)
        self.assertEqual(device["midiIn"], "DIN5, USB")
        self.assertEqual(device["midiThru"], "Yes")
        self.assertEqual(device["channelInstructions"], "Set Global Settings > MIDI Base Channel.")
        self.assertEqual(device["programChangeDescription"], "PC 0-127 recalls presets.")
        self.assertEqual(device["sourcePath"], "data/brands/line6/helixlt.yaml")

    def test_display_names_favourites_and_ids_survive_dataset_refresh(self) -> None:
        original = (self.source / "data" / "all.json").read_bytes()
        device = self.device()
        function_id = device["functions"][0]["id"]
        device["functions"][0]["displayName"] = "Snapshot"
        self.library.save(device)
        self.library.favourite(device["id"], True)
        self.assertEqual((self.source / "data" / "all.json").read_bytes(), original)
        self.devices["line6"]["helixlt"]["cc"].insert(0, {"name": "Unrelated", "value": 23, "min": 0, "max": 127})
        self.write_catalogue()
        reloaded = MidiLibrarian(self.data, self.source).get(device["id"])
        self.assertTrue(reloaded["favourite"])
        renamed = next(function for function in reloaded["functions"] if function["id"] == function_id)
        self.assertEqual(renamed["displayName"], "Snapshot")
        self.assertEqual(renamed["raw"]["name"], "Snapshot, select")

    def test_legacy_pencil_device_id_resolves_to_openmidi_device(self) -> None:
        legacy_id = "guide-" + _id("Line 6", "Helix LT")
        self.library.overlay_path.parent.mkdir(parents=True)
        self.library.overlay_path.write_text(json.dumps({"schema_version": "1.0", "devices": {legacy_id: {"favourite": True}}}), encoding="utf-8")
        device = self.library.get(legacy_id)
        self.assertTrue(device["favourite"])
        self.assertTrue(device["id"].startswith("openmidi-"))

    def test_local_additions_export_openmidi_yaml_and_keep_pc_in_sidecar(self) -> None:
        device = self.library.save({"manufacturer": "My maker", "name": "My device", "functions": [
            {"type": "cc", "name": "Bypass", "controller": 80, "min": 0, "max": 127, "defaultValue": 127, "usage": "0: Off; 127: On"},
            {"type": "pc", "name": "Lead", "program": 12, "min": 0, "max": 127},
        ]})
        device_id = device["id"]
        export = self.data / "midi" / "library" / "exports" / f"{device_id}.yaml"
        content = export.read_text(encoding="utf-8")
        self.assertIn('brand: "My maker"', content)
        self.assertIn('device_name: "My device"', content)
        self.assertIn("    value: 80", content)
        self.assertIn("Value map: 0: Off; 127: On", content)
        self.assertNotIn("Lead", content)
        persisted = MidiLibrarian(self.data, self.source).get(device_id)
        self.assertEqual(persisted["functions"], device["functions"])
        persisted["name"] = "Renamed device"
        persisted["functions"][1]["program"] = 0
        self.library.save(persisted)
        updated = self.library.get(device_id)
        self.assertEqual(updated["name"], "Renamed device")
        self.assertEqual(updated["functions"][1]["program"], 0)

    def test_invalid_local_function_does_not_modify_saved_library(self) -> None:
        device = self.device()
        device["functions"].append({"type": "cc", "name": "Bad", "controller": 128})
        with self.assertRaises(ValueError):
            self.library.save(device)
        self.assertFalse(self.library.overlay_path.exists())

    def test_missing_dataset_reports_setup_instead_of_an_empty_library(self) -> None:
        with self.assertRaisesRegex(ValueError, "catalogue is missing"):
            MidiLibrarian(self.data, self.root / "missing").list()

    def test_rpc_contract(self) -> None:
        context = SimpleNamespace(root=self.data)
        with mock.patch.dict(os.environ, {"HOUSTON_MIDI_LIBRARY_ROOT": str(self.source)}):
            listed = METHODS["midi.library.list"](context, {})["midiDevices"]
            device = METHODS["midi.library.get"](context, {"id": listed[0]["id"]})["midiDevice"]
            device["functions"][0]["displayName"] = "Snapshot"
            saved = METHODS["midi.library.save"](context, {"device": device})["midiDevice"]
            self.assertEqual(saved["functions"][0]["displayName"], "Snapshot")
            result = METHODS["midi.library.favourite"](context, {"id": device["id"], "favourite": True})
            self.assertTrue(result["midiDevice"]["favourite"])
            with self.assertRaises(RpcError):
                METHODS["midi.library.get"](context, {"id": "../outside"})


class MidiMessagesTests(unittest.TestCase):
    def test_collector_roundtrip_and_explicit_types(self) -> None:
        collector = MidiMessages.from_dict({"midiDevices": [{"id": "helix", "name": "Helix LT", "channel": 1, "port": "din", "libraryId": "guide-helix"}], "messages": [
            {"type": "cc", "channel": "1", "controlChange": "", "programChange": "2"},
            {"type": "pc", "channel": "1", "controlChange": "69", "programChange": "0"},
            {"channel": "1", "control_change": "69", "program_change": "2"},
        ]})
        with tempfile.TemporaryDirectory() as temp:
            path = collector.save(Path(temp) / "midi.json")
            loaded = MidiMessages.load(path)
        self.assertEqual(loaded.devices, collector.devices)
        self.assertEqual([message["type"] for message in loaded.messages], ["cc", "pc", "cc"])
        self.assertEqual(loaded.messages[1]["controlChange"], "")

    def test_board_schema_three_roundtrip_and_legacy_migration(self) -> None:
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp) / "data"
            pedal = {"id": "helix", "name": "My Helix", "midiCapable": True, "midiLibraryId": "guide-helix"}
            state = {"library": [pedal], "slots": [pedal], "fixedSlots": [], "midiDevices": [{"id": "linked-helix", "name": "Helix LT", "channel": 1, "port": "din", "pedalId": "helix", "libraryId": "guide-helix"}], "setupComplete": True}
            boards = save_pedalboard_library(root, [{"id": "board-1", "name": "Board", "state": state}])
            board_path = Path(boards[0]["path"])
            raw = json.loads(board_path.read_text())
            self.assertEqual(raw["schema_version"], "3.0")
            self.assertEqual(raw["state"]["midi"]["type"], "MidiMessages")
            self.assertTrue(raw["state"]["setupComplete"])
            reloaded = load_pedalboard_library(root)[0]["state"]
            self.assertEqual(reloaded["midiDevices"], state["midiDevices"])
            self.assertTrue(reloaded["setupComplete"])
            self.assertTrue(reloaded["slots"][0]["midiCapable"])
            self.assertEqual(reloaded["library"][0]["midiLibraryId"], "guide-helix")
            legacy = hydrate_pedalboard_state(board_path, {"slots": [pedal]})
            self.assertEqual(legacy["midiDevices"], [])

    def test_duplicate_channel_assignments_are_rejected(self) -> None:
        with self.assertRaisesRegex(ValueError, "one device per"):
            MidiMessages(devices=[{"id": "a", "name": "One", "channel": 1}, {"id": "b", "name": "Two", "channel": 1}])


if __name__ == "__main__":
    unittest.main()
