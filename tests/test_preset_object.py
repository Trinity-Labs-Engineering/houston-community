from __future__ import annotations

import json
from pathlib import Path
import tempfile
import unittest
from unittest import mock

from models.objects.base.firmware import Firmware
from models.objects.base.iov import IOV
from models.objects.base.loops import Loops
from models.objects.base.mixer import Mixer
from models.objects.preset import Preset


class PresetTests(unittest.TestCase):
    def test_multiple_tags_survive_save_and_all_display_projections(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            path = Path(temp_dir) / "preset.json"
            preset = Preset.from_dict({"name": "Tagged", "path": str(path), "tag": "Rock, Lead, Ambient"})
            preset.save()
            loaded = Preset.load(preset.path)
            self.assertEqual(loaded.tags, ["Rock", "Lead", "Ambient"])
            self.assertEqual(loaded.to_summary_dict()["description"], "Rock, Lead, Ambient")
            library = loaded.to_library_dict(include_route=False)
            self.assertEqual(library["tag"], "Rock, Lead, Ambient")
            self.assertEqual(library["metadata"]["tag"], "Rock, Lead, Ambient")
            merged = loaded.merge()
            self.assertEqual(merged["tag"], "Rock, Lead, Ambient")
            self.assertEqual(merged["metadata"]["tag"], "Rock, Lead, Ambient")
            self.assertEqual(Preset(name="Direct", tag="Rock, Lead").tags, ["Rock", "Lead"])

    def test_manager_summary_reads_saved_dependencies_without_modifying_them(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            path = Path(temp_dir) / "data" / "presets" / "summary" / "preset.json"
            preset = Preset.from_dict({
                "name": "Summary", "path": str(path),
                "bus_a": [{"name": "Drive", "loop_id": "L1", "enabled": True}],
                "bus_b": [{"name": "Chorus", "loop_id": "L2", "enabled": False}],
                "virtual_stack": [{"name": "Delay", "enabled": True}, {"name": "Fuzz", "enabled": False}],
                "virtual_stacks": {"secondary": [{"name": "Reverb", "enabled": True}]},
                "metadata": {"ui_state": {"virtual_loop_positions": {"1": "A-pre", "2": "B-post"},
                    "virtual_loop_1_enabled": True, "virtual_loop_2_enabled": True}},
            })
            preset.save()
            saved_path = Path(preset.path)
            before = {p: p.read_bytes() for p in saved_path.parent.glob("*.json")}
            loaded = Preset.load(saved_path)
            summary = loaded.manager_summary()
            self.assertEqual(summary["realPedals"], 2)
            self.assertEqual(summary["virtualEffects"], 2)
            self.assertEqual(summary["virtualLoops"], [
                {"id": 1, "enabled": True, "position": "A-pre"},
                {"id": 2, "enabled": True, "position": "B-post"},
            ])
            self.assertEqual(before, {p: p.read_bytes() for p in saved_path.parent.glob("*.json")})
            self.assertEqual(Preset.load(saved_path).merge()["route_state"], loaded.merge()["route_state"])

    def test_manager_summary_is_included_in_preset_list(self) -> None:
        from backend.rpc import BackendContext, _method_object_list
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            path = root / "presets" / "summary" / "preset.json"
            preset = Preset.from_dict({"name": "Summary", "path": str(path),
                "bus_a": [{"name": "Drive", "loop_id": "L1", "enabled": True}],
                "virtual_stack": [{"name": "Delay", "enabled": True}],
                "metadata": {"ui_state": {"virtual_loop_positions": {"1": "A-mid", "2": None},
                                           "virtual_loop_1_enabled": True}}})
            preset.save()
            before = {p: p.read_bytes() for p in path.parent.glob("*.json")}
            result = _method_object_list(BackendContext(data_root=root), {"type": "Preset", "summaryOnly": True})
            self.assertEqual(result["errors"], [])
            summary = result["objects"][0]["managerSummary"]
            self.assertEqual(summary["realPedals"], 1)
            self.assertEqual(summary["virtualEffects"], 1)
            self.assertEqual(summary["virtualLoops"][0], {"id": 1, "enabled": True, "position": "A-mid"})
            self.assertEqual(before, {p: p.read_bytes() for p in path.parent.glob("*.json")})

    def test_manager_summary_reports_unknown_when_dependencies_are_missing(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            path = Path(temp_dir) / "preset.json"
            preset = Preset.from_dict({"path": str(path), "real_config_path": str(path.parent / "missing-real.json"),
                                       "virtual_config_paths": [str(path.parent / "missing-virtual.json")]})
            summary = preset.manager_summary()
            self.assertIsNone(summary["realPedals"])
            self.assertIsNone(summary["virtualEffects"])

    def test_virtual_insertion_positions_round_trip_in_firmware_dependency(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            path = Path(temp_dir) / "data" / "presets" / "display-layout" / "preset.json"
            payload = {
                "name": "Display layout", "path": str(path),
                "bus_a": [{"name": "Drive", "loop_id": "L1", "enabled": True}],
                "bus_b": [{"name": "Chorus", "loop_id": "L2", "enabled": True}],
                "virtual_stack": [{"name": "Digital Delay", "enabled": True}],
                "virtual_stacks": {"secondary": [{"name": "Freeverb", "enabled": True}]},
                "metadata": {"ui_state": {
                    "path_b_mode": "parallel",
                    "virtual_loop_1_enabled": True, "virtual_loop_2_enabled": True,
                }},
            }
            initial_slots = None
            for code, position in enumerate([None, "A-pre", "A-mid", "A-post", "B-pre", "B-mid", "B-post"]):
                with self.subTest(position=position):
                    positions = {"1": position, "2": None}
                    payload["metadata"]["ui_state"]["virtual_loop_positions"] = positions
                    preset = Preset.from_dict(payload)
                    preset.save()
                    firmware = json.loads(Path(preset.firmware_path).read_text(encoding="utf-8"))
                    if initial_slots is None:
                        initial_slots = firmware["route_slots"]
                    self.assertEqual(firmware["route_slots"], initial_slots)
                    self.assertEqual(firmware["virtual_route"], {"v1": code, "v2": 0})
                    self.assertEqual(firmware["route_iov"] & 0x0A, 0x0A if code == 0 else 0x02)
                    self.assertEqual(Preset.load(path).merge()["metadata"]["ui_state"]["virtual_loop_positions"], positions)

    def test_all_independent_virtual_pairs_persist_without_physical_anchors(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            path = Path(temp_dir) / "preset.json"
            for v1 in range(7):
                for v2 in range(7):
                    with self.subTest(v1=v1, v2=v2):
                        placement = {"v1": v1, "v2": v2}
                        preset = Preset.from_dict({
                            "path": str(path), "route_iov": 0x50,
                            "route_slots": 1, "route_misc": 0,
                            "virtual_route": placement,
                        })
                        preset.save()
                        loaded = Preset.load(path)
                        loaded.save()
                        merged = Preset.load(path).merge()
                        self.assertEqual(merged["route_state"], {
                            "route_iov": 0x50 | (0x08 if not v1 else 0) | (0x02 if not v2 else 0),
                            "route_slots": 1, "route_misc": 0xC0,
                            "virtual_route": placement,
                        })
                        self.assertEqual(loaded.to_library_dict()["virtual_route"], placement)
                        self.assertEqual(merged["route_packet"]["data"]["virtual_route"], placement)

    def test_independent_virtual_bypass_keeps_configured_placement(self) -> None:
        preset = Preset.from_dict({
            "route_iov": 0x58, "route_slots": 1, "route_misc": 0,
            "virtualRoute": {"v1": 2, "v2": 6},
            "metadata": {"ui_state": {"virtual_loop_positions": {"1": "A-pre", "2": None}}},
        })
        merged = preset.merge()
        self.assertEqual(merged["route_state"]["virtual_route"], {"v1": 2, "v2": 6})
        self.assertEqual(merged["route_state"]["route_iov"], 0x58)
        self.assertEqual(merged["metadata"]["ui_state"]["virtual_loop_positions"], {"1": "A-mid", "2": "B-post"})
        self.assertFalse(merged["metadata"]["ui_state"]["virtual_loop_1_enabled"])
        self.assertTrue(merged["metadata"]["ui_state"]["virtual_loop_2_enabled"])

    def test_independent_virtual_native_send_forwards_placements(self) -> None:
        preset = Preset.from_dict({
            "route_iov": 0x50, "route_slots": 1, "route_misc": 0,
            "virtual_route": {"v1": 2, "v2": 6},
        })
        with mock.patch("models.objects.base.lib.pytarix.models.middleware.apply_route_bytes") as apply:
            preset.firm()
        self.assertEqual(apply.call_args.kwargs["virtual_route"], {"v1": 2, "v2": 6})
        self.assertEqual(apply.call_args.args, (0x50, 1, 0xC0))

    def test_invalid_independent_positions_are_rejected_before_storage(self) -> None:
        for placement in ({"v1": 7, "v2": 0}, {"v1": True, "v2": 0}, {"v1": 1}):
            with self.subTest(placement=placement), self.assertRaises(ValueError):
                Preset.from_dict({"virtual_route": placement})

    def test_independent_routes_reject_raw_export_before_any_custom_write(self) -> None:
        preset = Preset.from_dict({
            "route_iov": 0x50, "route_slots": 1, "route_misc": 0,
            "virtual_route": {"v1": 2, "v2": 6},
        })
        writer = mock.Mock()
        with self.assertRaisesRegex(ValueError, "acknowledged native ACP"):
            preset.packets()
        with self.assertRaisesRegex(ValueError, "acknowledged native ACP"):
            preset.firm(writer=writer)
        writer.assert_not_called()

    def test_preset_migrates_gradient_colour_to_schema_two_hex(self) -> None:
        preset = Preset.from_dict({
            "name": "Migrated Preset",
            "color": "from-blue-600 to-indigo-700",
            "schema_version": "1.0",
        })

        self.assertEqual(preset.color, "#2563EB")
        stored = preset.to_dict()
        self.assertEqual(stored["schema_version"], "2.0")
        self.assertEqual(stored["color"], "#2563EB")
        self.assertNotIn("metadata", stored)

    def test_preset_schema_two_compacts_tags_midi_and_deprecated_fields(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            path = Path(temp_dir) / "data" / "presets" / "midi-lead" / "preset.json"
            legacy_payload = {
                "name": "MIDI Lead",
                "path": str(path),
                "description": "lead",
                "tag": "lead",
                "tags": ["lead", "solo"],
                "tempo": 148,
                "volume": 92,
                "snapshot_info": {"legacy": True},
                "metadata": {
                    "tag": "lead",
                    "ui_state": {
                        "bus_input_routing": {"A": 1, "B": 2},
                        "midi_send_page": {
                            "messages": [
                                {"channel": "1", "control_change": "", "program_change": "4"},
                                {"channel": "2", "control_change": "69", "program_change": "7"},
                            ]
                        },
                    },
                },
                "midi": {
                    "input_port": "",
                    "output_port": "",
                    "listen_channel": 1,
                    "bindings": [],
                },
                "extra": {"route_state": {"route_iov": 0x5A, "route_slots": 1, "route_misc": 0xC0}},
            }
            legacy_size = len(json.dumps(legacy_payload, indent=4).encode("utf-8"))

            Preset.from_dict(legacy_payload).save()

            stored_text = path.read_text(encoding="utf-8")
            stored = json.loads(stored_text)
            self.assertLess(len(stored_text.encode("utf-8")), legacy_size * 0.5)
            self.assertEqual(stored["schema_version"], "2.0")
            self.assertEqual(stored["tags"], ["lead", "solo"])
            self.assertEqual(stored["midi"]["midi_address"], "1,0")
            self.assertEqual(stored["midi"]["midi_out"], ["1,4", "2,69,7"])
            self.assertNotIn("midi_send_page", stored_text)

            merged = Preset.load(path).merge()
            self.assertEqual(merged["tag"], "lead, solo")
            self.assertEqual(merged["description"], "lead, solo")
            self.assertEqual(
                merged["metadata"]["ui_state"]["midi_send_page"]["messages"],
                [
                    {"type": "pc", "channel": "1", "control_change": "", "program_change": "4"},
                    {"type": "cc", "channel": "2", "control_change": "69", "program_change": "7"},
                ],
            )

    def test_typed_midi_rows_never_convert_incomplete_cc_to_pc(self) -> None:
        preset = Preset.from_dict({"name": "Typed MIDI", "metadata": {"ui_state": {"midi_send_page": {"messages": [
            {"type": "cc", "channel": "1", "controlChange": "", "programChange": "2"},
            {"type": "pc", "channel": "1", "controlChange": "69", "programChange": "0"},
            {"type": "cc", "channel": "2", "controlChange": "69", "programChange": "7"},
        ]}}}})
        self.assertEqual(preset.midi["midi_out"], ["1,0", "2,69,7"])
        self.assertEqual([row["type"] for row in preset.merge()["metadata"]["ui_state"]["midi_send_page"]["messages"]], ["pc", "cc"])

    def test_explicit_empty_midi_output_does_not_restore_stale_ui_messages(self) -> None:
        preset = Preset.from_dict({"midi": {"midi_out": []}, "metadata": {"ui_state": {"midi_send_page": {"messages": [
            {"channel": "1", "controlChange": "", "programChange": "2"},
        ]}}}})
        self.assertEqual(preset.midi["midi_out"], [])

    def test_explicit_midi_prefix_requires_matching_arity(self) -> None:
        preset = Preset.from_dict({"midi": {"midi_out": ["CC:1,2", "PC:1,2,3", "CC:1,2,3", "PC:1,2"]}})
        self.assertEqual(preset.midi["midi_out"], ["1,2,3", "1,2"])

    def test_preset_merge_builds_apply_sequence_from_dependency_files(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)

            firmware = Firmware(
                bus_a_input=2,
                bus_b_input=1,
                bus_a_output=2,
                bus_b_output=1,
                v1_bypass=True,
                v2_bypass=True,
                v2_output_bus="B",
                bus_a_slots=[1, 2, 3, 4],
                global_mute=True,
                bus_b_phase_invert=True,
                path=root / "firmware.json",
            )
            mixer = Mixer(path=root / "mixer.json")

            firmware.save()
            mixer.save()

            virtual_config_path = root / "virtual-config.json"
            with open(virtual_config_path, "w", encoding="utf-8") as stream:
                json.dump(
                    {
                        "type": "VirtualConfig",
                        "stack_id": "primary",
                        "pedals": [
                            {"id": "drive-1", "name": "Drive", "type": "drive"},
                            {"id": "delay-1", "name": "Delay", "type": "delay"},
                        ],
                    },
                    stream,
                    indent=2,
                )

            preset = Preset(
                name="Lead",
                description="Split-object preset",
                tags=["lead", "solo"],
                tempo=132,
                volume=88,
                firmware_path=firmware.path,
                mixer_path=mixer.path,
                virtual_config_paths=[virtual_config_path],
                route_command_defaults={"seq": 7},
            )

            merged = preset.merge()

            self.assertEqual(len(preset.data), 3)
            self.assertEqual(
                merged["route_state"],
                {"route_iov": 0xAA, "route_slots": 0x0E, "route_misc": 0x03},
            )
            self.assertEqual(merged["route_packet"]["data"], merged["route_state"])
            self.assertEqual(merged["firm_data"][0]["data"], merged["route_state"])
            self.assertTrue(any(isinstance(entry, dict) and (entry.get("cmd", 0) & 0x3F) == 0x20 for entry in merged["firm_data"]))
            self.assertEqual(len(merged["virtual_stack"]), 2)
            self.assertEqual(merged["pedal_count"], 2)
            self.assertEqual(merged["mixerSettings"][0]["name"], "VL-1 Input")

    def test_preset_save_materialises_native_firmware_only(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            preset_path = root / "data" / "presets" / "legacy.json"

            iov = IOV(
                bus_a_input=2,
                bus_b_input=1,
                bus_a_output=2,
                bus_b_output=1,
                v1_bypass=True,
                v2_bypass=True,
                v2_output_bus="B",
                path=root / "iov.json",
            )
            loops = Loops(
                bus_a_slots=[1, 2, 3, 4],
                path=root / "loops.json",
            )
            iov.save()
            loops.save()

            preset = Preset.from_dict(
                {
                    "name": "Legacy",
                    "path": str(preset_path),
                    "iov_path": iov.path,
                    "loops_path": loops.path,
                    "metadata": {"ui_state": {"bus_input_routing": {"A": 2, "B": 1}}},
                }
            )
            preset.save()

            self.assertTrue(preset.firmware_path.endswith("/fw/firmware.json"))
            self.assertEqual(preset.iov_path, "")
            self.assertEqual(preset.loops_path, "")
            self.assertTrue(any(path.endswith("/firmware.json") for path in preset.data))
            self.assertFalse(any(path.endswith("/iov.json") for path in preset.data))
            self.assertFalse(any(path.endswith("/loops.json") for path in preset.data))
            self.assertFalse(any(path.endswith("/misc.json") for path in preset.data))
            self.assertFalse((Path(preset.path).parent / "fw" / "iov.json").exists())
            self.assertFalse((Path(preset.path).parent / "fw" / "loops.json").exists())
            self.assertFalse((Path(preset.path).parent / "fw" / "misc.json").exists())

            firmware_payload = json.loads(Path(preset.firmware_path).read_text(encoding="utf-8"))
            self.assertEqual(
                firmware_payload["firm_data"],
                [
                    {
                        "kind": "acp_audio_route_fragment",
                        "component": "route_firmware",
                        "state_code": "12340000",
                        "route_bytes": [0xAA, 0x0E, 0x00],
                        "route_iov": 0xAA,
                        "route_slots": 0x0E,
                        "route_misc": 0x00,
                    },
                ],
            )
            self.assertEqual(firmware_payload["route_bytes"], [0xAA, 0x0E, 0x00])

    def test_preset_save_allows_compacted_sparse_loop_state(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            preset = Preset.from_dict(
                {
                    "name": "Sparse Loop",
                    "path": str(root / "sparse.json"),
                    "bus_a": [
                        {
                            "name": "Drive",
                            "category": "drive",
                            "loop_id": "L2",
                            "enabled": True,
                            "metadata": {
                                "slot_index": 1,
                                "loop_id": "L2",
                                "active": True,
                                "enabled": True,
                                "bypassed": False,
                            },
                        }
                    ],
                    "bus_b": [
                        {
                            "name": "Delay",
                            "category": "delay",
                            "loop_id": "L3",
                            "enabled": True,
                            "metadata": {
                                "slot_index": 2,
                                "loop_id": "L3",
                                "active": True,
                                "enabled": True,
                                "bypassed": False,
                            },
                        }
                    ],
                    "metadata": {
                        "ui_state": {
                            "bus_input_routing": {"A": 1, "B": 2},
                            "bus_output_routing": {"A": 1, "B": 2},
                            "virtual_loop_1_enabled": False,
                            "virtual_loop_2_enabled": False,
                        }
                    },
                }
            )

            preset.save()
            firmware_payload = json.loads(Path(preset.firmware_path).read_text(encoding="utf-8"))
            merged = preset.merge()

            self.assertEqual(firmware_payload["state_code"], "20000300")
            self.assertEqual(firmware_payload["route_slots"], 317)
            self.assertEqual(firmware_payload["route_bytes"][1:], [0x3D, 0x44])
            self.assertEqual(merged["bus_a"][0]["loop_id"], "L2")
            self.assertEqual(merged["bus_b"][0]["loop_id"], "L3")

    def test_preset_save_preserves_fixed_loop_bypass_bits(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            preset = Preset.from_dict(
                {
                    "name": "Fixed Loop Bypasses",
                    "path": str(Path(temp_dir) / "fixed-loop-bypasses.json"),
                    "route_misc": 0x30,
                    "metadata": {
                        "ui_state": {
                            "bus_input_routing": {"A": 1, "B": 2},
                            "bus_output_routing": {"A": 1, "B": 2},
                        }
                    },
                }
            )

            preset.save()
            firmware_payload = json.loads(Path(preset.firmware_path).read_text(encoding="utf-8"))

            self.assertEqual(firmware_payload["route_misc"], 0xF0)
            self.assertEqual(firmware_payload["route_bytes"][2], 0xF0)
            self.assertEqual(preset.merge()["route_state"]["route_misc"], 0xF0)

    def test_preset_save_materialises_dependency_references(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            requested_path = root / "data" / "presets" / "test.json"

            preset = Preset.from_dict(
                {
                    "name": "Test",
                    "path": str(requested_path),
                    "metadata": {
                        "tag": "set-a",
                        "board_reference": {
                            "id": "main-board-123",
                            "name": "Main Board",
                            "relative_path": "main-board.json",
                        },
                        "ui_state": {
                            "bus_input_routing": {"A": 1, "B": 2},
                            "virtual_loop_2_stack": [
                                {"id": "pedal-2", "name": "Delay", "type": "delay"},
                            ],
                        },
                    },
                    "virtual_stack": [
                        {"id": "pedal-1", "name": "Fuzz", "type": "fuzz"},
                    ],
                    "mixer": {
                        "channels": [
                            {"id": 1, "name": "Guitar In", "level": 75.0, "pan": 0.0, "mute": False, "solo": False, "phase": False, "type": "input"},
                            {"id": 7, "name": "Master", "level": 80.0, "pan": 0.0, "mute": False, "solo": False, "phase": False, "type": "master"},
                        ],
                    },
                    "extra": {
                        "bus_a": [
                            {
                                "name": "Tube Screamer",
                                "category": "drive",
                                "loop_id": "L1",
                                "enabled": True,
                                "metadata": {
                                    "slot_index": 0,
                                    "loop_id": "L1",
                                    "color": "from-green-600 to-green-700",
                                },
                            }
                        ],
                        "bus_b": [],
                    },
                }
            )

            preset.save()

            preset_path = Path(preset.path)
            self.assertTrue(preset_path.exists())
            self.assertEqual(preset_path.name, "preset.json")
            self.assertEqual(preset_path.parent.name, "test")
            self.assertTrue(len(preset.data) >= 4)
            self.assertTrue(any(path.endswith("/firmware.json") for path in preset.data))
            self.assertFalse(any(path.endswith("/iov.json") for path in preset.data))
            self.assertFalse(any(path.endswith("/loops.json") for path in preset.data))
            self.assertFalse(any(path.endswith("/misc.json") for path in preset.data))
            self.assertTrue(any(path.endswith("/mixer.json") for path in preset.data))
            self.assertTrue(any(path.endswith("/virtual-primary.json") for path in preset.data))
            self.assertTrue(any(path.endswith("/virtual-secondary.json") for path in preset.data))
            self.assertTrue(Path(preset.firmware_path).exists())
            self.assertIn("/fw/", preset.firmware_path)
            self.assertFalse((preset_path.parent / "fw" / "iov.json").exists())
            self.assertFalse((preset_path.parent / "fw" / "loops.json").exists())
            self.assertFalse((preset_path.parent / "fw" / "misc.json").exists())

            raw = json.loads(preset_path.read_text(encoding="utf-8"))
            self.assertEqual(raw["schema_version"], "2.0")
            self.assertNotIn("virtual_stack", raw)
            self.assertNotIn("mixer", raw)
            self.assertNotIn("ui_state", raw["metadata"])
            self.assertTrue(all(not Path(reference).is_absolute() for reference in raw["data"]))
            for deprecated_key in (
                "description",
                "tag",
                "tempo",
                "volume",
                "snapshot_info",
                "firm_data",
                "firmware_path",
                "iov_path",
                "loops_path",
                "mixer_path",
                "real_config_path",
                "virtual_config_paths",
                "footswitch_paths",
                "bus_state",
                "route_iov",
                "route_slots",
                "route_misc",
                "extra",
            ):
                self.assertNotIn(deprecated_key, raw)

            primary_virtual_config_path = preset_path.parent / "virtual-primary.json"
            self.assertTrue(primary_virtual_config_path.exists())
            primary_virtual_config = json.loads(primary_virtual_config_path.read_text(encoding="utf-8"))
            self.assertEqual(primary_virtual_config["schema_version"], "2.0")
            self.assertNotIn("catalog_snapshot", primary_virtual_config)
            self.assertNotIn("creation_time", primary_virtual_config)
            self.assertNotIn("firm_data", primary_virtual_config)
            self.assertEqual(primary_virtual_config["stack_id"], "primary")
            self.assertEqual(len(primary_virtual_config["pedals"]), 1)
            self.assertNotIn("parameter_defs", primary_virtual_config["pedals"][0])
            self.assertNotIn("is_virtual", primary_virtual_config["pedals"][0])
            self.assertNotIn("shape", primary_virtual_config["pedals"][0])
            self.assertNotIn("metadata", primary_virtual_config["pedals"][0])
            self.assertNotIn("parameters", primary_virtual_config["pedals"][0])

            secondary_virtual_config_path = preset_path.parent / "virtual-secondary.json"
            self.assertTrue(secondary_virtual_config_path.exists())
            secondary_virtual_config = json.loads(secondary_virtual_config_path.read_text(encoding="utf-8"))
            self.assertEqual(secondary_virtual_config["stack_id"], "secondary")
            self.assertEqual(secondary_virtual_config["pedals"][0]["name"], "Delay")

            real_config_path = preset_path.parent / "real-config.json"
            self.assertTrue(real_config_path.exists())
            real_config = json.loads(real_config_path.read_text(encoding="utf-8"))
            self.assertNotIn("bus_a", real_config)
            self.assertNotIn("bus_b", real_config)
            self.assertNotIn("slot_map", real_config)
            self.assertNotIn("storage_scope", real_config.get("metadata", {}))
            self.assertEqual(len(real_config["data"]), 1)
            self.assertEqual(real_config["data"][0], "../../real-pedals/tube-screamer.json")
            self.assertEqual(
                real_config["assignments"],
                [{"pedal": 0, "loop": "L1", "bus": "A", "slot": 0, "enabled": True}],
            )

            self.assertFalse((preset_path.parent / "real-pedal-l1.json").exists())
            self.assertFalse((root / "data" / "boards" / "main-board" / "tube-screamer.json").exists())
            self.assertFalse((preset_path.parent / "real-pedals").exists())
            real_pedal_path = root / "data" / "real-pedals" / "tube-screamer.json"
            self.assertTrue(real_pedal_path.exists())
            real_pedal = json.loads(real_pedal_path.read_text(encoding="utf-8"))
            self.assertEqual(real_pedal["type"], "RealPedal")
            self.assertEqual(real_pedal["category"], "drive")
            self.assertNotIn("loop_id", real_pedal)
            self.assertNotIn("bus", real_pedal)
            self.assertNotIn("slot_index", real_pedal)
            self.assertNotIn("enabled", real_pedal)
            self.assertEqual(real_pedal["color"], "#16A34A")
            self.assertNotIn("colour", real_pedal)
            self.assertNotIn("parameters", real_pedal)
            self.assertNotIn("parameter_defs", real_pedal)
            self.assertNotIn("enabled", real_pedal.get("metadata", {}))
            self.assertNotIn("parameters", real_pedal.get("metadata", {}))

            merged = Preset.load(preset_path).merge()
            self.assertEqual(merged["virtual_stack"][0]["name"], "Fuzz")
            self.assertEqual(merged["virtual_configs"]["secondary"]["virtual_stack"][0]["name"], "Delay")
            self.assertEqual(merged["bus_a"][0]["loop_id"], "L1")
            self.assertEqual(merged["bus_a"][0]["metadata"]["slot_index"], 0)
            self.assertNotIn("parameters", merged["bus_a"][0]["metadata"])
            self.assertEqual(merged["pedal_count"], 1)
            self.assertTrue(isinstance(merged["metadata"].get("ui_state"), dict))
            self.assertEqual(merged["metadata"]["ui_state"]["bus_input_routing"], {"A": 1, "B": 2})

    def test_preset_real_config_uses_shared_definition_and_local_assignments(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            board_reference = {
                "id": "main-board-123",
                "name": "Main Board",
                "relative_path": "main-board.json",
            }

            def build_preset(name: str, enabled: bool, slot_index: int) -> Preset:
                return Preset.from_dict(
                    {
                        "name": name,
                        "path": str(root / "data" / "presets" / f"{name.lower()}.json"),
                        "metadata": {"board_reference": board_reference},
                        "extra": {
                            "bus_a": [
                                {
                                    "name": "Shared Drive",
                                    "category": "drive",
                                    "loop_id": "L1",
                                    "enabled": enabled,
                                    "metadata": {
                                        "source_id": "shared-drive",
                                        "slot_index": slot_index,
                                        "loop_id": "L1",
                                        "color": "from-green-600 to-green-700",
                                    },
                                }
                            ],
                            "bus_b": [],
                        },
                    }
                )

            clean = build_preset("Clean", True, 0)
            lead = build_preset("Lead", False, 2)
            clean.save()
            lead.save()

            shared_pedal_path = root / "data" / "real-pedals" / "shared-drive.json"
            self.assertTrue(shared_pedal_path.exists())
            self.assertFalse((Path(clean.path).parent / "real-pedals").exists())
            self.assertFalse((Path(lead.path).parent / "real-pedals").exists())
            self.assertFalse((root / "data" / "boards" / "main-board" / "shared-drive.json").exists())

            clean_config = json.loads((Path(clean.path).parent / "real-config.json").read_text(encoding="utf-8"))
            lead_config = json.loads((Path(lead.path).parent / "real-config.json").read_text(encoding="utf-8"))
            self.assertEqual(clean_config["data"], ["../../real-pedals/shared-drive.json"])
            self.assertEqual(lead_config["data"], ["../../real-pedals/shared-drive.json"])
            self.assertTrue(clean_config["assignments"][0]["enabled"])
            self.assertFalse(lead_config["assignments"][0]["enabled"])
            self.assertEqual(clean_config["assignments"][0]["slot"], 0)
            self.assertEqual(lead_config["assignments"][0]["slot"], 2)

            clean_merged = Preset.load(clean.path).merge()
            lead_merged = Preset.load(lead.path).merge()
            self.assertTrue(clean_merged["bus_a"][0]["enabled"])
            self.assertEqual(clean_merged["bus_a"][0]["metadata"]["slot_index"], 0)
            self.assertFalse(lead_merged["bus_a"][0]["enabled"])
            self.assertEqual(lead_merged["bus_a"][0]["metadata"]["slot_index"], 2)

    def test_route_ui_state_is_encoded_in_iov_and_reconstructed(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            requested_path = root / "data" / "presets" / "swap-check.json"

            preset = Preset.from_dict(
                {
                    "name": "Swap Check",
                    "path": str(requested_path),
                    "metadata": {
                        "ui_state": {
                            "buses_swapped": True,
                            "bus_input_routing": {"A": 1, "B": 1},
                            "bus_output_routing": {"A": 1, "B": 1},
                            "bus_inputs_enabled": {"A": True, "B": True},
                            "l1_hardware_enabled": True,
                            "virtual_slot_pos": {"bus": "A", "index": 4},
                            "virtual_loop_1_floating_bus": "A",
                            "virtual_loop_1_enabled": True,
                            "virtual_loop_2_enabled": True,
                        }
                    },
                }
            )

            preset.save()
            firmware_payload = json.loads(Path(preset.firmware_path).read_text(encoding="utf-8"))
            self.assertEqual(firmware_payload["route_iov"], 0x1F)
            self.assertEqual(firmware_payload["firm_data"][0]["route_bytes"], [0x1F, 0x01, 0xC0])
            self.assertNotIn("v1_l1_complement", firmware_payload)

            raw = json.loads(Path(preset.path).read_text(encoding="utf-8"))
            stored_ui = raw["metadata"]["ui_state"]
            self.assertTrue(stored_ui["buses_swapped"])
            self.assertNotIn("bus_input_routing", stored_ui)
            self.assertNotIn("bus_output_routing", stored_ui)

            merged = Preset.load(preset.path).merge()
            reconstructed = merged["metadata"]["ui_state"]
            self.assertEqual(reconstructed["buses_swapped"], True)
            self.assertEqual(reconstructed["bus_input_routing"], {"A": 1, "B": 1})
            self.assertEqual(reconstructed["bus_output_routing"], {"A": "MIX", "B": "MIX"})
            self.assertEqual(reconstructed["iov_output_base_pair"], "BUSA/BUSB")
            self.assertFalse(reconstructed["virtual_loop_1_enabled"])
            self.assertFalse(reconstructed["virtual_loop_2_enabled"])

    def test_virtual_only_pair_anchors_survive_preset_round_trip(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            preset = Preset.from_dict(
                {
                    "name": "Virtual Pair Anchors",
                    "path": str(Path(temp_dir) / "virtual-pairs.json"),
                    "bus_a": [
                        {
                            "name": "L2 pedal",
                            "loop_id": "L2",
                            "enabled": False,
                            "metadata": {"slot_index": 0, "bypassed": True},
                        }
                    ],
                    "bus_b": [
                        {
                            "name": "L1 pedal",
                            "loop_id": "L1",
                            "enabled": False,
                            "metadata": {"slot_index": 0, "bypassed": True},
                        }
                    ],
                    "metadata": {
                        "ui_state": {
                            "bus_input_routing": {"A": 1, "B": 2},
                            "bus_output_routing": {"A": 1, "B": 2},
                            "virtual_loop_1_enabled": True,
                            "virtual_loop_2_enabled": True,
                        }
                    },
                }
            )

            preset.save()
            firmware_payload = json.loads(Path(preset.firmware_path).read_text(encoding="utf-8"))
            merged = Preset.load(preset.path).merge()

        self.assertEqual(firmware_payload["state_code"], "20000100")
        self.assertEqual(firmware_payload["route_iov"], 0x50)
        self.assertEqual(firmware_payload["route_misc"], 0xC0)
        self.assertFalse(firmware_payload["v2_bypass"])
        self.assertNotIn("v0_bypass", firmware_payload)
        self.assertEqual(merged["bus_state"], "20000100")
        self.assertTrue(merged["metadata"]["ui_state"]["virtual_loop_1_enabled"])
        self.assertTrue(merged["metadata"]["ui_state"]["virtual_loop_2_enabled"])

    def test_virtual_only_route_state_does_not_create_real_pedal_config(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            preset = Preset.from_dict(
                {
                    "name": "Virtual Only",
                    "path": str(Path(temp_dir) / "virtual-only.json"),
                    "bus_state": "10000200",
                    "route_iov": 0x50,
                    "route_misc": 0xC0,
                    "metadata": {
                        "ui_state": {
                            "editor_variant": "virtual-only",
                            "bus_input_routing": {"A": 1, "B": 2},
                            "bus_output_routing": {"A": 1, "B": 2},
                            "virtual_loop_1_enabled": True,
                            "virtual_loop_2_enabled": True,
                        }
                    },
                }
            )

            preset.save()
            firmware_payload = json.loads(Path(preset.firmware_path).read_text(encoding="utf-8"))
            merged = Preset.load(preset.path).merge()

        self.assertFalse(preset.real_config_path)
        self.assertEqual(firmware_payload["state_code"], "10000200")
        self.assertEqual(firmware_payload["route_iov"], 0x50)
        self.assertEqual(firmware_payload["route_misc"], 0xC0)
        self.assertEqual(merged["bus_state"], "10000200")
        self.assertEqual(merged.get("bus_a", []), [])
        self.assertEqual(merged.get("bus_b", []), [])
        self.assertEqual(merged["metadata"]["ui_state"]["editor_variant"], "virtual-only")
        self.assertTrue(merged["metadata"]["ui_state"]["virtual_loop_1_enabled"])
        self.assertTrue(merged["metadata"]["ui_state"]["virtual_loop_2_enabled"])

    def test_route_ui_state_preserves_mixed_output_route_bytes(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            requested_path = root / "data" / "presets" / "mix-output-check.json"

            preset = Preset.from_dict(
                {
                    "name": "Mix Output Check",
                    "path": str(requested_path),
                    "metadata": {
                        "ui_state": {
                            "bus_input_routing": {"A": 1, "B": 2},
                            "bus_output_routing": {"A": "MIX", "B": 2},
                            "virtual_loop_1_enabled": True,
                            "virtual_loop_2_enabled": True,
                        }
                    },
                }
            )

            preset.save()
            firmware_payload = json.loads(Path(preset.firmware_path).read_text(encoding="utf-8"))
            self.assertEqual(firmware_payload["route_iov"], 0x5B)
            self.assertEqual(firmware_payload["bus_a_output"], "MIX")
            self.assertFalse((Path(preset.path).parent / "fw" / "iov.json").exists())

    def test_route_ui_state_preserves_mix_mix_swapped_base_pair(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            requested_path = root / "data" / "presets" / "mix-base-check.json"

            preset = Preset.from_dict(
                {
                    "name": "Mix Base Check",
                    "path": str(requested_path),
                    "metadata": {
                        "ui_state": {
                            "bus_input_routing": {"A": 1, "B": 2},
                            "bus_output_routing": {"A": "MIX", "B": "MIX"},
                            "iov_output_base_pair": "BUSB/BUSA",
                            "virtual_loop_1_enabled": True,
                            "virtual_loop_2_enabled": True,
                        }
                    },
                }
            )

            preset.save()
            firmware_payload = json.loads(Path(preset.firmware_path).read_text(encoding="utf-8"))
            self.assertEqual(firmware_payload["route_iov"], 0x6F)
            self.assertEqual(firmware_payload["output_base_pair"], "BUSB/BUSA")

            reconstructed = Preset.load(preset.path).merge()["metadata"]["ui_state"]
            self.assertEqual(reconstructed["bus_output_routing"], {"A": "MIX", "B": "MIX"})
            self.assertEqual(reconstructed["iov_output_base_pair"], "BUSB/BUSA")


if __name__ == "__main__":
    unittest.main()
