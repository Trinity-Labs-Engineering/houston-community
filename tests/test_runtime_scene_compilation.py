"""Prepared metadata is reusable without making live pedal state shared."""

from copy import deepcopy
from pathlib import Path
import tempfile
import unittest
from unittest import mock

from models.objects.base.lib.pytarix.models import _board_engine as engine
from models.objects.base.lib.pytarix.models.pedals.pedal import VirtualPedal


class RuntimeSceneCompilationTests(unittest.TestCase):
    @staticmethod
    def scene(value=0.25):
        return [{
            "id": "scene-test",
            "name": "Scene Test",
            "type": "drive",
            "instance_id": "scene-test-1",
            "parameters": {"drive": value},
            "parameter_defs": [{"key": "drive", "gtx_name": "test.drive", "min": 0, "max": 1}],
            "metadata": {"custom": {"list": [1, 2]}},
        }]

    def test_preparation_and_recall_do_not_mutate_source_or_share_runtime_state(self):
        board = engine.Pedalboard()
        source = self.scene()
        original = deepcopy(source)
        board.prepare_sync_source(source)
        self.assertEqual(board.pedals, [])
        self.assertEqual(source, original)
        with mock.patch.object(board, "_resolve_runtime_pedal", side_effect=AssertionError("recompiled")):
            board.sync(source)
            first = board.pedals[0]
            first.parameters["drive"] = 0.9
            first.metadata["custom"]["list"].append(3)
            first.parameter_defs[0]["max"] = 4
            first.metadata["parameter_defs"][0]["min"] = -4
            board.sync(source)
        restored = board.pedals[0]
        self.assertIsNot(restored, first)
        self.assertEqual(restored.parameters["drive"], 0.25)
        self.assertEqual(restored.metadata["custom"]["list"], [1, 2])
        self.assertEqual(restored.parameter_defs[0]["max"], 1)
        self.assertEqual(restored.metadata["parameter_defs"][0]["min"], 0)
        self.assertIs(restored._firmware.owner, restored)
        self.assertEqual(source, original)

    def test_changed_nested_payload_invalidates_preparation(self):
        board = engine.Pedalboard()
        source = self.scene()
        board.prepare_sync_source(source)
        source[0]["parameters"]["drive"] = 0.75
        source[0]["metadata"]["custom"]["list"].append(3)
        board.sync(source)
        self.assertEqual(board.pedals[0].parameters["drive"], 0.75)
        self.assertEqual(board.pedals[0].metadata["custom"]["list"], [1, 2, 3])

    def test_live_object_source_remains_isolated(self):
        pedal = VirtualPedal.from_dict(self.scene()[0])
        board = engine.Pedalboard()
        board.sync([pedal])
        board.pedals[0].parameters["drive"] = 0.9
        self.assertEqual(pedal.parameters["drive"], 0.25)

    def test_live_board_source_does_not_copy_its_transport(self):
        source = engine.Pedalboard.from_list(self.scene())
        source._sock = mock.Mock()
        source._sock.__deepcopy__ = mock.Mock(side_effect=AssertionError("copied transport"))
        board = engine.Pedalboard()
        board.sync(source)
        board.pedals[0].parameters["drive"] = 0.9
        self.assertEqual(source.pedals[0].parameters["drive"], 0.25)

    def test_invalid_unused_parameter_metadata_is_preserved(self):
        board = engine.Pedalboard()
        source = [{"id": "unknown", "metadata": {"parameter_defs": ["legacy"]}}]
        board.prepare_sync_source(source)
        board.sync(source)
        self.assertEqual(board.pedals[0].metadata["parameter_defs"], ["legacy"])

    def test_cache_is_bounded_and_evicted_scene_recompiles(self):
        board = engine.Pedalboard()
        with mock.patch.object(engine, "NORMALIZED_SCENE_CACHE_ENTRIES", 2):
            for value in (0.1, 0.2, 0.3):
                board.prepare_sync_source(self.scene(value))
            self.assertEqual(len(board._normalized_scene_cache), 2)
            with mock.patch.object(board, "_resolve_runtime_pedal", wraps=board._resolve_runtime_pedal) as resolve:
                board.sync(self.scene(0.1))
            self.assertEqual(resolve.call_count, 1)
            self.assertEqual(len(board._normalized_scene_cache), 2)

    def test_cached_metadata_does_not_cache_asset_existence(self):
        with tempfile.TemporaryDirectory() as directory:
            model = Path(directory) / "amp.nam"
            model.write_text("{}")
            source = [{"id": "amp-test", "name": "Test Amp", "type": "amp",
                       "metadata": {"amp_stage_config": {
                           "head": {"enabled": False, "tubeIndex": 18},
                           "nam": {"enabled": True, "fileA": str(model)},
                           "ir": {"enabled": False},
                       }}}]
            board = engine.Pedalboard()
            board.prepare_sync_source(source)
            model.unlink()
            board.sync(source)
            self.assertEqual(board._amp_stage_config(board.pedals[0])["nam"]["fileA"], "")

    def test_asset_checks_are_shared_only_within_one_sync(self):
        with tempfile.TemporaryDirectory() as directory:
            first = Path(directory) / "first.nam"
            second = Path(directory) / "second.nam"
            alias = Path(directory) / "alias.nam"
            first.write_text("{}")
            second.write_text("{}")
            alias.symlink_to(first)

            @engine._with_sync_asset_memo
            def resolve_twice():
                resolved = engine.Pedalboard._resolve_stage_file(str(alias), engine.NAM_MODEL_EXTENSIONS)
                self.assertEqual(engine.Pedalboard._resolve_stage_file(str(alias), engine.NAM_MODEL_EXTENSIONS), resolved)
                if resolved:
                    self.assertEqual(engine.Pedalboard._resolve_stage_file(resolved, engine.NAM_MODEL_EXTENSIONS), resolved)
                return resolved

            original_is_file = Path.is_file
            with mock.patch.object(Path, "is_file", autospec=True, side_effect=original_is_file) as check:
                self.assertEqual(resolve_twice(), str(first))
                self.assertEqual(check.call_count, 1)
            alias.unlink()
            alias.symlink_to(second)
            self.assertEqual(resolve_twice(), str(second))
            second.unlink()
            self.assertEqual(resolve_twice(), "")
            self.assertIsNone(engine._SYNC_ASSET_MEMO.get())

    def test_asset_memo_is_discarded_after_failure(self):
        @engine._with_sync_asset_memo
        def fail():
            raise RuntimeError("sync failed")

        with self.assertRaisesRegex(RuntimeError, "sync failed"):
            fail()
        self.assertIsNone(engine._SYNC_ASSET_MEMO.get())

    def test_curated_amp_ownership_does_not_resolve_audio_assets(self):
        board = engine.Pedalboard()
        amp = board.ensure_amp_target("amp-test")
        model = engine.amp_models.catalog()["models"][0]
        board.set_amp_stage(amp.instance_id, "head", {"modelId": model["id"]})
        with mock.patch.object(board, "_resolve_stage_file", side_effect=AssertionError("asset lookup")):
            self.assertIs(board._curated_amp_pedal(), amp)


if __name__ == "__main__":
    unittest.main()
