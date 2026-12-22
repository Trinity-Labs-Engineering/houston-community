from __future__ import annotations

import json
from pathlib import Path
import tempfile
import threading
import unittest
from unittest import mock

from backend import uart_history
from backend import performance as performance_module
from backend import rpc as rpc_module
from backend.audio_session import build_resident_virtual_stack
from backend.rpc import BackendContext, RpcError, dispatch
from backend.prepared_scenes import (
    PreparedSongSceneBank,
    _canonicalise_prepared_resource_identities,
)
from models.objects.base.mixer import Mixer
from models.objects.preset import Preset
from models.objects.song import Song
from plugins.recorder8 import Recorder8Bridge


class FakeSession:
    def __init__(self) -> None:
        self.activations: list[tuple[object, ...]] = []
        self.pool_preparations: list[tuple[dict, str]] = []
        self.resident_reassertions: list[bool] = []
        self.superseded = False
        self.compiled_activations: list[bool] = []

    def status(self):
        return {"virtualLoop1Enabled": True, "virtualLoop2Enabled": True}

    def prepare_song_pool(self, *, stack_pool, group="song"):
        self.pool_preparations.append((stack_pool, group))
        return {
            "poolReady": True,
            "virtualStacks": {"primary": [], "secondary": []},
            "timings": {"totalMs": 1.25},
        }

    def activate(
        self,
        route,
        *,
        primary,
        secondary,
        group,
        stack_pool=None,
        prepare_output=None,
        reassert_resident_state=True,
        resident_stacks_prepared=False,
        resident_pool_ordering=None,
    ):
        self.compiled_activations.append(resident_stacks_prepared)
        self.resident_reassertions.append(reassert_resident_state)
        self.activations.append(
            (route, primary, secondary, group, stack_pool, prepare_output)
        )
        return {
            "state": "running",
            "ready": True,
            "firmware": dict(route),
            "virtualStacks": {
                "primary": list(primary),
                "secondary": list(secondary),
            },
            "superseded": self.superseded,
        }


class PreparedSongSceneRpcTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temp_dir = tempfile.TemporaryDirectory()
        self.root = Path(self.temp_dir.name)
        self.context = BackendContext(data_root=self.root)
        self.session = FakeSession()
        self.session_patch = mock.patch(
            "backend.rpc.resident_audio_session",
            return_value=self.session,
        )
        self.session_patch.start()

    def tearDown(self) -> None:
        self.context.shutdown_runtime_services()
        self.session_patch.stop()
        self.temp_dir.cleanup()

    def test_prepared_activation_releases_sampler_priority_when_lookup_fails(self) -> None:
        def fail_lookup(**_kwargs):
            self.assertTrue(performance_module._SCENE_ACTIVITY_PRESENT.is_set())
            raise RuntimeError("prepared lookup failed")

        with mock.patch.object(self.context.prepared_song_scenes, "run_activation", side_effect=fail_lookup):
            with self.assertRaisesRegex(RuntimeError, "prepared lookup failed"):
                rpc_module._activate_prepared_song_scene(
                    self.context, {"songId": "missing", "slot": 1}, {}
                )
        self.assertFalse(performance_module._SCENE_ACTIVITY_PRESENT.is_set())

    def test_prepared_rpc_uses_compiled_stacks_but_external_flags_cannot_skip_pool_compile(self) -> None:
        def compile_stacks(stacks, pool):
            return {
                "virtualStacks": {
                    lane: build_resident_virtual_stack(stacks[lane], pool[lane])
                    for lane in ("primary", "secondary")
                },
                "poolOrdering": {},
            }

        self.session.compile_scene_stacks = mock.Mock(side_effect=compile_stacks)
        first = self._preset("First", "chorus")
        second = self._preset("Second", "delay")
        prepared = self._prepare([first.path, second.path])
        result = dispatch("runtime.songScenes.activate", {
            "songId": "song-a", "revision": "rev-1", "slot": 2,
            "applyMidi": False, "applyControlOutputs": False,
        }, self.context)
        self.assertEqual(self.session.compile_scene_stacks.call_count, 2)
        self.assertTrue(self.session.compiled_activations[-1])
        self.assertEqual(self.session.activations[-1][4], {"primary": [], "secondary": []})
        self.assertEqual(len(self.session.activations[-1][1]), 2)
        self.assertIn("virtualStacks", prepared["preparedSongScenes"]["poolPreparation"])
        self.assertNotIn("virtualStacks", result["preparedSongScenes"]["poolPreparation"])

        dispatch("runtime.presetScene.activate", {
            "route": {"routeIov": 0x02, "routeSlots": 1, "routeMisc": 0},
            "virtualStacks": {"primary": [], "secondary": []},
            "virtualStackPool": {"primary": [], "secondary": []},
            "residentStacksPrepared": True,
            "resident_stacks_prepared": True,
        }, self.context)
        self.assertFalse(self.session.compiled_activations[-1])

    def test_modifier_round_trips_as_snapshot_performance_state(self):
        mod = {"source": "modifier", "kind": "lfo", "minimum": 0.2, "maximum": 0.3}
        pedal = {"id": "test", "instance_id": "one", "metadata": {"expression_assignments": {"gain": mod}}}
        saved = dispatch("bank.saveSnapshot", {"payload": {"name": "Mod", "virtual_stack": [pedal]}}, self.context)
        self.assertEqual(saved["preset"]["virtual_stack"][0]["metadata"]["expression_assignments"]["gain"], mod)
        self.assertNotIn("expression_assignments", Path(saved["bankPath"]).read_text())

    def test_bank_snapshots_share_slots_and_recall_only_performance_values(self):
        pedal = {"id": "chorus", "name": "Chorus", "instance_id": "first",
                 "parameters": {"depth": 0.25}, "enabled": True}
        amp = {"id": "amp", "instance_id": "amp2", "type": "amp",
               "metadata": {"amp_stage_config": {"nam": {"fileA": "amp.nam", "enabled": True}}}}
        payload = {"name": "Stage", "virtual_stack": [pedal], "virtual_stacks": {"secondary": [amp]}}
        first = dispatch("bank.saveSnapshot", {"payload": payload}, self.context)
        pedal.update(enabled=False, parameters={"depth": 0.75})
        amp["metadata"]["amp_stage_config"]["nam"]["enabled"] = False
        params = {"bankPath": first["bankPath"], "payload": {**payload, "name": "Dry"}}
        second = dispatch("bank.saveSnapshot", params, self.context)
        for word in ("amp.nam", "Chorus", "virtual_stack", "route_state"):
            self.assertNotIn(word, Path(second["path"]).read_text())
        for word in ("enabled", "parameters", "depth"):
            self.assertNotIn(word, Path(first["bankPath"]).read_text())
        banks = dispatch("bank.list", {}, self.context)["banks"]
        self.assertEqual({s["name"] for s in banks[0]["snapshots"]}, {"Stage", "Dry"})
        loaded = dispatch("object.merge", {"path": second["path"], "type": "Preset"}, self.context)["merged"]
        self.assertEqual(loaded["virtual_stack"][0]["parameters"], {"depth": 0.75})
        self.assertEqual(loaded["virtual_stacks"]["secondary"][0]["metadata"]["amp_stage_config"]["nam"],
                         {"fileA": "amp.nam", "enabled": False})
        self.assertEqual(loaded["tag"], "Stage")
        self._prepare([first["path"], second["path"]])
        for slot in (1, 2, 1, 2):
            dispatch("runtime.songScenes.activate", {"songId": "song-a", "revision": "rev-1", "slot": slot,
                     "applyMidi": False, "applyControlOutputs": False}, self.context)
            selected = self.session.activations[-1][1][0]
            self.assertEqual(selected["enabled"], slot == 1)
            self.assertEqual(selected["parameters"]["depth"], 0.25 if slot == 1 else 0.75)
        self.assertEqual(len(self.session.pool_preparations), 1)
        amp["metadata"]["amp_stage_config"]["nam"]["fileA"] = "other.nam"
        update = {**params, "bankRevision": loaded["bank_revision"], "path": second["path"]}
        with self.assertRaisesRegex(RpcError, "used by Stage"):
            dispatch("bank.saveSnapshot", update, self.context)
        # Add a slot to Dry in the same save. On Stage it starts bypassed.
        amp["metadata"]["amp_stage_config"]["nam"]["fileA"] = "amp.nam"
        delay = {"id": "delay", "instance_id": "delay1", "enabled": True}
        payload["virtual_stack"].append(delay)
        added = dispatch("bank.saveSnapshot", update, self.context)
        self.assertTrue(added["preset"]["virtual_stack"][1]["enabled"])
        stage = dispatch("object.merge", {"path": first["path"], "type": "Preset"}, self.context)["merged"]
        self.assertFalse(stage["virtual_stack"][1]["enabled"])
        info = dispatch("bank.editor", {"bankPath": first["bankPath"]}, self.context)["bankEditor"]
        self.assertEqual(info["used"]["primary"]["delay1"], ["Dry"])
        update["bankRevision"] = added["preset"]["bank_revision"]
        delay["enabled"] = False
        dispatch("bank.saveSnapshot", update, self.context)
        payload["virtual_stack"].pop()
        removed = dispatch("bank.saveSnapshot", update, self.context)
        self.assertEqual(removed["preset"]["virtual_stack"], loaded["virtual_stack"])
        self.assertEqual(removed["preset"]["virtual_stacks"]["secondary"], loaded["virtual_stacks"]["secondary"])

    def test_legacy_snapshot_mixer_saves_independently_of_its_bank_and_sibling(self):
        first = dispatch("bank.saveSnapshot", {"payload": {"name": "Snapshot 1"}}, self.context)
        path = Path(first["path"])
        legacy = json.loads(path.read_text())
        del legacy["mixer"]
        path.write_text(json.dumps(legacy))
        bank = Path(first["bankPath"])
        second = dispatch("bank.duplicateSnapshot", {"bankPath": str(bank), "path": str(path)}, self.context)
        sibling = Path(second["path"])
        originals = (bank.read_bytes(), sibling.read_bytes())
        merge = {"type": "Preset", "path": str(path)}
        mixer = dispatch("object.merge", merge, self.context)["merged"]["mixer"]
        self.assertEqual(len(mixer["data"][0]), 6)
        mixer["data"] = [[91, 82, 73, 64, 55, 46], 4097]
        dispatch("bank.saveMixer", {"path": str(path), "bankPath": str(bank), "mixer": mixer}, self.context)
        self.assertEqual(dispatch("object.merge", merge, self.context)["merged"]["mixer"], mixer)
        self.assertEqual((bank.read_bytes(), sibling.read_bytes()), originals)
        saved = json.loads(path.read_text())
        del saved["mixer"]
        self.assertEqual(saved, legacy)

    def test_bank_metadata_duplicate_and_confirmed_effect_removal(self):
        pedal = {"id": "chorus", "name": "Chorus", "instance_id": "chorus1", "enabled": True}
        payload = {"name": "Clean", "virtual_stack": [pedal]}
        first = dispatch("bank.saveSnapshot", {
            "payload": payload, "bankName": "Live", "bankTag": "Stage", "bankColor": "#AA3322",
        }, self.context)
        bank = first["bankPath"]
        second = dispatch("bank.duplicateSnapshot", {"bankPath": bank, "path": first["path"]}, self.context)
        self.assertEqual(second["preset"]["name"], "Snapshot 2")
        self.assertEqual(second["preset"]["virtual_stack"], first["preset"]["virtual_stack"])
        dispatch("bank.updateMetadata", {
            "bankPath": bank, "path": second["path"], "name": "Lead", "tag": "Solo", "color": "#4433AA",
        }, self.context)
        summary = dispatch("bank.list", {}, self.context)["banks"][0]
        self.assertEqual((summary["name"], summary["tag"], summary["color"]), ("Live", "Stage", "#AA3322"))
        self.assertEqual((summary["snapshots"][1]["tag"], summary["snapshots"][1]["color"]), ("Solo", "#4433AA"))
        update = {"bankPath": bank, "path": second["path"], "bankRevision": second["preset"]["bank_revision"],
                  "payload": {"name": "Lead", "virtual_stack": []}}
        with self.assertRaisesRegex(RpcError, "used by Clean"):
            dispatch("bank.saveSnapshot", update, self.context)
        update["bypassRemoved"] = [{"lane": "primary", "instanceId": "chorus1"}]
        removed = dispatch("bank.saveSnapshot", update, self.context)["preset"]
        self.assertEqual((removed["virtual_stack"], removed["tag"], removed["color"]), ([], "Solo", "#4433AA"))
        update.update(bankRevision=removed["bank_revision"], payload={**payload, "name": "Lead"})
        dispatch("bank.saveSnapshot", update, self.context)
        retained = dispatch("object.merge", {"path": first["path"], "type": "Preset"}, self.context)["merged"]
        self.assertFalse(retained["virtual_stack"][0]["enabled"])

    def test_bank_amp_stage_edits_preserve_sibling_audio(self):
        nam = {"fileA": "lead.nam", "enabled": True}
        ir = {"cabFile": "cab.wav", "enabled": True}
        stages = {"nam": nam}
        amp = {"id": "amp", "type": "amp", "instance_id": "amp1", "metadata": {"amp_stage_config": stages}}
        payload = {"name": "Clean", "virtual_stack": [amp]}
        first = dispatch("bank.saveSnapshot", {"payload": payload}, self.context)
        bank = first["bankPath"]
        second = dispatch("bank.duplicateSnapshot", {"bankPath": bank, "path": first["path"]}, self.context)
        stages["ir"] = ir
        params = {"bankPath": bank, "path": second["path"], "bankRevision": second["preset"]["bank_revision"],
                  "payload": {**payload, "name": "Lead"}}
        added = dispatch("bank.saveSnapshot", params, self.context)["preset"]
        sibling = dispatch("object.merge", {"path": first["path"], "type": "Preset"}, self.context)["merged"]
        config = sibling["virtual_stack"][0]["metadata"]["amp_stage_config"]
        self.assertTrue(config["nam"]["enabled"])
        self.assertFalse(config["ir"]["enabled"])
        stages.pop("nam")
        params["bankRevision"] = added["bank_revision"]
        params["bypassRemoved"] = [{"lane": "primary", "instanceId": "amp1", "stage": "nam"}]
        dispatch("bank.saveSnapshot", params, self.context)
        sibling = dispatch("object.merge", {"path": first["path"], "type": "Preset"}, self.context)["merged"]
        config = sibling["virtual_stack"][0]["metadata"]["amp_stage_config"]
        self.assertEqual(config, {"ir": {"enabled": False, "cabFile": "cab.wav"}})

    def test_bank_draft_recalls_renamed_unsaved_snapshots_by_their_navigation_ids(self):
        chorus = {"id": "chorus", "instance_id": "chorus1", "enabled": True}
        delay = {"id": "delay", "instance_id": "delay1", "enabled": True}
        first = {"name": "Clean rig", "virtual_stack": [chorus, delay]}
        params = {"bank": {"name": "New Bank"}, "current": "draft:1", "drafts": {"draft:1": first},
                  "appendName": "Snapshot 2"}
        added = dispatch("bank.previewDraft", params, self.context)
        previous, current = added["bankEditor"]["snapshots"]
        self.assertEqual(previous["name"], "Clean rig")
        self.assertEqual(current["path"], added["path"])
        second = {**added["preset"], "virtual_stack": [chorus, dict(delay, enabled=False)]}

        params.update(current=current["path"], target=previous["path"], appendName=None)
        params["drafts"][current["path"]] = second
        recalled = dispatch("bank.previewDraft", params, self.context)
        self.assertEqual(recalled["preset"]["name"], "Clean rig")
        self.assertTrue(recalled["preset"]["virtual_stack"][1]["enabled"])
        self.assertEqual(recalled["path"], recalled["preset"]["path"])

        params.update(current=recalled["path"], target=current["path"])
        recalled_second = dispatch("bank.previewDraft", params, self.context)
        self.assertFalse(recalled_second["preset"]["virtual_stack"][1]["enabled"])
        self.assertEqual(dispatch("bank.list", {}, self.context)["banks"], [])

    def test_bank_draft_routing_is_shared_and_master_routing_can_override_it(self):
        first = dispatch("bank.saveSnapshot", {"payload": {"name": "Clean"}}, self.context)
        bank_path = Path(first["bankPath"])
        legacy_bank = json.loads(bank_path.read_text())
        legacy_bank.pop("route_iov")
        bank_path.write_text(json.dumps(legacy_bank))
        second = dispatch("bank.duplicateSnapshot", {"bankPath": first["bankPath"], "path": first["path"]}, self.context)
        self.assertEqual(second["preset"]["route_iov"], 0x50)

        params = {
            "bankPath": first["bankPath"], "bankRevision": first["preset"]["bank_revision"],
            "bank": {"name": "Stage"}, "routeIov": 0xA4,
            "current": second["path"], "drafts": {second["path"]: second["preset"]},
            "target": first["path"],
        }
        preview = dispatch("bank.previewDraft", params, self.context)
        self.assertEqual(preview["preset"]["route_state"]["route_iov"], 0xA4)
        self.assertNotIn("route_iov", json.loads(bank_path.read_text()))
        saved = dispatch("bank.saveDraft", params, self.context)
        self.assertEqual(saved["preset"]["route_iov"], 0xA4)
        self.assertNotEqual(saved["preset"]["bank_revision"], params["bankRevision"])
        self.assertEqual(json.loads(bank_path.read_text())["route_iov"], 0xA4)
        for path in (first["path"], second["path"]):
            self.assertNotIn("route_iov", json.loads(Path(path).read_text()))
            merged = dispatch("object.merge", {"path": path, "type": "Preset"}, self.context)["merged"]
            self.assertEqual(merged["route_iov"], 0xA4)

        self._prepare([first["path"], second["path"]])
        recall = {"songId": "song-a", "revision": "rev-1", "slot": 1,
                  "applyMidi": False, "applyControlOutputs": False}
        dispatch("runtime.songScenes.activate", recall, self.context)
        self.assertEqual(self.session.activations[-1][0]["routeIov"], 0xA4)
        dispatch("runtime.songScenes.activate", {
            **recall, "slot": 2, "masterRouting": {"enabled": True, "input": "single", "output": "mono"},
        }, self.context)
        self.assertEqual(self.session.activations[-1][0]["routeIov"], 0x15)
        self.assertEqual(json.loads(bank_path.read_text())["route_iov"], 0xA4)

    def test_bank_draft_keeps_snapshot_edits_until_the_whole_bank_is_saved(self):
        chorus = {"id": "chorus", "instance_id": "chorus1", "enabled": True, "parameters": {"depth": 0.3}}
        params = {"bank": {"name": "Stage", "tag": "Live", "color": "#AA3322"}, "current": "draft:1",
                  "drafts": {"draft:1": {"name": "Clean", "virtual_stack": [chorus]}},
                  "appendName": "Snapshot 2"}
        preview = dispatch("bank.previewDraft", params, self.context)
        self.assertEqual(preview["path"], "draft:2")
        params["drafts"]["draft:2"] = {**preview["preset"], "tag": "Lead", "color": "#4433AA"}
        params.update(current="draft:2", appendName="Snapshot 3")
        with self.assertRaisesRegex(RpcError, "Make changes to the duplicate Snapshot"):
            dispatch("bank.previewDraft", params, self.context)
        self.assertEqual(dispatch("bank.list", {}, self.context)["banks"], [])

        delay = {"id": "delay", "instance_id": "delay1", "enabled": True}
        params["drafts"]["draft:2"]["virtual_stack"] = [dict(chorus, parameters={"depth": 0.7}), delay]
        third = dispatch("bank.previewDraft", params, self.context)["preset"]
        self.assertTrue(third["virtual_stack"][1]["enabled"])
        params.update(target="draft:1", appendName=None)
        clean = dispatch("bank.previewDraft", params, self.context)["preset"]
        self.assertEqual(clean["virtual_stack"][0]["parameters"], {"depth": 0.3})
        self.assertFalse(clean["virtual_stack"][1]["enabled"])
        params["drafts"]["draft:1"] = clean
        params["current"] = "draft:1"
        saved = dispatch("bank.saveDraft", params, self.context)
        library = dispatch("bank.list", {}, self.context)["banks"][0]
        self.assertEqual([item["name"] for item in library["snapshots"]], ["Clean", "Snapshot 2"])
        self.assertEqual(library["tag"], "Live")
        second = library["snapshots"][1]
        self.assertEqual((second["tag"], second["color"]), ("Lead", "#4433AA"))
        recalled = dispatch("object.merge", {"path": second["path"], "type": "Preset"}, self.context)["merged"]
        self.assertEqual(recalled["virtual_stack"][0]["parameters"], {"depth": 0.7})
        self.assertFalse(saved["preset"]["virtual_stack"][1]["enabled"])

        params.update(bankPath=saved["bankPath"], bankRevision=saved["preset"]["bank_revision"],
                      current=saved["path"], drafts={saved["path"]: {**clean, "virtual_stack": [chorus]}})
        with self.assertRaisesRegex(RpcError, "used by Snapshot 2"):
            dispatch("bank.saveDraft", params, self.context)
        params["bypassRemoved"] = [{"lane": "primary", "instanceId": "delay1"}]
        dispatch("bank.saveDraft", params, self.context)
        recalled = dispatch("object.merge", {"path": second["path"], "type": "Preset"}, self.context)["merged"]
        self.assertEqual([pedal["id"] for pedal in recalled["virtual_stack"]], ["chorus"])
        self.assertEqual(recalled["virtual_stack"][0]["parameters"], {"depth": 0.7})

    def _preset(
        self,
        name: str,
        plugin_id: str,
        *,
        secondary_id: str = "",
        midi_out: str = "1,7",
        ctrl1_closed: bool = True,
        ctrl2_closed: bool = False,
        global_mute: bool = False,
        bus_b_phase_invert: bool = False,
        path_b_mode: str | None = None,
        input_buffers_disabled: bool | None = None,
    ) -> Preset:
        path = self.root / "presets" / name.lower() / "preset.json"
        channels = Mixer.runtime_default_channels()
        channels[0]["level"] = 71
        channels[2]["level"] = 85
        payload = {
            "name": name,
            "path": str(path),
            "extra": {
                "route_state": {
                    "route_iov": 0x5A,
                    "route_slots": 1,
                    "route_misc": 0xC0,
                }
            },
            "mixer": {
                "name": f"{name} Mixer",
                "type": "Mixer",
                "schema_version": "2.0",
                "channels": channels,
                "global_mute": global_mute,
                "metadata": {
                    "bus_b_phase_invert": bus_b_phase_invert,
                },
            },
            "virtual_stacks": {
                "primary": [{"id": plugin_id, "name": plugin_id}],
                "secondary": (
                    [{"id": secondary_id, "name": secondary_id}]
                    if secondary_id
                    else []
                ),
            },
            "metadata": {
                "ui_state": {
                    "control_outputs": {
                        "1": ctrl1_closed,
                        "2": ctrl2_closed,
                    },
                    **({"path_b_mode": path_b_mode} if path_b_mode is not None else {}),
                    **({"input_buffers_disabled": input_buffers_disabled} if input_buffers_disabled is not None else {}),
                }
            },
            "midi": {"midi_out": [midi_out]},
        }
        preset = Preset.from_dict(payload)
        preset.save()
        return preset

    def _prepare(self, paths: list[str], *, revision: str = "rev-1") -> dict:
        return dispatch(
            "runtime.songScenes.prepare",
            {
                "songId": "song-a",
                "revision": revision,
                "presetPaths": paths,
            },
            self.context,
        )

    @mock.patch.object(rpc_module, "set_mixer_strip_level")
    @mock.patch.object(rpc_module, "set_ctrl_outputs")
    @mock.patch.object(rpc_module, "send_preset_midi")
    @mock.patch.object(rpc_module, "preset_firmware_settings")
    def test_saved_buffer_recall_and_live_change_invalidate_equivalent_skip(self, settings, _midi, _ctrl, _mixer):
        first = self._preset("Bypassed", "chorus", input_buffers_disabled=True)
        second = self._preset("Buffered", "chorus", input_buffers_disabled=False)
        legacy = self._preset("Legacy", "chorus")
        self._prepare([first.path, second.path, legacy.path])
        original_activate = self.session.activate

        def activate(route, **kwargs):
            if kwargs.get("prepare_output"):
                kwargs["prepare_output"](externally_muted=True)
            return original_activate(route, **kwargs)

        self.session.activate = activate
        params = {"songId": "song-a", "revision": "rev-1", "slot": 1}
        dispatch("runtime.songScenes.activate", params, self.context)
        settings.assert_called_once_with({"inputBuffersDisabled": True})
        dispatch("runtime.songScenes.activate", params, self.context)
        self.assertEqual(settings.call_count, 1)
        dispatch("runtime.songScenes.activate", {**params, "slot": 2}, self.context)
        settings.assert_called_with({"inputBuffersDisabled": False})
        self.assertEqual(settings.call_count, 2)
        dispatch("runtime.songScenes.activate", {**params, "slot": 3}, self.context)
        self.assertEqual(settings.call_count, 2)  # Absent legacy field is not false.
        dispatch("runtime.songScenes.activate", params, self.context)
        settings.assert_called_with({"inputBuffersDisabled": True})
        settings.side_effect = RuntimeError("lost acknowledgement")
        with self.assertRaisesRegex(RpcError, "lost acknowledgement"):
            dispatch("runtime.presetSettings.set", {"presetSettings": {"inputBuffersDisabled": False}}, self.context)
        settings.side_effect = None
        count = settings.call_count
        dispatch("runtime.songScenes.activate", params, self.context)
        self.assertEqual(settings.call_count, count + 1)
        settings.assert_called_with({"inputBuffersDisabled": True})

    def test_song_runtime_canonicalises_content_identical_asset_copies(self) -> None:
        assets = self.root / "assets"
        assets.mkdir()
        canonical_nam = assets / "model.nam"
        copied_nam = assets / "model copy.nam"
        distinct_nam = assets / "other.nam"
        canonical_ir = assets / "cab.wav"
        copied_ir = assets / "cab copy.wav"
        canonical_nam.write_bytes(b"same neural model")
        copied_nam.write_bytes(canonical_nam.read_bytes())
        distinct_nam.write_bytes(b"different neural model")
        canonical_ir.write_bytes(b"same impulse response")
        copied_ir.write_bytes(canonical_ir.read_bytes())

        def amp_stage(nam_path: Path, ir_path: Path) -> dict[str, object]:
            return {
                "id": "virtual-amp-stack",
                "type": "amp",
                "metadata": {
                    "amp_stage_config": {
                        "nam": {
                            "enabled": True,
                            "dualMode": False,
                            "fileA": str(nam_path),
                            "fileB": "",
                        },
                        "ir": {
                            "enabled": True,
                            "cabFile": str(ir_path),
                            "micFile": "",
                        },
                    }
                },
            }

        scenes = {
            1: {
                "virtualStacks": {
                    "primary": [amp_stage(copied_nam, copied_ir)],
                    "secondary": [],
                }
            },
            2: {
                "virtualStacks": {
                    "primary": [amp_stage(canonical_nam, canonical_ir)],
                    "secondary": [amp_stage(distinct_nam, canonical_ir)],
                }
            },
        }

        aliases = _canonicalise_prepared_resource_identities(scenes)

        first = scenes[1]["virtualStacks"]["primary"][0]["metadata"][
            "amp_stage_config"
        ]
        second = scenes[2]["virtualStacks"]["primary"][0]["metadata"][
            "amp_stage_config"
        ]
        distinct = scenes[2]["virtualStacks"]["secondary"][0]["metadata"][
            "amp_stage_config"
        ]
        self.assertEqual(first["nam"]["fileA"], second["nam"]["fileA"])
        self.assertEqual(first["ir"]["cabFile"], second["ir"]["cabFile"])
        self.assertNotEqual(distinct["nam"]["fileA"], second["nam"]["fileA"])
        self.assertEqual(aliases, {"nam": 1, "ir": 1})

    def test_prepare_status_and_activate_reuse_existing_audio_session_path(self) -> None:
        clean = self._preset("Clean", "chorus")
        lead = self._preset("Lead", "drive", secondary_id="delay")

        prepared = self._prepare([clean.path, lead.path])[
            "preparedSongScenes"
        ]

        self.assertEqual(prepared["state"], "ready")
        self.assertEqual(prepared["readySlots"], [1, 2])
        self.assertTrue(prepared["poolReady"])
        self.assertEqual(len(self.session.pool_preparations), 1)
        self.assertEqual(
            [stack[0]["id"] for stack in self.session.pool_preparations[0][0]["primary"]],
            ["chorus", "drive"],
        )
        self.assertFalse(prepared["superseded"])
        self.assertTrue(prepared["generation"] > 0)
        status = dispatch(
            "runtime.songScenes.status",
            {"songId": "song-a", "revision": "rev-1"},
            self.context,
        )["preparedSongScenes"]
        self.assertTrue(status["matchesRequest"])

        activated = dispatch(
            "runtime.songScenes.activate",
            {
                "songId": "song-a",
                "revision": "rev-1",
                "slot": 2,
                "applyMidi": False,
                "applyControlOutputs": False,
            },
            self.context,
        )

        self.assertEqual(activated["scene"]["slot"], 2)
        self.assertEqual(activated["scene"]["name"], "Lead")
        self.assertEqual(activated["virtualStacks"]["primary"][0]["id"], "drive")
        self.assertEqual(activated["virtualStacks"]["secondary"][0]["id"], "delay")
        route, primary, secondary, group, pool, prepare_output = self.session.activations[0]
        self.assertEqual(route["routeIov"], 0x5A)
        self.assertEqual(
            route["mixerTargets"],
            [
                {"bus": "a", "attenuationDb": 9.0, "mute": False},
                {"bus": "b", "attenuationDb": 0.0, "mute": False},
            ],
        )
        self.assertEqual(primary[0]["id"], "drive")
        self.assertEqual(secondary[0]["id"], "delay")
        self.assertEqual(group, "preset")
        self.assertEqual([stack[0]["id"] for stack in pool["primary"]], ["chorus", "drive"])
        self.assertEqual(pool["secondary"][0], [])
        self.assertEqual(pool["secondary"][1][0]["id"], "delay")
        self.assertTrue(callable(prepare_output))
        self.assertEqual(self.session.resident_reassertions, [False])

    def test_simple_preset_forces_bus_b_muted_in_prepared_scene(self) -> None:
        simple = self._preset("Simple", "chorus", path_b_mode="choose")

        self._prepare([simple.path])
        dispatch(
            "runtime.songScenes.activate",
            {
                "songId": "song-a",
                "revision": "rev-1",
                "slot": 1,
                "applyMidi": False,
                "applyControlOutputs": False,
            },
            self.context,
        )

        route = self.session.activations[-1][0]
        bus_b = next(target for target in route["mixerTargets"] if target["bus"] == "b")
        self.assertTrue(bus_b["mute"])

    def test_prepared_activation_applies_master_io_without_mutating_scene(self) -> None:
        preset = self._preset("Master Route", "chorus")
        self._prepare([preset.path])

        params = {
            "songId": "song-a",
            "revision": "rev-1",
            "slot": 1,
            "applyMidi": False,
            "applyControlOutputs": False,
        }
        dispatch("runtime.songScenes.activate", params, self.context)
        original = self.session.activations[-1][0]
        self.assertEqual(original["routeIov"], 0x5A)
        saved_preset = Path(preset.path).read_bytes()

        for input_mode, output_mode, expected_iov in (
            ("single", "mono", 0x1F),
            ("single", "stereo", 0x1A),
            ("split", "mono", 0x5F),
            ("split", "stereo", 0x5A),
        ):
            with self.subTest(input=input_mode, output=output_mode):
                dispatch(
                    "runtime.songScenes.activate",
                    {**params, "masterRouting": {"input": input_mode, "output": output_mode}},
                    self.context,
                )
                overridden = self.session.activations[-1][0]
                # Exercise the real validation used by ResidentAudioSession;
                # FakeSession alone accepts incomplete explicit route triples.
                canonical = self.context.firmware_routes.canonicalise(overridden)
                self.assertEqual(canonical.route_iov, expected_iov)
                self.assertEqual(overridden["routeSlots"], original["routeSlots"])
                self.assertEqual(overridden["routeMisc"], original["routeMisc"])
                self.assertEqual(overridden["routeIov"] & 0x0A, original["routeIov"] & 0x0A)
                self.assertEqual(overridden["mixerTargets"], original["mixerTargets"])

        dispatch("runtime.songScenes.activate", params, self.context)
        self.assertEqual(self.session.activations[-1][0], original)
        self.assertEqual(Path(preset.path).read_bytes(), saved_preset)
        dispatch("runtime.songScenes.activate", {
            **params,
            "masterRouting": {"enabled": False, "input": "single", "output": "mono"},
        }, self.context)
        self.assertEqual(self.session.activations[-1][0], original)

    def test_song_amp_bypass_is_independent_of_routing_and_scoped_to_recall(self):
        preset = self._preset("Dual lane amps", "amp-virtual-amp", secondary_id="amp-virtual-amp")
        self._prepare([preset.path])
        params = {"songId": "song-a", "revision": "rev-1", "slot": 1,
                  "applyMidi": False, "applyControlOutputs": False}

        def recall(**overrides):
            dispatch("runtime.songScenes.activate", {**params, **overrides}, self.context)
            return self.session.activations[-1][:3]

        saved_route, primary, secondary = recall()
        routing = {"enabled": False, "bypassAmpStacks": True}
        route, a, b = recall(masterRouting=routing)
        self.assertEqual(route, saved_route)
        for stack in (a, b):
            self.assertFalse(stack[0]["enabled"])
            self.assertTrue(stack[0]["_runtime_song_amp_enabled"])
        route, a, b = recall(masterRouting={**routing, "enabled": True, "inputRouting": {"A": 2, "B": 1},
                                            "outputSources": {"1": "BUSB", "2": "MIX"}})
        self.assertEqual(self.context.firmware_routes.canonicalise(route).route_iov, 0xAB)
        self.assertFalse(a[0]["enabled"])
        self.assertFalse(b[0]["enabled"])
        for mode, stages in [("amp", {"head", "nam"}), ("cab", {"ir"})]:
            route, a, b = recall(masterRouting={**routing, "bypassAmpStacks": mode})
            self.assertEqual(route, saved_route)
            for stack in (a, b):
                self.assertEqual(set(stack[0]["_runtime_song_stage_enabled"]), stages)
                for stage in stages:
                    self.assertFalse(stack[0]["metadata"]["amp_stage_config"][stage]["enabled"])
        self.assertEqual(recall(), (saved_route, primary, secondary))
        self.assertNotIn("_runtime_song_amp_enabled", primary[0])
        self.assertNotIn("_runtime_song_amp_enabled", secondary[0])

    def test_setlist_bank_prepares_only_each_adjacent_songs_active_preset(self) -> None:
        current_clean = self._preset("Current Clean", "chorus")
        current_lead = self._preset("Current Lead", "drive")
        previous_active = self._preset("Previous Active", "flanger")
        next_active = self._preset("Next Active", "delay")

        prepared = dispatch(
            "runtime.songScenes.prepare",
            {
                "songId": "song-current",
                "revision": "current-rev",
                "presetPaths": [current_clean.path, current_lead.path],
                "adjacentScenes": [
                    {
                        "songId": "song-previous",
                        "revision": "previous-rev",
                        "slot": 3,
                        "presetPath": previous_active.path,
                    },
                    {
                        "songId": "song-next",
                        "revision": "next-rev",
                        "slot": 4,
                        "presetPath": next_active.path,
                    },
                ],
            },
            self.context,
        )["preparedSongScenes"]

        self.assertEqual(prepared["readySlots"], [1, 2])
        self.assertEqual(
            [entry["songId"] for entry in prepared["readyAdjacentScenes"]],
            ["song-previous", "song-next"],
        )
        # The pool contains the current song's full bank plus exactly one
        # active/default scene from each neighbour.
        self.assertEqual(
            [stack[0]["id"] for stack in self.session.pool_preparations[-1][0]["primary"]],
            ["chorus", "drive", "flanger", "delay"],
        )

        with (
            mock.patch("backend.rpc.send_preset_midi", return_value={"sent": 1}),
            mock.patch("backend.rpc.set_ctrl_outputs", return_value={"applied": True}),
        ):
            activated = dispatch(
                "runtime.songScenes.activate",
                {
                    "songId": "song-next",
                    "revision": "next-rev",
                    "slot": 4,
                },
                self.context,
            )

        self.assertEqual(activated["scene"]["songId"], "song-next")
        self.assertEqual(activated["scene"]["slot"], 4)
        self.assertEqual(activated["virtualStacks"]["primary"][0]["id"], "delay")
        self.assertEqual(len(self.session.pool_preparations), 1)

    def test_adjacent_activation_promotes_only_the_prepared_default(self) -> None:
        current = self._preset("Current", "chorus")
        next_clean = self._preset("Next Clean", "delay")
        next_lead = self._preset("Next Lead", "drive")
        encore = self._preset("Encore", "flanger")

        dispatch(
            "runtime.songScenes.prepare",
            {
                "songId": "song-current",
                "revision": "current-rev",
                "presetPaths": [current.path],
                "adjacentScenes": [
                    {
                        "songId": "song-next",
                        "revision": "next-rev",
                        "slot": 1,
                        "presetPath": next_clean.path,
                        "presetPaths": [next_clean.path, next_lead.path],
                    },
                    {
                        "songId": "song-encore",
                        "revision": "encore-rev",
                        "slot": 1,
                        "presetPath": encore.path,
                        "presetPaths": [encore.path],
                    },
                ],
            },
            self.context,
        )

        with (
            mock.patch("backend.rpc.send_preset_midi", return_value={"sent": 1}),
            mock.patch("backend.rpc.set_ctrl_outputs", return_value={"applied": True}),
        ):
            switched = dispatch(
                "runtime.songScenes.activate",
                {"songId": "song-next", "revision": "next-rev", "slot": 1},
                self.context,
            )
            with self.assertRaisesRegex(RpcError, "prepared slot 2 is unavailable"):
                dispatch(
                    "runtime.songScenes.activate",
                    {"songId": "song-next", "revision": "next-rev", "slot": 2},
                    self.context,
                )
            second_switch = dispatch(
                "runtime.songScenes.activate",
                {"songId": "song-encore", "revision": "encore-rev", "slot": 1},
                self.context,
            )

        self.assertTrue(switched["scene"]["bankPromoted"])
        self.assertEqual(switched["preparedSongScenes"]["songId"], "song-next")
        self.assertEqual(switched["preparedSongScenes"]["readySlots"], [1])
        self.assertNotIn("drive", [stack[0]["id"] for stack in self.session.pool_preparations[0][0]["primary"]])
        self.assertTrue(second_switch["scene"]["bankPromoted"])
        self.assertEqual(second_switch["scene"]["name"], "Encore")
        self.assertEqual(len(self.session.pool_preparations), 1)
        status = dispatch("runtime.songScenes.status", {}, self.context)[
            "preparedSongScenes"
        ]
        self.assertEqual(status["songId"], "song-encore")
        self.assertTrue(status["poolPreparation"]["atomicHandoff"])

    def test_setlist_bank_rejects_an_unbounded_generation(self) -> None:
        preset = self._preset("Adjacent", "effect")
        with self.assertRaisesRegex(RpcError, "at most 2"):
            dispatch(
                "runtime.songScenes.prepare",
                {
                    "songId": "song-current",
                    "revision": "current-rev",
                    "presetPaths": [],
                    "adjacentScenes": [
                        {
                            "songId": f"song-{index}",
                            "revision": "rev-1",
                            "slot": 1,
                            "presetPath": preset.path,
                        }
                        for index in range(3)
                    ],
                },
                self.context,
            )

    def test_prepared_activation_detaches_recorder_capture_before_scene_lookup(self) -> None:
        clean = self._preset("Clean", "chorus")
        self._prepare([clean.path])
        recorder = object.__new__(Recorder8Bridge)
        recorder._lock = threading.RLock()
        recorder._routing_applied = True
        recorder._input_routing_applied = True
        recorder._routing_source = "post"
        recorder._recorder_ports = mock.Mock(return_value=(["input-left", "input-right"], ["output-left", "output-right"]))
        recorder._disconnect_recorder_inputs = mock.Mock()
        recorder.configure_routing = mock.Mock()
        recorder.shutdown_service = mock.Mock()
        self.context.runtime_services["recorder8"] = recorder

        dispatch(
            "runtime.songScenes.activate",
            {
                "songId": "song-a",
                "revision": "rev-1",
                "slot": 1,
                "applyMidi": False,
                "applyControlOutputs": False,
            },
            self.context,
        )

        # The scene transaction detaches capture once while its loop output
        # remains an independent playback source.
        recorder._disconnect_recorder_inputs.assert_called_once_with(["input-left", "input-right"])
        recorder.configure_routing.assert_called_once()
        self.assertEqual(len(self.session.activations), 1)

    def test_unsaved_current_jam_layout_can_own_a_prepared_bank(self) -> None:
        clean = self._preset("Clean", "chorus")
        owner_id = "current-jam-layout:4feedbee"

        prepared = dispatch(
            "runtime.songScenes.prepare",
            {
                "songId": owner_id,
                "revision": "0-cafef00d",
                "presetPaths": [clean.path, None, None, None, None],
                "deletedSlots": [2, 3, 4, 5],
            },
            self.context,
        )["preparedSongScenes"]

        self.assertEqual(prepared["songId"], owner_id)
        self.assertEqual(prepared["readySlots"], [1])
        activated = dispatch(
            "runtime.songScenes.activate",
            {
                "songId": owner_id,
                "revision": "0-cafef00d",
                "slot": 1,
                "applyMidi": False,
                "applyControlOutputs": False,
            },
            self.context,
        )

        self.assertEqual(activated["scene"]["songId"], owner_id)
        self.assertEqual(activated["scene"]["slot"], 1)
        self.assertEqual(len(self.session.activations), 1)

    def test_mixer_mute_and_phase_are_folded_into_explicit_route_misc(self) -> None:
        muted = self._preset(
            "Muted",
            "drive",
            global_mute=True,
            bus_b_phase_invert=True,
        )
        self._prepare([muted.path])

        dispatch(
            "runtime.songScenes.activate",
            {
                "songId": "song-a",
                "revision": "rev-1",
                "slot": 1,
                "applyMidi": False,
                "applyControlOutputs": False,
            },
            self.context,
        )

        route = self.session.activations[0][0]
        self.assertEqual(route["routeMisc"], 0xC3)
        self.assertTrue(route["globalMute"])
        self.assertTrue(route["busBPhaseInvert"])

    def test_prepared_activation_applies_midi_before_audio_and_ctrl_after(self) -> None:
        preset = self._preset("Lead", "drive")
        self._prepare([preset.path])
        order: list[str] = []

        original_activate = self.session.activate

        def activate(*args, **kwargs):
            order.append("audio")
            return original_activate(*args, **kwargs)

        self.session.activate = activate
        with (
            mock.patch(
                "backend.rpc.send_preset_midi",
                side_effect=lambda *args, **kwargs: order.append("midi") or {"sent": 1},
            ),
            mock.patch(
                "backend.rpc.set_ctrl_outputs",
                side_effect=lambda *args, **kwargs: order.append("ctrl") or {"applied": True},
            ),
        ):
            activated = dispatch(
                "runtime.songScenes.activate",
                {"songId": "song-a", "revision": "rev-1", "slot": 1},
                self.context,
            )

        self.assertEqual(order, ["midi", "audio", "ctrl"])
        self.assertEqual(activated["midi"], {"sent": 1})
        self.assertEqual(activated["ctrlOutputs"], {"applied": True, "skipped": False})
        self.assertGreater(activated["sceneActivation"]["activationId"], 0)
        self.assertEqual(
            set(activated["sceneActivation"]["phaseTimingsMs"]),
            {
                "lookupMs", "midiMs", "audioSessionMs", "audioCommittedMs",
                "ctrlMs", "totalMs",
            },
        )
        self.assertLessEqual(
            activated["sceneActivation"]["phaseTimingsMs"]["audioCommittedMs"],
            activated["sceneActivation"]["phaseTimingsMs"]["totalMs"],
        )

    def test_prepared_activation_correlates_midi_audio_and_ctrl_history(self) -> None:
        preset = self._preset("Lead", "drive")
        self._prepare([preset.path])
        history_path = self.root / "activation-history.jsonl"
        original_activate = self.session.activate

        def send_midi(*args, **kwargs):
            uart_history.append_uart_history("test.midi")
            return {"sent": 1}

        def activate(*args, **kwargs):
            uart_history.append_uart_history("test.audio")
            return original_activate(*args, **kwargs)

        def set_ctrl(*args, **kwargs):
            uart_history.append_uart_history("test.ctrl")
            return {"applied": True}

        with (
            mock.patch.dict(
                "os.environ", {"HOUSTON_UART_HISTORY_LOG": str(history_path)},
            ),
            mock.patch("backend.rpc.send_preset_midi", side_effect=send_midi),
            mock.patch.object(self.session, "activate", side_effect=activate),
            mock.patch("backend.rpc.set_ctrl_outputs", side_effect=set_ctrl),
        ):
            applied = dispatch(
                "runtime.songScenes.activate",
                {"songId": "song-a", "revision": "rev-1", "slot": 1},
                self.context,
            )
            skipped = dispatch(
                "runtime.songScenes.activate",
                {"songId": "song-a", "revision": "rev-1", "slot": 1},
                self.context,
            )
            self.assertTrue(uart_history.flush_uart_history())
            uart_history.append_uart_history("test.unrelated")

        entries = [json.loads(line) for line in history_path.read_text().splitlines()]
        transition_id = applied["sceneActivation"]["transitionId"]
        correlated = [entry for entry in entries if entry.get("transitionId") == transition_id]
        self.assertEqual(
            {entry["event"] for entry in correlated},
            {"test.midi", "test.audio", "test.ctrl", "prepared_scene.activation"},
        )
        for entry in correlated:
            self.assertEqual(entry["activationId"], applied["sceneActivation"]["activationId"])
            self.assertEqual(entry["songId"], "song-a")
            self.assertEqual(entry["revision"], "rev-1")
            self.assertEqual(entry["slot"], 1)
            self.assertEqual(entry["generation"], applied["scene"]["generation"])
            self.assertEqual(entry["equivalenceSignature"], applied["scene"]["equivalenceSignature"])
            self.assertEqual(entry["acceptedMonotonicNs"], applied["sceneActivation"]["acceptedMonotonicNs"])
            self.assertGreaterEqual(entry["monotonicNs"], entry["acceptedMonotonicNs"])
        self.assertEqual(skipped["sceneActivation"]["mode"], "equivalent-noop")
        self.assertNotEqual(skipped["sceneActivation"]["transitionId"], transition_id)
        unrelated = next(entry for entry in entries if entry["event"] == "test.unrelated")
        self.assertNotIn("transitionId", unrelated)

    def test_failed_prepared_lookup_does_not_leak_transition_context(self) -> None:
        history_path = self.root / "activation-history.jsonl"
        with mock.patch.dict(
            "os.environ", {"HOUSTON_UART_HISTORY_LOG": str(history_path)},
        ):
            with self.assertRaises(RpcError):
                dispatch(
                    "runtime.songScenes.activate",
                    {"songId": "unknown-song", "revision": "rev-1", "slot": 1},
                    self.context,
                )
            uart_history.append_uart_history("test.unrelated")
        entry = json.loads(history_path.read_text())
        self.assertEqual(entry["event"], "test.unrelated")
        self.assertNotIn("transitionId", entry)

    def test_exactly_equivalent_slots_skip_all_runtime_work(self) -> None:
        first = self._preset("First", "drive")
        second = self._preset("Second", "drive")
        self._prepare([first.path, second.path])

        with (
            mock.patch(
                "backend.rpc.send_preset_midi",
                return_value={"sent": 1},
            ) as send_midi,
            mock.patch(
                "backend.rpc.set_ctrl_outputs",
                return_value={"applied": True},
            ) as set_ctrl,
        ):
            applied = dispatch(
                "runtime.songScenes.activate",
                {"songId": "song-a", "revision": "rev-1", "slot": 1},
                self.context,
            )
            skipped = dispatch(
                "runtime.songScenes.activate",
                {"songId": "song-a", "revision": "rev-1", "slot": 2},
                self.context,
            )

        self.assertEqual(applied["sceneActivation"]["mode"], "applied")
        self.assertFalse(applied["sceneActivation"]["skipped"])
        self.assertEqual(skipped["sceneActivation"]["mode"], "equivalent-noop")
        self.assertTrue(skipped["sceneActivation"]["skipped"])
        self.assertIn("exactly equivalent", skipped["sceneActivation"]["skipReason"])
        self.assertEqual(skipped["scene"]["slot"], 2)
        self.assertEqual(len(self.session.activations), 1)
        send_midi.assert_called_once()
        set_ctrl.assert_called_once()

    def test_equivalent_preset_across_songs_reuses_pool_and_route(self) -> None:
        clean = self._preset("Clean", "chorus")
        paths = [clean.path]
        self._prepare(paths)
        with (
            mock.patch("backend.rpc.send_preset_midi", return_value={"sent": 1}) as send_midi,
            mock.patch("backend.rpc.set_ctrl_outputs", return_value={"applied": True}) as set_ctrl,
        ):
            first = dispatch(
                "runtime.songScenes.activate",
                {"songId": "song-a", "revision": "rev-1", "slot": 1},
                self.context,
            )
            next_bank = dispatch(
                "runtime.songScenes.prepare",
                {"songId": "song-b", "revision": "rev-1", "presetPaths": paths},
                self.context,
            )["preparedSongScenes"]
            second = dispatch(
                "runtime.songScenes.activate",
                {"songId": "song-b", "revision": "rev-1", "slot": 1},
                self.context,
            )

        self.assertEqual(first["sceneActivation"]["mode"], "applied")
        self.assertTrue(next_bank["poolPreparation"]["skipped"])
        self.assertEqual(len(self.session.pool_preparations), 1)
        self.assertEqual(second["sceneActivation"]["mode"], "equivalent-noop")
        self.assertEqual(len(self.session.activations), 1)
        send_midi.assert_called_once()
        set_ctrl.assert_called_once()

        # A different virtual stack needs a new pool and a real activation.
        lead = self._preset("Lead", "drive")
        dispatch(
            "runtime.songScenes.prepare",
            {"songId": "song-c", "revision": "rev-1", "presetPaths": [lead.path]},
            self.context,
        )
        with (
            mock.patch("backend.rpc.send_preset_midi", return_value={"sent": 1}),
            mock.patch("backend.rpc.set_ctrl_outputs", return_value={"applied": True}),
        ):
            changed = dispatch(
                "runtime.songScenes.activate",
                {"songId": "song-c", "revision": "rev-1", "slot": 1},
                self.context,
            )
        self.assertEqual(changed["sceneActivation"]["mode"], "applied")
        self.assertEqual(len(self.session.pool_preparations), 2)
        self.assertEqual(len(self.session.activations), 2)

    def test_outgoing_midi_difference_prevents_equivalent_noop(self) -> None:
        first = self._preset("First", "drive", midi_out="1,7")
        second = self._preset("Second", "drive", midi_out="1,8")
        self._prepare([first.path, second.path])

        with (
            mock.patch("backend.rpc.send_preset_midi", return_value={"sent": 1}),
            mock.patch("backend.rpc.set_ctrl_outputs", return_value={"applied": True}),
        ):
            first_result = dispatch(
                "runtime.songScenes.activate",
                {"songId": "song-a", "revision": "rev-1", "slot": 1},
                self.context,
            )
            second_result = dispatch(
                "runtime.songScenes.activate",
                {"songId": "song-a", "revision": "rev-1", "slot": 2},
                self.context,
            )

        self.assertEqual(first_result["sceneActivation"]["mode"], "applied")
        self.assertEqual(second_result["sceneActivation"]["mode"], "applied")
        self.assertEqual(len(self.session.activations), 2)

    def test_unchanged_confirmed_ctrl_outputs_skip_only_the_ctrl_write(self) -> None:
        first = self._preset("First", "chorus")
        second = self._preset("Second", "drive")
        self._prepare([first.path, second.path])

        with (
            mock.patch("backend.rpc.send_preset_midi", return_value={"sent": 1}),
            mock.patch(
                "backend.rpc.set_ctrl_outputs",
                return_value={"applied": True},
            ) as set_ctrl,
        ):
            dispatch(
                "runtime.songScenes.activate",
                {"songId": "song-a", "revision": "rev-1", "slot": 1},
                self.context,
            )
            second_result = dispatch(
                "runtime.songScenes.activate",
                {"songId": "song-a", "revision": "rev-1", "slot": 2},
                self.context,
            )

        self.assertEqual(second_result["sceneActivation"]["mode"], "applied")
        self.assertTrue(second_result["ctrlOutputs"]["skipped"])
        self.assertIn("already match", second_result["ctrlOutputs"]["skipReason"])
        self.assertEqual(len(self.session.activations), 2)
        set_ctrl.assert_called_once()

    def test_runtime_ctrl_edit_invalidates_equivalence_and_ctrl_skip_caches(self) -> None:
        preset = self._preset("Lead", "drive")
        self._prepare([preset.path])

        with (
            mock.patch("backend.rpc.send_preset_midi", return_value={"sent": 1}),
            mock.patch(
                "backend.rpc.set_ctrl_outputs",
                return_value={"applied": True},
            ) as set_ctrl,
        ):
            first = dispatch(
                "runtime.songScenes.activate",
                {"songId": "song-a", "revision": "rev-1", "slot": 1},
                self.context,
            )
            dispatch(
                "runtime.ctrlOutputs.set",
                {"ctrl1Closed": False, "ctrl2Closed": True},
                self.context,
            )
            restored = dispatch(
                "runtime.songScenes.activate",
                {"songId": "song-a", "revision": "rev-1", "slot": 1},
                self.context,
            )

        self.assertEqual(first["sceneActivation"]["mode"], "applied")
        self.assertEqual(restored["sceneActivation"]["mode"], "applied")
        self.assertEqual(len(self.session.activations), 2)
        self.assertFalse(restored["ctrlOutputs"]["skipped"])
        self.assertEqual(set_ctrl.call_count, 3)

    def test_superseded_audio_scene_does_not_apply_stale_ctrl_outputs(self) -> None:
        preset = self._preset("Lead", "drive", ctrl1_closed=True)
        self._prepare([preset.path])
        self.session.superseded = True

        with (
            mock.patch("backend.rpc.send_preset_midi", return_value={"sent": 1}),
            mock.patch("backend.rpc.set_ctrl_outputs") as set_ctrl,
        ):
            result = dispatch(
                "runtime.songScenes.activate",
                {"songId": "song-a", "revision": "rev-1", "slot": 1},
                self.context,
            )

        self.assertTrue(result["superseded"])
        self.assertEqual(result["sceneActivation"]["mode"], "superseded")
        self.assertNotIn("audioCommittedMs", result["sceneActivation"]["phaseTimingsMs"])
        self.assertTrue(result["ctrlOutputs"]["skipped"])
        self.assertEqual(result["ctrlOutputs"]["skipReason"], "audio scene was superseded")
        set_ctrl.assert_not_called()

    def test_ctrl_failure_clears_confirmed_target_and_retries(self) -> None:
        first = self._preset("First", "chorus", ctrl1_closed=True)
        second = self._preset("Second", "drive", ctrl1_closed=False)
        self._prepare([first.path, second.path])
        ctrl_attempts = 0

        def set_ctrl(*args, **kwargs):
            nonlocal ctrl_attempts
            ctrl_attempts += 1
            if ctrl_attempts == 2:
                raise RuntimeError("relay unavailable")
            return {"applied": True}

        with (
            mock.patch("backend.rpc.send_preset_midi", return_value={"sent": 1}),
            mock.patch("backend.rpc.set_ctrl_outputs", side_effect=set_ctrl),
        ):
            dispatch(
                "runtime.songScenes.activate",
                {"songId": "song-a", "revision": "rev-1", "slot": 1},
                self.context,
            )
            failed = dispatch(
                "runtime.songScenes.activate",
                {"songId": "song-a", "revision": "rev-1", "slot": 2},
                self.context,
            )
            retried = dispatch(
                "runtime.songScenes.activate",
                {"songId": "song-a", "revision": "rev-1", "slot": 2},
                self.context,
            )

        self.assertIn("relay unavailable", failed["warnings"][0])
        self.assertFalse(retried["ctrlOutputs"]["skipped"])
        self.assertEqual(ctrl_attempts, 3)

    def test_new_generation_cannot_reuse_previous_equivalence_record(self) -> None:
        preset = self._preset("Clean", "chorus")
        self._prepare([preset.path], revision="rev-1")

        with (
            mock.patch("backend.rpc.send_preset_midi", return_value={"sent": 1}),
            mock.patch("backend.rpc.set_ctrl_outputs", return_value={"applied": True}),
        ):
            dispatch(
                "runtime.songScenes.activate",
                {"songId": "song-a", "revision": "rev-1", "slot": 1},
                self.context,
            )
            self._prepare([preset.path], revision="rev-2")
            activated = dispatch(
                "runtime.songScenes.activate",
                {"songId": "song-a", "revision": "rev-2", "slot": 1},
                self.context,
            )

        self.assertEqual(activated["sceneActivation"]["mode"], "applied")
        self.assertEqual(len(self.session.activations), 2)

    def test_degraded_bank_keeps_ready_slots_and_rejects_failed_slot(self) -> None:
        clean = self._preset("Clean", "chorus")
        missing = self.root / "presets" / "missing" / "preset.json"

        prepared = self._prepare([clean.path, str(missing)])["preparedSongScenes"]

        self.assertEqual(prepared["state"], "degraded")
        self.assertEqual(prepared["readySlots"], [1])
        self.assertEqual(prepared["errors"][0]["slot"], 2)
        with self.assertRaisesRegex(RpcError, "prepared slot 2 is unavailable"):
            dispatch(
                "runtime.songScenes.activate",
                {
                    "songId": "song-a",
                    "revision": "rev-1",
                    "slot": 2,
                    "applyMidi": False,
                    "applyControlOutputs": False,
                },
                self.context,
            )

    def test_pool_preparation_failure_keeps_previous_bank_installed(self) -> None:
        preset = self._preset("Clean", "chorus")
        first = self._prepare([preset.path], revision="rev-1")["preparedSongScenes"]
        self.assertTrue(first["poolReady"])
        self.context.prepared_song_scenes.mark_runtime_dirty(resident_pool_dirty=True)

        with mock.patch.object(
            self.session,
            "prepare_song_pool",
            side_effect=RuntimeError("pool sync failed"),
        ):
            failed = self._prepare([preset.path], revision="rev-2")[
                "preparedSongScenes"
            ]

        self.assertEqual(failed["state"], "degraded")
        self.assertFalse(failed["poolReady"])
        self.assertEqual(failed["readySlots"], [])
        self.assertEqual(failed["compiledReadySlots"], [1])
        self.assertIn("pool sync failed", failed["errors"][-1]["error"])
        status = dispatch("runtime.songScenes.status", {}, self.context)[
            "preparedSongScenes"
        ]
        self.assertEqual(status["revision"], "rev-1")
        self.assertTrue(status["poolReady"])

    def test_revision_and_selector_guard_against_stale_activate_or_clear(self) -> None:
        preset = self._preset("Clean", "chorus")
        self._prepare([preset.path], revision="rev-2")

        with self.assertRaisesRegex(RpcError, "prepared revision mismatch"):
            dispatch(
                "runtime.songScenes.activate",
                {"songId": "song-a", "revision": "rev-1", "slot": 1},
                self.context,
            )
        stale_clear = dispatch(
            "runtime.songScenes.clear",
            {"songId": "song-a", "revision": "rev-1"},
            self.context,
        )
        self.assertFalse(stale_clear["cleared"])
        self.assertEqual(stale_clear["preparedSongScenes"]["revision"], "rev-2")

        current_clear = dispatch(
            "runtime.songScenes.clear",
            {"songId": "song-a", "revision": "rev-2"},
            self.context,
        )
        self.assertTrue(current_clear["cleared"])
        self.assertEqual(current_clear["preparedSongScenes"]["state"], "empty")

    def test_referenced_preset_save_invalidates_the_bank(self) -> None:
        preset = self._preset("Clean", "chorus")
        self._prepare([preset.path])
        changed_channels = Mixer.runtime_default_channels()
        changed_channels[2]["level"] = 61
        saved_payload = Preset.load(preset.path).to_library_dict()
        saved_payload["mixer"] = {
            "schema_version": "2.0",
            "channels": changed_channels,
        }

        dispatch(
            "object.save",
            {
                "type": "Preset",
                "path": preset.path,
                "payload": saved_payload,
            },
            self.context,
        )

        status = dispatch("runtime.songScenes.status", {}, self.context)[
            "preparedSongScenes"
        ]
        self.assertEqual(status["state"], "empty")
        self.assertEqual(status["clearReason"], "Preset saved")

        # Saving only the mixer changes the scene target, not the resident
        # plugin pool. Rebuilding it here rewrites the currently audible
        # Guitarix parameters before another preset is selected.
        rebuilt = self._prepare([preset.path], revision="rev-2")["preparedSongScenes"]
        self.assertTrue(rebuilt["poolPreparation"]["skipped"])
        self.assertEqual(len(self.session.pool_preparations), 1)
        with (
            mock.patch("backend.rpc.send_preset_midi", return_value={"sent": 1}),
            mock.patch("backend.rpc.set_ctrl_outputs", return_value={"applied": True}),
        ):
            activated = dispatch(
                "runtime.songScenes.activate",
                {"songId": "song-a", "revision": "rev-2", "slot": 1},
                self.context,
            )
        self.assertEqual(activated["sceneActivation"]["mode"], "applied")
        self.assertEqual(
            self.session.activations[-1][0]["mixerTargets"][0]["attenuationDb"],
            23.4,
        )

        self.context.prepared_song_scenes.mark_runtime_dirty(resident_pool_dirty=True)
        refreshed = self._prepare([preset.path], revision="rev-3")["preparedSongScenes"]
        self.assertFalse(refreshed["poolPreparation"].get("skipped", False))
        self.assertEqual(len(self.session.pool_preparations), 2)

    def test_amp_asset_rename_invalidates_the_current_song_bank(self) -> None:
        preset = self._preset("Clean", "chorus")
        self._prepare([preset.path])
        ir_path = self.root / "IR" / "cab.wav"
        ir_path.parent.mkdir(parents=True)
        ir_path.write_bytes(b"RIFF----WAVE")

        dispatch(
            "catalog.ampAsset.rename",
            {"kind": "ir", "path": str(ir_path), "name": "renamed-cab"},
            self.context,
        )

        status = dispatch("runtime.songScenes.status", {}, self.context)[
            "preparedSongScenes"
        ]
        self.assertEqual(status["state"], "empty")
        self.assertEqual(status["clearReason"], "Amp asset renamed")

    def test_invalidation_clears_the_previous_equivalence_record(self) -> None:
        preset = self._preset("Clean", "chorus")
        self._prepare([preset.path])
        with (
            mock.patch("backend.rpc.send_preset_midi", return_value={"sent": 1}),
            mock.patch("backend.rpc.set_ctrl_outputs", return_value={"applied": True}),
        ):
            dispatch(
                "runtime.songScenes.activate",
                {"songId": "song-a", "revision": "rev-1", "slot": 1},
                self.context,
            )

        dispatch(
            "object.save",
            {
                "type": "Preset",
                "path": preset.path,
                "payload": Preset.load(preset.path).to_library_dict(),
            },
            self.context,
        )
        self._prepare([preset.path])
        with (
            mock.patch("backend.rpc.send_preset_midi", return_value={"sent": 1}),
            mock.patch("backend.rpc.set_ctrl_outputs", return_value={"applied": True}),
        ):
            activated = dispatch(
                "runtime.songScenes.activate",
                {"songId": "song-a", "revision": "rev-1", "slot": 1},
                self.context,
            )

        self.assertEqual(activated["sceneActivation"]["mode"], "applied")
        self.assertEqual(len(self.session.activations), 2)

    def test_song_metadata_save_retains_bank_but_assignment_change_invalidates(self) -> None:
        clean = self._preset("Clean", "chorus")
        lead = self._preset("Lead", "drive")
        song_path = self.root / "songs" / "set-opener.json"
        song = Song(
            name="Set Opener",
            path=song_path,
            preset_paths=[clean.path, lead.path],
            deleted_slots=[5],
        )
        song.save()
        dispatch(
            "runtime.songScenes.prepare",
            {
                "songId": song.song_id,
                "revision": 4,
                "songPath": str(song_path),
            },
            self.context,
        )

        unchanged = Song.load(song_path).to_library_dict()
        unchanged["notes"] = "UI-only update"
        dispatch(
            "object.save",
            {"type": "Song", "path": str(song_path), "payload": unchanged},
            self.context,
        )
        self.assertEqual(
            dispatch("runtime.songScenes.status", {}, self.context)[
                "preparedSongScenes"
            ]["state"],
            "ready",
        )

        changed = Song.load(song_path).to_library_dict()
        changed["deleted_slots"] = [2, 5]
        changed["deletedSlots"] = [2, 5]
        dispatch(
            "object.save",
            {"type": "Song", "path": str(song_path), "payload": changed},
            self.context,
        )
        self.assertEqual(
            dispatch("runtime.songScenes.status", {}, self.context)[
                "preparedSongScenes"
            ]["state"],
            "empty",
        )

    def test_song_save_reconciles_a_bank_prepared_from_ui_paths_by_song_id(self) -> None:
        clean = self._preset("Clean", "chorus")
        song_path = self.root / "songs" / "ui-owned.json"
        song = Song(
            name="UI Owned",
            path=song_path,
            preset_paths=[clean.path],
        )
        song.save()
        dispatch(
            "runtime.songScenes.prepare",
            {
                "songId": song.song_id,
                "revision": "ui-1",
                "presetPaths": [clean.path],
            },
            self.context,
        )

        unchanged = Song.load(song_path).to_library_dict()
        unchanged["notes"] = "Selection metadata only"
        dispatch(
            "object.save",
            {"type": "Song", "path": str(song_path), "payload": unchanged},
            self.context,
        )
        self.assertEqual(
            dispatch("runtime.songScenes.status", {}, self.context)[
                "preparedSongScenes"
            ]["state"],
            "ready",
        )

        changed = Song.load(song_path).to_library_dict()
        changed["deleted_slots"] = [1]
        changed["deletedSlots"] = [1]
        dispatch(
            "object.save",
            {"type": "Song", "path": str(song_path), "payload": changed},
            self.context,
        )
        self.assertEqual(
            dispatch("runtime.songScenes.status", {}, self.context)[
                "preparedSongScenes"
            ]["state"],
            "empty",
        )

    def test_slower_older_prepare_cannot_replace_a_newer_revision(self) -> None:
        bank = PreparedSongSceneBank()
        old_started = threading.Event()
        release_old = threading.Event()
        results: dict[str, dict] = {}

        def merged(name: str) -> dict:
            return {
                "name": name,
                "route_state": {
                    "route_iov": 0x5A,
                    "route_slots": 1,
                    "route_misc": 0xC0,
                },
            }

        def canonical(route: dict) -> dict:
            return {
                "routeIov": route["route_iov"],
                "routeSlots": route["route_slots"],
                "routeMisc": route["route_misc"],
            }

        def prepare_old() -> None:
            def load_old(_path: str) -> dict:
                old_started.set()
                self.assertTrue(release_old.wait(timeout=2))
                return merged("Old")

            results["old"] = bank.prepare(
                song_id="song-a",
                revision=1,
                preset_paths=[self.root / "old.json"],
                deleted_slots=[],
                song_path="",
                load_preset=load_old,
                canonicalise_route=canonical,
            )

        thread = threading.Thread(target=prepare_old)
        thread.start()
        self.assertTrue(old_started.wait(timeout=2))
        results["new"] = bank.prepare(
            song_id="song-a",
            revision=2,
            preset_paths=[self.root / "new.json"],
            deleted_slots=[],
            song_path="",
            load_preset=lambda _path: merged("New"),
            canonicalise_route=canonical,
        )
        release_old.set()
        thread.join(timeout=2)

        self.assertFalse(thread.is_alive())
        self.assertFalse(results["new"]["superseded"])
        self.assertTrue(results["old"]["superseded"])
        self.assertEqual(bank.status()["revision"], 2)


if __name__ == "__main__":
    unittest.main()
