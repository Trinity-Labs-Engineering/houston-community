from pathlib import Path
import tempfile
from types import SimpleNamespace
from unittest import mock
import unittest

from models.objects.base.lib.pytarix.models import nam_profile
from backend.audio_session import build_resident_virtual_stack, bypass_song_amp_stacks
from models.objects.base.lib.virtual_config import VirtualConfig
from models.objects.base.lib.pytarix.models._board_engine import (
    NAM_FILE_SELECTOR_PARAMETERS,
    Pedalboard,
)


class LimitedSelectorSocket:
    """Model Guitarix's directory callbacks, 127-file limit and slot isolation."""

    connection_generation = 1

    def __init__(self):
        self.requests = []
        self.values = {}
        self.lists = {}
        for parameters in NAM_FILE_SELECTOR_PARAMETERS.values():
            self.values.update({parameters["loadPath"]: "", parameters["fileList"]: 0,
                                parameters["loadedFile"]: "None"})
            self.lists[parameters["fileList"]] = ["None"] * 128

    def notify(self, method, params):
        name, value = params
        self.values[name] = value
        for parameters in NAM_FILE_SELECTOR_PARAMETERS.values():
            if name == parameters["loadPath"]:
                entries = sorted(p.name for p in Path(value).iterdir()
                                 if p.name.endswith(".nam")) if value else []
                self.lists[parameters["fileList"]] = (
                    ["None"] + entries[:127] + ["None"] * max(0, 127 - len(entries))
                )
            if name in (parameters["loadPath"], parameters["fileList"]):
                index = int(self.values[parameters["fileList"]])
                entry = self.lists[parameters["fileList"]][index]
                self.values[parameters["loadedFile"]] = (
                    str(Path(self.values[parameters["loadPath"]]) / entry)
                    if entry != "None" else "None"
                )

    def request(self, method, params, **kwargs):
        self.requests.append((method, list(params)))
        if method == "get":
            result = {name: self.values.get(name) for name in params}
        elif method == "get_file_list":
            result = self.lists[params[0]]
        elif method in ("prepare_mnam_models", "prepare_nam_models"):
            count = (len(params) - 1) // 3
            result = dict(requested=count, loaded=count, activeHits=0, cacheHits=0,
                          capacity=8, hostSampleRate=48000, rapidSwitchReady=True)
        elif method in ("set_scene", "set_scene_muted"):
            for name, value in zip(params[::2], params[1::2]):
                self.notify("set", [name, value])
            result = dict(applied=len(params) // 2, topologyChanged=False,
                          chainCommitted=False, chainSettled=True, rampSuppressed=True)
        else:
            raise AssertionError(method)
        return SimpleNamespace(result=result)


class LiteProbeTests(unittest.TestCase):
    def test_lite_probe_retries_disconnects_and_caches_invalid_files_until_replaced(self):
        directory = self.enterContext(tempfile.TemporaryDirectory())
        model = Path(directory) / 'model.nam'
        model.touch()
        native = mock.Mock()
        native.request.side_effect = [
            ConnectionError("disconnected"),
            nam_profile.RpcRemoteError({"code": -32602, "message": "invalid NAM"}),
            SimpleNamespace(result=True),
        ]
        with mock.patch.object(nam_profile, "shared_socket_for_port", return_value=native):
            self.assertFalse(nam_profile.has_lite(model))
            self.assertFalse(nam_profile.has_lite(model))
            self.assertFalse(nam_profile.has_lite(model))
            model.write_text("replacement model", encoding="utf-8")
            self.assertTrue(nam_profile.has_lite(model))
            self.assertEqual(native.request.call_count, 3)


class NamSelectorTests(unittest.TestCase):
    def setUp(self):
        self.enterContext(mock.patch.object(nam_profile, "has_lite", return_value=True))
        self.enterContext(mock.patch.object(nam_profile, "MODE", "lite"))
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.directory = Path(self.temp.name) / "NAM" / "Amps"
        self.directory.mkdir(parents=True)
        self.sock = LimitedSelectorSocket()
        self.board = Pedalboard(enable_runtime=True, sock=self.sock)

    def library(self, count):
        paths = [self.directory / f"model-{index:03}.nam" for index in range(count)]
        for path in paths:
            path.write_text("model", encoding="utf-8")
        return paths

    def test_temporary_audition_preserves_preset_and_restores_native_selectors(self):
        a, b, c = self.library(3)
        config = VirtualConfig.from_list([], enable_runtime=True, sock=self.sock)

        def stack(model):
            return [{"id": "neural-nam", "instance_id": "drive", "type": "neural",
                     "metadata": {"nam_path": str(model), "runtime_gtx_prefix": "nam"}}]

        config.sync(stack(a))
        original = config.to_logical_list()
        for path in (b, c):
            self.assertTrue(config.audition_stack("browser", "start", stack(path)))
            self.assertEqual(self.sock.values["nam.loadfile"], str(path))
            self.assertEqual(config.to_logical_list(), original)
        self.assertFalse(config.audition_stack("another-browser", "stop"))
        self.assertEqual(self.sock.values["nam.loadfile"], str(c))
        self.assertFalse(config.audition_stack("browser", "stop"))
        self.assertEqual(self.sock.values["nam.loadfile"], str(a))

        config.audition_stack("browser", "start", stack(c))
        config.sync(stack(b))
        self.assertFalse(config.audition_stack("browser", "keepalive"))
        config.audition_stack("browser", "stop")
        self.assertEqual(self.sock.values["nam.loadfile"], str(b))
        self.assertEqual(config.to_logical_list()[0]["metadata"]["nam_path"], str(b))

    def test_failed_native_audition_restores_existing_model_and_releases_lease(self):
        a, b = self.library(2)
        config = VirtualConfig.from_list([], enable_runtime=True, sock=self.sock)
        stack = [{"id": "neural-nam", "type": "neural", "instance_id": "drive",
                  "metadata": {"nam_path": str(a), "runtime_gtx_prefix": "nam"}}]
        config.sync(stack)
        rejected = [{**stack[0], "metadata": {**stack[0]["metadata"], "nam_path": str(b)}}]
        original = self.sock.request

        def reject_model(method, params, **kwargs):
            response = original(method, params, **kwargs)
            if method == "get" and params == ["nam.loadfile"] and self.sock.values["nam.loadfile"] == str(b):
                return SimpleNamespace(result={"nam.loadfile": "None"})
            return response

        with mock.patch.object(self.sock, "request", side_effect=reject_model):
            with self.assertRaisesRegex(RuntimeError, "failed to load NAM"):
                config.audition_stack("browser", "start", rejected)
        self.assertFalse(config.audition_stack("browser", "keepalive"))
        self.assertEqual(self.sock.values["nam.loadfile"], str(a))
        self.assertEqual(config.to_list()[0]["metadata"]["nam_path"], str(a))

    def test_mode_bypasses_only_runtime_selections(self):
        a, b, pedal_path = map(str, self.library(3))
        stack = [{"id": "neural-" + prefix, "type": "neural", "instance_id": prefix,
                  "metadata": {"runtime_gtx_prefix": prefix, "nam_path": pedal_path}}
                 for prefix in ("nam", "snam")]
        stack.append({"id": "virtual-amp-stack", "type": "amp", "instance_id": "amp",
                      "metadata": {"amp_stage_config": {"nam": {
                          "fileA": a, "fileB": b, "enabled": True, "dualMode": True}}}})
        for mode, active_pedals in (("legacy", (1, 0)), ("single", (1, 1)), ("lite", (1, 1))):
            with self.subTest(mode=mode), mock.patch.object(nam_profile, "MODE", mode):
                board = Pedalboard(enable_runtime=True, sock=self.sock)
                board.sync(stack)
                self.assertEqual(tuple(self.sock.values.get(prefix + ".on_off", 0)
                                     for prefix in ("nam", "snam")), active_pedals)
                saved = board.to_logical_list()
                self.assertTrue(all(p["enabled"] for p in saved))
                self.assertEqual(saved[-1]["metadata"]["amp_stage_config"]["nam"]["fileB"], b)
        with mock.patch.object(nam_profile, "has_lite", side_effect=lambda path: path == a):
            board = Pedalboard(enable_runtime=True, sock=self.sock)
            board.sync(stack)
            self.assertEqual(self.sock.values["mnam.loadbfile"], "None")
            self.assertEqual(self.sock.values["nam.on_off"], 0)
            self.assertEqual(self.sock.values["snam.on_off"], 0)
            self.assertEqual(board.to_logical_list()[-1]["metadata"]["amp_stage_config"]["nam"]["fileB"], b)

    def test_single_preserves_dual_preset_and_maps_b_only_gain(self):
        self.enterContext(mock.patch.object(nam_profile, "MODE", "single"))
        a, b = map(str, self.library(2))
        amp = {"id": "virtual-amp-stack", "instance_id": "amp", "type": "amp",
               "metadata": {"amp_stage_config": {"nam": {"enabled": True, "dualMode": True,
                             "fileA": a, "fileB": b}}},
               "parameters": {"mnam_gain_a": -3, "mnam_gain_b": 4, "mnam_a_b_mix": 0.65}}
        self.board.sync([amp])
        self.assertEqual(self.sock.values["mnam.loadafile"], a)
        self.assertEqual(self.sock.values["mnam.loadbfile"], "None")
        self.assertEqual(self.sock.values["mnam.mix"], 0)
        saved = self.board.to_logical_list()[0]
        self.assertEqual(saved["parameters"]["mnam_a_b_mix"], 0.65)
        self.assertEqual(saved["metadata"]["amp_stage_config"]["nam"]["fileB"], b)
        self.assertTrue(saved["metadata"]["amp_stage_config"]["nam"]["dualMode"])
        self.board.set_amp_stage("amp", "nam", {"fileA": ""})
        self.assertEqual(self.sock.values["mnam.loadafile"], b)
        self.assertEqual(self.sock.values["mnam.input"], 4)
        self.board.preview_parameter("amp", "mnam_gain_b", 2)
        self.assertEqual(self.sock.values["mnam.input"], 2)
        self.board.set_parameter("amp", "mnam_gain_b", 5)
        self.assertEqual(self.sock.values["mnam.input"], 5)
        saved = self.board.to_logical_list()[0]
        self.assertEqual(saved["parameters"]["mnam_gain_a"], -3)
        self.assertEqual(saved["parameters"]["mnam_gain_b"], 5)
        with mock.patch.object(nam_profile, "MODE", "legacy"):
            board = Pedalboard(enable_runtime=True, sock=self.sock)
            board.sync([amp])
            self.assertEqual(self.sock.values["mnam.loadbfile"], b)
            self.assertEqual(self.sock.values["mnam.mix"], 0.65)

    def test_separate_amp_tone_settings_survive_single_b_only_edit_and_dual_recall(self):
        a, b = map(str, self.library(2))
        amp = {"id": "virtual-amp-stack", "instance_id": "amp", "type": "amp",
               "metadata": {"amp_stage_config": {"nam": {"enabled": True, "dualMode": True,
                                                          "fileA": a, "fileB": b}}},
               "parameters": {"mnam_tone_a_middle": -2.5, "mnam_tone_b_middle": 3.5,
                              "ir_tone_middle": -1.5}}
        with mock.patch.object(nam_profile, "MODE", "single"):
            self.board.sync([amp])
            self.assertEqual(self.sock.values["mnam.tone_a_middle"], -2.5)
            amp["metadata"]["amp_stage_config"]["nam"]["fileA"] = ""
            self.board.sync([amp])
            self.assertEqual(self.sock.values["mnam.tone_a_middle"], 3.5)
            self.board.set_parameter("amp", "mnam_tone_b_middle", 4.5)
            self.assertEqual(self.sock.values["mnam.tone_a_middle"], 4.5)
            saved = self.board.to_logical_list()[0]
            self.assertEqual(saved["parameters"]["mnam_tone_a_middle"], -2.5)
            self.assertEqual(saved["parameters"]["mnam_tone_b_middle"], 4.5)
        saved["metadata"]["amp_stage_config"]["nam"]["fileA"] = a
        with mock.patch.object(nam_profile, "MODE", "lite"):
            board = Pedalboard(enable_runtime=True, sock=self.sock)
            board.sync([saved])
            self.assertEqual(self.sock.values["mnam.tone_a_middle"], -2.5)
            self.assertEqual(self.sock.values["mnam.tone_b_middle"], 4.5)
            self.assertEqual(self.sock.values["jconv_mono.tone_middle"], -1.5)
            self.assertEqual(self.sock.values["cab.tone_middle"], -1.5)

    def test_127_models_keep_existing_direct_selector(self):
        model = self.library(127)[-1]
        self.assertEqual(self.board._notify_nam_stage_file("fileA", model), str(model))
        self.assertEqual(self.sock.values["mnam.loadapath"], str(self.directory))
        self.assertEqual(self.sock.values["mnam.falist"], 127)
        self.assertFalse((self.directory / ".houston-guitarix").exists())

    def test_overflow_model_loads_in_all_four_independent_slots(self):
        models = self.library(141)
        self.sock.notify("set", ["mnam.loadapath", str(self.directory)])
        self.assertNotIn(models[-1].name, self.sock.lists["mnam.falist"])
        for index, (key, parameters) in enumerate(NAM_FILE_SELECTOR_PARAMETERS.items()):
            model = models[-index - 1]
            self.assertEqual(self.board._notify_nam_stage_file(key, model), str(model))
            self.assertEqual(self.sock.values[parameters["fileList"]], 1)
        for index, parameters in enumerate(NAM_FILE_SELECTOR_PARAMETERS.values()):
            loaded = Path(self.sock.values[parameters["loadedFile"]])
            self.assertTrue(loaded.is_symlink())
            self.assertEqual(loaded.resolve(), models[-index - 1])
            self.assertEqual(len(list(loaded.parent.iterdir())), 1)

    def test_import_crossing_limit_refreshes_directory_capacity(self):
        models = self.library(127)
        self.board._notify_nam_stage_file("fileA", models[0])
        model = self.directory / "new-model.nam"
        model.write_text("new model", encoding="utf-8")
        self.board._notify_nam_stage_file("fileA", model)
        loaded = Path(self.sock.values["mnam.loadafile"])
        self.assertTrue(loaded.is_symlink())
        self.assertEqual(loaded.resolve(), model)

    def test_song_amp_bypass_uses_native_switch_and_preserves_saved_amp(self):
        model = self.library(1)[0]
        stack = [{"id": "amp-virtual-amp", "instance_id": "amp-1", "type": "amp",
                  "metadata": {"amp_stage_config": {"nam": {"enabled": True, "fileA": str(model)}}}}]
        self.board.sync(stack)
        original = self.board.pedals[0].to_storage_dict()
        self.assertEqual(self.sock.values["mnam.on_off"], 1)
        self.board.sync(bypass_song_amp_stacks(stack))
        self.assertEqual(self.sock.values["mnam.on_off"], 0)
        self.assertTrue(self.board.set_enabled("amp-1", True))
        self.assertFalse(self.board.pedals[0].enabled)
        self.assertTrue(self.board.to_logical_list()[0]["enabled"])
        self.assertEqual(self.board.pedals[0].to_storage_dict(), original)
        self.board.sync(stack)
        self.assertEqual(self.sock.values["mnam.on_off"], 1)

    def test_song_stage_bypass_switches_nam_and_cab_independently(self):
        model = self.library(1)[0]
        cab = self.directory / "cab.wav"
        cab.touch()
        stack = [{"id": "amp-virtual-amp", "type": "amp", "metadata": {"amp_stage_config": {
            "nam": {"fileA": str(model)}, "ir": {"cabFile": str(cab)},
        }}}]
        self.board.sync(stack)
        original = self.board.pedals[0].to_storage_dict()
        logical = self.board.to_logical_list()
        for mode, nam_on, cab_on in [("amp", 0, 1), ("cab", 1, 0), (True, 0, 0), (False, 1, 1)]:
            with self.subTest(mode=mode):
                self.board.sync(bypass_song_amp_stacks(stack, mode) if mode else stack)
                self.assertEqual(self.sock.values["mnam.on_off"], nam_on)
                self.assertEqual(self.sock.values["jconv_mono.on_off"], cab_on)
                self.assertEqual(self.board.to_logical_list(), logical)
                self.assertEqual(self.board.pedals[0].to_storage_dict(), original)

        self.board.sync(bypass_song_amp_stacks(stack, "amp"))
        amp = self.board.pedals[0]
        for enabled in (False, True):
            acknowledged = self.board.set_amp_stage(amp.instance_id, "nam", {"enabled": enabled})
            self.assertEqual(acknowledged["nam"]["enabled"], enabled)
            self.assertEqual(self.sock.values["mnam.on_off"], 0)
            saved = self.board.to_logical_list()
            self.assertEqual(saved[0]["metadata"]["amp_stage_config"]["nam"]["enabled"], enabled)
        self.board.sync(saved)
        self.assertEqual(self.sock.values["mnam.on_off"], 1)

    def test_preset_recall_keeps_original_model_path_in_saved_stack(self):
        model = self.library(141)[-1]
        preset = [{
            "id": "amp-virtual-amp", "instance_id": "amp-1",
            "name": "Virtual Amp", "type": "amp", "enabled": True,
            "metadata": {"amp_stage_config": {
                "nam": {"enabled": True, "fileA": str(model), "fileB": ""},
            }},
        }]
        self.board.sync(preset)
        saved = self.board.to_list()
        self.assertEqual(saved[0]["metadata"]["amp_stage_config"]["nam"]["fileA"], str(model))
        self.assertNotIn(".houston-guitarix", str(saved))
        recalled = Pedalboard(enable_runtime=True, sock=self.sock)
        recalled.sync(saved)
        self.assertEqual(Path(self.sock.values["mnam.loadafile"]).resolve(), model)
        self.assertEqual(self.sock.values["mnam.on_off"], 1)

    def test_selector_path_survives_library_pruning_and_backend_restart(self):
        models = self.library(128)
        self.board._notify_nam_stage_file("fileA", models[-1])
        original = self.sock.values["mnam.loadafile"]
        models[0].unlink()
        board = Pedalboard(enable_runtime=True, sock=self.sock)
        board._notify_nam_stage_file("fileA", models[-1])
        self.assertEqual(self.sock.values["mnam.loadafile"], original)

    def test_import_invalidates_prepared_indexes_when_runtime_path_changes(self):
        model = self.library(127)[-1]
        self.board.prepare_mnam_models("before-import", [
            {"slot": "A", "path": str(model), "size": 1.0},
        ])
        self.board._notify_nam_stage_file("fileA", model)
        self.assertTrue(self.board.prime_prepared_mnam_selectors()["selectorFastPathReady"])
        (self.directory / "new-model.nam").write_text("new model", encoding="utf-8")
        self.board._begin_scene_parameter_transaction(externally_muted=True)
        self.board._notify_nam_stage_file("fileA", model)
        acknowledgement = self.board._finish_scene_parameter_transaction()
        self.assertEqual(acknowledgement.get("preparedNamSelectorHits", 0), 0)
        self.assertEqual(self.sock.values["mnam.falist"], 1)
        self.assertEqual(Path(self.sock.values["mnam.loadafile"]).resolve(), model)

    def test_song_preload_and_fast_switch_use_identical_runtime_paths(self):
        models = self.library(141)[-3:]
        descriptors = [{"slot": slot, "path": str(model), "size": 1.0}
                       for slot, model in zip(("A", "A", "B"), models)]
        self.board.prepare_mnam_models("large-library", descriptors)
        prepared_paths = self.sock.requests[-1][1][2::3]
        self.assertEqual([Path(p).resolve() for p in prepared_paths], models)
        self.assertEqual([d["path"] for d in descriptors], [str(p) for p in models])
        self.board._notify_nam_stage_file("fileA", models[0])
        self.board._notify_nam_stage_file("fileB", models[2])
        before = dict(self.sock.values)
        with mock.patch.object(self.sock, "notify", wraps=self.sock.notify) as notify:
            playing = self.board.prime_prepared_mnam_selectors(allow_directory_changes=False)
            notify.assert_not_called()
        self.assertFalse(playing["selectorFastPathReady"])
        self.assertEqual(playing["selectorCount"], 2)
        status = self.board.prime_prepared_mnam_selectors()
        self.assertTrue(status["selectorFastPathReady"])
        self.assertEqual(status["selectorCount"], 3)
        self.assertEqual(self.sock.values, before)
        for model in (models[1], models[0], models[1]):
            self.sock.requests.clear()
            self.board._begin_scene_parameter_transaction(externally_muted=True)
            self.board._notify_nam_stage_file("fileA", model)
            acknowledgement = self.board._finish_scene_parameter_transaction()
            self.assertEqual([method for method, _ in self.sock.requests], ["set_scene_muted"])
            self.assertEqual(acknowledgement["preparedNamSelectorHits"], 1)
            self.assertIn(self.sock.values["mnam.loadafile"], prepared_paths)
            self.assertEqual(Path(self.sock.values["mnam.loadafile"]).resolve(), model)
            self.assertEqual(Path(self.sock.values["mnam.loadbfile"]).resolve(), models[2])

    def test_pedal_and_amp_models_share_one_prepared_switch_transaction(self):
        models = self.library(141)[-6:]
        slots = ("A", "B", "NAM", "NAM", "SNAM", "SNAM")
        self.board.prepare_mnam_models("all-nam", [
            {"slot": slot, "path": str(model), "size": 0.49}
            for slot, model in zip(slots, models)
        ])
        self.assertEqual(self.sock.requests[-1][0], "prepare_nam_models")
        for key, model in zip(("fileA", "fileB", "nam", "snam"),
                              (models[0], models[1], models[2], models[4])):
            self.board._notify_nam_stage_file(key, model)
        before = dict(self.sock.values)
        status = self.board.prime_prepared_mnam_selectors()
        self.assertTrue(status["selectorFastPathReady"])
        self.assertEqual(status["selectorCount"], 6)
        self.assertEqual(self.sock.values, before)
        for nam, snam in ((models[3], models[5]), (models[2], models[4]), (models[3], models[5])):
            self.sock.requests.clear()
            self.board._begin_scene_parameter_transaction(externally_muted=True)
            self.board._notify_nam_stage_file("nam", nam)
            self.board._notify_nam_stage_file("snam", snam)
            ack = self.board._finish_scene_parameter_transaction()
            self.assertEqual([method for method, _ in self.sock.requests], ["set_scene_muted"])
            self.assertEqual(ack["preparedNamSelectorHits"], 2)
            self.assertEqual(Path(self.sock.values["nam.loadfile"]).resolve(), nam)
            self.assertEqual(Path(self.sock.values["snam.loadfile"]).resolve(), snam)

    def test_pedal_preparation_is_invalidated_after_socket_reconnect(self):
        model = self.library(1)[0]
        self.board.prepare_mnam_models("pedal", [{"slot": "NAM", "path": str(model), "size": 0.49}])
        self.board._notify_nam_stage_file("nam", model)
        self.assertTrue(self.board.prime_prepared_mnam_selectors()["selectorFastPathReady"])
        self.sock.connection_generation += 1
        self.sock.requests.clear()
        self.board._begin_scene_parameter_transaction(externally_muted=True)
        self.board._notify_nam_stage_file("nam", model)
        ack = self.board._finish_scene_parameter_transaction()
        self.assertEqual(ack.get("preparedNamSelectorHits", 0), 0)
        self.assertIn("get", [method for method, _ in self.sock.requests])

    @staticmethod
    def standalone_pedal(prefix, model, enabled=True):
        return {
            "id": f"neural-{prefix}", "instance_id": f"{prefix}-1",
            "name": prefix.upper(), "type": "neural", "enabled": enabled,
            "metadata": {"runtime_gtx_prefix": prefix, "nam_path": str(model)},
        }

    def resident_board(self, prefix, models, prepared):
        sock = LimitedSelectorSocket()
        board = Pedalboard(enable_runtime=True, sock=sock)
        if prepared:
            board.prepare_mnam_models("resident-pedals", [
                {"slot": prefix.upper(), "path": str(model), "size": 0.49}
                for model in models
            ])
        return board, sock

    def assert_resident_selection(self, board, sock, prefix, model, prepared):
        self.assertEqual(Path(sock.values[f"{prefix}.loadfile"]).resolve(), model)
        self.assertEqual(sock.values[f"{prefix}.on_off"], 1)
        pairs = [
            pair
            for method, params in sock.requests
            if method in ("set_scene", "set_scene_muted")
            for pair in zip(params[::2], params[1::2])
        ]
        names = [name for name, _ in pairs]
        self.assertLess(names.index(f"{prefix}.flist"), names.index(f"{prefix}.on_off"))
        self.assertNotIn(f"ui.{prefix}", names)
        self.assertNotIn(f"{prefix}.position", names)
        if prepared:
            self.assertEqual([method for method, _ in sock.requests], ["set_scene_muted"])
            self.assertEqual(board.last_scene_ack["preparedNamSelectorHits"], 1)

    def test_resident_pedal_reselects_model_after_preset_without_nam(self):
        model_a, model_b = self.library(2)
        for prefix in ("nam", "snam"):
            for prepared in (False, True):
                with self.subTest(prefix=prefix, prepared=prepared):
                    board, sock = self.resident_board(prefix, (model_a, model_b), prepared)
                    preset_a = [self.standalone_pedal(prefix, model_a)]
                    preset_b = [self.standalone_pedal(prefix, model_b)]
                    pool = [preset_a, [], preset_b]
                    board.sync(build_resident_virtual_stack(preset_b, pool),
                               retain_bypassed_plugins=True, externally_muted=True)
                    if prepared:
                        self.assertTrue(board.prime_prepared_mnam_selectors()["selectorFastPathReady"])
                    board.sync(build_resident_virtual_stack([], pool),
                               retain_bypassed_plugins=True, externally_muted=True)
                    # The absent pedal inherits A's pool metadata while B stays loaded.
                    self.assertEqual(board.to_list()[0]["metadata"]["nam_path"], str(model_a))
                    self.assertEqual(Path(sock.values[f"{prefix}.loadfile"]).resolve(), model_b)
                    self.assertEqual(sock.values[f"{prefix}.on_off"], 0)
                    sock.requests.clear()
                    board.sync(build_resident_virtual_stack(preset_a, pool),
                               retain_bypassed_plugins=True, externally_muted=True)
                    self.assert_resident_selection(board, sock, prefix, model_a, prepared)

    def test_resident_pedal_reselects_model_changed_while_bypassed(self):
        model_a, model_b = self.library(2)
        for prefix in ("nam", "snam"):
            for prepared in (False, True):
                with self.subTest(prefix=prefix, prepared=prepared):
                    board, sock = self.resident_board(prefix, (model_a, model_b), prepared)
                    board.sync([self.standalone_pedal(prefix, model_b)],
                               retain_bypassed_plugins=True, externally_muted=True)
                    if prepared:
                        self.assertTrue(board.prime_prepared_mnam_selectors()["selectorFastPathReady"])
                    for model in (model_b, model_a):
                        board.sync([self.standalone_pedal(prefix, model, enabled=False)],
                                   retain_bypassed_plugins=True, externally_muted=True)
                    self.assertEqual(board.to_list()[0]["metadata"]["nam_path"], str(model_a))
                    self.assertEqual(Path(sock.values[f"{prefix}.loadfile"]).resolve(), model_b)
                    self.assertEqual(sock.values[f"{prefix}.on_off"], 0)
                    sock.requests.clear()
                    board.sync([self.standalone_pedal(prefix, model_a)],
                               retain_bypassed_plugins=True, externally_muted=True)
                    self.assert_resident_selection(board, sock, prefix, model_a, prepared)

    def test_enabled_resident_model_changes_keep_prepared_switching_fast(self):
        model_a, model_b = self.library(2)
        for prefix in ("nam", "snam"):
            with self.subTest(prefix=prefix):
                board, sock = self.resident_board(prefix, (model_a, model_b), prepared=True)
                board.sync([self.standalone_pedal(prefix, model_a)],
                           retain_bypassed_plugins=True, externally_muted=True)
                self.assertTrue(board.prime_prepared_mnam_selectors()["selectorFastPathReady"])
                sock.requests.clear()
                board.sync([self.standalone_pedal(prefix, model_b)],
                           retain_bypassed_plugins=True, externally_muted=True)
                self.assert_resident_selection(board, sock, prefix, model_b, prepared=True)
                sock.requests.clear()
                board.sync([self.standalone_pedal(prefix, model_b)],
                           retain_bypassed_plugins=True, externally_muted=True)
                self.assertEqual(sock.requests, [])
                self.assertEqual(board.last_scene_ack.get("preparedNamSelectorHits", 0), 0)

    def test_resident_pedal_with_cleared_or_missing_model_stays_bypassed(self):
        model = self.library(1)[0]
        for prefix in ("nam", "snam"):
            for unavailable in ("", self.directory / "missing.nam"):
                with self.subTest(prefix=prefix, model=unavailable):
                    board, sock = self.resident_board(prefix, (model,), prepared=False)
                    board.sync([self.standalone_pedal(prefix, model)],
                               retain_bypassed_plugins=True, externally_muted=True)
                    board.sync([self.standalone_pedal(prefix, unavailable, enabled=False)],
                               retain_bypassed_plugins=True, externally_muted=True)
                    board.sync([self.standalone_pedal(prefix, unavailable)],
                               retain_bypassed_plugins=True, externally_muted=True)
                    self.assertEqual(sock.values[f"{prefix}.on_off"], 0)
                    self.assertEqual(sock.values[f"{prefix}.flist"], 0)
                    self.assertEqual(sock.values[f"{prefix}.loadfile"], "None")


if __name__ == "__main__":
    unittest.main()
