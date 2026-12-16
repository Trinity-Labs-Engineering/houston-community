from copy import deepcopy
import json
from pathlib import Path
import tempfile
import unittest

from backend.preset_route_migration import migrate_preset_routes
from models.objects.preset import Preset


def legacy_preset():
    return {
        "type": "Preset", "name": "Imported scene", "schema_version": "2.0",
        "path": "/another-device/presets/scene/preset.json",
        "route_misc": 192,
        "bus_a": [{"loop_id": "L1", "enabled": False}],
        "bus_b": [{"loop_id": "L2", "enabled": False}],
        "virtual_stack": [{"id": "neural-nam", "enabled": True}],
        "metadata": {"ui_state": {
            "bus_input_routing": {"A": 1, "B": 2},
            "bus_output_routing": {"A": 1, "B": 2},
            "virtual_loop_1_enabled": True, "virtual_loop_2_enabled": True,
        }},
    }


class PresetRouteMigrationTests(unittest.TestCase):
    def test_legacy_merge_and_save_resolve_the_same_complete_route(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "presets/scene/preset.json"
            source = legacy_preset()
            preset = Preset.from_dict({**source, "path": str(path)})
            before = preset.merge()["route_state"]
            self.assertEqual(before, {"route_iov": 80, "route_slots": 242, "route_misc": 192})
            self.assertFalse(path.exists())  # Recall does not rewrite a document.
            preset.save(path)
            self.assertEqual(Preset.load(path).merge()["route_state"], before)
            stored = json.loads(path.read_text())
            self.assertIn("fw/firmware.json", stored["data"])
            self.assertEqual(json.loads((path.parent / "fw/firmware.json").read_text())["route_bytes"], [80, 242, 192])

    def test_migration_backs_up_and_only_fills_missing_route_contract(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            path = root / "presets/scene/preset.json"
            path.parent.mkdir(parents=True)
            source = legacy_preset()
            path.write_text(json.dumps(source))
            original = path.read_bytes()
            # A stale, unreferenced sibling must never override editor state.
            (path.parent / "fw").mkdir()
            (path.parent / "fw/firmware.json").write_text(json.dumps({"route_iov": 90, "route_slots": 1, "route_misc": 192}))
            result = migrate_preset_routes(root)
            self.assertEqual(result["errors"], [])
            self.assertEqual(result["changed"], ["presets/scene/preset.json"])
            self.assertEqual((Path(result["backupRoot"]) / "presets/scene/preset.json").read_bytes(), original)
            repaired = json.loads(path.read_text())
            self.assertEqual(repaired, {**source, "route_iov": 80, "route_slots": 242})
            self.assertEqual(migrate_preset_routes(root)["changed"], [])

    def test_complete_routes_and_referenced_presets_are_not_rewritten(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            path = root / "presets/scene/preset.json"
            preset = Preset.from_dict({**legacy_preset(), "path": str(path)})
            preset.save(path)
            before = path.read_bytes()
            self.assertEqual(migrate_preset_routes(root)["changed"], [])
            self.assertEqual(path.read_bytes(), before)
            for source in ({"name": "Empty"}, {**legacy_preset(), "route_iov": 80, "route_slots": 242}):
                preset = Preset.from_dict({**deepcopy(source), "path": str(path)})
                recalled = preset.merge()["route_state"]
                preset.save(path)
                self.assertEqual(Preset.load(path).merge()["route_state"], recalled)


if __name__ == "__main__":
    unittest.main()
