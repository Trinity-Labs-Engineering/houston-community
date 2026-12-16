from __future__ import annotations

from copy import deepcopy
from pathlib import Path
import tempfile
import unittest
from unittest import mock

from backend.rpc import BackendContext, RpcError, dispatch
from models.objects.setlist import Setlist


class SetlistPersistenceTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.context = BackendContext(data_root=self.root)
        for song_id in ("a", "b"):
            dispatch("object.save", {
                "type": "Song", "path": f"{song_id}.json",
                "payload": {
                    "id": song_id, "name": f"Song {song_id}",
                    "presets": [{"id": 1, "name": "Tuner", "utilityAction": "Toggle Tuner"}],
                    "deletedSlots": [2, 3, 4, 5],
                },
            }, self.context)
        dispatch("object.save", {
            "type": "Setlist", "path": "show.json",
            "payload": {
                "id": "show", "name": "Show",
                "currentSetlistSongs": [
                    {"id": "first", "songId": "a", "name": "Song a"},
                    {"id": "second", "songId": "b", "name": "Song b"},
                ],
            },
        }, self.context)

    def library(self) -> list[dict]:
        return dispatch("object.list", {"type": "Setlist"}, self.context)["objects"]

    def sync(self, entries: list, object_type: str = "Setlist") -> dict:
        return dispatch("object.collection.sync", {"type": object_type, "entries": entries}, self.context)

    def test_manager_roundtrip_reorders_removes_and_clears_stale_stored_references(self) -> None:
        entries = self.library()
        entries[0]["currentSetlistSongs"].reverse()
        self.sync(entries)
        self.assertEqual([row["songId"] for row in self.library()[0]["currentSetlistSongs"]], ["b", "a"])

        entries = self.library()
        entries[0]["currentSetlistSongs"].pop()
        self.sync(entries)
        restored = Setlist.load(self.root / "setlists/show.json")
        self.assertEqual(restored.song_paths, [str(self.root / "songs/b.json")])
        self.assertEqual(restored.merge()["songs"][0]["presets"][0]["utilityAction"], "Toggle Tuner")

        entries = self.library()
        entries[0]["currentSetlistSongs"] = []
        self.sync(entries)
        self.assertEqual(Setlist.load(self.root / "setlists/show.json").song_count, 0)

    def test_song_rename_updates_all_repeated_references_and_live_labels(self) -> None:
        entries = self.library()
        entries[0]["currentSetlistSongs"].append(deepcopy(entries[0]["currentSetlistSongs"][0]))
        entries[0]["currentSetlistSongs"][-1]["id"] = "repeat"
        self.sync(entries)
        songs = dispatch("object.list", {"type": "Song"}, self.context)["objects"]
        for song in songs:
            if song["id"] == "a":
                song["name"] = "Renamed"
                song["path"] = str(self.root / "songs/folder/renamed.json")
        self.sync(songs, "Song")

        rows = self.library()[0]["currentSetlistSongs"]
        self.assertEqual([row["id"] for row in rows], ["first", "second", "repeat"])
        self.assertEqual([row["name"] for row in rows], ["Renamed", "Song b", "Renamed"])
        self.assertEqual(rows[0]["path"], rows[2]["path"])
        self.assertFalse((self.root / "songs/a.json").exists())
        self.assertEqual(Setlist.load(self.root / "setlists/show.json").merge()["missing_song_entries"], [])

    def test_missing_song_id_never_resolves_to_another_song_with_the_same_name(self) -> None:
        entries = self.library()
        entries[0]["currentSetlistSongs"] = [{"id": "missing", "songId": "deleted", "name": "Song a"}]
        before = (self.root / "setlists/show.json").read_bytes()
        with self.assertRaisesRegex(RpcError, "file reference"):
            self.sync(entries)
        self.assertEqual((self.root / "setlists/show.json").read_bytes(), before)

    def test_stale_manager_paths_cannot_undo_a_song_rename(self) -> None:
        stale_setlists = self.library()
        songs = dispatch("object.list", {"type": "Song"}, self.context)["objects"]
        songs[0]["path"] = str(self.root / "songs/renamed.json")
        self.sync(songs, "Song")
        self.sync(stale_setlists)
        self.assertEqual(Setlist.load(self.root / "setlists/show.json").song_paths[0], str(self.root / "songs/renamed.json"))
        self.assertEqual(Setlist.load(self.root / "setlists/show.json").merge()["missing_song_entries"], [])

    def test_deleted_song_cannot_bind_to_a_different_id_reusing_its_path(self) -> None:
        entries = self.library()
        entries[0]["currentSetlistSongs"][0]["songId"] = "deleted"
        before = (self.root / "setlists/show.json").read_bytes()
        with self.assertRaisesRegex(RpcError, "different song id"):
            self.sync(entries)
        self.assertEqual((self.root / "setlists/show.json").read_bytes(), before)

    def test_invalid_collection_is_rejected_before_any_document_is_written(self) -> None:
        for invalid in (None, {"id": "other", "name": "Other", "relativePath": "show.json"}):
            entries = self.library()
            entries[0]["name"] = "Must not be written"
            entries.append(invalid)
            before = (self.root / "setlists/show.json").read_bytes()
            with self.assertRaises(RpcError):
                self.sync(entries)
            self.assertEqual((self.root / "setlists/show.json").read_bytes(), before)

    def test_failed_reference_update_keeps_old_song_file(self) -> None:
        songs = dispatch("object.list", {"type": "Song"}, self.context)["objects"]
        songs[0]["path"] = str(self.root / "songs/renamed.json")
        with mock.patch.object(Setlist, "save", side_effect=OSError("disk full")):
            with self.assertRaisesRegex(OSError, "disk full"):
                self.sync(songs, "Song")
        self.assertTrue((self.root / "songs/a.json").exists())
        self.assertEqual(Setlist.load(self.root / "setlists/show.json").merge()["missing_song_entries"], [])

    def test_unchanged_setlist_sync_does_not_rewrite_files(self) -> None:
        path = self.root / "setlists/show.json"
        before = path.stat().st_mtime_ns
        result = self.sync(self.library())
        self.assertEqual(result["changedCount"], 0)
        self.assertEqual(path.stat().st_mtime_ns, before)

    def test_new_identity_cannot_overwrite_an_existing_filename(self) -> None:
        for object_type, folder in (("Song", "songs"), ("Setlist", "setlists")):
            entries = dispatch("object.list", {"type": object_type}, self.context)["objects"]
            target = Path(entries[0]["path"])
            before = target.read_bytes()
            entries[0]["id"] = "replacement"
            # Compact metadata also carries the id; make the incoming identity
            # consistent across both representations.
            entries[0].get("metadata", {})["id"] = "replacement"
            with self.assertRaisesRegex(RpcError, "already owned"):
                self.sync(entries, object_type)
            self.assertEqual(target.read_bytes(), before)


if __name__ == "__main__":
    unittest.main()
