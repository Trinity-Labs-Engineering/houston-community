from __future__ import annotations

import json
from pathlib import Path
import tempfile
import unittest

from backend.rpc import BackendContext, dispatch
from models.objects.preset import Preset
from models.objects.setlist import Setlist
from models.objects.song import Song


def _embedded_mixer_payload() -> dict[str, list[float] | list[bool]]:
    return {
        "faders": [12, 24, 36],
        "pans": [0, -10, 10],
        "mutes": [False, False, False],
        "solos": [False, False, False],
        "phase": [False, False, False],
    }


class SetlistTests(unittest.TestCase):
    def test_setlist_keeps_per_entry_default_slots(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            preset_a = Preset(name="Clean", path=root / "clean.json")
            preset_b = Preset(name="Lead", path=root / "lead.json")
            preset_a.save()
            preset_b.save()
            song = Song(
                name="Repeat Me",
                preset_paths=[preset_a.path, preset_b.path],
                default_preset_slot=1,
                ui_presets=[{"footswitchMode": "release"}, {"footswitchMode": "momentary"}],
                path=root / "songs" / "repeat-me.json",
            )
            song.save()
            setlist = Setlist(
                name="Two Versions",
                path=root / "setlists" / "two-versions.json",
                song_paths=[song.path, song.path],
                current_setlist_songs=[
                    {"id": "repeat-clean", "defaultPresetSlot": 1},
                    {"id": "repeat-lead", "defaultPresetSlot": 2},
                ],
            )
            setlist.save()

            restored = Setlist.load(setlist.path).to_library_dict()
            for entry in Setlist.load(setlist.path).merge()["songs"]:
                self.assertEqual([slot.get("footswitchMode") for slot in entry["presets"][:2]],
                                 ["release", "momentary"])
            self.assertEqual(
                [entry["defaultPresetSlot"] for entry in restored["currentSetlistSongs"]],
                [1, 2],
            )

    def test_setlist_migrates_gradient_colour_to_schema_3_hex(self) -> None:
        setlist = Setlist.from_dict({
            "name": "Migrated Setlist",
            "metadata": {"color": "from-green-600 to-green-700"},
            "schema_version": "2.0",
        })

        stored = setlist.to_dict()
        self.assertEqual(stored["color"], "#16A34A")
        self.assertEqual(stored["schema_version"], "3.0")
        self.assertNotIn("metadata", stored)

    def test_backend_saves_multiple_setlists_with_stable_song_references(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            context = BackendContext(data_root=root)
            dispatch(
                "object.save",
                {
                    "type": "Song",
                    "path": "song-one.json",
                    "payload": {
                        "id": "song-one",
                        "name": "Song One",
                        "type": "Song",
                        "createdAt": "2026-01-01T12:00:00Z",
                        "presets": [],
                    },
                },
                context,
            )

            for setlist_id, relative_path in (
                ("setlist-one", "new-setlist.json"),
                ("setlist-two", "new-setlist-setlist-two.json"),
            ):
                dispatch(
                    "object.save",
                    {
                        "type": "Setlist",
                        "path": relative_path,
                        "payload": {
                            "id": setlist_id,
                            "name": "New Setlist",
                            "type": "Setlist",
                            "relativePath": relative_path,
                            "currentSetlistSongs": [
                                {
                                    "id": f"{setlist_id}-entry",
                                    "songId": "song-one",
                                    "name": "Song One",
                                }
                            ],
                        },
                    },
                    context,
                )

            stored_paths = sorted((root / "setlists").glob("*.json"))
            self.assertEqual([path.name for path in stored_paths], [
                "new-setlist-setlist-two.json",
                "new-setlist.json",
            ])
            for path in stored_paths:
                stored = json.loads(path.read_text(encoding="utf-8"))
                self.assertEqual(stored["schema_version"], "3.0")
                self.assertEqual(stored["data"], [str(root / "songs" / "song-one.json")])
                self.assertNotIn("currentSetlistSongs", stored)

            listed = dispatch("object.list", {"type": "Setlist"}, context)
            self.assertEqual(len(listed["objects"]), 2)
            self.assertTrue(all(
                entry["currentSetlistSongs"][0]["name"] == "Song One"
                for entry in listed["objects"]
            ))

    def test_setlist_merge_resolves_active_song_and_packets(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)

            preset_a = Preset(
                name="Verse",
                description="Main verse scene",
                mixer=_embedded_mixer_payload(),
                path=root / "preset-a.json",
            )
            preset_b = Preset(
                name="Solo",
                description="Lead scene",
                mixer=_embedded_mixer_payload(),
                path=root / "preset-b.json",
            )
            preset_a.save()
            preset_b.save()

            song_a = Song(
                name="Night Drive",
                preset_paths=[preset_a.path],
                path=root / "songs" / "song-a.json",
            )
            song_b = Song(
                name="Encore",
                preset_paths=["", preset_b.path],
                default_preset_slot=1,
                path=root / "songs" / "song-b.json",
            )
            song_a.save()
            song_b.save()

            setlist = Setlist(
                name="Main Set",
                tag="tour",
                path=root / "setlists" / "main-set.json",
                song_paths=[song_a.path, song_b.path],
                current_setlist_songs=[
                    {"id": "entry-a"},
                    {"id": "entry-b", "defaultPresetSlot": 2},
                ],
                active_song_index=1,
            )
            setlist.save()

            merged = setlist.merge()
            persisted = json.loads(Path(setlist.path).read_text(encoding="utf-8"))
            loaded = Setlist.load(setlist.path)

            self.assertEqual(setlist.data, [str(song_a.path), str(song_b.path)])
            self.assertEqual(
                set(persisted),
                {
                    "name",
                    "id",
                    "created_at",
                    "creation_time",
                    "last_save_time",
                    "type",
                    "path",
                    "relative_path",
                    "color",
                    "schema_version",
                    "tag",
                    "data",
                    "current_setlist_songs",
                },
            )
            self.assertEqual(persisted["schema_version"], "3.0")
            self.assertEqual(persisted["data"], [str(song_a.path), str(song_b.path)])
            self.assertEqual(loaded.to_library_dict()["currentSetlistSongs"][1]["name"], "Encore")
            self.assertEqual(loaded.to_library_dict()["currentSetlistSongs"][1]["defaultPresetSlot"], 2)
            self.assertEqual(merged["songCount"], 2)
            self.assertEqual(merged["currentSetlistSongs"][0]["name"], "Night Drive")
            self.assertEqual(merged["currentSetlistSongs"][0]["songId"], "song-a")
            self.assertEqual(merged["song_entries"][1]["preferredPresetSlot"], 2)
            self.assertEqual(merged["activeSongIndex"], 1)
            self.assertEqual(merged["active_song"]["name"], "Encore")
            text_commands = [entry for entry in merged["firm_data"] if isinstance(entry, str)]
            self.assertEqual(text_commands, [])
            self.assertTrue(any(isinstance(packet, dict) and packet.get("cmd") == 0x60 for packet in merged["firm_data"]))
            apply_packets = setlist.build_apply_firm_data(song_index=0)
            apply_text_commands = [entry for entry in apply_packets if isinstance(entry, str)]
            self.assertEqual(apply_text_commands, [])
            self.assertTrue(any(isinstance(packet, dict) and packet.get("cmd") == 0x60 for packet in apply_packets))

    def test_setlist_from_legacy_payload_keeps_embedded_songs_usable(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)

            preset = Preset(
                name="Legacy Preset",
                description="Carried inside the old setlist flow",
                mixer=_embedded_mixer_payload(),
                path=root / "legacy-preset.json",
            )
            preset.save()

            setlist = Setlist.from_dict(
                {
                    "id": "set-legacy",
                    "name": "Legacy Set",
                    "createdAt": "2024-03-04T05:06:07Z",
                    "songs": [
                        {
                            "name": "Legacy Song",
                            "artist": "Archive",
                            "preset_paths": [str(preset.path)],
                            "presets": [
                                {
                                    "id": 1,
                                    "name": "Legacy Slot",
                                    "path": str(preset.path),
                                }
                            ],
                            "defaultPresetSlot": 1,
                        }
                    ],
                    "currentSetlistSongs": [
                        {
                            "id": "legacy-entry",
                            "songId": "legacy-song",
                            "name": "Legacy Song",
                            "defaultPresetSlot": 1,
                        }
                    ],
                    "activeSongIndex": 99,
                }
            )

            merged = setlist.merge()
            persisted = setlist.to_dict()

            self.assertEqual(setlist.setlist_id, "set-legacy")
            self.assertEqual(setlist.created_at, "2024-03-04T05:06:07Z")
            self.assertEqual(setlist.active_song_index, 0)
            self.assertEqual(persisted["schema_version"], "3.0")
            self.assertNotIn("songs", persisted)
            self.assertNotIn("currentSetlistSongs", persisted)
            self.assertEqual(merged["currentSetlistSongs"][0]["id"], "legacy-entry")
            self.assertEqual(merged["songs"][0]["name"], "Legacy Song")
            self.assertEqual(merged["activeSongIndex"], 0)
            text_commands = [entry for entry in merged["firm_data"] if isinstance(entry, str)]
            self.assertEqual(text_commands, [])
            self.assertTrue(any(isinstance(packet, dict) and packet.get("cmd") == 0x60 for packet in merged["firm_data"]))
            self.assertEqual(merged["missing_song_entries"], [])
            with self.assertRaisesRegex(ValueError, "file reference"):
                setlist.save(root / "setlists" / "legacy-set.json")

    def test_legacy_midi_setlist_is_migrated_before_song_manager_removal(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            context = BackendContext(data_root=root)
            for song_id, name in (("song-a", "Song A"), ("song-b", "Song B")):
                dispatch(
                    "object.save",
                    {
                        "type": "Song",
                        "path": f"{song_id}.json",
                        "payload": {"id": song_id, "name": name, "type": "Song", "presets": []},
                    },
                    context,
                )

            setlist_path = root / "setlists" / "legacy.json"
            setlist_path.parent.mkdir(parents=True, exist_ok=True)
            setlist_path.write_text(json.dumps({
                "id": "legacy",
                "name": "Legacy",
                "type": "Setlist",
                "path": str(setlist_path),
                "schema_version": "2.1",
                "data": ["61,1"],
            }), encoding="utf-8")

            song_b = dispatch("object.load", {"type": "Song", "path": "song-b.json"}, context)["object"]
            dispatch(
                "object.collection.sync",
                {"type": "Song", "entries": [song_b]},
                context,
            )

            persisted = json.loads(setlist_path.read_text(encoding="utf-8"))
            self.assertEqual(persisted["schema_version"], "3.0")
            self.assertEqual(persisted["data"], [str(root / "songs" / "song-b.json")])
            merged = Setlist.load(setlist_path).merge()
            self.assertEqual(merged["currentSetlistSongs"][0]["name"], "Song B")


if __name__ == "__main__":
    unittest.main()
