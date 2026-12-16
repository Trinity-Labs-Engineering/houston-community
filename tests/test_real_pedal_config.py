from __future__ import annotations

import json
from pathlib import Path
import tempfile
import unittest

from models.objects.base.lib.real_config import RealConfig
from models.objects.base.lib.real_pedal import DEFAULT_PEDAL_COLOR, RealPedal
from models.objects.base.lib.virtual_amp import VirtualAmp
from models.objects.base.lib.virtual_config import VirtualConfig
from models.objects.base.lib.virtual_pedal import VirtualPedal


class RealPedalConfigTests(unittest.TestCase):
    def test_real_pedal_migrates_legacy_neutral_colours(self) -> None:
        pedal = RealPedal.from_dict(
            {
                "name": "DD-3",
                "loop_id": "L2",
                "bus": "A",
                "slot_index": 1,
                "color": "from-slate-500 to-slate-600",
            }
        )

        self.assertEqual(pedal.color, "#0284C7")
        stored = pedal.to_dict()
        self.assertEqual(stored["color"], "#0284C7")
        self.assertNotIn("color", stored["metadata"])

    def test_real_pedal_uses_new_default_colour_when_missing(self) -> None:
        pedal = RealPedal.from_dict({"name": "Unnamed"})
        self.assertEqual(pedal.color, DEFAULT_PEDAL_COLOR)

    def test_real_config_merge_normalises_legacy_bus_entry_colours(self) -> None:
        config = RealConfig.from_dict(
            {
                "name": "Board",
                "bus_a": [
                    {
                        "id": "rat",
                        "name": "Rat",
                        "loop_id": "L1",
                        "slot_index": 0,
                        "bus": "A",
                        "color": "from-zinc-950 to-zinc-900",
                    }
                ],
            }
        )

        merged = config.merge()

        self.assertEqual(merged["bus_a"][0]["metadata"]["color"], "#C026D3")
        self.assertEqual(merged["slot_map"]["1"]["metadata"]["color"], "#C026D3")

    def test_legacy_local_pedal_files_migrate_to_shared_library(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir) / "data"
            config_path = root / "presets" / "lead" / "real-config.json"
            legacy_path = config_path.parent / "real-pedals" / "drive.json"
            legacy_path.parent.mkdir(parents=True)
            legacy_path.write_text(
                json.dumps(
                    {
                        "type": "RealPedal",
                        "id": "drive-L3",
                        "name": "Drive",
                        "category": "drive",
                        "loop_id": "L3",
                        "bus": "B",
                        "slot_index": 2,
                        "enabled": False,
                        "color": "#16A34A",
                        "shape": "rounded",
                        "metadata": {"source_id": "drive-L3"},
                    }
                ),
                encoding="utf-8",
            )
            config_path.write_text(
                json.dumps(
                    {
                        "type": "RealConfig",
                        "name": "Lead Real Config",
                        "path": str(config_path),
                        "data": [str(legacy_path)],
                    }
                ),
                encoding="utf-8",
            )

            RealConfig.load(config_path).save(config_path)

            stored = json.loads(config_path.read_text(encoding="utf-8"))
            self.assertEqual(stored["schema_version"], "2.0")
            self.assertEqual(stored["data"], ["../../real-pedals/drive.json"])
            self.assertEqual(
                stored["assignments"],
                [{"pedal": 0, "loop": "L3", "bus": "B", "slot": 2, "enabled": False}],
            )
            self.assertTrue((root / "real-pedals" / "drive.json").exists())
            self.assertFalse(legacy_path.parent.exists())
            merged = RealConfig.load(config_path).merge()
            self.assertEqual(merged["bus_b"][0]["id"], "drive")
            self.assertEqual(merged["bus_b"][0]["loop_id"], "L3")
            self.assertFalse(merged["bus_b"][0]["enabled"])

    def test_virtual_pedal_uses_category_hex_and_stores_color_once(self) -> None:
        pedal = VirtualPedal.from_dict({
            "name": "Delay",
            "effect_type": "delay",
            "metadata": {"color": "from-blue-500 to-indigo-600"},
        })

        stored = pedal.to_dict()
        self.assertEqual(pedal.color, "#3B82F6")
        self.assertEqual(stored["color"], "#3B82F6")
        self.assertNotIn("metadata", stored)

    def test_virtual_config_schema_two_round_trip_keeps_functional_state(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            path = Path(temp_dir) / "virtual-primary.json"
            stage_config = {
                "head": {"enabled": True, "tubeIndex": 16},
                "nam": {"enabled": True, "fileA": "/models/lead.nam", "fileB": ""},
                "ir": {"enabled": False, "cabFile": "", "micFile": ""},
            }
            config = VirtualConfig.from_dict(
                {
                    "name": "Compact Virtual Primary",
                    "path": str(path),
                    "stack_id": "primary",
                    "pedals": [
                        {
                            "id": "boost-gain",
                            "name": "Gain",
                            "type": "boost",
                            "color": "#F15025",
                            "shape": "rounded",
                            "enabled": False,
                            "instance_id": "gain-1",
                            "parameters": {"gain": -5.0},
                            "metadata": {"category_source": "Boost"},
                        },
                        {
                            "id": "virtual-amp-stack",
                            "name": "Virtual Amp",
                            "type": "amp",
                            "color": "#E63946",
                            "shape": "rectangle",
                            "instance_id": "amp-1",
                            "parameters": {"gain": 0.25, "master": 0.5},
                            "metadata": {
                                "model_name": "Virtual Amp",
                                "family": "Houston",
                                "category_source": "data/NAM",
                                "amp_stage_config": stage_config,
                                "nam_path": "",
                                "image_path": "/old/project/assets/amps/Hiwatt.png",
                                "image_trim_color": "#d6dde4",
                                "image_knob_positions": [{"x": 0.5, "y": 0.7}],
                                "image_aspect_ratio": 1.833,
                                "image_knob_size": 0.117,
                            },
                        },
                    ],
                }
            )

            config.save()
            stored = json.loads(path.read_text(encoding="utf-8"))
            self.assertEqual(stored["schema_version"], "2.0")
            for key in (
                "creation_time", "last_save_time", "c1", "c2", "data", "firm_data",
                "runtime_enabled", "apply_policy", "migration_metadata", "extra",
            ):
                self.assertNotIn(key, stored)
            self.assertNotIn("shape", stored["pedals"][0])
            self.assertFalse(stored["pedals"][0]["enabled"])
            amp_metadata = stored["pedals"][1]["metadata"]
            self.assertEqual(amp_metadata, {"amp_stage_config": stage_config})

            loaded = VirtualConfig.load(path).to_list()
            self.assertEqual(loaded[0]["parameters"]["gain"], -5.0)
            self.assertFalse(loaded[0]["enabled"])
            self.assertEqual(loaded[1]["shape"], "rectangle")
            self.assertEqual(loaded[1]["parameters"]["gain"], 0.25)
            self.assertEqual(loaded[1]["metadata"]["amp_stage_config"], stage_config)

    def test_virtual_amp_standalone_storage_omits_derived_presentation(self) -> None:
        amp = VirtualAmp.from_dict(
            {
                "id": "amp-custom",
                "name": "Custom Amp",
                "type": "amp",
                "shape": "rectangle",
                "model_path": "/models/custom.nam",
                "metadata": {
                    "nam_path": "/models/custom.nam",
                    "image_path": "/legacy/assets/amps/Vox.png",
                    "image_knob_positions": [{"x": 0.2, "y": 0.8}],
                    "amp_stage_config": {"nam": {"enabled": True}},
                },
            }
        )

        stored = amp.to_dict()
        self.assertEqual(stored["schema_version"], "2.0")
        self.assertEqual(stored["model_path"], "/models/custom.nam")
        self.assertNotIn("shape", stored)
        self.assertEqual(stored["metadata"], {"amp_stage_config": {"nam": {"enabled": True}}})


if __name__ == "__main__":
    unittest.main()
