from __future__ import annotations

import json
from pathlib import Path
import tempfile
import threading
import unittest
from unittest import mock

from backend import prepared_scenes
from backend.prepared_scenes import PreparedSongSceneBank


class PreparedSceneCacheTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temp_dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp_dir.cleanup)
        self.root = Path(self.temp_dir.name)
        self.bank = PreparedSongSceneBank()
        self.load = mock.Mock(side_effect=self._load)
        self.prepare_pool = mock.Mock(return_value={"poolReady": True})

    def _load(self, path: str) -> dict:
        merged = json.loads(Path(path).read_text())
        dependency = merged.get("dependency")
        if dependency:
            merged["virtual_stack"] = json.loads(Path(dependency).read_text())
        return merged

    def _preset(self, name: str, plugin: str, **extra: object) -> Path:
        path = self.root / f"{name}.json"
        path.write_text(json.dumps({
            "name": name,
            "route_state": {"routeIov": 0x5A, "routeSlots": 1, "routeMisc": 0xC0},
            "virtual_stack": [{"id": plugin}],
            **extra,
        }))
        return path

    def _prepare(self, paths: list[Path], *, song: str = "song", revision: int = 1,
                 compile_scene_stacks=None, adjacent_scenes=()):
        return self.bank.prepare(
            song_id=song,
            revision=revision,
            preset_paths=paths,
            deleted_slots=[],
            song_path="",
            load_preset=self.load,
            canonicalise_route=lambda route: route,
            prepare_pool=self.prepare_pool,
            compile_scene_stacks=compile_scene_stacks,
            adjacent_scenes=adjacent_scenes,
        )

    def _activate(self, *, song: str = "song", revision: int = 1, slot: int = 1):
        captured = []

        def action(scene, pool, _summary):
            captured.append((scene, pool))
            return {}

        self.bank.run_activation(
            song_id=song,
            revision=revision,
            slot=slot,
            equivalence_eligible=False,
            apply_control_outputs=False,
            action=action,
        )
        return captured[0]

    def test_virtual_position_changes_are_not_scene_equivalent(self):
        common = dict(stacks={}, mixer_levels=[], expression_assignments={}, control_outputs={}, midi_commands=[])
        route = {"routeIov": 0x50, "routeSlots": 1, "routeMisc": 0xC0, "virtualRoute": {"v1": 1, "v2": 4}}
        before = prepared_scenes._equivalence_signature(route=route, **common)
        after = prepared_scenes._equivalence_signature(route={**route, "virtualRoute": {"v1": 3, "v2": 6}}, **common)
        self.assertNotEqual(before, after)

    def test_input_buffer_settings_survive_compilation_and_prevent_equivalent_skip(self):
        presets = [self._preset(str(value), "chorus", metadata={"ui_state": {"input_buffers_disabled": value}})
                   for value in (True, False)]
        presets.append(self._preset("legacy", "chorus"))
        self._prepare(presets)
        scenes = [self._activate(slot=slot)[0] for slot in (1, 2, 3)]
        self.assertEqual([scene["presetSettings"] for scene in scenes],
                         [{"inputBuffersDisabled": True}, {"inputBuffersDisabled": False}, {}])
        self.assertEqual(len({scene["equivalenceSignature"] for scene in scenes}), 3)

    def test_split_source_and_blend_survive_preparation_and_change_scene_identity(self):
        route = {"routeIov": 0x50, "routeSlots": 1, "routeMisc": 0xC0, "virtualRoute": {"v1": 1, "v2": 4}}
        inputs = [{"2": {"taps": taps, "blend": gain}}
                  for taps, gain in [(["pre"], 50), (["pre", "post"], 50), (["pre", "post"], 100)]]
        self._prepare([self._preset(str(i), "chorus", route_state=route, metadata={"virtual_splits": split})
                       for i, split in enumerate(inputs)])
        scenes = [self._activate(slot=slot)[0] for slot in (1, 2, 3)]
        self.assertEqual([scene["route"]["virtualSplits"] for scene in scenes], inputs)
        self.assertEqual(len({scene["equivalenceSignature"] for scene in scenes}), 3)

    def test_revisiting_song_reuses_compilation_but_rewarms_a_different_pool(self):
        first = self._preset("first", "chorus")
        second = self._preset("second", "delay")
        self._prepare([first], song="first")
        self._prepare([second], song="second")
        revisited = self._prepare([first], song="first", revision=2)

        self.assertEqual(self.load.call_count, 2)
        self.assertEqual(revisited["sceneCache"], {"hits": 1, "misses": 0})
        self.assertEqual(self.prepare_pool.call_count, 3)
        self.assertEqual(self._activate(song="first", revision=2)[0]["name"], "first")

    def test_reordered_duplicate_slots_retain_confirmed_resident_template(self):
        first = self._preset("first", "chorus")
        second = self._preset("second", "delay")
        canonical = [{"id": "resident-chorus"}, {"id": "resident-delay"}]
        self.prepare_pool.return_value = {
            "poolReady": True,
            "virtualStacks": {"primary": canonical},
        }
        self._prepare([first, second])
        original_pool = self._activate()[1]
        reordered = self._prepare([second, first, first], song="next")
        scene, pool = self._activate(song="next")

        self.assertTrue(reordered["poolPreparation"]["skipped"])
        self.assertEqual(self.prepare_pool.call_count, 1)
        self.assertEqual(self.load.call_count, 2)
        self.assertEqual(pool, original_pool)
        self.assertEqual(pool["primary"][0], canonical)
        self.assertEqual(scene["virtualStacks"]["primary"], [{"id": "delay"}])

    def test_promoted_song_refresh_retains_full_resident_union_without_writes(self):
        first = [self._preset(f"first-{slot}", f"effect-{slot}") for slot in range(5)]
        second = self._preset("second", "effect-next")
        canonical = [
            {"id": "resident-amp", "instance_id": "amp-7", "parameters": {"gain": 0.75}},
            {"id": "resident-effects", "metadata": {"enabled": False}},
        ]
        self.prepare_pool.return_value = {
            "poolReady": True,
            "virtualStacks": {"primary": canonical},
        }
        self._prepare(first, song="first", adjacent_scenes=[{
            "songId": "second", "revision": 1, "slot": 1,
            "presetPath": str(second), "presetPaths": [str(second)],
        }])
        _, original_pool = self._activate(song="first")
        self._activate(song="second")
        refreshed = self._prepare([second], song="second", adjacent_scenes=[{
            "songId": "first", "revision": 1, "slot": 1,
            "presetPath": str(first[0]), "presetPaths": [str(path) for path in first],
        }])
        _, refreshed_pool = self._activate(song="second")

        self.assertTrue(refreshed["poolPreparation"]["skipped"])
        self.assertEqual(self.prepare_pool.call_count, 1)
        self.assertEqual(refreshed_pool, original_pool)
        self.assertEqual(refreshed_pool["primary"][0], canonical)
        self.assertEqual(len(refreshed_pool["primary"]), 7)
        self._prepare(first, song="first", adjacent_scenes=[{
            "songId": "second", "revision": 1, "slot": 1,
            "presetPath": str(second), "presetPaths": [str(second)],
        }])
        self.assertEqual(self.prepare_pool.call_count, 1)

    def test_subset_compilation_uses_original_resident_template(self):
        first = self._preset("first", "chorus")
        second = self._preset("second", "delay")
        self._prepare([first, second])
        original_pool = self._activate()[1]
        compiler = mock.Mock(side_effect=lambda stacks, pool: {"virtualStacks": stacks})
        self._prepare([second], song="next", compile_scene_stacks=compiler)

        self.assertEqual(compiler.call_args.args[1], original_pool)
        self.assertEqual(self.prepare_pool.call_count, 1)
        self.assertTrue(self._activate(song="next")[0]["residentStacksPrepared"])

    def test_subset_retains_resident_alias_when_original_scene_is_removed(self):
        original = self.root / "a.nam"
        copied = self.root / "copy-of-model.nam"
        original.write_bytes(b"same NAM graph")
        copied.write_bytes(original.read_bytes())
        first = self._preset("first", "neural-nam", virtual_stack=[{
            "id": "neural-nam", "metadata": {"nam_path": str(original)},
        }])
        second = self._preset("second", "neural-nam", virtual_stack=[{
            "id": "neural-nam", "metadata": {"nam_path": str(copied)},
        }])
        self._prepare([first, second])
        refreshed = self._prepare([second], song="next")
        scene, _pool = self._activate(song="next")

        self.assertTrue(refreshed["poolPreparation"]["skipped"])
        self.assertEqual(self.prepare_pool.call_count, 1)
        self.assertEqual(scene["virtualStacks"]["primary"][0]["metadata"]["nam_path"],
                         str(original))
        self.assertEqual(json.loads(second.read_text())["virtual_stack"][0]["metadata"]["nam_path"],
                         str(copied))
        self.assertTrue(self.bank.invalidate_paths([original], reason="model changed"))

    def test_changed_resident_alias_is_not_reused_for_unchanged_copy(self):
        original = self.root / "a.nam"
        copied = self.root / "copy-of-model.nam"
        original.write_bytes(b"old NAM graph")
        copied.write_bytes(original.read_bytes())
        first = self._preset("first", "neural-nam", virtual_stack=[{
            "id": "neural-nam", "metadata": {"nam_path": str(original)},
        }])
        second = self._preset("second", "neural-nam", virtual_stack=[{
            "id": "neural-nam", "metadata": {"nam_path": str(copied)},
        }])
        self._prepare([first, second])
        original.write_bytes(b"new NAM graph")
        self._prepare([second], song="next")
        scene, _pool = self._activate(song="next")

        self.assertEqual(self.prepare_pool.call_count, 2)
        self.assertEqual(scene["virtualStacks"]["primary"][0]["metadata"]["nam_path"],
                         str(copied))

    def test_new_scene_replaces_pool_instead_of_growing_retained_union(self):
        first = self._preset("first", "chorus")
        second = self._preset("second", "delay")
        third = self._preset("third", "drive")
        self._prepare([first, second])
        self._prepare([second], song="next")
        self._prepare([third], song="third")

        self.assertEqual(self.prepare_pool.call_count, 2)
        self.assertEqual(self._activate(song="third")[1]["primary"], [[{"id": "drive"}]])

    def test_source_edit_is_seen_without_explicit_invalidation(self):
        path = self._preset("first", "chorus")
        self._prepare([path])
        self._preset("first", "different-delay")
        prepared = self._prepare([path], revision=2)

        self.assertEqual(prepared["sceneCache"], {"hits": 0, "misses": 1})
        self.assertEqual(self.load.call_count, 2)
        self.assertEqual(self._activate(revision=2)[0]["virtualStacks"]["primary"],
                         [{"id": "different-delay"}])

    def test_dependency_save_invalidates_cached_inactive_scene_only(self):
        dependency = self.root / "stack.json"
        dependency.write_text(json.dumps([{"id": "chorus"}]))
        first = self._preset("first", "ignored", dependency=str(dependency))
        second = self._preset("second", "delay")
        self._prepare([first], song="first")
        self._prepare([second], song="second")

        self.assertFalse(self.bank.invalidate_paths([dependency], reason="dependency saved"))
        self._prepare([second], song="second", revision=2)
        self._prepare([first], song="first", revision=2)

        self.assertEqual(self.load.call_count, 3)
        self.assertEqual(self.bank.status()["songId"], "first")

    def test_dependency_disk_edit_refreshes_cached_scene(self):
        dependency = self.root / "stack.json"
        dependency.write_text(json.dumps([{"id": "chorus"}]))
        path = self._preset("first", "ignored", dependency=str(dependency))
        self._prepare([path])
        dependency.write_text(json.dumps([{"id": "long-delay"}]))
        self._prepare([path], revision=2)

        self.assertEqual(self.load.call_count, 2)
        self.assertEqual(self._activate(revision=2)[0]["virtualStacks"]["primary"],
                         [{"id": "long-delay"}])

    def test_amp_content_hash_reuse_and_in_place_model_replacement(self):
        model = self.root / "model.nam"
        model.write_bytes(b"original model")
        amp = {"type": "amp", "metadata": {
            "amp_stage_config": {"nam": {"fileA": str(model)}}
        }}
        path = self._preset("first", "unused", virtual_stack=[amp])
        with mock.patch.object(prepared_scenes, "_file_content_identity",
                               wraps=prepared_scenes._file_content_identity) as digest:
            self._prepare([path])
            self._prepare([path], revision=2)
            self.assertEqual(digest.call_count, 1)
            self.assertEqual(self.prepare_pool.call_count, 1)

            model.write_bytes(b"replaced model content")
            self._prepare([path], revision=3)
            self.assertEqual(digest.call_count, 2)

        self.assertEqual(self.load.call_count, 2)
        self.assertEqual(self.prepare_pool.call_count, 2)

    def test_runtime_graph_edit_rewarms_pool_without_discarding_compilation(self):
        path = self._preset("first", "chorus")
        self._prepare([path])
        self.bank.mark_runtime_dirty(resident_pool_dirty=True)
        prepared = self._prepare([path], revision=2)

        self.assertEqual(self.load.call_count, 1)
        self.assertEqual(self.prepare_pool.call_count, 2)
        self.assertEqual(prepared["sceneCache"]["hits"], 1)

    def test_failed_pool_change_requires_reasserting_previous_pool(self):
        first = self._preset("first", "chorus")
        second = self._preset("second", "delay")
        self._prepare([first], song="first")
        self.prepare_pool.side_effect = RuntimeError("partial pool update failed")
        failed = self._prepare([second], song="second")
        self.assertFalse(failed["poolReady"])
        self.assertEqual(self.bank.status()["songId"], "first")

        self.prepare_pool.side_effect = None
        restored = self._prepare([first], song="first", revision=2)
        self.assertFalse(restored["poolPreparation"].get("skipped", False))
        self.assertEqual(self.prepare_pool.call_count, 3)
        self.assertEqual(self.load.call_count, 2)

    def test_cache_and_resident_template_are_isolated_from_activation_mutations(self):
        path = self._preset("first", "chorus")
        self.prepare_pool.return_value = {
            "poolReady": True, "virtualStacks": {"primary": [{"id": "canonical"}]},
        }
        self._prepare([path])
        scene, pool = self._activate()
        scene["virtualStacks"]["primary"][0]["id"] = "mutated"
        pool["primary"][0][0]["id"] = "mutated"
        self.bank.invalidate_paths([path], reason="preset saved")
        prepared = self._prepare([path], revision=2)
        restored_scene, restored_pool = self._activate(revision=2)

        self.assertTrue(prepared["poolPreparation"]["skipped"])
        self.assertEqual(restored_scene["virtualStacks"]["primary"][0]["id"], "chorus")
        self.assertEqual(restored_pool["primary"][0][0]["id"], "canonical")
        self.assertEqual(self.prepare_pool.call_count, 1)

    def test_resident_scenes_are_compiled_once_and_hot_snapshots_remain_isolated(self):
        first = self._preset("first", "chorus")
        second = self._preset("second", "delay")
        canonical = [{"id": "canonical", "metadata": {"enabled": False}}]
        self.prepare_pool.return_value = {
            "poolReady": True, "virtualStacks": {"primary": canonical},
        }

        def compile_scene(stacks, pool):
            self.assertEqual(pool["primary"][0], canonical)
            return {
                "virtualStacks": {"primary": [*stacks["primary"], *pool["primary"][0]],
                                  "secondary": stacks["secondary"]},
                "poolOrdering": {"primary": {"strategy": "prepared"}},
            }

        compiler = mock.Mock(side_effect=compile_scene)
        self._prepare([first, second], compile_scene_stacks=compiler)
        scene, pool = self._activate(slot=1)
        self.assertTrue(scene["residentStacksPrepared"])
        self.assertEqual(pool, {})
        self.assertEqual([entry["id"] for entry in scene["virtualStacks"]["primary"]],
                         ["chorus", "canonical"])
        scene["virtualStacks"]["primary"][1]["metadata"]["enabled"] = True
        scene["residentPoolOrdering"]["primary"]["strategy"] = "changed"
        next_scene, _ = self._activate(slot=2)
        restored, _ = self._activate(slot=1)
        self.assertEqual(next_scene["virtualStacks"]["primary"][0]["id"], "delay")
        self.assertFalse(restored["virtualStacks"]["primary"][1]["metadata"]["enabled"])
        self.assertEqual(restored["residentPoolOrdering"]["primary"]["strategy"], "prepared")
        self.assertEqual(compiler.call_count, 2)

    def test_resident_compile_failure_keeps_old_bank_and_requires_reassertion(self):
        first = self._preset("first", "chorus")
        second = self._preset("second", "delay")
        self._prepare([first])
        failed = self._prepare([second], song="next", compile_scene_stacks=mock.Mock(
            side_effect=RuntimeError("invalid resident projection"),
        ))
        self.assertFalse(failed["poolReady"])
        self.assertEqual(self.bank.status()["songId"], "song")
        self.assertIn("invalid resident projection", failed["errors"][-1]["error"])
        self.assertTrue(self._activate()[0]["reassertResidentState"])

    def test_failed_load_does_not_cache_error_or_hide_later_creation(self):
        missing = self.root / "missing.json"
        failed = self._prepare([missing])
        self.assertEqual(failed["state"], "degraded")
        self._preset("missing", "chorus")
        recovered = self._prepare([missing], revision=2)

        self.assertEqual(recovered["state"], "ready")
        self.assertEqual(self.load.call_count, 2)

    def test_unsaved_source_is_memoized_only_within_one_prepare(self):
        unsaved = self.root / "unsaved.json"
        self.load.side_effect = None
        self.load.return_value = {
            "route_state": {"routeIov": 0x5A, "routeSlots": 1, "routeMisc": 0xC0},
        }
        self._prepare([unsaved, unsaved])
        self.assertEqual(self.load.call_count, 1)
        scene, _pool = self._activate(slot=2)
        self.assertEqual(scene["name"], "Preset 2")
        self._prepare([unsaved, unsaved], revision=2)
        self.assertEqual(self.load.call_count, 2)

    def test_dependency_invalidation_during_initial_merge_supersedes_prepare(self):
        dependency = self.root / "stack.json"
        dependency.write_text(json.dumps([{"id": "chorus"}]))
        path = self._preset("first", "ignored", dependency=str(dependency))
        loaded = threading.Event()
        release = threading.Event()
        outcome = []

        def blocked_load(preset_path):
            merged = self._load(preset_path)
            loaded.set()
            if not release.wait(timeout=2):
                raise RuntimeError("test loader timed out")
            return merged

        self.load.side_effect = blocked_load
        worker = threading.Thread(target=lambda: outcome.append(self._prepare([path])))
        worker.start()
        try:
            self.assertTrue(loaded.wait(timeout=2))
            dependency.write_text(json.dumps([{"id": "delay"}]))
            self.bank.invalidate_paths([dependency], reason="dependency saved")
        finally:
            release.set()
            worker.join(timeout=2)

        self.assertFalse(worker.is_alive())
        self.assertTrue(outcome[0]["superseded"])
        self.prepare_pool.assert_not_called()
        self.load.side_effect = self._load
        self._prepare([path])
        self.assertEqual(self._activate()[0]["virtualStacks"]["primary"], [{"id": "delay"}])

    def test_explicit_clear_discards_cached_sources(self):
        path = self._preset("first", "chorus")
        self._prepare([path])
        self.bank.clear(reason="asset renamed")
        self._prepare([path], revision=2)

        self.assertEqual(self.load.call_count, 2)

    def test_standalone_nam_file_edit_invalidates_scene_and_resident_pool(self):
        asset = self.root / "pedal.nam"
        asset.write_text("old model")
        path = self._preset("pedal", "neural-nam")
        payload = json.loads(path.read_text())
        payload["virtual_stack"][0]["metadata"] = {"nam_path": str(asset)}
        path.write_text(json.dumps(payload))
        self._prepare([path])
        asset.write_text("a changed model")
        refreshed = self._prepare([path], revision=2)
        self.assertEqual(refreshed["sceneCache"], {"hits": 0, "misses": 1})
        self.assertEqual(self.prepare_pool.call_count, 2)

    def test_cache_is_bounded_and_evicts_least_recently_used_scene(self):
        paths = [self._preset(str(index), "chorus") for index in range(3)]
        with mock.patch.object(prepared_scenes, "MAX_CACHED_PREPARED_SCENES", 2):
            for index, path in enumerate(paths):
                self._prepare([path], song=str(index))
            self._prepare([paths[1]], song="1")
            self._prepare([paths[0]], song="0")

        self.assertEqual(self.load.call_count, 4)


if __name__ == "__main__":
    unittest.main()
