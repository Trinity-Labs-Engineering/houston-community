from __future__ import annotations

import json
from pathlib import Path
import tempfile
import unittest

from models.objects.preset import Preset
from models.objects.song import Song


def _embedded_mixer_payload() -> dict[str, list[float] | list[bool]]:
    return {
        "faders": [12, 24, 36],
        "pans": [0, -10, 10],
        "mutes": [False, False, False],
        "solos": [False, False, False],
        "phase": [False, False, False],
    }


class SongTests(unittest.TestCase):
    def test_slot_footswitch_modes_survive_storage_hydration_and_merge(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            preset = Preset(name="Shared", path=root / "shared.json")
            preset.save()
            song = Song.from_dict({
                "name": "Modes", "path": str(root / "song.json"),
                "presets": [
                    {"name": "Shared", "path": str(preset.path), "footswitchMode": mode}
                    for mode in ("press", "release", "momentary", "invalid", None)
                ],
            })
            song.save()
            loaded = Song.load(song.path)
            self.assertEqual(loaded.to_dict()["footswitch_modes"],
                             ["press", "release", "momentary", "press", "press"])
            for payload in (loaded.to_library_dict(), loaded.merge()):
                self.assertEqual([entry.get("footswitchMode", "press") for entry in payload["presets"]],
                                 ["press", "release", "momentary", "press", "press"])
            self.assertNotIn("footswitchMode", Preset.load(preset.path).to_dict())
            # Re-saving hydrated edits must override the old compact modes.
            edited = loaded.to_library_dict()
            edited["presets"][1]["footswitchMode"] = "press"
            edited.pop("ui_presets")
            self.assertEqual(Song.from_dict(edited).to_dict()["footswitch_modes"][1], "press")

    def test_legacy_songs_default_to_press_without_rewriting_presets(self) -> None:
        song = Song.from_dict({"name": "Legacy", "data": ["clean.json", "lead.json"]})
        self.assertNotIn("footswitch_modes", song.to_dict())
        self.assertTrue(all(entry.get("footswitchMode", "press") == "press"
                            for entry in song.to_library_dict()["presets"]))

    def test_utility_slots_survive_storage_and_library_hydration(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            clean = Preset(name="Clean", path=root / "clean.json")
            clean.save()
            song = Song.from_dict({
                "name": "Utilities",
                "path": str(root / "song.json"),
                "presets": [
                    {"name": "Tuner", "utilityAction": "Toggle Tuner", "color": "#12AB34"},
                    {"name": "Clean", "path": str(clean.path)},
                    {"name": "Recorder", "utilityAction": "Toggle Recorder"},
                    {"name": "Sample Pads", "utilityAction": "Sample Pads"},
                    {"name": "Mute", "utilityAction": "Toggle Global Mute"},
                ],
                "defaultPresetSlot": 1,
            })
            song.save()
            loaded = Song.load(song.path)
            self.assertEqual(loaded.default_preset_slot, 1)
            self.assertEqual(loaded.preset_count, 5)
            self.assertEqual(loaded.to_dict()["data"], ["", "clean/preset.json"])
            self.assertEqual(len(loaded.to_dict()["utility_presets"]), 4)
            for payload in (loaded.to_library_dict(), loaded.merge()):
                self.assertEqual(payload["presets"][0]["utilityAction"], "Toggle Tuner")
                self.assertEqual(payload["presets"][0]["color"], "#12AB34")
                self.assertEqual(payload["presets"][3]["utilityAction"], "Sample Pads")
                self.assertEqual(payload["presets"][4]["utilityAction"], "Toggle Global Mute")
                self.assertNotIn("path", payload["presets"][0])
                self.assertEqual(payload["defaultPresetSlot"], 1)
            self.assertFalse(loaded.add_preset(clean.path))

            edited_kit = loaded.to_library_dict()
            edited_kit.pop("ui_presets")
            alternate = {"type": "sample-pads", "kit": "Second Kit.json", "volume": 0}
            edited_kit["presets"][3]["utilityAction"] = alternate
            Song.from_dict(edited_kit).save()
            reloaded = Song.load(song.path)
            for payload in (reloaded.to_library_dict(), reloaded.merge()):
                self.assertEqual(payload["presets"][3]["utilityAction"], alternate)

            # A UI edit of the hydrated layout replaces stored utility metadata.
            edited = loaded.to_library_dict()
            edited.pop("ui_presets")
            edited["presets"][0] = {"name": "Clean", "path": str(clean.path)}
            edited["preset_paths"][0] = str(clean.path)
            changed = Song.from_dict(edited)
            self.assertNotIn("utilityAction", changed.to_library_dict()["presets"][0])
            self.assertEqual(len(changed.to_dict()["utility_presets"]), 3)

    def test_utility_only_song_has_no_audio_dependencies(self) -> None:
        song = Song.from_dict({
            "name": "Utility only",
            "presets": [{"name": "Tuner", "utilityAction": "Toggle Tuner"}],
            "deletedSlots": [2, 3, 4, 5],
        })
        restored = Song.from_dict(song.to_dict())
        self.assertEqual(restored.preset_count, 1)
        self.assertEqual(restored.to_dict()["data"], [])
        self.assertEqual(restored.to_library_dict()["presets"][0]["utilityAction"], "Toggle Tuner")
        self.assertEqual(restored.build_apply_firm_data(), [])

    def test_midi_utility_survives_storage_and_can_be_the_default(self) -> None:
        action = {
            "type": "midi",
            "id": "amp-channel",
            "name": "Amp Channel",
            "messages": [
                {
                    "type": "cc",
                    "channel": "2",
                    "controlChange": "10",
                    "programChange": "127",
                }
            ],
        }
        with tempfile.TemporaryDirectory() as temp_dir:
            song = Song.from_dict({
                "name": "MIDI Utility",
                "path": str(Path(temp_dir) / "midi-utility.json"),
                "presets": [{"name": "Amp Channel", "utilityAction": action}],
                "defaultPresetSlot": 1,
                "deletedSlots": [2, 3, 4, 5],
            })
            song.save()

            restored = Song.load(song.path)
            payload = restored.to_library_dict()
            self.assertEqual(restored.default_preset_slot, 1)
            self.assertEqual(payload["defaultPresetSlot"], 1)
            self.assertEqual(payload["presets"][0]["utilityAction"], {
                **action,
                "messages": [
                    *action["messages"],
                    {"type": "cc", "channel": "", "controlChange": "", "programChange": ""},
                    {"type": "cc", "channel": "", "controlChange": "", "programChange": ""},
                ],
            })
            self.assertEqual(restored.build_apply_firm_data(), [])

    def test_song_migrates_gradient_colour_to_schema_2_hex(self) -> None:
        song = Song.from_dict({
            "name": "Migrated Song",
            "color": "from-[#E63946] to-[#0EA5E9]",
            "schema_version": "1.0",
        })

        self.assertEqual(song.color, "#E63946")
        stored = song.to_dict()
        self.assertEqual(stored["schema_version"], "3.0")
        self.assertNotIn("metadata", stored)

    def test_song_merge_resolves_five_slot_collection(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)

            clean = Preset(
                name="Clean",
                description="Intro texture",
                color="from-emerald-500 to-emerald-700",
                virtual_stack=[
                    {"id": "chorus-1", "name": "Chorus", "type": "mod"},
                ],
                mixer=_embedded_mixer_payload(),
                path=root / "clean.json",
            )
            lead = Preset(
                name="Lead",
                description="Solo lift",
                color="from-amber-500 to-orange-700",
                virtual_stack=[
                    {"id": "boost-1", "name": "Boost", "type": "boost"},
                    {"id": "delay-1", "name": "Delay", "type": "delay"},
                ],
                mixer=_embedded_mixer_payload(),
                path=root / "lead.json",
            )
            clean.save()
            lead.save()

            song = Song(
                name="Set Opener",
                notes="Launch scene",
                tag="set-a",
                preset_paths=[clean.path, "", lead.path],
                ui_presets=[
                    {"name": "Scene 1"},
                    {},
                    {"name": "Lift"},
                ],
                default_preset_slot=3,
                deleted_slots=[5],
            )

            merged = song.merge()
            persisted = song.to_dict()

            self.assertEqual(song.data, [clean.path, lead.path])
            self.assertNotIn("artist", persisted)
            self.assertEqual(persisted["schema_version"], "3.0")
            self.assertEqual(persisted["data"], [clean.path, "", lead.path])
            for duplicate in (
                "preset_paths", "ui_presets", "presets", "defaultPresetSlot",
                "deletedSlots", "presetCount", "createdAt", "path", "extra",
            ):
                self.assertNotIn(duplicate, persisted)
            self.assertEqual(len(merged["presets"]), 5)
            self.assertEqual(merged["presets"][0]["name"], "Scene 1")
            self.assertEqual(merged["presets"][0]["path"], clean.path)
            self.assertEqual(merged["presets"][1]["description"], "Empty preset")
            self.assertEqual(merged["presets"][2]["name"], "Lift")
            self.assertEqual(merged["presets"][2]["path"], lead.path)
            self.assertEqual(merged["preset_slots"][0]["preset"]["pedal_count"], 1)
            self.assertEqual(merged["preset_slots"][2]["preset"]["pedal_count"], 2)
            self.assertEqual(merged["defaultPresetSlot"], 3)
            self.assertEqual(merged["default_preset"]["name"], "Lead")
            self.assertNotIn("artist", merged)
            text_commands = [entry for entry in merged["firm_data"] if isinstance(entry, str)]
            self.assertEqual(text_commands, [])
            self.assertTrue(any(isinstance(packet, dict) and packet.get("cmd") == 0x60 for packet in merged["firm_data"]))
            self.assertEqual(merged["presetCount"], 2)
            self.assertEqual(merged["missing_preset_slots"], [])

    def test_song_from_legacy_payload_normalises_aliases(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            preset_path = root / "lead.json"
            song_path = root / "songs" / "legacy-song.json"

            preset = Preset(
                name="Legacy Preset",
                description="Kept on disk",
                mixer=_embedded_mixer_payload(),
                path=preset_path,
            )
            preset.save()
            saved_preset_path = Path(preset.path).resolve()

            song = Song.from_dict(
                {
                    "id": "song-legacy",
                    "name": "Legacy Song",
                    "path": str(song_path),
                    "artist": "Archive",
                    "presets": [
                        {
                            "id": 1,
                            "name": "Legacy Slot",
                            "description": "From UI",
                            "path": "../lead/preset.json",
                        },
                        {
                            "id": 2,
                            "name": "Backup",
                            "description": "No file attached",
                        },
                    ],
                    "deletedSlots": [1, 4, 4],
                    "defaultPresetSlot": 1,
                    "createdAt": "2024-02-03T04:05:06Z",
                }
            )

            merged = song.merge()

            self.assertEqual(song.song_id, "song-legacy")
            self.assertEqual(song.created_at, "2024-02-03T04:05:06Z")
            self.assertEqual(song.deleted_slots, [1, 4])
            self.assertEqual(song.default_preset_slot, 2)
            self.assertEqual(Path(song.preset_paths[0]).resolve(), saved_preset_path)
            self.assertEqual(song.preset_paths[1], "")
            self.assertEqual(merged["defaultPresetSlot"], 2)
            self.assertEqual(merged["deletedSlots"], [1, 4])
            self.assertEqual(Path(merged["presets"][0]["path"]).resolve(), saved_preset_path)
            self.assertEqual(merged["presets"][1]["name"], "Backup")
            self.assertEqual(merged["preset_slots"][0]["preset"]["name"], "Legacy Preset")
            self.assertIsNone(merged["firm_data"])
            apply_packets = song.build_apply_firm_data(slot=1)
            text_commands = [entry for entry in apply_packets if isinstance(entry, str)]
            self.assertEqual(text_commands, [])
            self.assertTrue(any(isinstance(packet, dict) and packet.get("cmd") == 0x60 for packet in apply_packets))

    def test_song_schema_two_save_uses_relative_data_and_hydrates_library(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            preset_path = root / "presets" / "lead" / "preset.json"
            song_path = root / "songs" / "lead-song.json"
            Preset(
                name="Lead",
                description="Solo lift",
                color="#F59E0B",
                mixer=_embedded_mixer_payload(),
                path=preset_path,
            ).save()

            legacy = {
                "name": "Lead Song",
                "id": "song-lead",
                "createdAt": "2026-01-02T03:04:05Z",
                "path": str(song_path),
                "schema_version": "1.1",
                "data": [str(preset_path)],
                "preset_paths": [str(preset_path)],
                "presets": [{"id": 1, "name": "Stale Name", "path": str(preset_path)}],
                "ui_presets": [{"id": 1, "name": "Stale Name", "path": str(preset_path)}],
                "default_preset_slot": 1,
                "defaultPresetSlot": 1,
                "deleted_slots": [5],
                "deletedSlots": [5],
                "metadata": {
                    "id": "song-lead",
                    "created_at": "2026-01-02T03:04:05Z",
                    "relative_path": "old-copy.json",
                },
            }
            legacy_size = len(json.dumps(legacy, indent=4).encode("utf-8"))

            Song.from_dict(legacy).save()
            stored_text = song_path.read_text(encoding="utf-8")
            stored = json.loads(stored_text)
            self.assertLess(len(stored_text.encode("utf-8")), legacy_size * 0.35)
            self.assertEqual(stored["schema_version"], "3.0")
            self.assertEqual(stored["data"], ["../presets/lead/preset.json"])
            self.assertEqual(stored["deleted_slots"], [5])
            self.assertNotIn("preset_paths", stored)
            self.assertNotIn("presets", stored)
            self.assertNotIn("ui_presets", stored)
            self.assertNotIn("metadata", stored)

            loaded = Song.load(song_path)
            library = loaded.to_library_dict()
            self.assertEqual(library["presets"][0]["name"], "Lead")
            self.assertEqual(library["presets"][0]["color"], "#F59E0B")
            self.assertEqual(library["defaultPresetSlot"], 1)
            self.assertEqual(library["deletedSlots"], [5])
            self.assertEqual(library["relativePath"], "lead-song.json")
            self.assertEqual(loaded.merge()["preset_slots"][0]["preset"]["name"], "Lead")

    def test_song_schema_three_persists_tempo_and_recorder_attachment(self) -> None:
        song = Song.from_dict({
            "name": "Timed Loop",
            "schema_version": "2.0",
            "tempo": 127.45,
            "tempoSource": "auto",
            "timeSignatureNumerator": 7,
            "timeSignatureDenominator": 8,
            "countInBars": 3,
            "tape": {
                "recordingId": "song-timed-loop-tape",
                "relativePath": "song-timed-loop-tape",
                "signature": "frames:123",
            },
        })

        stored = song.to_dict()
        self.assertEqual(stored["schema_version"], "3.0")
        self.assertEqual(stored["tempo"], 127.5)
        self.assertEqual(stored["tempo_source"], "auto")
        self.assertEqual(stored["time_signature_numerator"], 7)
        self.assertEqual(stored["time_signature_denominator"], 8)
        self.assertEqual(stored["count_in_bars"], 3)
        self.assertEqual(stored["recorder"]["recordingId"], "song-timed-loop-tape")
        self.assertNotIn("tape", stored)

        hydrated = song.to_library_dict()
        self.assertEqual(hydrated["tempo"], 127.5)
        self.assertEqual(hydrated["tempoSource"], "auto")
        self.assertEqual(hydrated["timeSignatureNumerator"], 7)
        self.assertEqual(hydrated["timeSignatureDenominator"], 8)
        self.assertEqual(hydrated["countInBars"], 3)
        self.assertEqual(hydrated["tape"], hydrated["recorder"])

    def test_song_tempo_defaults_to_unset_and_clamps_manual_input(self) -> None:
        self.assertIsNone(Song(name="Untimed").tempo)
        fast = Song.from_dict({"name": "Fast", "tempo": 999, "tempo_source": "manual"})
        self.assertEqual(fast.tempo, 360.0)
        self.assertEqual(fast.tempo_source, "manual")
        odd = Song.from_dict({
            "name": "Odd",
            "time_signature_numerator": 999,
            "time_signature_denominator": 3,
            "count_in_bars": 9,
        })
        self.assertEqual(odd.time_signature_numerator, 128)
        self.assertEqual(odd.time_signature_denominator, 4)
        self.assertEqual(odd.count_in_bars, 4)


if __name__ == "__main__":
    unittest.main()
