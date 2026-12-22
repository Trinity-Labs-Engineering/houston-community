"""Cabinet selection, runtime ownership and persistence contracts."""
from copy import deepcopy
from pathlib import Path
import json
import tempfile
import unittest
from unittest import mock

from backend.audio_session import bypass_song_amp_stacks
from models.objects.base.lib.pytarix.models import amp_models, cab_models
from models.objects.base.lib.pytarix.models._board_engine import Pedalboard
from tests.test_amp_models import ModelSocket


class CabinetTests(unittest.TestCase):
    def test_compact_ir_gain_is_independent_of_head_gain_on_pedal_insert(self):
        board = Pedalboard()
        gate = next(p for p in board.get_virtual_pedal_library() if p["name"] == "Noise Gate")
        with tempfile.TemporaryDirectory() as directory:
            ir = Path(directory) / "cab.wav"
            ir.touch()
            for saved, expected in (({"ir_gain": -18}, -18), ({}, 0),
                                    ({"ir_gain": 0, "jconv_mono.gain": -17}, -17)):
                with self.subTest(saved=saved):
                    amp = {
                        "id": "virtual-amp-stack", "name": "Virtual Amp", "type": "amp",
                        "instance_id": "amp-1", "parameters": {"gain": 8, "ir_mix": 83, **saved},
                        "metadata": {"amp_stage_config": {"ir": {"cabFile": str(ir), "enabled": True}}},
                    }
                    result = board.sync([amp])
                    result = board.sync([gate, *result])
                    self.assertEqual(result[-1]["parameters"]["ir_gain"], expected)
                    self.assertEqual(result[-1]["parameters"]["gain"], 8)
                    self.assertEqual(result[-1]["parameters"]["ir_mix"], 83)

    def test_legacy_builtin_cab_transport_value_survives_compact_sync(self):
        board = Pedalboard()
        amp = {
            "id": "virtual-amp-stack", "name": "Virtual Amp", "type": "amp",
            "parameters": {"cab_level_db": 0, "cab.output": -18},
            "metadata": {"amp_stage_config": {"ir": {"enabled": True, "modelId": "4x12"}}},
        }
        result = board.sync([amp])
        self.assertEqual(result[0]["parameters"]["cab_level_db"], -18)
        self.assertEqual(board.get_amp_stage_state()["ir"]["controls"]["cab_level_db"], -18)

    def test_imported_ir_mix_and_gain_reach_engine_on_selection_and_restore(self):
        board, amp, sock = self.board()
        with tempfile.TemporaryDirectory() as directory:
            ir = Path(directory) / "user.wav"
            ir.touch()
            board.set_amp_stage(amp.instance_id, "head", {"modelId": "marshall-jcm800"})
            board.set_amp_stage(amp.instance_id, "ir", {"cabFile": str(ir), "enabled": True})
            keys = [data[0] for _, data in sock.notifications]
            self.assertLess(keys.index("jconv_mono.wet_dry"), keys.index("jconv_mono.convolver"))
            self.assertEqual(sock.values()["jconv_mono.convolver"]["jconv.Normalize"], 1)
            self.assertEqual(sock.values()["jconv_mono.wet_dry"], 50)
            self.assertEqual(sock.values()["jconv_mono.gain"], 0)
            for mix in (0, 23, 100):
                with self.subTest(mix=mix):
                    board.set_parameter(amp.instance_id, "ir_mix", mix)
                    board.set_parameter(amp.instance_id, "ir_gain", -6)
                    saved = board.to_list()
                    restored = Pedalboard.from_source(saved)
                    restored._sock, restored._runtime_enabled = sock, True
                    restored.set_amp_stage(amp.instance_id, "ir", {"enabled": False})
                    sock.notifications.clear()
                    restored.set_amp_stage(amp.instance_id, "ir", {"enabled": True})
                    self.assertEqual(sock.values()["jconv_mono.wet_dry"], mix)
                    self.assertEqual(sock.values()["jconv_mono.gain"], -6)
            saved[0]["parameters"].update({"jconv_mono.wet_dry": 94, "jconv_mono.gain": -9})
            restored = Pedalboard.from_source(saved)
            restored.sync(saved)
            self.assertEqual(restored.pedals[0].parameters["ir_mix"], 94)
            self.assertEqual(restored.pedals[0].parameters["ir_gain"], -9)

    def test_calibration_matches_measured_unity_and_fits_native_range(self):
        baseline = json.loads((Path(__file__).parent / "fixtures/cab_gain_v2_baseline.json").read_text())
        self.assertEqual({m["id"] for m in baseline["models"]}, {m["id"] for m in cab_models.catalog()["models"]})
        for row in baseline["models"]:
            with self.subTest(model=row["id"]):
                self.assertAlmostEqual(row["relativeDb"] + cab_models.output_db(row["id"], 0), 0, delta=.0051)
                self.assertGreaterEqual(cab_models.output_db(row["id"], -24), -60)
                self.assertLessEqual(cab_models.output_db(row["id"], 24), 40)

    def test_level_preview_cancel_commit_and_replay_use_post_cab_trim_only(self):
        board, amp, sock = self.board()
        board.set_amp_stage(amp.instance_id, "head", {"modelId": "marshall-jcm800"})
        board.set_amp_stage(amp.instance_id, "ir", {"modelId": "princeton", "enabled": True})
        baseline = board.to_list()
        self.assertEqual(sock.values()["cab.Level"], 1)
        self.assertEqual(sock.values()["cab.output"], 13.15)
        sock.notifications.clear()
        board.preview_parameter(amp.instance_id, "cab_level_db", -12)
        self.assertEqual(board.to_list(), baseline)
        self.assertAlmostEqual(sock.values()["cab.output"], 1.15)
        board.set_parameter(amp.instance_id, "cab_level_db", 0)
        self.assertEqual(sock.values()["cab.output"], 13.15)
        board.set_parameter(amp.instance_id, "cab_level_db", -6)
        self.assertAlmostEqual(sock.values()["cab.output"], 7.15)
        self.assertEqual(set(sock.values()), {"cab.output"})
        restored = Pedalboard.from_source(board.to_list())
        restored._sock, restored._runtime_enabled = sock, True
        restored._apply_amp_stage_config(restored.pedals[0], 0)
        restored._apply_pedal_parameters(restored.pedals[0])
        self.assertAlmostEqual(sock.values()["cab.output"], 7.15)
        self.assertEqual(restored.get_amp_stage_state()["ir"]["controls"]["cab_level_db"], -6)

    def test_legacy_level_migrates_once_from_metadata_or_parameter_map(self):
        for source in ("metadata", "parameters", "both"):
            for old_level, expected_db in ((.5, -5), (1, 0), (2, 4), (5, 6)):
                with self.subTest(source=source, level=old_level):
                    board = Pedalboard()
                    amp = board.ensure_amp_target("migration")
                    board.set_amp_stage(amp.instance_id, "ir", {"modelId": "princeton", "enabled": False})
                    payload = board.to_list()
                    params = payload[0]["parameters"]
                    controls = payload[0]["metadata"]["amp_stage_config"]["ir"]["controls"]
                    params.pop("cab_level_db", None)
                    controls.pop("cab_level_db", None)
                    if source != "metadata":
                        params["cab_level"] = old_level
                    if source != "parameters":
                        controls["cab_level"] = old_level
                    restored = Pedalboard.from_source(payload)
                    restored.sync(payload)
                    self.assertEqual(restored.pedals[0].parameters["cab_level_db"], expected_db)
                    self.assertNotIn("cab_level", restored.pedals[0].parameters)
                    again = Pedalboard.from_source(restored.to_list())
                    again.sync(restored.to_list())
                    self.assertEqual(again.get_amp_stage_state()["ir"]["controls"]["cab_level_db"], expected_db)
                    self.assertFalse(again.get_amp_stage_state()["ir"]["enabled"])

    def test_model_change_and_bypass_do_not_leak_trim_to_other_stages(self):
        board, amp, sock = self.board()
        for model in cab_models.catalog()["models"]:
            board.set_amp_stage(amp.instance_id, "ir", {"modelId": model["id"], "enabled": True})
            self.assertEqual(sock.values()["cab.output"], model["outputTrimDb"])
        before = {k: v for k, v in sock.values().items() if k in ("gain.gain", "amp.out_master", "mnam.input", "poweramp.Gain")}
        board.set_parameter(amp.instance_id, "cab_level_db", -24)
        board.set_amp_stage(amp.instance_id, "ir", {"modelId": "4x12"})
        self.assertEqual(board.get_amp_stage_state()["ir"]["controls"]["cab_level_db"], 0)
        self.assertEqual(sock.values()["cab.output"], -2.15)
        board.set_amp_stage(amp.instance_id, "ir", {"controls": {"cab_level_db": -12}})
        self.assertEqual(sock.values()["cab.output"], -14.15)
        board.set_amp_stage(amp.instance_id, "ir", {"enabled": False})
        self.assertEqual(sock.values()["cab.on_off"], 0)
        self.assertEqual({k: sock.values()[k] for k in before}, before)

    def test_file_changes_do_not_inherit_tone3000_artwork(self):
        board = Pedalboard()
        amp = board.ensure_amp_target("artwork-test")
        with tempfile.TemporaryDirectory() as directory:
            first, second = (Path(directory) / name for name in ("first.wav", "second.wav"))
            first.write_bytes(b"RIFF")
            second.write_bytes(b"RIFF")
            board.set_amp_stage(amp.instance_id, "ir", {
                "cabFile": str(first), "artworkId": "tone3000", "enabled": True,
            })
            restored = Pedalboard.from_source(board.to_list())
            self.assertEqual(restored.get_amp_stage_state()["ir"]["artworkId"], "tone3000")
            restored.set_amp_stage(amp.instance_id, "ir", {"enabled": False})
            self.assertEqual(restored.get_amp_stage_state()["ir"]["artworkId"], "tone3000")
            restored.set_amp_stage(amp.instance_id, "ir", {"cabFile": str(second)})
            self.assertEqual(restored.get_amp_stage_state()["ir"]["artworkId"], "ir")

    def test_imported_collection_and_variant_survive_preset_round_trip(self):
        board = Pedalboard()
        amp = board.ensure_amp_target("cab-collection-test")
        with tempfile.TemporaryDirectory() as directory:
            paths = [Path(directory) / name for name in ("Mic 2.wav", "Mic 10.wav")]
            for path in paths:
                path.write_bytes(b"RIFF")
            board.set_amp_stage(amp.instance_id, "head", {"modelId": "marshall-jcm800"})
            head = deepcopy(board.get_amp_stage_state()["head"])
            for path in paths:
                collection = {"id": "mesa", "name": "Mesa 4x12", "path": str(path), "artworkId": "tone3000"}
                board.set_amp_stage(amp.instance_id, "ir", {
                    "cabFile": str(path), "modelId": "", "artworkId": "tone3000",
                    "collection": collection, "enabled": False,
                })
                restored = Pedalboard.from_source(board.to_list())
                state = restored.get_amp_stage_state()
                self.assertEqual(state["ir"]["collection"], collection)
                self.assertEqual(state["ir"]["cabFile"], str(path))
                self.assertFalse(state["ir"]["enabled"])
                self.assertEqual(state["head"], head)

    def board(self):
        board = Pedalboard()
        amp = board.ensure_amp_target("cab-test")
        sock = ModelSocket()
        sock.parameter_ids.update({"ui.cab", "cab.select", "cab.on_off", "cab.pp",
                                   "cab.position", "cab.Level", "cab.scene_resident", "jconv_mono.convolver"})
        sock.parameter_ids.update(d["gtx_name"] for d in cab_models.definitions())
        # Different order from the catalog catches accidental use of fixed indices.
        sock.parameter_enums["cab.select"] = [
            [m["selectorId"], m["name"]] for m in reversed(cab_models.catalog()["models"])
        ]
        board._sock = sock
        board._runtime_enabled = True
        return board, amp, sock

    def test_song_bypass_with_curated_head_and_builtin_cab(self):
        board, amp, sock = self.board()
        board.set_amp_stage(amp.instance_id, "head", {"modelId": "marshall-jcm800", "enabled": True})
        board.set_amp_stage(amp.instance_id, "ir", {"modelId": "princeton", "enabled": True})
        sock.parameter_ids.update({"jconv_mono.gain", "jconv_mono.wet_dry", "mnam.cdelay",
                                   "mnam.input", "mnam.inputb", "mnam.output"})
        preset = board.to_logical_list()
        for mode, head_on, cab_on in [("amp", 0, 1), ("cab", 1, 0), (False, 1, 1)]:
            with self.subTest(mode=mode):
                board.sync(bypass_song_amp_stacks(preset, mode))
                self.assertEqual(sock.values()["JCM800Pre.on_off"], head_on)
                self.assertEqual(sock.values()["cab.on_off"], cab_on)
                stages = board.get_amp_stage_state()
                self.assertTrue(stages["head"]["enabled"])
                self.assertTrue(stages["ir"]["enabled"])

    def test_every_cabinet_selects_its_named_dsp_model_without_an_ir_file(self):
        board, amp, sock = self.board()
        self.assertEqual(len(cab_models.catalog()["models"]), 17)
        for model in cab_models.catalog()["models"]:
            with self.subTest(model=model["id"]):
                board.set_amp_stage(amp.instance_id, "ir", {"modelId": model["id"], "enabled": True})
                state = board.get_amp_stage_state()["ir"]
                self.assertEqual(state["cabFile"], "")
                self.assertTrue(state["enabled"])
                values = sock.values()
                self.assertEqual(values["cab.select"], amp_models.selector_index(sock, "cab.select", model["selectorId"]))
                self.assertEqual(values["cab.on_off"], 1)
                self.assertEqual(values["jconv_mono.on_off"], 0)
                self.assertTrue(board._amp_has_audible_stage(amp))
                self.assertTrue(any(method == "set_scene" for method, _ in sock.requests))

    def test_switching_between_file_and_builtin_is_exclusive(self):
        board, amp, sock = self.board()
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "cab.wav"
            path.write_bytes(b"RIFF")
            board.set_amp_stage(amp.instance_id, "ir", {"cabFile": str(path), "enabled": True})
            self.assertEqual(sock.values()["jconv_mono.on_off"], 1)
            board.set_amp_stage(amp.instance_id, "ir", {"modelId": "bassman", "enabled": True})
            self.assertEqual(sock.values()["jconv_mono.on_off"], 0)
            board.set_amp_stage(amp.instance_id, "ir", {"cabFile": str(path), "enabled": True})
            self.assertEqual(sock.values()["cab.on_off"], 0)
            self.assertEqual(sock.values()["jconv_mono.on_off"], 1)
            self.assertFalse(board.get_amp_stage_state()["ir"].get("modelId"))
            self.assertEqual(board.get_amp_stage_state()["ir"]["cabFile"], str(path))
            self.assertFalse(any(d["gtx_name"].startswith("cab.") for d in amp.parameter_defs))

    def test_controls_and_bypassed_selection_round_trip_and_replay(self):
        board, amp, sock = self.board()
        board.set_amp_stage(amp.instance_id, "head", {"modelId": "marshall-jcm800"})
        head = deepcopy(board.get_amp_stage_state()["head"])
        board.set_amp_stage(amp.instance_id, "ir", {"modelId": "marshall", "enabled": True})
        board.set_parameter(amp.instance_id, "cab.bass", 3)
        board.set_parameter(amp.instance_id, "cab.output", 2)
        self.assertEqual(board.get_amp_stage_state()["ir"]["controls"]["cab_bass"], 3)
        self.assertEqual(board.get_amp_stage_state()["ir"]["controls"]["cab_level_db"], 2)
        board.set_amp_stage(amp.instance_id, "ir", {"enabled": False})
        self.assertEqual(sock.values()["cab.on_off"], 0)
        restored = Pedalboard.from_source(board.to_list())
        self.assertEqual(restored.get_amp_stage_state()["ir"]["modelId"], "marshall")
        self.assertFalse(restored.get_amp_stage_state()["ir"]["enabled"])
        self.assertEqual(restored.pedals[0].parameters["cab_bass"], 3)
        self.assertEqual(restored.pedals[0].parameters["cab_level_db"], 2)
        restored._sock = sock
        restored._runtime_enabled = True
        restored._apply_amp_stage_config(restored.pedals[0], 0)
        self.assertEqual(sock.values()["cab.on_off"], 0)
        restored.set_amp_stage(restored.pedals[0].instance_id, "ir", {"enabled": True})
        self.assertEqual(sock.values()["cab.on_off"], 1)
        self.assertEqual(sock.values()["cab.bass"], 3)
        self.assertGreater(sock.values()["cab.position"], sock.values()["mnam.position"])
        self.assertEqual(restored.get_amp_stage_state()["head"], head)

    def test_stage_metadata_restores_controls_when_legacy_parameter_map_is_missing(self):
        board, amp, _ = self.board()
        board.set_amp_stage(amp.instance_id, "ir", {"modelId": "4x12", "enabled": True})
        board.set_parameter(amp.instance_id, "cab.bass", 10)
        board.set_parameter(amp.instance_id, "cab.treble", -10)
        board.set_parameter(amp.instance_id, "cab.output", 5)
        payload = board.to_list()
        payload[0]["parameters"] = {}
        restored = Pedalboard.from_source(payload)
        restored.sync(payload)
        self.assertEqual(
            {key: restored.pedals[0].parameters[key] for key in ("cab_bass", "cab_treble", "cab_level_db")},
            {"cab_bass": 10, "cab_treble": -10, "cab_level_db": 5},
        )

    def test_clear_and_wrapper_bypass_silence_cabinet(self):
        board, amp, sock = self.board()
        board.set_amp_stage(amp.instance_id, "ir", {"modelId": "twin", "enabled": True})
        board._bypass_pedal(amp)
        self.assertEqual(sock.values()["cab.on_off"], 0)
        board.set_amp_stage(amp.instance_id, "ir", {"modelId": "", "cabFile": "", "enabled": False})
        self.assertFalse(board._amp_has_audible_stage(amp))
        self.assertEqual(sock.values()["cab.on_off"], 0)

    def test_refresh_reads_builtin_bypass(self):
        board, amp, _ = self.board()
        board.set_amp_stage(amp.instance_id, "ir", {"modelId": "a2", "enabled": True})
        with mock.patch.object(board, "_runtime_query_parameter", return_value=0) as query:
            self.assertFalse(board.refresh_amp_stage_state()["ir"]["enabled"])
        self.assertIn(mock.call("cab.on_off", 1.0), query.call_args_list)

    def test_rpc_applies_cabinet_to_the_requested_loop_and_returns_controls(self):
        from backend import rpc
        for stack in ("primary", "secondary"):
            with self.subTest(stack=stack):
                board, amp, sock = self.board()
                session = mock.Mock()
                with mock.patch.object(rpc, "_runtime_config_for_stack", return_value=(stack, board)), \
                     mock.patch.object(rpc, "resident_audio_session", return_value=session):
                    response = rpc._method_runtime_virtual_amp_stage_set(mock.Mock(), {
                        "instanceId": amp.instance_id, "stackId": stack, "stage": "ir",
                        "values": {"modelId": "mesa-boogie", "enabled": True},
                    })
                self.assertEqual(response["ampStageConfig"]["ir"]["modelId"], "mesa-boogie")
                self.assertIn("cab_bass", response["virtualStack"][0]["parameters"])
                session.stage_stack.assert_called_once_with(stack, board.to_list())
                self.assertEqual(sock.values()["cab.on_off"], 1)

    def test_unknown_model_or_missing_runtime_support_rolls_back(self):
        for failure in ("unknown", "selector", "module", "output"):
            with self.subTest(failure=failure):
                board, amp, sock = self.board()
                before = board.to_list()
                if failure == "selector":
                    sock.parameter_enums["cab.select"] = []
                if failure == "module":
                    sock.parameter_ids.remove("cab.on_off")
                if failure == "output":
                    sock.parameter_ids.remove("cab.output")
                with self.assertRaises(ValueError):
                    board.set_amp_stage(amp.instance_id, "ir", {
                        "modelId": "missing" if failure == "unknown" else "4x12", "enabled": True,
                    })
                self.assertEqual(board.to_list(), before)
                self.assertFalse(sock.notifications)


if __name__ == "__main__":
    unittest.main()
