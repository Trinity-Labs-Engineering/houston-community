from __future__ import annotations

from copy import deepcopy
import json
from pathlib import Path
from threading import Event, Thread
import tempfile
import unittest
from unittest import mock

from backend.control_queue import LatestValueDispatcher
from backend.rpc import BackendContext, RpcError, dispatch
from backend import rpc as backend_rpc
from backend.ws import _is_json_rpc_notification
from models.objects.base.lib.virtual_config import VirtualConfig
from models.objects.base.lib.pytarix.models import _board_engine as board_engine
from models.objects.base.lib.pytarix.models._board_engine import Pedalboard
from models.objects.base.lib.pytarix.models.pedals.pot import Pot
from models.objects.base.lib.pytarix.models.pedals.rpc.rpc import (
    RpcProtocolError,
    RpcRemoteError,
    RpcResult,
    RpcSocket,
    RpcTransportError,
)
from models.objects.base.lib.pytarix.models.pedals.rpc import gtx
from models.objects.base.lib.pytarix.models.pedals.rpc.gtx import NullRpcSocket


_LIVE_FIXED_AMP_PARAMETER_IDS = frozenset(
    {
        "mnam.on_off",
        "ui.mnam",
        "mrtneural.on_off",
        "ui.mrtneural",
        "mnam.position",
        "mnam.mix",
        "ui.amp.tonestack",
        "amp.tonestack.position",
        "amp.tonestack.on_off",
        "ampstack.on_off",
        "tube.select",
        "ui.jconv_mono",
        "jconv_mono.position",
        "jconv_mono.on_off",
        "noise_gate.position",
        "amp.bass_boost.position",
        "ui.antyfizz",
        "antyfizz.position",
        "noise_gate.on_off",
        "amp.highgain",
        "amp.bass_boost.on_off",
        "amp.feed_on_off",
        "antyfizz.on_off",
        "mnam.falist",
        "mnam.fblist",
        "gxdistortion.wet_dry",
        "gxdistortion.drive",
        "amp2.stage2.gain1",
        "amp.tonestack.Treble",
        "amp.tonestack.Middle",
        "amp.tonestack.Bass",
        "amp.out_master",
        "amp2.stage1.Pregain",
        "amp.wet_dry",
        "mnam.input",
        "mnam.inputb",
        *(f"mnam.tone_{slot}_{band}" for slot in ("a", "b") for band in ("bass", "middle", "treble")),
        *(f"{prefix}.tone_{band}" for prefix in ("jconv_mono", "cab") for band in ("bass", "middle", "treble")),
        "mnam.cdelay",
        "mnam.output",
        "jconv_mono.gain",
        "jconv_mono.wet_dry",
        "ui.gain",
        "gain.position",
        "gain.gain",
        "gain.on_off",
        "gain.scene_resident",
    }
)
_LEGACY_NOOP_PARAMETER_IDS = frozenset(
    {
        "ui.gxdistortion",
        "gxdistortion.position",
        "gxdistortion.on_off",
        "ui.noise_gate",
        "ui.bassbooster",
        "bassbooster.position",
        "ui.amp.bass_boost",
    }
)
_AMP_SCENE_RESIDENT_PARAMETER_IDS = frozenset(
    f"{prefix}.scene_resident"
    for prefix in board_engine.AMP_SCENE_RESIDENT_PREFIXES
)
_TEST_ECHO_PARAMETER_IDS = frozenset(
    {"ui.echo", "echo.position", "echo.on_off", "echo.time", "echo.scene_resident"}
)
_TEST_NAM_PARAMETER_IDS = frozenset({"nam.tone_bass", "nam.tone_middle", "nam.tone_treble"}) | frozenset(
    {
        "ui.nam",
        "nam.position",
        "nam.on_off",
        "nam.input",
        "nam.output",
        "nam.flist",
        "nam.scene_resident",
    }
)


class _RecordingSocket:
    def __init__(self) -> None:
        self.notifications: list[tuple[str, list[object]]] = []
        self.requests: list[tuple[str, list[object]]] = []

    def notify(self, method: str, params: list[object]) -> None:
        self.notifications.append((method, list(params)))

    def request(self, method: str, params: list[object]):
        self.requests.append((method, list(params)))
        if method in {"set_scene", "set_scene_muted"}:
            for parameter_name, value in zip(params[::2], params[1::2]):
                self.notify("set", [parameter_name, value])
            return RpcResult(
                len(self.requests),
                {
                    "applied": len(params) // 2,
                    "topologyChanged": False,
                    "chainCommitted": False,
                    "chainSettled": True,
                    "rampSuppressed": False,
                },
            )
        raise AssertionError("metadata construction must not read Guitarix")


class _LiveParameterContractSocket(_RecordingSocket):
    def __init__(self, valid_parameter_ids: set[str] | frozenset[str]) -> None:
        super().__init__()
        self.valid_parameter_ids = frozenset(valid_parameter_ids)
        # Match the generation-scoped catalogue exposed by a real connection,
        # so these fixtures exercise Houston's production preflight as well as
        # the strict fake below.
        self.parameter_ids = self.valid_parameter_ids

    def request(self, method: str, params: list[object]):
        if method in {"set_scene", "set_scene_muted"}:
            emitted_ids = {str(parameter_name) for parameter_name in params[::2]}
            unknown_ids = emitted_ids - self.valid_parameter_ids
            if unknown_ids:
                raise AssertionError(
                    f"set_scene contains IDs absent from the live Guitarix contract: {sorted(unknown_ids)}"
                )
        return super().request(method, params)


class _PreparedMnamSocket(_RecordingSocket):
    connection_generation = 1

    def __init__(self, model_directory: Path, entries: list[str]) -> None:
        super().__init__()
        directory = str(model_directory.resolve())
        self.values: dict[str, object] = {
            "mnam.loadapath": directory,
            "mnam.loadbpath": directory,
            "mnam.falist": 0,
            "mnam.fblist": 0,
            "mnam.loadafile": "None",
            "mnam.loadbfile": "None",
        }
        self.file_lists = {
            "mnam.falist": list(entries),
            "mnam.fblist": list(entries),
        }

    def _update_loaded_files(self) -> None:
        for slot_parameters in board_engine.MNAM_FILE_SLOT_PARAMETERS.values():
            list_parameter = slot_parameters["fileList"]
            load_path_parameter = slot_parameters["loadPath"]
            loaded_file_parameter = slot_parameters["loadedFile"]
            try:
                index = int(float(self.values.get(list_parameter, 0)))
            except (TypeError, ValueError):
                index = 0
            entries = self.file_lists[list_parameter]
            entry = entries[index] if 0 < index < len(entries) else "None"
            self.values[loaded_file_parameter] = (
                str(Path(str(self.values[load_path_parameter])) / entry)
                if entry != "None"
                else "None"
            )

    def request(self, method: str, params: list[object], *, timeout_seconds=None):
        del timeout_seconds
        self.requests.append((method, list(params)))
        if method == "prepare_mnam_models":
            requested = (len(params) - 1) // 3
            return RpcResult(
                len(self.requests),
                {
                    "requested": requested,
                    "activeHits": 0,
                    "cacheHits": 0,
                    "loaded": requested,
                    "capacity": 8,
                    "hostSampleRate": 48000,
                    "rapidSwitchReady": True,
                },
            )
        if method == "get":
            name = str(params[0])
            return RpcResult(len(self.requests), {name: self.values.get(name)})
        if method == "get_file_list":
            return RpcResult(
                len(self.requests),
                list(self.file_lists[str(params[0])]),
            )
        if method in {"set_scene", "set_scene_muted"}:
            self.values.update(zip(params[::2], params[1::2]))
            self._update_loaded_files()
            return RpcResult(
                len(self.requests),
                {
                    "applied": len(params) // 2,
                    "topologyChanged": False,
                    "chainCommitted": False,
                    "chainSettled": True,
                    "rampSuppressed": method == "set_scene_muted",
                    "gainSmoothersSnapped": method == "set_scene_muted",
                    "gainSmoothersPreset": method == "set_scene_muted",
                    "gainSmoothersSettled": True,
                },
            )
        raise AssertionError(f"unexpected RPC method {method!r}")


class _RawSocket:
    def __init__(self) -> None:
        self.sent: list[bytes] = []
        self.responses: list[bytes] = []
        self.timeout = 0.0

    def settimeout(self, value: float) -> None:
        self.timeout = value

    def connect(self, address) -> None:
        self.address = address

    def close(self) -> None:
        return None

    def sendall(self, payload: bytes) -> None:
        self.sent.append(payload)
        request = json.loads(payload.decode("utf-8"))
        if "id" in request:
            self.responses.append(
                (json.dumps({"jsonrpc": "2.0", "id": request["id"], "result": {"ok": request["id"]}}) + "\n").encode(
                    "utf-8"
                )
            )

    def recv(self, size: int) -> bytes:
        del size
        return self.responses.pop(0) if self.responses else b""


class ControlPlanePerformanceTests(unittest.TestCase):
    @staticmethod
    def _a2_config(channels: int) -> dict[str, object]:
        inactive_film = {"active": False, "shift": True, "groups": 1}
        layer = {
            "input_size": 1,
            "condition_size": 1,
            "channels": channels,
            "bottleneck": channels,
            "kernel_sizes": list(board_engine._A2_KERNEL_SIZES),
            "dilations": list(board_engine._A2_DILATIONS),
            "activation": [
                {"type": "LeakyReLU", "negative_slope": 0.01}
                for _ in board_engine._A2_KERNEL_SIZES
            ],
            "gating_mode": ["none" for _ in board_engine._A2_KERNEL_SIZES],
            "secondary_activation": [None for _ in board_engine._A2_KERNEL_SIZES],
            "head": {"out_channels": 1, "kernel_size": 16, "bias": True},
            "head1x1": {"active": False, "out_channels": 1, "groups": 1},
            "layer1x1": {"active": True, "groups": 1},
            "groups_input": 1,
            "groups_input_mixin": 1,
        }
        for key in (
            "conv_pre_film",
            "conv_post_film",
            "input_mixin_pre_film",
            "input_mixin_post_film",
            "activation_pre_film",
            "activation_post_film",
            "layer1x1_post_film",
            "head1x1_post_film",
        ):
            layer[key] = dict(inactive_film)
        return {"layers": [layer], "head_scale": 0.01}

    def test_pot_construction_does_not_read_and_first_write_is_not_suppressed(self) -> None:
        sock = _RecordingSocket()
        pot = Pot("Gain", "amp.gain", "Pot", 0.0, 1.0, initial_value=0.5, sock=sock)

        self.assertEqual(sock.requests, [])
        pot.set_val(0.5)
        self.assertEqual(len(sock.notifications), 1)
        pot.set_val(0.5)
        self.assertEqual(len(sock.notifications), 1)

    def test_failed_pot_write_does_not_poison_duplicate_cache(self) -> None:
        pot = Pot("Gain", "amp.gain", "Pot", 0.0, 1.0, initial_value=0.5, sock=NullRpcSocket())

        with self.assertRaisesRegex(ConnectionError, "unavailable"):
            pot.set_val(0.5)

        self.assertFalse(pot._value_known)
        with self.assertRaisesRegex(ConnectionError, "unavailable"):
            pot.set_val(0.5)
        self.assertFalse(pot._value_known)

    def test_pot_can_mirror_acknowledged_transport_without_sending(self) -> None:
        sock = _RecordingSocket()
        pot = Pot("Gain", "amp.gain", "Pot", 0.0, 1.0, initial_value=0.25, sock=sock)

        actual = pot.mirror_val(0.75)

        self.assertEqual(sock.notifications, [])
        self.assertTrue(pot._value_known)
        self.assertAlmostEqual(pot.get_actual_val(), actual)
        pot.set_val(0.75)
        self.assertEqual(sock.notifications, [])
        pot.set_val(0.25)
        self.assertEqual(len(sock.notifications), 1)

    def test_acknowledged_amp_batch_mirrors_controller_duplicate_cache(self) -> None:
        sock = _RecordingSocket()
        board = Pedalboard(enable_runtime=True, sock=sock)
        controller = board._ensure_amp_controller("")
        self.assertIsNotNone(controller)
        assert controller is not None
        parameter_name = "amp2.stage2.gain1"
        old_value = controller.mirror_pot_value(parameter_name, -3.0)
        expected_value = controller.quantize_pot_value(parameter_name, 2.0)

        board._begin_scene_parameter_transaction()
        board._set_amp_head_parameter(parameter_name, 2.0, controller=controller)
        self.assertAlmostEqual(
            controller.pots_by_gtx_name[parameter_name].get_actual_val(),
            old_value,
        )
        board._finish_scene_parameter_transaction()

        self.assertAlmostEqual(
            controller.pots_by_gtx_name[parameter_name].get_actual_val(),
            expected_value,
        )
        self.assertAlmostEqual(controller.parameters["gain"], expected_value)
        sock.notifications.clear()
        controller.set_pot(parameter_name, 2.0)
        self.assertEqual(sock.notifications, [])
        controller.set_pot(parameter_name, -3.0)
        self.assertEqual(len(sock.notifications), 1)
        self.assertEqual(sock.notifications[0][1][0], parameter_name)

    def test_rejected_amp_batch_does_not_mirror_controller_cache(self) -> None:
        class MalformedAckSocket(_RecordingSocket):
            def request(self, method: str, params: list[object]):
                self.requests.append((method, list(params)))
                return RpcResult(12, {"applied": len(params) // 2})

        sock = MalformedAckSocket()
        board = Pedalboard(enable_runtime=True, sock=sock)
        controller = board._ensure_amp_controller("")
        self.assertIsNotNone(controller)
        assert controller is not None
        parameter_name = "amp2.stage2.gain1"
        old_value = controller.mirror_pot_value(parameter_name, -3.0)

        board._begin_scene_parameter_transaction()
        board._set_amp_head_parameter(parameter_name, 2.0, controller=controller)
        try:
            with self.assertRaisesRegex(RpcProtocolError, "must be boolean"):
                board._finish_scene_parameter_transaction()
        finally:
            board._abort_scene_parameter_transaction()

        self.assertAlmostEqual(
            controller.pots_by_gtx_name[parameter_name].get_actual_val(),
            old_value,
        )
        self.assertAlmostEqual(controller.parameters["gain"], old_value)

    def test_fixed_amp_scene_batches_match_live_parameter_contract(self) -> None:
        sock = _LiveParameterContractSocket(_LIVE_FIXED_AMP_PARAMETER_IDS)
        board = Pedalboard(enable_runtime=True, sock=sock)

        board.sync(
            [
                {
                    "id": "amp-contract",
                    "name": "Contract Amp",
                    "type": "amp",
                    "instance_id": "amp-contract-1",
                    "enabled": True,
                    "metadata": {
                        "amp_stage_config": {
                            "head": {"tubeIndex": 0},
                            "nam": {"enabled": False},
                            "ir": {"enabled": False},
                        }
                    },
                    "parameter_defs": [
                        {
                            "key": "drive_mix",
                            "gtx_name": "gxdistortion.wet_dry",
                            "min": 0.0,
                            "max": 100.0,
                        },
                        {
                            "key": "drive",
                            "gtx_name": "gxdistortion.drive",
                            "min": 0.0,
                            "max": 1.0,
                        },
                    ],
                    "parameters": {"drive_mix": 33.0, "drive": 0.3},
                }
            ]
        )

        emitted_ids = {
            str(parameter_name)
            for method, params in sock.requests
            if method == "set_scene"
            for parameter_name in params[::2]
        }
        self.assertFalse(emitted_ids - _LIVE_FIXED_AMP_PARAMETER_IDS)
        self.assertFalse(emitted_ids & _LEGACY_NOOP_PARAMETER_IDS)
        self.assertTrue(
            {"gxdistortion.drive", "gxdistortion.wet_dry"}.issubset(emitted_ids)
        )
        self.assertTrue(
            {
                "noise_gate.position",
                "amp.bass_boost.position",
                "ui.antyfizz",
            }.issubset(emitted_ids)
        )

    def test_legacy_noop_ids_cannot_enter_set_scene_batch(self) -> None:
        sock = _LiveParameterContractSocket({"gxdistortion.drive"})
        board = Pedalboard(enable_runtime=True, sock=sock)

        self.assertEqual(
            board_engine.LEGACY_NOOP_GTX_PARAMETER_IDS,
            _LEGACY_NOOP_PARAMETER_IDS,
        )
        board._begin_scene_parameter_transaction()
        for parameter_name in sorted(_LEGACY_NOOP_PARAMETER_IDS):
            board._notify_set(parameter_name, 1)
        board._notify_set("gxdistortion.drive", 0.3)
        board._finish_scene_parameter_transaction()

        self.assertEqual(
            sock.requests,
            [("set_scene", ["gxdistortion.drive", 0.3])],
        )

    def test_low_high_pass_uses_explicit_rack_lifecycle_prefix(self) -> None:
        dsp_parameter_ids = {
            "low_high_pass.lhc.high_freq",
            "low_high_pass.lhc.low_freq",
            "low_high_pass.lhp.high_freq",
            "low_high_pass.lhp.low_freq",
        }
        lifecycle_parameter_ids = {
            "ui.low_highpass",
            "low_highpass.position",
            "low_highpass.on_off",
        }
        sock = _LiveParameterContractSocket(
            _LIVE_FIXED_AMP_PARAMETER_IDS
            | dsp_parameter_ids
            | lifecycle_parameter_ids
        )
        with mock.patch.object(board_engine, "_PROCESS_PEDAL_CATALOG", None):
            board = Pedalboard(enable_runtime=True, sock=sock)
            catalog_entry = next(
                entry
                for entry in board.get_virtual_pedal_library()
                if entry["name"] == "Low/High Pass Filter"
            )
            self.assertEqual(
                catalog_entry["metadata"]["runtime_gtx_prefix"],
                "low_highpass",
            )
            board.sync(
                [
                    {
                        **catalog_entry,
                        "instance_id": "low-high-pass-1",
                        "enabled": True,
                    }
                ]
            )

        emitted_ids = {
            str(parameter_name)
            for method, params in sock.requests
            if method == "set_scene"
            for parameter_name in params[::2]
        }
        self.assertTrue(dsp_parameter_ids.issubset(emitted_ids))
        self.assertTrue(lifecycle_parameter_ids.issubset(emitted_ids))
        self.assertFalse(
            {
                "ui.low_high_pass",
                "low_high_pass.position",
                "low_high_pass.on_off",
            }
            & emitted_ids
        )

        sock.notifications.clear()
        board.reset_runtime_state()
        reset_ids = {str(params[0]) for _, params in sock.notifications}
        self.assertIn("ui.low_highpass", reset_ids)
        self.assertIn("low_highpass.on_off", reset_ids)
        self.assertNotIn("ui.low_high_pass", reset_ids)
        self.assertNotIn("low_high_pass.on_off", reset_ids)

    def test_known_effect_prefixes_cover_the_complete_catalogue(self) -> None:
        with mock.patch.object(board_engine, "_PROCESS_PEDAL_CATALOG", None):
            board = Pedalboard()
            effects = [
                entry
                for entry in board.get_virtual_pedal_library()
                if str(entry.get("type") or "").strip().lower() != "amp"
            ]
            prefixes = board._known_effect_prefixes()

        self.assertTrue(
            {
                "compressor",
                "abgate",
                "delay",
                "echo",
                "reversedelay",
                "freeverb",
                "chorus_mono",
                "astrofuzz",
                "ts9sim",
                "low_highpass",
                "mnam",
            }.issubset(prefixes)
        )
        # The Muff and Percolator voicings deliberately share their DSP module.
        by_prefix = {}
        for entry in effects:
            by_prefix.setdefault(entry["metadata"]["runtime_gtx_prefix"], set()).add(entry["id"])
        self.assertEqual(
            {prefix: ids for prefix, ids in by_prefix.items() if len(ids) > 1},
            {
                "audition_muff": {
                    "fuzz-muff-laboratory-1-stage", "fuzz-muff-laboratory-2-stages",
                    "fuzz-muff-laboratory-3-stages", "fuzz-muff-laboratory-4-stages",
                },
                "audition_percolator": {
                    "fuzz-harmonic-percolator-stock", "fuzz-harmonic-percolator-alternate",
                },
            },
        )
        self.assertEqual(
            prefixes,
            set(by_prefix) | {"graphiceq", "loop_input_gate", "inline_ir"} | set(board_engine.amp_models.MODEL_MODULES)
            | set(board_engine.STANDALONE_NAM_FILE_PARAMETERS),
        )
        self.assertTrue(
            all(entry["metadata"].get("runtime_gtx_prefix") for entry in effects)
        )
        self.assertNotIn("None", prefixes)

    def test_runtime_claim_scrubs_every_live_catalog_effect_before_materialising(self) -> None:
        sock = _RecordingSocket()
        sock.parameter_ids = (
            _LIVE_FIXED_AMP_PARAMETER_IDS
            | _AMP_SCENE_RESIDENT_PARAMETER_IDS
            | {
                "ui.echo",
                "echo.on_off",
                "echo.scene_resident",
                "ui.delay",
                "delay.on_off",
                "delay.scene_resident",
                "ui.astrofuzz",
                "astrofuzz.position",
                "astrofuzz.on_off",
                "astrofuzz.scene_resident",
                "astrofuzz.Attack",
                "snam.on_off",
                "snam.scene_resident",
                "ui.snam",
            }
        )
        board = Pedalboard(enable_runtime=True, sock=sock)
        target = {
            "id": "fuzz-test",
            "name": "Test Fuzz",
            "type": "fuzz",
            "instance_id": "fuzz-song",
            "enabled": True,
            "parameter_defs": [
                {
                    "key": "attack",
                    "gtx_name": "astrofuzz.Attack",
                    "min": 0.0,
                    "max": 1.0,
                }
            ],
            "parameters": {"attack": 0.4},
        }

        board.sync([target], retain_bypassed_plugins=True)

        scene_batches = [
            params
            for method, params in sock.requests
            if method == "set_scene"
        ]
        self.assertEqual(len(scene_batches), 2)
        negative_projection = dict(
            zip(scene_batches[0][::2], scene_batches[0][1::2])
        )
        for prefix in ("echo", "delay", "astrofuzz", "snam"):
            self.assertEqual(negative_projection[f"{prefix}.on_off"], 0)
            self.assertEqual(negative_projection[f"{prefix}.scene_resident"], 0)
            self.assertEqual(negative_projection[f"ui.{prefix}"], 0)

        materialised = dict(zip(scene_batches[1][::2], scene_batches[1][1::2]))
        self.assertEqual(materialised["astrofuzz.on_off"], 1)
        self.assertEqual(materialised["astrofuzz.scene_resident"], 1)
        self.assertEqual(materialised["ui.astrofuzz"], 1)
        self.assertEqual(materialised["astrofuzz.Attack"], 0.4)
        self.assertEqual(board.last_scene_ack["batchCount"], 2)

        # Preset deltas in the claimed song remain true no-ops. A new song can
        # explicitly request the two-phase scrub again without changing that
        # hot-path behaviour.
        sock.requests.clear()
        board.sync([target], retain_bypassed_plugins=True)
        self.assertEqual(sock.requests, [])

        board.sync(
            [target],
            retain_bypassed_plugins=True,
            reconcile_runtime_inventory=True,
        )
        self.assertEqual(
            [method for method, _params in sock.requests],
            ["set_scene", "set_scene"],
        )

        # A full reset must also clear legacy wrappers which have no current
        # catalogue entry and were never part of this Houston process's stack.
        sock.notifications.clear()
        board.reset_runtime_state()
        for name in ("snam.on_off", "snam.scene_resident", "ui.snam"):
            self.assertIn(("set", [name, 0]), sock.notifications)

    def test_catalogue_and_default_construction_perform_zero_runtime_reads(self) -> None:
        sock = _RecordingSocket()
        board = Pedalboard(enable_runtime=True, sock=sock)

        catalogue = board.get_virtual_pedal_library()

        self.assertTrue(catalogue)
        self.assertNotIn("SNAM", {str(pedal.get("name") or "") for pedal in catalogue})
        self.assertEqual(sock.requests, [])
        self.assertEqual(sock.notifications, [])

    def test_synthesized_amp_uses_guitarix_defaults_not_range_midpoints(self) -> None:
        board = Pedalboard()

        amp = board.ensure_amp_target("virtual-amp-stack-loop1")

        self.assertIsNotNone(amp)
        assert amp is not None
        self.assertEqual(amp.parameters["master"], 0.0)
        self.assertEqual(amp.parameters["gain"], -6.0)
        self.assertEqual(amp.parameters["pre_gain"], -6.0)
        self.assertEqual(amp.parameters["drive_mix"], 100.0)
        self.assertEqual(amp.parameters["drive"], 0.35)

    def test_catalogue_is_built_once_per_process_and_copied_per_board(self) -> None:
        original_builder = Pedalboard._build_catalog_definitions
        builds: list[Pedalboard] = []

        def counted_builder(board: Pedalboard):
            builds.append(board)
            return original_builder(board)

        with mock.patch.object(board_engine, "_PROCESS_PEDAL_CATALOG", None):
            with mock.patch.object(Pedalboard, "_build_catalog_definitions", new=counted_builder):
                first_board = Pedalboard()
                second_board = Pedalboard()
                first = first_board.get_virtual_pedal_library()
                second = second_board.get_virtual_pedal_library()

        self.assertEqual(len(builds), 1)
        self.assertTrue(first)
        self.assertEqual(first, second)
        first_board._virtual_library[0]["name"] = "mutated-instance-copy"
        self.assertNotEqual(
            first_board._virtual_library[0]["name"],
            second_board._virtual_library[0]["name"],
        )

    def test_first_amp_head_write_performs_no_runtime_reads(self) -> None:
        sock = _RecordingSocket()
        board = Pedalboard(enable_runtime=True, sock=sock)

        applied = board.set_amp_head_parameters({"amp2.stage2.gain1": -3.0})

        self.assertEqual(applied, {"amp2.stage2.gain1": -3.0})
        self.assertEqual(sock.requests, [])
        self.assertEqual([payload[0] for _, payload in sock.notifications], ["amp2.stage2.gain1"])
        board.set_amp_head_parameters({"amp2.stage2.gain1": -3.0})
        self.assertEqual(len(sock.notifications), 1)

    def test_amp_delta_preserves_mixer_output_like_full_load(self) -> None:
        sock = _RecordingSocket()
        board = Pedalboard(enable_runtime=True, sock=sock)
        amp = {
            "id": "amp-test", "type": "amp", "instance_id": "amp-1",
            "enabled": True, "parameters": {"master": 0.0},
            "metadata": {"amp_stage_config": {"head": {"enabled": True, "tubeIndex": 0}}},
            "parameter_defs": [
                {"key": "master", "gtx_name": "amp.out_master", "min": -20.0, "max": 10.0},
            ],
        }
        board.set_amp_head_parameters({"amp.out_master": -2.0})
        board.sync([amp])
        expected = [v for _, (k, v) in sock.notifications if k == "amp.out_master"][-1]
        sock.notifications.clear()
        amp["parameters"]["master"] = -8.3
        board.sync([amp])
        writes = [v for _, (k, v) in sock.notifications if k == "amp.out_master"]
        self.assertGreaterEqual(len(writes), 1)
        self.assertEqual(writes[-1], expected)

    def test_noise_gate_catalog_controls_reach_runtime(self) -> None:
        sock = _RecordingSocket()
        board = Pedalboard(enable_runtime=True, sock=sock)
        gate = next(entry for entry in board.get_virtual_pedal_library() if entry["name"] == "Noise Gate")
        self.assertEqual(gate["metadata"]["runtime_gtx_prefix"], "abgate")
        definitions = {entry["gtx_name"]: entry for entry in gate["parameter_defs"]}
        self.assertEqual(set(definitions), {
            "abgate.threshold", "abgate.attack", "abgate.hold",
            "abgate.decay", "abgate.gaterange",
        })
        gate["instance_id"] = "noise-gate-1"
        board.sync([gate])
        self.assertIn(("set", ["abgate.on_off", 1]), sock.notifications)
        sock.notifications.clear()
        threshold_key = definitions["abgate.threshold"]["key"]
        gate["parameters"][threshold_key] = -45.0
        board.sync([gate])
        self.assertIn(("set", ["abgate.threshold", -45.0]), sock.notifications)
        sock.notifications.clear()
        board.sync([])
        self.assertIn(("set", ["abgate.on_off", 0]), sock.notifications)

    def test_identical_sync_is_silent_and_parameter_change_is_delta_only(self) -> None:
        sock = _RecordingSocket()
        board = Pedalboard(enable_runtime=True, sock=sock)
        stack = [
            {
                "id": "delay-test",
                "name": "Test Delay",
                "type": "delay",
                "instance_id": "delay-1",
                "enabled": True,
                "parameter_defs": [
                    {"key": "time", "gtx_name": "echo.time", "min": 0.0, "max": 1.0},
                    {"key": "feedback", "gtx_name": "echo.feedback", "min": 0.0, "max": 1.0},
                ],
                "parameters": {"time": 0.5, "feedback": 0.25},
            }
        ]
        board.sync(stack)
        sock.notifications.clear()
        sock.requests.clear()

        board.sync(stack)
        self.assertEqual(sock.notifications, [])
        self.assertEqual(sock.requests, [])
        self.assertTrue(board.last_scene_ack["normalizedSceneCacheHit"])

        changed = [{**stack[0], "parameters": {"time": 0.75, "feedback": 0.25}}]
        board.sync(changed)
        self.assertEqual(sock.notifications, [("set", ["echo.time", 0.75])])
        self.assertEqual(sock.requests, [("set_scene", ["echo.time", 0.75])])
        acknowledgement = board.last_scene_ack
        self.assertFalse(acknowledgement.pop("normalizedSceneCacheHit"))
        timings = acknowledgement.pop("pythonPhaseTimingsMs")
        self.assertEqual(set(timings), {
            "normalizationMs", "planningMs", "sceneRpcFinishMs", "serializationMs", "totalMs",
        })
        self.assertTrue(all(value >= 0 for value in timings.values()))
        self.assertEqual(
            acknowledgement,
            {
                "applied": 1,
                "topologyChanged": False,
                "chainCommitted": False,
                "chainSettled": True,
                "rampSuppressed": False,
                "audioReady": True,
                "audioReadyCompatibilityHold": False,
                "legacyFallback": False,
                "sceneSettleReplays": 0,
                "batchCount": 1,
                "engineAcknowledgements": [{
                    "applied": 1,
                    "topologyChanged": False,
                    "chainCommitted": False,
                    "chainSettled": True,
                    "rampSuppressed": False,
                }],
            },
        )

    def test_set_scene_falls_back_only_for_explicit_method_not_found(self) -> None:
        class LegacySocket(_RecordingSocket):
            parameter_ids = frozenset({"echo.bpm", "echo.on_off"})

            def request(self, method: str, params: list[object]):
                self.requests.append((method, list(params)))
                if method == "set_scene":
                    raise RpcRemoteError({"code": -32601, "message": "Method not found"}, 7)
                if method == "get":
                    return RpcResult(8, {str(params[0]): 1})
                raise AssertionError(f"unexpected method {method}")

        sock = LegacySocket()
        with mock.patch.object(gtx, "sleep") as settle:
            acknowledgement = gtx.apply_scene_parameters(
                sock,
                ["echo.bpm", 120.0, "echo.on_off", 1],
            )

        self.assertEqual(
            sock.notifications,
            [("set", ["echo.bpm", 120.0]), ("set", ["echo.on_off", 1])],
        )
        self.assertEqual(sock.requests[-1], ("get", ["echo.on_off"]))
        settle.assert_called_once_with(gtx.LEGACY_SCENE_SETTLE_SECONDS)
        self.assertEqual(acknowledgement["applied"], 2)
        self.assertTrue(acknowledgement["legacyFallback"])
        self.assertTrue(acknowledgement["chainSettled"])

    def test_hardware_muted_scene_uses_fast_acknowledged_method(self) -> None:
        class MutedCommitSocket(_RecordingSocket):
            def request(self, method: str, params: list[object]):
                self.requests.append((method, list(params)))
                if method != "set_scene_muted":
                    raise AssertionError(f"unexpected method {method}")
                return RpcResult(
                    14,
                    {
                        "applied": len(params) // 2,
                        "topologyChanged": True,
                        "chainCommitted": True,
                        "chainSettled": True,
                        "rampSuppressed": True,
                        "gainSmoothersSnapped": True,
                        "gainSmoothersSettled": True,
                        "audioReady": True,
                    },
                )

        sock = MutedCommitSocket()
        acknowledgement = gtx.apply_scene_parameters(
            sock,
            ["echo.on_off", 1],
            externally_muted=True,
        )

        self.assertEqual(sock.requests, [("set_scene_muted", ["echo.on_off", 1])])
        self.assertTrue(acknowledgement["rampSuppressed"])
        self.assertTrue(acknowledgement["gainSmoothersSnapped"])
        self.assertTrue(acknowledgement["gainSmoothersSettled"])
        self.assertTrue(acknowledgement["audioReady"])
        self.assertFalse(acknowledgement["audioReadyCompatibilityHold"])
        self.assertFalse(acknowledgement["legacyFallback"])

    def test_post_commit_settle_failure_replays_only_the_exact_muted_delta(
        self,
    ) -> None:
        class SettleOnceSocket(_RecordingSocket):
            def request(self, method: str, params: list[object]):
                self.requests.append((method, list(params)))
                if len(self.requests) == 1:
                    raise RpcRemoteError(
                        {
                            "code": gtx.SCENE_POST_COMMIT_SETTLE_FAILED,
                            "message": "post-commit callback observation timed out",
                        },
                        21,
                    )
                return RpcResult(
                    22,
                    {
                        "applied": len(params) // 2,
                        "topologyChanged": False,
                        "chainCommitted": False,
                        "chainSettled": True,
                        "rampSuppressed": False,
                        "gainSmoothersSnapped": True,
                        "gainSmoothersPreset": True,
                        "gainSmoothersSettled": True,
                        "audioReady": True,
                    },
                )

        pairs = ["mnam.mix", 0.5, "mnam.on_off", 1]
        sock = SettleOnceSocket()
        acknowledgement = gtx.apply_scene_parameters(
            sock, pairs, externally_muted=True
        )

        self.assertEqual(
            sock.requests,
            [("set_scene_muted", pairs), ("set_scene_muted", pairs)],
        )
        self.assertEqual(acknowledgement["sceneSettleReplays"], 1)

    def test_post_commit_settle_replay_is_bounded_and_other_errors_do_not_use_it(
        self,
    ) -> None:
        class AlwaysFailSocket(_RecordingSocket):
            def __init__(self, code: int) -> None:
                super().__init__()
                self.code = code

            def request(self, method: str, params: list[object]):
                self.requests.append((method, list(params)))
                raise RpcRemoteError({"code": self.code, "message": "failed"}, 23)

        settle = AlwaysFailSocket(gtx.SCENE_POST_COMMIT_SETTLE_FAILED)
        with self.assertRaises(RpcRemoteError):
            gtx.apply_scene_parameters(
                settle, ["mnam.on_off", 1], externally_muted=True
            )
        self.assertEqual(len(settle.requests), 2)
        self.assertEqual(settle.requests[0], settle.requests[1])

        commit = AlwaysFailSocket(-32001)
        with self.assertRaises(RpcRemoteError):
            gtx.apply_scene_parameters(
                commit, ["mnam.on_off", 1], externally_muted=True
            )
        self.assertEqual(len(commit.requests), 1)

    def test_hardware_muted_scene_requires_or_compatibly_waits_for_audio_ready(
        self,
    ) -> None:
        class ReadinessSocket(_RecordingSocket):
            def __init__(self, audio_ready: object = None) -> None:
                super().__init__()
                self.audio_ready = audio_ready

            def request(self, method: str, params: list[object]):
                self.requests.append((method, list(params)))
                result = {
                    "applied": len(params) // 2,
                    "topologyChanged": False,
                    "chainCommitted": False,
                    "chainSettled": True,
                    "rampSuppressed": False,
                    "gainSmoothersSnapped": False,
                    "gainSmoothersSettled": True,
                }
                if self.audio_ready is not None:
                    result["audioReady"] = self.audio_ready
                return RpcResult(15, result)

        with mock.patch.object(gtx, "sleep") as compatibility_hold:
            legacy = gtx.apply_scene_parameters(
                ReadinessSocket(),
                ["echo.on_off", 1],
                externally_muted=True,
            )

        compatibility_hold.assert_called_once_with(
            gtx.LEGACY_SCENE_SETTLE_SECONDS
        )
        self.assertTrue(legacy["audioReady"])
        self.assertTrue(legacy["audioReadyCompatibilityHold"])

        with self.assertRaisesRegex(RpcProtocolError, "audio callback"):
            gtx.apply_scene_parameters(
                ReadinessSocket(False),
                ["echo.on_off", 1],
                externally_muted=True,
            )
        with self.assertRaisesRegex(RpcProtocolError, "must be boolean"):
            gtx.apply_scene_parameters(
                ReadinessSocket("yes"),
                ["echo.on_off", 1],
                externally_muted=True,
            )

    def test_prepare_mnam_models_validates_slot_affine_acknowledgement(self) -> None:
        class PreparedSocket:
            def __init__(self) -> None:
                self.call = None

            def request(self, method, params, *, timeout_seconds=None):
                self.call = (method, list(params), timeout_seconds)
                return RpcResult(
                    19,
                    {
                        "requested": 2,
                        "activeHits": 1,
                        "cacheHits": 0,
                        "loaded": 1,
                        "capacity": 8,
                        "hostSampleRate": 48000,
                        "rapidSwitchReady": True,
                    },
                )

        sock = PreparedSocket()
        result = gtx.prepare_mnam_models(
            sock,
            "song-revision-7",
            [
                {"slot": "A", "path": "/models/shared.nam", "size": 0.49},
                {"slot": "B", "path": "/models/shared.nam", "size": 0.49},
            ],
        )

        self.assertEqual(sock.call[0], "prepare_mnam_models")
        self.assertEqual(sock.call[1][1::3], ["A", "B"])
        self.assertEqual(sock.call[2], gtx.MNAM_PREPARE_TIMEOUT_SECONDS)
        self.assertTrue(result["supported"])
        self.assertTrue(result["rapidSwitchReady"])

    def test_prepared_mnam_selectors_collapse_muted_dual_model_switch_to_one_batch(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            model_directory = Path(temp_dir) / "NAM" / "Amps"
            model_directory.mkdir(parents=True)
            model_a = model_directory / "alpha.nam"
            model_b = model_directory / "beta.nam"
            model_a.write_text("alpha", encoding="utf-8")
            model_b.write_text("beta", encoding="utf-8")
            sock = _PreparedMnamSocket(
                model_directory,
                ["None", model_a.name, model_b.name],
            )
            board = Pedalboard(enable_runtime=True, sock=sock)

            prepared = board.prepare_mnam_models(
                "song-selector-fast-path",
                [
                    {"slot": "A", "path": str(model_a), "size": 1.0},
                    {"slot": "B", "path": str(model_b), "size": 1.0},
                ],
            )
            primed = board.prime_prepared_mnam_selectors()

            self.assertTrue(prepared["rapidSwitchReady"])
            self.assertEqual(prepared["preparedSelectorTargetCount"], 2)
            self.assertTrue(primed["selectorFastPathReady"])
            self.assertEqual(primed["selectorCount"], 2)
            sock.requests.clear()

            board._begin_scene_parameter_transaction(externally_muted=True)
            board._notify_set("mnam.sizea", 1.0)
            board._notify_nam_stage_file("fileA", str(model_a))
            board._notify_set("mnam.sizeb", 1.0)
            board._notify_nam_stage_file("fileB", str(model_b))
            acknowledgement = board._finish_scene_parameter_transaction()

        self.assertEqual([method for method, _params in sock.requests], ["set_scene_muted"])
        self.assertEqual(
            sock.requests[0][1],
            [
                "mnam.sizea",
                1.0,
                "mnam.loadapath",
                str(model_directory.resolve()),
                "mnam.falist",
                1,
                "mnam.sizeb",
                1.0,
                "mnam.loadbpath",
                str(model_directory.resolve()),
                "mnam.fblist",
                2,
            ],
        )
        self.assertEqual(acknowledgement["batchCount"], 1)
        self.assertEqual(acknowledgement["preparedNamSelectorHits"], 2)
        self.assertTrue(acknowledgement["gainSmoothersPreset"])
        self.assertEqual(sock.values["mnam.loadafile"], str(model_a.resolve()))
        self.assertEqual(sock.values["mnam.loadbfile"], str(model_b.resolve()))

    def test_prepared_mnam_selectors_collapse_unmuted_dual_model_switch_to_one_batch(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            model_directory = Path(temp_dir) / "NAM" / "Amps"
            model_directory.mkdir(parents=True)
            model_a = model_directory / "alpha.nam"
            model_b = model_directory / "beta.nam"
            model_a.write_text("alpha", encoding="utf-8")
            model_b.write_text("beta", encoding="utf-8")
            sock = _PreparedMnamSocket(
                model_directory,
                ["None", model_a.name, model_b.name],
            )
            board = Pedalboard(enable_runtime=True, sock=sock)

            prepared = board.prepare_mnam_models(
                "song-selector-fast-path",
                [
                    {"slot": "A", "path": str(model_a), "size": 1.0},
                    {"slot": "B", "path": str(model_b), "size": 1.0},
                ],
            )
            primed = board.prime_prepared_mnam_selectors()

            self.assertTrue(prepared["rapidSwitchReady"])
            self.assertEqual(prepared["preparedSelectorTargetCount"], 2)
            self.assertTrue(primed["selectorFastPathReady"])
            self.assertEqual(primed["selectorCount"], 2)
            sock.requests.clear()

            board._begin_scene_parameter_transaction(externally_muted=False)
            board._notify_set("mnam.sizea", 1.0)
            board._notify_nam_stage_file("fileA", str(model_a))
            board._notify_set("mnam.sizeb", 1.0)
            board._notify_nam_stage_file("fileB", str(model_b))
            acknowledgement = board._finish_scene_parameter_transaction()

        self.assertEqual([method for method, _params in sock.requests], ["set_scene"])
        self.assertEqual(
            sock.requests[0][1],
            [
                "mnam.sizea",
                1.0,
                "mnam.loadapath",
                str(model_directory.resolve()),
                "mnam.falist",
                1,
                "mnam.sizeb",
                1.0,
                "mnam.loadbpath",
                str(model_directory.resolve()),
                "mnam.fblist",
                2,
            ],
        )
        self.assertEqual(acknowledgement["batchCount"], 1)
        self.assertEqual(acknowledgement["preparedNamSelectorHits"], 2)
        self.assertFalse(acknowledgement["rampSuppressed"])
        self.assertEqual(sock.values["mnam.loadafile"], str(model_a.resolve()))
        self.assertEqual(sock.values["mnam.loadbfile"], str(model_b.resolve()))

    def test_prepared_mnam_selector_falls_back_to_live_verification_after_reconnect(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            model_directory = Path(temp_dir) / "NAM" / "Amps"
            model_directory.mkdir(parents=True)
            model = model_directory / "reconnect.nam"
            model.write_text("model", encoding="utf-8")
            sock = _PreparedMnamSocket(
                model_directory,
                ["None", model.name],
            )
            board = Pedalboard(enable_runtime=True, sock=sock)
            board.prepare_mnam_models(
                "song-before-reconnect",
                [{"slot": "A", "path": str(model), "size": 1.0}],
            )
            self.assertTrue(
                board.prime_prepared_mnam_selectors()["selectorFastPathReady"]
            )
            sock.requests.clear()
            sock.connection_generation += 1

            board._begin_scene_parameter_transaction(externally_muted=True)
            board._notify_nam_stage_file("fileA", str(model))
            acknowledgement = board._finish_scene_parameter_transaction()

        methods = [method for method, _params in sock.requests]
        self.assertIn("get", methods)
        self.assertIn("get_file_list", methods)
        self.assertEqual(acknowledgement.get("preparedNamSelectorHits", 0), 0)
        self.assertFalse(board._prepared_mnam_rapid_switch_ready)

    def test_muted_scene_falls_back_to_acknowledged_ramping_method_first(self) -> None:
        class PreviousGuitarixSocket(_RecordingSocket):
            parameter_ids = frozenset({"echo.on_off"})

            def request(self, method: str, params: list[object]):
                if method == "set_scene_muted":
                    self.requests.append((method, list(params)))
                    raise RpcRemoteError(
                        {"code": -32601, "message": "Method not found"},
                        15,
                    )
                return super().request(method, params)

        sock = PreviousGuitarixSocket()
        with mock.patch.object(gtx, "sleep") as settle:
            acknowledgement = gtx.apply_scene_parameters(
                sock,
                ["echo.on_off", 1],
                externally_muted=True,
            )

        self.assertEqual(
            sock.requests,
            [
                ("set_scene_muted", ["echo.on_off", 1]),
                ("set_scene", ["echo.on_off", 1]),
            ],
        )
        settle.assert_not_called()
        self.assertFalse(acknowledgement["rampSuppressed"])
        self.assertFalse(acknowledgement["legacyFallback"])

    def test_set_scene_rejects_unknown_ids_before_any_rpc_write(self) -> None:
        sock = _RecordingSocket()
        sock.parameter_ids = frozenset({"echo.bpm", "echo.on_off"})

        with self.assertRaisesRegex(
            RpcProtocolError,
            "unknown parameter ids: echo.invalid",
        ):
            gtx.apply_scene_parameters(
                sock,
                ["echo.bpm", 120.0, "echo.invalid", 1],
            )

        self.assertEqual(sock.requests, [])
        self.assertEqual(sock.notifications, [])

    def test_legacy_scene_fallback_refuses_without_validated_parameter_list(self) -> None:
        class UnvalidatedLegacySocket(_RecordingSocket):
            def request(self, method: str, params: list[object]):
                self.requests.append((method, list(params)))
                if method == "set_scene":
                    raise RpcRemoteError(
                        {"code": -32601, "message": "Method not found"},
                        11,
                    )
                raise AssertionError(f"unexpected method {method}")

        sock = UnvalidatedLegacySocket()
        with self.assertRaisesRegex(
            RpcProtocolError,
            "requires a validated parameter list",
        ):
            gtx.apply_scene_parameters(sock, ["echo.on_off", 1])

        self.assertEqual(sock.requests, [("set_scene", ["echo.on_off", 1])])
        self.assertEqual(sock.notifications, [])

    def test_legacy_fallback_revalidates_catalogue_after_reconnect(self) -> None:
        class ReconnectedLegacySocket(_RecordingSocket):
            def __init__(self) -> None:
                super().__init__()
                self.catalogue_reads = 0

            @property
            def parameter_ids(self) -> frozenset[str]:
                self.catalogue_reads += 1
                if self.catalogue_reads == 1:
                    return frozenset({"echo.bpm", "echo.on_off"})
                return frozenset({"echo.bpm"})

            def request(self, method: str, params: list[object]):
                self.requests.append((method, list(params)))
                raise RpcRemoteError(
                    {"code": -32601, "message": "Method not found"},
                    12,
                )

        sock = ReconnectedLegacySocket()
        with self.assertRaisesRegex(
            RpcProtocolError,
            "unknown parameter ids: echo.on_off",
        ):
            gtx.apply_scene_parameters(
                sock,
                ["echo.bpm", 120.0, "echo.on_off", 1],
            )

        self.assertEqual(sock.catalogue_reads, 2)
        self.assertEqual(sock.notifications, [])

    def test_connection_caches_complete_parameter_contract(self) -> None:
        raw_socket = mock.Mock()
        raw_socket.request.return_value = RpcResult(
            1,
            [
                "Float",
                {"Parameter": {"id": "echo.bpm"}},
                "Enum",
                {
                    "IntParameter": {
                        "Parameter": {
                            "id": "tube.select",
                            "non_preset": True,
                        }
                    }
                },
            ],
        )
        guitarix = mock.Mock(sock=raw_socket)

        with mock.patch.object(gtx, "Guitarix", return_value=guitarix):
            connected = gtx.open_connection(start_if_missing=False, port=7000)

        self.assertIs(connected, raw_socket)
        self.assertEqual(
            raw_socket.parameter_ids,
            frozenset({"echo.bpm", "tube.select"}),
        )
        raw_socket.request.assert_called_once_with("parameterlist", [])

    def test_malformed_parameter_contract_remains_unavailable_not_empty(self) -> None:
        raw_socket = mock.Mock()
        raw_socket.request.return_value = RpcResult(1, ["Float", {}])
        guitarix = mock.Mock(sock=raw_socket)

        with mock.patch.object(gtx, "Guitarix", return_value=guitarix):
            connected = gtx.open_connection(start_if_missing=False, port=7000)

        self.assertIs(connected, raw_socket)
        self.assertIsNone(raw_socket.parameter_ids)

    def test_set_scene_does_not_hide_remote_rejection_or_unsettled_chain(self) -> None:
        class RejectingSocket(_RecordingSocket):
            def request(self, method: str, params: list[object]):
                self.requests.append((method, list(params)))
                raise RpcRemoteError({"code": -32602, "message": "Invalid params"}, 8)

        rejected = RejectingSocket()
        with self.assertRaisesRegex(RpcRemoteError, "Invalid params"):
            gtx.apply_scene_parameters(rejected, ["echo.time", 0.75])
        self.assertEqual(rejected.notifications, [])

        class UnsettledSocket(_RecordingSocket):
            def request(self, method: str, params: list[object]):
                self.requests.append((method, list(params)))
                return RpcResult(
                    9,
                    {
                        "applied": 1,
                        "topologyChanged": True,
                        "chainCommitted": True,
                        "chainSettled": False,
                    },
                )

        with self.assertRaisesRegex(RpcProtocolError, "did not settle"):
            gtx.apply_scene_parameters(UnsettledSocket(), ["echo.on_off", 1])

        class BrokenLegacyBarrierSocket(_RecordingSocket):
            parameter_ids = frozenset({"echo.on_off"})

            def request(self, method: str, params: list[object]):
                self.requests.append((method, list(params)))
                if method == "set_scene":
                    raise RpcRemoteError({"code": -32601, "message": "Method not found"}, 10)
                return None

        with mock.patch.object(gtx, "sleep") as settle:
            with self.assertRaisesRegex(RpcProtocolError, "barrier"):
                gtx.apply_scene_parameters(
                    BrokenLegacyBarrierSocket(),
                    ["echo.on_off", 1],
                )
        settle.assert_not_called()

    def test_failed_set_scene_ack_keeps_board_dirty_and_propagates(self) -> None:
        class MalformedAckSocket(_RecordingSocket):
            def request(self, method: str, params: list[object]):
                self.requests.append((method, list(params)))
                return RpcResult(10, {"applied": len(params) // 2})

        board = Pedalboard(enable_runtime=True, sock=MalformedAckSocket())
        stack = [
            {
                "id": "delay-test",
                "name": "Test Delay",
                "type": "delay",
                "instance_id": "delay-1",
                "enabled": True,
                "parameter_defs": [
                    {"key": "time", "gtx_name": "echo.time", "min": 0.0, "max": 1.0},
                ],
                "parameters": {"time": 0.5},
            }
        ]

        with self.assertRaisesRegex(RpcProtocolError, "must be boolean"):
            board.sync(stack)

        self.assertTrue(board._runtime_sync_dirty)
        self.assertIsNone(board.last_scene_ack)

    def test_resident_sync_materialises_bypassed_effect_until_scope_removes_it(self) -> None:
        sock = _RecordingSocket()
        sock.parameter_ids = (
            _LIVE_FIXED_AMP_PARAMETER_IDS
            | _AMP_SCENE_RESIDENT_PARAMETER_IDS
            | _TEST_ECHO_PARAMETER_IDS
        )
        board = Pedalboard(enable_runtime=True, sock=sock)
        bypassed = {
            "id": "delay-test",
            "name": "Test Delay",
            "type": "delay",
            "instance_id": "delay-song",
            "enabled": False,
            "parameter_defs": [
                {"key": "time", "gtx_name": "echo.time", "min": 0.0, "max": 1.0},
            ],
            "parameters": {"time": 0.5},
        }

        board.sync([bypassed], retain_bypassed_plugins=True)
        scene_batches = [
            params
            for method, params in sock.requests
            if method == "set_scene"
        ]
        self.assertEqual(len(scene_batches), 2)
        initial_echo_projection = [
            (parameter_name, value)
            for parameter_name, value in zip(
                scene_batches[0][::2],
                scene_batches[0][1::2],
            )
            if str(parameter_name).startswith("echo.")
            or parameter_name == "ui.echo"
        ]
        self.assertEqual(
            initial_echo_projection,
            [
                ("echo.scene_resident", 0),
                ("echo.on_off", 0),
                ("ui.echo", 0),
            ],
        )
        materialised_echo_projection = [
            (parameter_name, value)
            for parameter_name, value in zip(
                scene_batches[1][::2],
                scene_batches[1][1::2],
            )
            if str(parameter_name).startswith("echo.")
            or parameter_name == "ui.echo"
        ]
        self.assertEqual(
            materialised_echo_projection,
            [
                ("ui.echo", 1),
                ("echo.position", 1),
                ("echo.scene_resident", 1),
                ("echo.on_off", 0),
            ],
        )

        sock.notifications.clear()
        board.sync([{**bypassed, "enabled": True}], retain_bypassed_plugins=True)
        self.assertEqual(
            sock.notifications,
            [
                ("set", ["echo.scene_resident", 1]),
                ("set", ["echo.on_off", 1]),
                ("set", ["echo.time", 0.5]),
            ],
        )

        sock.notifications.clear()
        board.sync([bypassed], retain_bypassed_plugins=True)
        self.assertEqual(
            sock.notifications,
            [
                ("set", ["echo.scene_resident", 1]),
                ("set", ["echo.on_off", 0]),
            ],
        )

        # An identical quiet scene is normally a true no-op, but scene and
        # analogue boundaries can opt into an explicit off write. This repairs
        # a Guitarix UI/MIDI/direct-RPC toggle which Houston did not observe.
        sock.notifications.clear()
        board.sync([bypassed], retain_bypassed_plugins=True)
        self.assertEqual(sock.notifications, [])

        board.sync(
            [bypassed],
            retain_bypassed_plugins=True,
            reassert_bypassed_plugins=True,
        )
        self.assertEqual(
            sock.notifications,
            [
                ("set", ["echo.scene_resident", 1]),
                ("set", ["echo.on_off", 0]),
                ("set", ["ui.gain", 1]),
                ("set", ["gain.position", 8]),
                ("set", ["gain.scene_resident", 1]),
                ("set", ["gain.gain", 6.75]),
                ("set", ["gain.on_off", 1]),
            ],
        )
        self.assertNotIn(("set", ["ui.echo", 0]), sock.notifications)

        sock.notifications.clear()
        board.sync([], retain_bypassed_plugins=True)
        self.assertIn(("set", ["ui.echo", 0]), sock.notifications)

    def test_entering_song_pool_marks_an_already_active_effect_resident(self) -> None:
        sock = _RecordingSocket()
        sock.parameter_ids = (
            _LIVE_FIXED_AMP_PARAMETER_IDS
            | _AMP_SCENE_RESIDENT_PARAMETER_IDS
            | _TEST_ECHO_PARAMETER_IDS
        )
        board = Pedalboard(enable_runtime=True, sock=sock)
        active = {
            "id": "delay-test",
            "name": "Test Delay",
            "type": "delay",
            "instance_id": "delay-song",
            "enabled": True,
            "parameter_defs": [
                {"key": "time", "gtx_name": "echo.time", "min": 0.0, "max": 1.0},
            ],
            "parameters": {"time": 0.5},
        }

        board.sync([active])
        sock.notifications.clear()
        board.sync([active], retain_bypassed_plugins=True)

        self.assertIn(("set", ["echo.scene_resident", 1]), sock.notifications)

    def test_scene_residency_requires_positive_parameter_catalogue_support(self) -> None:
        sock = _RecordingSocket()
        sock.parameter_ids = None
        board = Pedalboard(enable_runtime=True, sock=sock)
        bypassed = {
            "id": "delay-test",
            "name": "Test Delay",
            "type": "delay",
            "instance_id": "delay-song",
            "enabled": False,
            "parameter_defs": [],
            "parameters": {},
        }

        board.sync([bypassed], retain_bypassed_plugins=True)

        emitted_ids = [params[0] for _method, params in sock.notifications]
        self.assertNotIn("echo.scene_resident", emitted_ids)

    def test_resident_amp_bypass_selects_no_amp_and_restores_neighbor_parameters(self) -> None:
        class StatefulSocket(_RecordingSocket):
            def __init__(self) -> None:
                super().__init__()
                self.values: dict[str, object] = {}

            def request(self, method: str, params: list[object]):
                response = super().request(method, params)
                if method == "set_scene":
                    self.values.update(zip(params[::2], params[1::2]))
                return response

        def standalone_nam(input_db: float, output_db: float) -> dict[str, object]:
            return {
                "id": "neural-nam",
                "name": "NAM",
                "type": "neural",
                "instance_id": "shared-song-nam",
                "enabled": True,
                "parameter_defs": [
                    {
                        "key": "input",
                        "gtx_name": "nam.input",
                        "min": -40.0,
                        "max": 10.0,
                    },
                    {
                        "key": "output",
                        "gtx_name": "nam.output",
                        "min": -40.0,
                        "max": 10.0,
                    },
                ],
                "parameters": {"input": input_db, "output": output_db},
                "metadata": {"nam_path": ""},
            }

        def fixed_amp(enabled: bool) -> dict[str, object]:
            return {
                "id": "virtual-amp-stack",
                "name": "Virtual Amp",
                "type": "amp",
                "instance_id": "fixed-song-amp",
                "enabled": enabled,
                "parameters": {},
                "metadata": {
                    "amp_stage_config": {
                        "head": {"enabled": True, "tubeIndex": 10},
                        "nam": {
                            "enabled": True,
                            "dualMode": False,
                            "fileA": "",
                            "fileB": "",
                        },
                        "ir": {
                            "enabled": False,
                            "cabFile": "",
                            "micFile": "",
                        },
                    }
                },
            }

        sock = StatefulSocket()
        sock.parameter_ids = (
            _LIVE_FIXED_AMP_PARAMETER_IDS
            | _AMP_SCENE_RESIDENT_PARAMETER_IDS
            | _TEST_NAM_PARAMETER_IDS
        )
        board = Pedalboard(enable_runtime=True, sock=sock)
        board.sync(
            [standalone_nam(3.896484375, 6.26953125), fixed_amp(True)],
            retain_bypassed_plugins=True,
        )
        self.assertEqual(sock.values["tube.select"], 10)

        # The next scene retains the standalone NAM but omits the amp.  The
        # resident overlay represents that omission as the fixed amp disabled.
        # Disabling only its rackable stages used to leave tube model 10 live.
        sock.requests.clear()
        board.sync(
            [standalone_nam(10.0, 10.0), fixed_amp(False)],
            retain_bypassed_plugins=True,
            reassert_bypassed_plugins=True,
        )

        self.assertEqual(sock.values["nam.input"], 10.0)
        self.assertEqual(sock.values["nam.output"], 10.0)
        self.assertEqual(sock.values["tube.select"], board_engine.NOAMP_TUBE_INDEX)
        final_scene = [
            params
            for method, params in sock.requests
            if method == "set_scene"
        ][-1]
        self.assertIn("tube.select", final_scene[::2])

        # An unchanged disabled amp is still fully reasserted at a scene
        # boundary, repairing any out-of-band Guitarix UI/RPC mutation.
        sock.requests.clear()
        board.sync(
            [standalone_nam(10.0, 10.0), fixed_amp(False)],
            retain_bypassed_plugins=True,
            reassert_bypassed_plugins=True,
        )
        reasserted = [
            parameter_name
            for method, params in sock.requests
            if method == "set_scene"
            for parameter_name in params[::2]
        ]
        self.assertIn("tube.select", reasserted)
        self.assertIn("mnam.on_off", reasserted)
        self.assertIn("amp.tonestack.on_off", reasserted)
        self.assertIn("jconv_mono.on_off", reasserted)

    def test_prepared_amp_assets_follow_enabled_resource_lifecycle(self) -> None:
        def amp_scene(
            *,
            nam_enabled: bool,
            nam_path: str,
            ir_enabled: bool,
            ir_path: str,
        ) -> object:
            return type(
                "AmpScene",
                (),
                {
                    "metadata": {
                        board_engine.AMP_STAGE_CONFIG_KEY: {
                            "head": {
                                "enabled": False,
                                "tubeIndex": board_engine.NOAMP_TUBE_INDEX,
                            },
                            "nam": {
                                "enabled": nam_enabled,
                                "dualMode": False,
                                "fileA": nam_path,
                                "fileB": "",
                            },
                            "ir": {
                                "enabled": ir_enabled,
                                "cabFile": ir_path,
                                "micFile": "",
                            },
                        }
                    },
                    "extra": {},
                    "parameters": {"ir_gain": -3, "ir_mix": 70},
                    "parameter_defs": [
                        {"key": "ir_gain", "gtx_name": "jconv_mono.gain"},
                        {"key": "ir_mix", "gtx_name": "jconv_mono.wet_dry"},
                    ],
                },
            )()

        board = Pedalboard()
        board._retain_bypassed_plugins = True
        board._begin_scene_parameter_transaction(externally_muted=False)
        active = amp_scene(
            nam_enabled=True,
            nam_path="/models/active.nam",
            ir_enabled=True,
            ir_path="/irs/active.wav",
        )
        disabled_with_hidden_assets = amp_scene(
            nam_enabled=False,
            nam_path="/models/hidden.nam",
            ir_enabled=False,
            ir_path="/irs/hidden.wav",
        )
        reenabled = amp_scene(
            nam_enabled=True,
            nam_path="/models/target.nam",
            ir_enabled=True,
            ir_path="/irs/target.wav",
        )

        with (
            mock.patch.object(
                Pedalboard,
                "_resolve_stage_file",
                side_effect=lambda path, _extensions: str(path or ""),
            ),
            mock.patch.object(board, "_apply_nam_stage_files") as apply_nam,
            mock.patch.object(
                board,
                "_build_jconv_payload",
                side_effect=lambda path: {"path": path},
            ),
            mock.patch.object(board, "_notify_set") as notify,
        ):
            board._apply_amp_stage_delta(active, disabled_with_hidden_assets)

            apply_nam.assert_not_called()
            self.assertEqual(
                notify.call_args_list,
                [
                    mock.call("mnam.on_off", 0),
                    mock.call("jconv_mono.on_off", 0),
                ],
            )

            apply_nam.reset_mock()
            notify.reset_mock()
            board._apply_amp_stage_delta(disabled_with_hidden_assets, reenabled)

            apply_nam.assert_called_once_with(
                reenabled.metadata[board_engine.AMP_STAGE_CONFIG_KEY]["nam"],
                only_keys={"fileA"},
            )
            self.assertEqual(
                notify.call_args_list,
                [
                    mock.call("mnam.on_off", 1),
                    mock.call("jconv_mono.gain", -3),
                    mock.call("jconv_mono.wet_dry", 70),
                    mock.call(
                        "jconv_mono.convolver",
                        {"path": "/irs/target.wav"},
                    ),
                    mock.call("jconv_mono.on_off", 1),
                ],
            )

            # Moving to the A endpoint changes only the audible selector mix;
            # the displaced B model remains in the bounded song-owned pool.
            dual = amp_scene(
                nam_enabled=True,
                nam_path="/models/target.nam",
                ir_enabled=True,
                ir_path="/irs/target.wav",
            )
            dual.metadata[board_engine.AMP_STAGE_CONFIG_KEY]["nam"].update(
                dualMode=True,
                fileB="/models/other.nam",
            )
            single = amp_scene(
                nam_enabled=True,
                nam_path="/models/target.nam",
                ir_enabled=True,
                ir_path="/irs/target.wav",
            )
            apply_nam.reset_mock()
            notify.reset_mock()
            board._apply_amp_stage_delta(dual, single)

            apply_nam.assert_not_called()
            self.assertEqual(notify.call_args_list, [mock.call("mnam.mix", 0.0)])

    def test_muted_scene_keeps_model_less_nam_wrappers_bypassed(self) -> None:
        sock = _RecordingSocket()
        board = Pedalboard(enable_runtime=True, sock=sock)
        with mock.patch.object(gtx, "sleep"):
            board.sync(
                [
                    {
                        "id": "neural-nam",
                        "name": "NAM",
                        "type": "neural",
                        "instance_id": "empty-nam",
                        "enabled": True,
                        "parameter_defs": [
                            {
                                "key": "input",
                                "gtx_name": "nam.input",
                                "min": -40.0,
                                "max": 10.0,
                            }
                        ],
                        "metadata": {"nam_path": ""},
                    },
                    {
                        "id": "amp-test",
                        "name": "Head-only Amp",
                        "type": "amp",
                        "instance_id": "head-only-amp",
                        "enabled": True,
                        "metadata": {
                            "amp_stage_config": {
                                "nam": {
                                    "enabled": True,
                                    "dualMode": False,
                                    "fileA": "",
                                    "fileB": "",
                                }
                            }
                        },
                    },
                ],
                retain_bypassed_plugins=True,
                externally_muted=True,
            )

        muted_scenes = [
            params
            for method, params in sock.requests
            if method == "set_scene_muted"
        ]
        self.assertTrue(muted_scenes)
        applied = dict(zip(muted_scenes[-1][::2], muted_scenes[-1][1::2]))
        self.assertEqual(applied["nam.on_off"], 0)
        self.assertEqual(applied["mnam.on_off"], 0)

    def test_preview_write_does_not_mutate_authoritative_board_state(self) -> None:
        sock = _RecordingSocket()
        board = Pedalboard(enable_runtime=True, sock=sock)
        stack = [
            {
                "id": "delay-test",
                "name": "Test Delay",
                "type": "delay",
                "instance_id": "delay-1",
                "enabled": True,
                "parameter_defs": [
                    {"key": "time", "gtx_name": "echo.time", "min": 0.0, "max": 1.0},
                ],
                "parameters": {"time": 0.5},
            }
        ]
        board.sync(stack)
        sock.notifications.clear()

        previewed = board.preview_parameter("delay-1", "time", 0.75)

        self.assertEqual(previewed, 0.75)
        self.assertEqual(board.to_list()[0]["parameters"]["time"], 0.5)
        self.assertEqual(sock.notifications, [("set", ["echo.time", 0.75])])

        sock.notifications.clear()
        restored = board.set_parameter("delay-1", "time", 0.5)
        self.assertEqual(restored, 0.5)
        self.assertEqual(sock.notifications, [("set", ["echo.time", 0.5])])

    def test_amp_preview_restore_bypasses_authoritative_pot_cache(self) -> None:
        class CachedController:
            def __init__(self) -> None:
                self.calls: list[tuple[str, float]] = []

            def set_pot(self, name: str, value: float) -> None:
                self.calls.append((name, value))

        sock = _RecordingSocket()
        board = Pedalboard(enable_runtime=True, sock=sock)
        board.sync(
            [
                {
                    "id": "amp-test",
                    "name": "Test Amp",
                    "type": "amp",
                    "instance_id": "amp-1",
                    "enabled": True,
                    "parameter_defs": [
                        {"key": "gain", "gtx_name": "amp2.stage2.gain1", "min": 0.0, "max": 1.0},
                    ],
                    "parameters": {"gain": 0.5},
                }
            ]
        )
        sock.notifications.clear()
        controller = CachedController()
        with mock.patch.object(board, "_ensure_amp_controller", return_value=controller):
            board.preview_parameter("amp-1", "gain", 0.75)
            sock.notifications.clear()
            board.set_parameter("amp-1", "gain", 0.5)

        self.assertEqual(sock.notifications, [("set", ["amp2.stage2.gain1", 0.5])])
        self.assertEqual(controller.calls, [])

    def test_amp_head_preview_is_engine_only_and_identical_commit_restores(self) -> None:
        sock = _RecordingSocket()
        board = Pedalboard(enable_runtime=True, sock=sock)
        board.set_amp_head_parameters({"amp2.stage2.gain1": -3.0})
        sock.notifications.clear()

        previewed = board.preview_amp_head_parameters({"amp2.stage2.gain1": 2.0})

        self.assertEqual(previewed, {"amp2.stage2.gain1": 2.0})
        self.assertEqual(board._amp_head_overrides, {"amp2.stage2.gain1": -3.0})
        sock.notifications.clear()
        board.set_amp_head_parameters({"amp2.stage2.gain1": -3.0})
        self.assertEqual(sock.notifications, [("set", ["amp2.stage2.gain1", -3.0])])

    def test_partial_amp_head_preview_failure_still_forces_restore(self) -> None:
        class FailingAliasSocket(_RecordingSocket):
            fail = True

            def notify(self, method: str, params: list[object]) -> None:
                super().notify(method, params)
                if self.fail and params[0] == "alias.two":
                    raise ConnectionError("partial preview")

        sock = FailingAliasSocket()
        board = Pedalboard(enable_runtime=True, sock=sock)
        board._amp_head_overrides["pre_gain"] = -3.0
        with mock.patch.object(board, "_runtime_parameter_targets", return_value=("alias.one", "alias.two")):
            with self.assertRaisesRegex(ConnectionError, "partial preview"):
                board.preview_amp_head_parameters({"pre_gain": 2.0})

        self.assertIn("pre_gain", board._preview_dirty_amp_head)
        sock.notifications.clear()
        sock.fail = False
        with mock.patch.object(board, "_runtime_parameter_targets", return_value=("alias.one", "alias.two")):
            board.set_amp_head_parameters({"pre_gain": -3.0})
        self.assertEqual(
            sock.notifications,
            [("set", ["alias.one", -3.0]), ("set", ["alias.two", -3.0])],
        )
        self.assertNotIn("pre_gain", board._preview_dirty_amp_head)

    def test_failed_amp_head_commit_does_not_poison_authoritative_cache(self) -> None:
        board = Pedalboard(enable_runtime=True, sock=_RecordingSocket())
        with mock.patch.object(board, "_set_amp_head_parameter", side_effect=ConnectionError("offline")):
            with self.assertRaisesRegex(ConnectionError, "offline"):
                board.set_amp_head_parameters({"amp2.stage2.gain1": -3.0})

        self.assertEqual(board._amp_head_overrides, {})
        with mock.patch.object(board, "_set_amp_head_parameter") as write:
            board.set_amp_head_parameters({"amp2.stage2.gain1": -3.0})
        write.assert_called_once()

    def test_identical_sync_rehydrates_after_socket_generation_changes(self) -> None:
        class GenerationSocket(_RecordingSocket):
            connection_generation = 1

        sock = GenerationSocket()
        board = Pedalboard(enable_runtime=True, sock=sock)
        stack = [
            {
                "id": "delay-test",
                "name": "Test Delay",
                "type": "delay",
                "instance_id": "delay-1",
                "enabled": True,
                "parameter_defs": [
                    {"key": "time", "gtx_name": "echo.time", "min": 0.0, "max": 1.0},
                ],
                "parameters": {"time": 0.5},
            }
        ]
        board.sync(stack)
        sock.notifications.clear()
        sock.connection_generation = 2

        board.sync(stack)

        self.assertTrue(sock.notifications)
        self.assertIn(("set", ["echo.time", 0.5]), sock.notifications)

    def test_generation_only_reconnect_deactivates_removed_prior_plugin(self) -> None:
        class GenerationSocket(_RecordingSocket):
            connection_generation = 1

        sock = GenerationSocket()
        board = Pedalboard(enable_runtime=True, sock=sock)
        delay = {
            "id": "delay-test",
            "name": "Test Delay",
            "type": "delay",
            "instance_id": "delay-1",
            "enabled": True,
            "parameter_defs": [
                {"key": "time", "gtx_name": "echo.time", "min": 0.0, "max": 1.0},
            ],
            "parameters": {"time": 0.5},
        }
        chorus = {
            "id": "chorus-test",
            "name": "Test Chorus",
            "type": "mod",
            "instance_id": "chorus-1",
            "enabled": True,
            "parameter_defs": [
                {"key": "depth", "gtx_name": "chorus.depth", "min": 0.0, "max": 1.0},
            ],
            "parameters": {"depth": 0.5},
        }
        board.sync([delay, chorus])
        sock.notifications.clear()
        # A refreshed TCP socket can reconnect to the same live Guitarix
        # process, so the old chorus remains materialised until explicitly off.
        sock.connection_generation = 2

        board.sync([delay])

        self.assertIn(("set", ["chorus.on_off", 0]), sock.notifications)
        self.assertIn(("set", ["ui.chorus", 0]), sock.notifications)

    def test_parameter_commit_rehydrates_when_write_reconnects(self) -> None:
        class ReconnectingControlSocket(_RecordingSocket):
            connection_generation = 1
            reconnect_on_next = False

            def notify(self, method: str, params: list[object]) -> None:
                super().notify(method, params)
                if self.reconnect_on_next:
                    self.reconnect_on_next = False
                    self.connection_generation += 1

        sock = ReconnectingControlSocket()
        board = Pedalboard(enable_runtime=True, sock=sock)
        stack = [
            {
                "id": "delay-test",
                "name": "Test Delay",
                "type": "delay",
                "instance_id": "delay-1",
                "enabled": True,
                "parameter_defs": [
                    {"key": "time", "gtx_name": "echo.time", "min": 0.0, "max": 1.0},
                ],
                "parameters": {"time": 0.5},
            }
        ]
        board.sync(stack)
        sock.notifications.clear()
        sock.reconnect_on_next = True

        board.set_parameter("delay-1", "time", 0.75)

        self.assertEqual(board._runtime_socket_generation, 2)
        self.assertEqual(board.to_list()[0]["parameters"]["time"], 0.75)
        self.assertGreater(sock.notifications.count(("set", ["echo.time", 0.75])), 1)

    def test_preview_reconnect_restores_authoritative_parameter(self) -> None:
        class ReconnectingPreviewSocket(_RecordingSocket):
            connection_generation = 1
            reconnect_on_next = False

            def notify(self, method: str, params: list[object]) -> None:
                super().notify(method, params)
                if self.reconnect_on_next:
                    self.reconnect_on_next = False
                    self.connection_generation += 1

        sock = ReconnectingPreviewSocket()
        board = Pedalboard(enable_runtime=True, sock=sock)
        board.sync(
            [
                {
                    "id": "delay-test",
                    "name": "Test Delay",
                    "type": "delay",
                    "instance_id": "delay-1",
                    "enabled": True,
                    "parameter_defs": [
                        {"key": "time", "gtx_name": "echo.time", "min": 0.0, "max": 1.0},
                    ],
                    "parameters": {"time": 0.5},
                }
            ]
        )
        sock.notifications.clear()
        sock.reconnect_on_next = True

        board.preview_parameter("delay-1", "time", 0.75)

        self.assertEqual(board.to_list()[0]["parameters"]["time"], 0.5)
        self.assertEqual(board._runtime_socket_generation, 2)
        self.assertIn(("set", ["echo.time", 0.5]), sock.notifications)
        self.assertNotIn(("delay-1", "time"), board._preview_dirty_parameters)

    def test_amp_head_reconnect_replays_latest_authoritative_override(self) -> None:
        class ReconnectingAmpSocket(_RecordingSocket):
            connection_generation = 1
            reconnect_on_next = False

            def notify(self, method: str, params: list[object]) -> None:
                super().notify(method, params)
                if self.reconnect_on_next:
                    self.reconnect_on_next = False
                    self.connection_generation += 1

        sock = ReconnectingAmpSocket()
        board = Pedalboard(enable_runtime=True, sock=sock)
        board.set_amp_head_parameters({"amp2.stage2.gain1": -3.0})
        sock.notifications.clear()
        sock.reconnect_on_next = True

        board.set_amp_head_parameters({"amp2.stage2.gain1": 2.0})

        self.assertEqual(board._runtime_socket_generation, 2)
        self.assertEqual(board._amp_head_overrides["amp2.stage2.gain1"], 2.0)
        amp_values = [
            float(params[1])
            for method, params in sock.notifications
            if method == "set" and params[0] == "amp2.stage2.gain1"
        ]
        self.assertGreater(len(amp_values), 1)
        self.assertAlmostEqual(amp_values[-1], amp_values[0])

    def test_amp_head_preview_reconnect_restores_committed_override(self) -> None:
        class ReconnectingAmpSocket(_RecordingSocket):
            connection_generation = 1
            reconnect_on_next = False

            def notify(self, method: str, params: list[object]) -> None:
                super().notify(method, params)
                if self.reconnect_on_next:
                    self.reconnect_on_next = False
                    self.connection_generation += 1

        sock = ReconnectingAmpSocket()
        board = Pedalboard(enable_runtime=True, sock=sock)
        board.set_amp_head_parameters({"amp2.stage2.gain1": -3.0})
        sock.notifications.clear()
        sock.reconnect_on_next = True

        board.preview_amp_head_parameters({"amp2.stage2.gain1": 2.0})

        amp_values = [
            float(params[1])
            for method, params in sock.notifications
            if method == "set" and params[0] == "amp2.stage2.gain1"
        ]
        self.assertEqual(board._amp_head_overrides["amp2.stage2.gain1"], -3.0)
        self.assertAlmostEqual(amp_values[-1], -3.0)
        self.assertNotIn("amp2.stage2.gain1", board._preview_dirty_amp_head)

    def test_lazy_connection_generation_is_sampled_before_first_sync(self) -> None:
        class LazyGenerationSocket(_RecordingSocket):
            connection_generation = 0

            def ensure_connected(self) -> int:
                if self.connection_generation == 0:
                    self.connection_generation = 1
                return self.connection_generation

        sock = LazyGenerationSocket()
        board = Pedalboard(enable_runtime=True, sock=sock)
        stack = [
            {
                "id": "delay-test",
                "name": "Test Delay",
                "type": "delay",
                "instance_id": "delay-1",
                "enabled": True,
                "parameter_defs": [
                    {"key": "time", "gtx_name": "echo.time", "min": 0.0, "max": 1.0},
                ],
                "parameters": {"time": 0.5},
            }
        ]

        board.sync(stack)
        sock.notifications.clear()
        board.sync(stack)

        self.assertEqual(sock.notifications, [])

    def test_sync_replays_when_connection_changes_mid_transaction(self) -> None:
        class ReconnectingSocket(_RecordingSocket):
            connection_generation = 1
            changed = False

            def notify(self, method: str, params: list[object]) -> None:
                super().notify(method, params)
                if not self.changed:
                    self.changed = True
                    self.connection_generation += 1

        sock = ReconnectingSocket()
        board = Pedalboard(enable_runtime=True, sock=sock)
        stack = [
            {
                "id": "delay-test",
                "name": "Test Delay",
                "type": "delay",
                "instance_id": "delay-1",
                "enabled": True,
                "parameter_defs": [
                    {"key": "time", "gtx_name": "echo.time", "min": 0.0, "max": 1.0},
                ],
                "parameters": {"time": 0.5},
            }
        ]

        board.sync(stack)
        first_sync_count = len(sock.notifications)
        sock.notifications.clear()
        board.sync(stack)

        self.assertGreater(first_sync_count, 3)
        self.assertEqual(sock.notifications, [])

    def test_failed_cold_replay_keeps_authoritative_stack_and_forces_next_retry(self) -> None:
        class ReconnectingSocket(_RecordingSocket):
            connection_generation = 1

        sock = ReconnectingSocket()
        board = Pedalboard(enable_runtime=True, sock=sock)
        stack = [
            {
                "id": "delay-test",
                "name": "Test Delay",
                "type": "delay",
                "instance_id": "delay-1",
                "enabled": True,
                "parameter_defs": [
                    {"key": "time", "gtx_name": "echo.time", "min": 0.0, "max": 1.0},
                ],
                "parameters": {"time": 0.5},
            }
        ]
        activation_count = 0

        def activate(_pedal, _index) -> None:
            nonlocal activation_count
            activation_count += 1
            if activation_count == 1:
                # Force the completed transaction into its bounded cold replay.
                sock.connection_generation = 2
            elif activation_count == 2:
                # The replay itself fails after the engine may have accepted a
                # prefix. Houston must not mark that partial graph as applied.
                raise ConnectionError("replay interrupted")

        with mock.patch.object(board, "_activate_pedal", side_effect=activate):
            with mock.patch.object(board, "_apply_pedal_parameters"):
                with mock.patch.object(board, "_apply_base_amp_chain"):
                    with self.assertRaisesRegex(ConnectionError, "replay interrupted"):
                        board.sync(stack)

                    self.assertEqual(board.to_list()[0]["instance_id"], "delay-1")
                    self.assertTrue(board._runtime_sync_dirty)

                    board.sync(stack)

        self.assertEqual(activation_count, 3)
        self.assertFalse(board._runtime_sync_dirty)

    def test_failed_stack_sync_cleans_every_potentially_touched_plugin_before_retry(self) -> None:
        class PartiallyFailingSocket(_RecordingSocket):
            fail_parameter = ""

            def notify(self, method: str, params: list[object]) -> None:
                super().notify(method, params)
                if params and params[0] == self.fail_parameter:
                    raise ConnectionError("partial structural write")

        sock = PartiallyFailingSocket()
        board = Pedalboard(enable_runtime=True, sock=sock)
        original = [
            {
                "id": "echo-original",
                "name": "Original Echo",
                "type": "delay",
                "instance_id": "effect-1",
                "enabled": True,
                "parameter_defs": [
                    {"key": "time", "gtx_name": "echo.time", "min": 0.0, "max": 1.0},
                ],
                "parameters": {"time": 0.25},
            }
        ]
        replacement = [
            {
                "id": "chorus-replacement",
                "name": "Replacement Chorus",
                "type": "mod",
                "instance_id": "effect-1",
                "enabled": True,
                "parameter_defs": [
                    {"key": "depth", "gtx_name": "chorus.depth", "min": 0.0, "max": 1.0},
                ],
                "parameters": {"depth": 0.5},
            }
        ]
        board.sync(original)
        sock.notifications.clear()
        sock.fail_parameter = "chorus.on_off"

        with self.assertRaisesRegex(ConnectionError, "partial structural write"):
            board.sync(replacement)

        self.assertEqual(board.to_list()[0]["id"], "echo-original")
        self.assertTrue(board._runtime_sync_dirty)
        self.assertTrue(any(pedal.id == "chorus-replacement" for pedal in board._runtime_uncertain_pedals))

        sock.fail_parameter = ""
        sock.notifications.clear()
        board.sync(original)

        self.assertIn(("set", ["chorus.on_off", 0]), sock.notifications)
        self.assertIn(("set", ["ui.chorus", 0]), sock.notifications)
        self.assertIn(("set", ["echo.on_off", 1]), sock.notifications)
        self.assertFalse(board._runtime_sync_dirty)
        self.assertEqual(board._runtime_uncertain_pedals, [])

    def test_same_instance_plugin_replacement_repositions_fixed_amp_chain(self) -> None:
        sock = _RecordingSocket()
        board = Pedalboard(enable_runtime=True, sock=sock)
        board.sync(
            [
                {
                    "id": "shared-slot",
                    "name": "Shared Amp Slot",
                    "type": "amp",
                    "instance_id": "shared-instance",
                    "enabled": True,
                    "metadata": {"amp_stage_config": {"nam": {"enabled": False}}},
                }
            ]
        )
        sock.notifications.clear()

        board.sync(
            [
                {
                    "id": "shared-slot",
                    "name": "Shared Pedal Slot",
                    "type": "delay",
                    "instance_id": "shared-instance",
                    "enabled": True,
                    "parameter_defs": [
                        {"key": "time", "gtx_name": "echo.time", "min": 0.0, "max": 1.0},
                    ],
                    "parameters": {"time": 0.5},
                }
            ]
        )

        self.assertIn(("set", ["echo.position", 1]), sock.notifications)
        self.assertFalse(
            _LEGACY_NOOP_PARAMETER_IDS
            & {str(payload[0]) for _, payload in sock.notifications}
        )
        self.assertIn(("set", ["mnam.position", 2]), sock.notifications)
        self.assertEqual(board._base_amp_chain_position, 2)

    def test_structural_enable_is_generation_fenced_and_identical_retry_is_silent(self) -> None:
        class ReconnectingSocket(_RecordingSocket):
            connection_generation = 1
            reconnect_on_next = False

            def notify(self, method: str, params: list[object]) -> None:
                super().notify(method, params)
                if self.reconnect_on_next:
                    self.reconnect_on_next = False
                    self.connection_generation += 1

        sock = ReconnectingSocket()
        board = Pedalboard(enable_runtime=True, sock=sock)
        board.sync(
            [
                {
                    "id": "delay-test",
                    "name": "Generation Delay",
                    "type": "delay",
                    "instance_id": "delay-1",
                    "enabled": True,
                    "parameter_defs": [
                        {"key": "time", "gtx_name": "echo.time", "min": 0.0, "max": 1.0},
                    ],
                    "parameters": {"time": 0.5},
                }
            ]
        )
        sock.notifications.clear()
        sock.reconnect_on_next = True

        self.assertFalse(board.set_enabled("delay-1", False))

        self.assertEqual(board._runtime_socket_generation, 2)
        self.assertGreaterEqual(sock.notifications.count(("set", ["echo.on_off", 0])), 2)
        sock.notifications.clear()
        self.assertFalse(board.set_enabled("delay-1", False))
        self.assertEqual(sock.notifications, [])

    def test_amp_stage_change_is_generation_fenced(self) -> None:
        class ReconnectingSocket(_RecordingSocket):
            connection_generation = 1
            reconnect_on_next = False

            def notify(self, method: str, params: list[object]) -> None:
                super().notify(method, params)
                if self.reconnect_on_next:
                    self.reconnect_on_next = False
                    self.connection_generation += 1

        with tempfile.TemporaryDirectory() as temp_dir:
            nam_dir = Path(temp_dir) / "NAM"
            nam_dir.mkdir()
            nam_path = nam_dir / "generation.nam"
            nam_path.write_text("nam", encoding="utf-8")

            sock = ReconnectingSocket()
            board = Pedalboard(enable_runtime=True, sock=sock)
            board.sync(
                [
                    {
                        "id": "amp-test",
                        "name": "Generation Amp",
                        "type": "amp",
                        "instance_id": "amp-1",
                        "enabled": True,
                        "metadata": {
                            "amp_stage_config": {
                                "nam": {
                                    "enabled": True,
                                    "fileA": str(nam_path),
                                }
                            }
                        },
                    }
                ]
            )
            sock.notifications.clear()
            sock.reconnect_on_next = True

            result = board.set_amp_stage("amp-1", "nam", {"enabled": False})

            self.assertFalse(result["nam"]["enabled"])
            self.assertEqual(board._runtime_socket_generation, 2)
            self.assertGreaterEqual(sock.notifications.count(("set", ["mnam.on_off", 0])), 2)
            sock.notifications.clear()
            board.set_amp_stage("amp-1", "nam", {"enabled": False})
            self.assertEqual(sock.notifications, [])

    def test_nam_metadata_is_scanned_once_during_structural_load(self) -> None:
        sock = _RecordingSocket()
        with tempfile.TemporaryDirectory() as temp_dir:
            nam_dir = Path(temp_dir) / "NAM"
            nam_dir.mkdir()
            nam_path = nam_dir / "model.nam"
            nam_path.write_text(
                json.dumps({
                    "version": "0.5.4",
                    "architecture": "WaveNet",
                    "sample_rate": 44100,
                    "weights": [0.0],
                }),
                encoding="utf-8",
            )
            board = Pedalboard(enable_runtime=True, sock=sock)
            board.sync([
                {
                    "id": "amp-test",
                    "name": "Metadata Amp",
                    "type": "amp",
                    "instance_id": "amp-1",
                    "enabled": True,
                    "metadata": {
                        "amp_stage_config": {
                            "nam": {"enabled": True, "fileA": str(nam_path)},
                        },
                    },
                },
            ])

            first = board.cached_nam_model_metadata("amp-1")
            with mock.patch.object(Path, "open", side_effect=AssertionError("status must stay cached")):
                second = board.cached_nam_model_metadata("amp-1")

        self.assertEqual(first, second)
        self.assertEqual(first["expectedSampleRate"], 44100)
        self.assertEqual(first["architecture"], "WaveNet")
        self.assertEqual(first["effectiveComputeProfile"], "legacy-wavenet")
        self.assertTrue(first["resamplingRequired"])
        size_index = sock.notifications.index(("set", ["mnam.sizea", 1.0]))
        load_index = next(
            index
            for index, notification in enumerate(sock.notifications)
            if notification[0] == "set" and notification[1][0] == "mnam.loadapath"
        )
        self.assertLess(size_index, load_index)
        board.set_enabled("amp-1", False)
        bypassed = board.cached_nam_model_metadata("amp-1")
        self.assertTrue(bypassed["enabled"])
        self.assertFalse(bypassed["pedalEnabled"])
        self.assertFalse(bypassed["effectiveEnabled"])

    def test_a2_container_metadata_matches_configured_full_selection(self) -> None:
        document = {
            "architecture": "SlimmableContainer",
            "config": {
                "submodels": [
                    {
                        "max_value": 0.5,
                        "model": {"architecture": "WaveNet", "config": self._a2_config(3)},
                    },
                    {
                        "max_value": 1.0,
                        "model": {"architecture": "WaveNet", "config": self._a2_config(8)},
                    },
                ]
            },
        }

        metadata = board_engine._nam_compute_metadata(document)

        self.assertTrue(metadata["a2FastEligible"])
        self.assertEqual(metadata["availableComputeProfiles"], ["a2-lite", "a2-standard"])
        self.assertEqual(metadata["effectiveComputeProfile"], "a2-standard")
        self.assertEqual(metadata["a2FastRuntimeClass"], "A2FastModel<8>")
        self.assertEqual(metadata["expectedA2FastRuntimeClass"], "A2FastModel<8>")
        self.assertEqual(metadata["slimmableSize"], 1.0)

    def test_a2_container_metadata_matches_lite_rollback_selection(self) -> None:
        document = {
            "architecture": "SlimmableContainer",
            "config": {
                "submodels": [
                    {
                        "max_value": 0.5,
                        "model": {"architecture": "WaveNet", "config": self._a2_config(3)},
                    },
                    {
                        "max_value": 1.0,
                        "model": {"architecture": "WaveNet", "config": self._a2_config(8)},
                    },
                ]
            },
        }

        with mock.patch.object(board_engine, "DEFAULT_NAM_SLIMMABLE_SIZE", 0.49):
            metadata = board_engine._nam_compute_metadata(document)

        self.assertEqual(metadata["effectiveComputeProfile"], "a2-lite")
        self.assertEqual(metadata["expectedA2FastRuntimeClass"], "A2FastModel<3>")
        self.assertEqual(metadata["slimmableSize"], 0.49)

    @mock.patch.object(board_engine.nam_profile, "has_lite", return_value=True)
    def test_cached_nam_inventory_retains_legacy_pedal_with_dual_amp(self, _probe) -> None:
        document = {
            "architecture": "SlimmableContainer",
            "config": {
                "submodels": [
                    {
                        "max_value": 0.5,
                        "model": {"architecture": "WaveNet", "config": self._a2_config(3)},
                    },
                    {
                        "max_value": 1.0,
                        "model": {"architecture": "WaveNet", "config": self._a2_config(8)},
                    },
                ]
            },
        }
        sock = _RecordingSocket()
        with tempfile.TemporaryDirectory() as temp_dir:
            nam_dir = Path(temp_dir) / "NAM"
            nam_dir.mkdir()
            nam_path = nam_dir / "model.nam"
            nam_path.write_text(json.dumps(document), encoding="utf-8")
            board = Pedalboard(enable_runtime=True, sock=sock)
            board.sync([
                {
                    "id": "neural-nam",
                    "name": "NAM",
                    "type": "neural",
                    "instance_id": "nam-1",
                    "enabled": True,
                    "parameter_defs": [
                        {"key": "input", "gtx_name": "nam.input", "min": -20, "max": 6},
                    ],
                    "metadata": {"nam_path": str(nam_path)},
                },
                {
                    "id": "amp-test",
                    "name": "Inventory Amp",
                    "type": "amp",
                    "instance_id": "amp-1",
                    "enabled": True,
                    "metadata": {
                        "amp_stage_config": {
                            "nam": {
                                "enabled": True,
                                "dualMode": True,
                                "fileA": str(nam_path),
                                "fileB": str(nam_path),
                            },
                        },
                    },
                },
            ])

            inventory = board.cached_nam_models_metadata()

        self.assertEqual(
            [row["pluginId"] for row in inventory],
            ["nam", "mnam.a", "mnam.b"],
        )
        self.assertEqual(
            [row["effectiveComputeProfile"] for row in inventory],
            ["a2-lite", "a2-standard", "a2-standard"],
        )
        self.assertEqual(
            [row["expectedA2FastRuntimeClass"] for row in inventory],
            ["A2FastModel<3>", "A2FastModel<8>", "A2FastModel<8>"],
        )
        self.assertEqual([row["effectiveEnabled"] for row in inventory], [True, True, True])

    def test_first_empty_sync_materialises_base_chain_once(self) -> None:
        sock = _RecordingSocket()
        board = Pedalboard(enable_runtime=True, sock=sock)

        board.sync([])
        self.assertTrue(sock.notifications)
        self.assertIn(("set", ["gain.gain", 6.75]), sock.notifications)
        self.assertIn(("set", ["gain.on_off", 1]), sock.notifications)
        sock.notifications.clear()
        board.sync([])

        self.assertEqual(sock.notifications, [])

    def test_hidden_output_gain_is_fixed_for_blank_and_audible_amp_stacks(self) -> None:
        sock = _RecordingSocket()
        board = Pedalboard(enable_runtime=True, sock=sock)
        board.sync([])

        amp = next(
            entry
            for entry in board.get_virtual_pedal_library()
            if entry["type"] == "amp"
        )
        amp["instance_id"] = "amp-1"
        sock.notifications.clear()
        board.sync([amp])
        self.assertIn(("set", ["gain.position", 8]), sock.notifications)
        self.assertIn(("set", ["gain.gain", 6.75]), sock.notifications)

        sock.notifications.clear()
        amp["parameters"]["treble"] = 0.6
        board.sync([amp])
        self.assertEqual(sock.notifications, [])

        amp["metadata"]["amp_stage_config"]["head"]["tubeIndex"] = 0
        sock.notifications.clear()
        board.sync([amp], reassert_bypassed_plugins=True)
        self.assertEqual(board._virtual_loop_output_gain_db, 6.75)
        self.assertIn(("set", ["gain.gain", 6.75]), sock.notifications)
        self.assertIn(("set", ["gain.on_off", 1]), sock.notifications)

        sock.notifications.clear()
        board.sync([], reassert_bypassed_plugins=True)
        self.assertEqual(board._virtual_loop_output_gain_db, 6.75)
        self.assertIn(("set", ["gain.gain", 6.75]), sock.notifications)
        self.assertIn(("set", ["gain.on_off", 1]), sock.notifications)

    def test_resizing_song_pool_keeps_constant_output_gain_after_amp(self) -> None:
        sock = _RecordingSocket()
        board = Pedalboard(enable_runtime=True, sock=sock)
        catalog = {entry["id"]: entry for entry in board.get_virtual_pedal_library()}
        effect_ids = (
            "drive-a-clipper", "eq-artemis-eq", "boost-rangemaster", "drive-flapjack",
            "drive-tube-screamer", "eq-4-band-eq", "boost-ehx-mole", "dist-el-distortion",
            "drive-b-boom", "eq-low-high-pass-filter", "boost-ehx-hogsfoot", "drive-klon-centaur",
            "drive-ocd-drive", "eq-bi-quad-filter", "boost-high-freq-booster-i", "drive-jcm800-preamp",
            "fuzz-big-muff-pi", "comp-studio-compressor", "boost-high-freq-booster-ii", "drive-astrofuzz",
            "dist-mxr-distortion", "comp-noise-gate", "boost-linear-power-booster", "drive-bit-crusher",
        )
        effects = [
            {**deepcopy(catalog[effect_id]), "instance_id": effect_id, "enabled": False}
            for effect_id in effect_ids
        ]
        amp = {
            "id": "virtual-amp-stack", "type": "amp", "instance_id": "amp-1",
            "metadata": {"amp_stage_config": {
                "head": {"enabled": True, "tubeIndex": 0},
                "nam": {"enabled": False}, "ir": {"enabled": False},
            }},
        }
        nam = {
            "id": "neural-nam", "type": "neural", "instance_id": "nam-1", "enabled": False,
            "metadata": {"runtime_gtx_prefix": "nam"},
        }
        small_pool = [nam, *effects[:4], amp]
        adjacent_pool = [nam, *effects[:8], amp]
        large_pool = [nam, *effects, amp]
        for pool in (small_pool, large_pool, adjacent_pool, large_pool):
            sock.notifications.clear()
            board.sync(pool, retain_bypassed_plugins=True, externally_muted=True)
            values = {args[0]: args[1] for method, args in sock.notifications if method == "set"}
            self.assertEqual(values["mnam.position"], len(pool))
            self.assertEqual(values["gain.position"], len(pool) + 7)
            self.assertGreater(values["gain.position"], values["mnam.position"])
            self.assertEqual(values["gain.gain"], 6.75)

        sock.notifications.clear()
        board.sync(large_pool, retain_bypassed_plugins=True, externally_muted=True)
        self.assertEqual(sock.notifications, [])

    def test_visible_gain_pedal_is_added_to_hidden_output_calibration(self) -> None:
        sock = _RecordingSocket()
        board = Pedalboard(enable_runtime=True, sock=sock)
        gain = next(
            entry
            for entry in board.get_virtual_pedal_library()
            if entry["name"] == "Gain"
        )
        gain["instance_id"] = "gain-1"
        gain["parameters"]["gain"] = 3.25

        board.sync([gain])
        self.assertEqual(board._virtual_loop_output_gain_db, 10.0)
        self.assertIn(("set", ["gain.gain", 10.0]), sock.notifications)

        sock.notifications.clear()
        board.set_parameter("gain-1", "gain", 4.0)
        self.assertEqual(board._virtual_loop_output_gain_db, 10.75)
        self.assertEqual(sock.notifications[-2:], [
            ("set", ["gain.gain", 10.75]),
            ("set", ["gain.on_off", 1]),
        ])

        sock.notifications.clear()
        board.set_enabled("gain-1", False)
        self.assertEqual(board._virtual_loop_output_gain_db, 6.75)
        self.assertIn(("set", ["gain.gain", 6.75]), sock.notifications)
        self.assertEqual(sock.notifications[-1], ("set", ["gain.on_off", 1]))

    def test_visible_gain_pedals_stack_into_the_physical_output_gain(self) -> None:
        sock = _RecordingSocket()
        board = Pedalboard(enable_runtime=True, sock=sock)
        gain_template = next(
            entry
            for entry in board.get_virtual_pedal_library()
            if entry["name"] == "Gain"
        )
        first_gain = deepcopy(gain_template)
        first_gain["instance_id"] = "gain-1"
        first_gain["parameters"]["gain"] = 20.0
        second_gain = deepcopy(gain_template)
        second_gain["instance_id"] = "gain-2"
        second_gain["parameters"]["gain"] = 20.0

        board.sync([first_gain, second_gain])

        self.assertEqual(board._virtual_loop_output_gain_db, 40.0)
        self.assertIn(("set", ["gain.gain", 40.0]), sock.notifications)

        sock.notifications.clear()
        board.preview_parameter("gain-2", "gain", 10.0)

        self.assertIn(("set", ["gain.gain", 36.75]), sock.notifications)

        sock.notifications.clear()
        board.set_enabled("gain-2", False)

        self.assertEqual(board._virtual_loop_output_gain_db, 26.75)
        self.assertIn(("set", ["gain.gain", 26.75]), sock.notifications)

    def test_rpc_requests_use_sendall_and_unique_ids(self) -> None:
        raw = _RawSocket()
        with mock.patch(
            "models.objects.base.lib.pytarix.models.pedals.rpc.rpc.socket",
            return_value=raw,
        ):
            sock = RpcSocket(("localhost", 7000))
            first = sock.request("get", ["a"])
            second = sock.request("get", ["b"])

        sent = [json.loads(payload.decode("utf-8")) for payload in raw.sent]
        self.assertEqual([entry["id"] for entry in sent], [1, 2])
        self.assertEqual(first.result, {"ok": 1})
        self.assertEqual(second.result, {"ok": 2})
        self.assertGreater(raw.timeout, 0.0)

    def test_rpc_eof_malformed_data_and_remote_errors_are_distinct(self) -> None:
        class ScriptedRawSocket(_RawSocket):
            def __init__(self, response: bytes) -> None:
                super().__init__()
                self.response = response

            def sendall(self, payload: bytes) -> None:
                self.sent.append(payload)
                request = json.loads(payload.decode("utf-8"))
                response = self.response.replace(b"{id}", str(request.get("id", "")).encode("ascii"))
                if response:
                    self.responses.append(response)

        cases = [
            (b"", RpcTransportError),
            (b"not-json\n", RpcProtocolError),
            (
                b'{"jsonrpc":"2.0","id":{id},"error":{"code":-1,"message":"bad value"}}\n',
                RpcRemoteError,
            ),
        ]
        for response, expected_error in cases:
            with self.subTest(expected_error=expected_error.__name__):
                raw = ScriptedRawSocket(response)
                with mock.patch(
                    "models.objects.base.lib.pytarix.models.pedals.rpc.rpc.socket",
                    return_value=raw,
                ):
                    sock = RpcSocket(("localhost", 7000))
                    with self.assertRaises(expected_error):
                        sock.request("get", ["gain"])

    def test_rpc_response_reordering_is_deferred_by_unique_id(self) -> None:
        class ReorderedRawSocket(_RawSocket):
            def sendall(self, payload: bytes) -> None:
                self.sent.append(payload)

        raw = ReorderedRawSocket()
        with mock.patch(
            "models.objects.base.lib.pytarix.models.pedals.rpc.rpc.socket",
            return_value=raw,
        ):
            sock = RpcSocket(("localhost", 7000))
            first_id = sock.call("get", ["a"])
            second_id = sock.call("get", ["b"])
            raw.responses.extend(
                [
                    (json.dumps({"jsonrpc": "2.0", "id": second_id, "result": {"value": "b"}}) + "\n").encode(),
                    (json.dumps({"jsonrpc": "2.0", "id": first_id, "result": {"value": "a"}}) + "\n").encode(),
                ]
            )

            first = sock.receive(expected_id=first_id)
            second = sock.receive(expected_id=second_id)

        self.assertEqual(first.result, {"value": "a"})
        self.assertEqual(second.result, {"value": "b"})
        self.assertEqual(raw.responses, [])

    def test_shared_rpc_reconnects_on_transport_failure_but_not_remote_error(self) -> None:
        failed = mock.Mock()
        failed.request.side_effect = RpcTransportError("closed")
        healthy_result = object()
        healthy = mock.Mock()
        healthy.request.return_value = healthy_result
        proxy = gtx.SharedRpcSocket(port=7999)

        with mock.patch.object(gtx, "get_shared_socket", side_effect=[failed, healthy]) as socket_getter:
            self.assertIs(proxy.request("get", ["gain"]), healthy_result)
        self.assertEqual(socket_getter.call_count, 2)
        self.assertTrue(socket_getter.call_args_list[-1].kwargs["refresh"])

        rejected = mock.Mock()
        rejected.request.side_effect = RpcRemoteError({"code": -1, "message": "invalid"}, 1)
        with mock.patch.object(gtx, "get_shared_socket", return_value=rejected) as socket_getter:
            with self.assertRaises(RpcRemoteError):
                proxy.request("get", ["gain"])
        socket_getter.assert_called_once()

    def test_cached_status_paths_perform_no_guitarix_reads_or_amp_creation(self) -> None:
        sock = _RecordingSocket()
        config = VirtualConfig(
            name="Runtime Primary Virtual Stack",
            stack_id="primary",
            runtime_enabled=True,
        )
        config.attach_socket(sock)
        config.sync(
            [
                {
                    "id": "amp-test",
                    "name": "Status Amp",
                    "type": "amp",
                    "instance_id": "amp-1",
                    "enabled": True,
                    "metadata": {"amp_stage_config": {"nam": {"enabled": False}}},
                }
            ]
        )
        config.set_amp_head_parameters({"amp2.stage2.gain1": -3.0})
        sock.notifications.clear()
        sock.requests.clear()

        with tempfile.TemporaryDirectory() as temp_dir:
            context = BackendContext(data_root=Path(temp_dir))
            context.runtime_virtual_configs["primary"] = config
            with mock.patch.object(backend_rpc, "shared_socket_for_port", return_value=sock):
                stage = dispatch(
                    "runtime.virtualAmp.stage.status",
                    {"stackId": "primary", "instanceId": "amp-1"},
                    context=context,
                )

                self.assertFalse(stage["ampStageConfig"]["nam"]["enabled"])
                self.assertEqual(sock.requests, [])
                self.assertEqual(sock.notifications, [])

                before = config.to_list()
                with self.assertRaises(RpcError):
                    dispatch(
                        "runtime.virtualAmp.stage.status",
                        {"stackId": "primary", "instanceId": "missing-amp"},
                        context=context,
                    )
                self.assertEqual(config.to_list(), before)
                self.assertEqual(sock.notifications, [])
            context.shutdown_runtime_services()

        with tempfile.TemporaryDirectory() as temp_dir:
            empty_context = BackendContext(data_root=Path(temp_dir))
            with mock.patch.object(
                backend_rpc,
                "shared_socket_for_port",
                side_effect=AssertionError("status must not attach Guitarix"),
            ):
                with self.assertRaises(RpcError):
                    dispatch(
                        "runtime.virtualAmp.stage.status",
                        {"stackId": "primary", "instanceId": "missing-amp"},
                        context=empty_context,
                    )
                dispatch(
                    "runtime.mixer.control",
                    {"action": "status"},
                    context=empty_context,
                )
            self.assertEqual(empty_context.runtime_virtual_configs, {})
            empty_context.shutdown_runtime_services()

    def test_stalled_guitarix_port_does_not_block_other_port_lookup(self) -> None:
        slow_started = Event()
        release_slow = Event()
        fast_finished = Event()
        sockets = {7000: object(), 7001: object()}

        def connect(*, start_if_missing: bool, port: int):
            del start_if_missing
            if port == 7000:
                slow_started.set()
                release_slow.wait(1.0)
            return sockets[port]

        gtx.clear_shared_socket()
        try:
            with mock.patch.object(gtx, "open_connection", side_effect=connect):
                slow = Thread(target=lambda: gtx.get_shared_socket(port=7000, refresh=True), daemon=True)
                slow.start()
                self.assertTrue(slow_started.wait(1.0))
                fast = Thread(
                    target=lambda: (gtx.get_shared_socket(port=7001, refresh=True), fast_finished.set()),
                    daemon=True,
                )
                fast.start()
                self.assertTrue(fast_finished.wait(0.2))
                release_slow.set()
                slow.join(timeout=1.0)
                fast.join(timeout=1.0)
        finally:
            release_slow.set()
            gtx.clear_shared_socket()

    def test_latest_value_dispatcher_keeps_one_replacement_per_key(self) -> None:
        started = Event()
        release = Event()
        applied: list[int] = []
        dispatcher = LatestValueDispatcher("test", minimum_interval=0.0, max_keys=4)

        def first_action() -> None:
            started.set()
            release.wait(1.0)
            applied.append(0)

        try:
            dispatcher.submit("gain", first_action)
            self.assertTrue(started.wait(1.0))
            for value in range(1, 1000):
                dispatcher.submit("gain", lambda value=value: applied.append(value))

            status = dispatcher.status()
            self.assertEqual(status["activeKey"], "gain")
            self.assertEqual(status["pendingKeys"], ["gain"])
            release.set()
            self.assertTrue(dispatcher.wait_idle(2.0))
            self.assertEqual(applied, [0, 999])
            self.assertEqual(dispatcher.status()["superseded"], 998)
        finally:
            release.set()
            dispatcher.shutdown_service()

    def test_control_status_reports_only_dispatched_values_and_authoritative_commit(self) -> None:
        started = Event()
        release = Event()
        events: list[dict[str, object]] = []
        dispatcher = LatestValueDispatcher(
            "status",
            minimum_interval=0.0,
            status_callback=events.append,
        )

        def active() -> None:
            started.set()
            release.wait(1.0)

        try:
            dispatcher.submit("gain", active, interaction_id="drag-1", sequence=1)
            self.assertTrue(started.wait(1.0))
            dispatcher.submit("gain", lambda: None, interaction_id="drag-1", sequence=2)
            dispatcher.submit("gain", lambda: None, interaction_id="drag-1", sequence=3)
            release.set()
            self.assertTrue(dispatcher.wait_idle(1.0))
            dispatcher.run_commit(
                "gain",
                lambda: None,
                interaction_id="drag-1",
                sequence=4,
            )
            with self.assertRaisesRegex(ValueError, "already committed"):
                dispatcher.run_commit(
                    "gain",
                    lambda: None,
                    interaction_id="drag-1",
                    sequence=5,
                )

            self.assertEqual([event["sequence"] for event in events], [1, 3, 4, 5])
            self.assertEqual([event["authoritative"] for event in events], [False, False, True, True])
            self.assertEqual(
                [event["state"] for event in events],
                ["dispatched", "dispatched", "dispatched", "failed"],
            )
            self.assertTrue(all(not event["deliveryConfirmed"] for event in events))
            self.assertEqual(dispatcher.status()["applied"], 0)
            self.assertEqual(dispatcher.status()["dispatched"], 3)
            self.assertTrue(all("queueDelayMs" in event or "dispatchMs" in event for event in events))
            self.assertNotIn(2, [event["sequence"] for event in events])
        finally:
            release.set()
            dispatcher.shutdown_service()

    def test_authoritative_uart_ack_is_reported_without_relabelling_guitarix_dispatch(self) -> None:
        dispatcher = LatestValueDispatcher("firmware-mixer", minimum_interval=0.0)
        try:
            result = dispatcher.run_commit(
                "mixer:bus-a",
                lambda: {
                    "firmware": {
                        "uartAcknowledged": True,
                        "uartAcknowledgementMs": 24.5,
                        "uartAcknowledgedMonotonicSeconds": 123.25,
                    }
                },
                interaction_id="drag-ack",
                sequence=9,
            )
            status = dispatcher.status()
            terminal = status["recentAuthoritative"][-1]

            self.assertTrue(result["firmware"]["uartAcknowledged"])
            self.assertEqual(terminal["state"], "dispatched")
            self.assertTrue(terminal["deliveryConfirmed"])
            self.assertTrue(terminal["uartAcknowledged"])
            self.assertEqual(terminal["uartAcknowledgementMs"], 24.5)
            self.assertEqual(terminal["uartAcknowledgedMonotonicSeconds"], 123.25)
            self.assertIn("queueDelayMs", terminal)
            self.assertIn("totalMs", terminal)
            self.assertEqual(status["applied"], 0)
        finally:
            dispatcher.shutdown_service()

    def test_latest_value_dispatcher_rejects_out_of_order_sequences(self) -> None:
        applied: list[int] = []
        dispatcher = LatestValueDispatcher("sequence", minimum_interval=0.0)
        try:
            newest = dispatcher.submit(
                "gain",
                lambda: applied.append(8),
                interaction_id="drag-1",
                sequence=8,
            )
            stale = dispatcher.submit(
                "gain",
                lambda: applied.append(7),
                interaction_id="drag-1",
                sequence=7,
            )
            self.assertTrue(newest["accepted"])
            self.assertFalse(stale["accepted"])
            self.assertTrue(dispatcher.wait_idle(1.0))
            self.assertEqual(applied, [8])
            with self.assertRaisesRegex(ValueError, "Stale control commit sequence"):
                dispatcher.run_commit(
                    "gain",
                    lambda: applied.append(6),
                    interaction_id="drag-1",
                    sequence=6,
                )
        finally:
            dispatcher.shutdown_service()

    def test_latest_value_dispatcher_bounds_historical_key_metadata(self) -> None:
        dispatcher = LatestValueDispatcher("history", minimum_interval=0.0, max_keys=4)
        try:
            for index in range(40):
                dispatcher.submit(
                    f"parameter-{index}",
                    lambda: None,
                    interaction_id=f"drag-{index}",
                    sequence=1,
                )
                self.assertTrue(dispatcher.wait_idle(1.0))

            status = dispatcher.status()
            self.assertLessEqual(status["trackedKeyCount"], 8)
            self.assertLessEqual(len(status["last"]), 8)
        finally:
            dispatcher.shutdown_service()

    def test_mixer_preview_exact_wire_shape_queues_fast_path(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            context = BackendContext(data_root=Path(temp_dir))
            with mock.patch("backend.rpc.set_mixer_strip_level", return_value={"level": 42}) as apply_level:
                result = dispatch(
                    "runtime.mixer.level.preview",
                    {
                        "stripId": "bus-a-gain",
                        "level": 42,
                        "interactionId": "drag-1",
                        "sequence": 7,
                    },
                    context=context,
                )
                dispatcher = next(
                    service
                    for service in context.runtime_services.values()
                    if isinstance(service, LatestValueDispatcher)
                )
                self.assertTrue(dispatcher.wait_idle(1.0))

            self.assertTrue(result["accepted"])
            self.assertEqual(result["interactionId"], "drag-1")
            self.assertEqual(result["sequence"], 7)
            self.assertTrue(apply_level.call_args.kwargs["preview"])
            context.shutdown_runtime_services()

    def test_commit_fence_discards_stale_preview_and_waits_for_active_value(self) -> None:
        started = Event()
        release = Event()
        finished = Event()
        applied: list[str] = []
        dispatcher = LatestValueDispatcher("fence", minimum_interval=0.0)

        def active() -> None:
            started.set()
            release.wait(1.0)
            applied.append("active")

        try:
            dispatcher.submit("gain", active)
            self.assertTrue(started.wait(1.0))
            dispatcher.submit("gain", lambda: applied.append("stale"))

            fence = Thread(
                target=lambda: (
                    dispatcher.run_commit("gain", lambda: applied.append("commit")),
                    finished.set(),
                ),
                daemon=True,
            )
            fence.start()
            self.assertFalse(finished.wait(0.02))
            late = dispatcher.submit("gain", lambda: applied.append("late"))
            self.assertFalse(late["accepted"])
            release.set()
            self.assertTrue(finished.wait(1.0))
            fence.join(timeout=1.0)
            self.assertEqual(applied, ["active", "commit"])
        finally:
            release.set()
            dispatcher.shutdown_service()

    def test_commit_retires_interaction_and_rejects_delayed_preview(self) -> None:
        applied: list[str] = []
        dispatcher = LatestValueDispatcher("retired", minimum_interval=0.0)
        try:
            dispatcher.submit(
                "gain",
                lambda: applied.append("preview"),
                interaction_id="drag-1",
                sequence=3,
            )
            self.assertTrue(dispatcher.wait_idle(1.0))
            dispatcher.run_commit(
                "gain",
                lambda: applied.append("commit"),
                interaction_id="drag-1",
                sequence=4,
            )

            delayed = dispatcher.submit(
                "gain",
                lambda: applied.append("delayed"),
                interaction_id="drag-1",
                sequence=3,
            )
            fresh = dispatcher.submit(
                "gain",
                lambda: applied.append("fresh"),
                interaction_id="drag-2",
                sequence=1,
            )
            self.assertFalse(delayed["accepted"])
            self.assertTrue(fresh["accepted"])
            self.assertTrue(dispatcher.wait_idle(1.0))
            self.assertEqual(applied, ["preview", "commit", "fresh"])
        finally:
            dispatcher.shutdown_service()

    def test_virtual_pedal_preview_accepts_touch_wire_aliases(self) -> None:
        class FakeConfig:
            def __init__(self) -> None:
                self.calls: list[tuple[str, str, float]] = []

            def preview_parameter(self, instance_id: str, parameter: str, value: float) -> float:
                self.calls.append((instance_id, parameter, value))
                return value

        config = FakeConfig()
        with tempfile.TemporaryDirectory() as temp_dir:
            context = BackendContext(data_root=Path(temp_dir))
            with mock.patch("backend.rpc._runtime_config_for_stack", return_value=("secondary", config)) as resolve:
                result = dispatch(
                    "runtime.virtualPedal.parameter.preview",
                    {
                        "virtualLoop": 2,
                        "pedalId": "delay-1",
                        "parameter": "feedback",
                        "value": 0.75,
                        "interactionId": "knob-1",
                        "sequence": 9,
                    },
                    context=context,
                )
                dispatcher = next(
                    service
                    for service in context.runtime_services.values()
                    if isinstance(service, LatestValueDispatcher)
                )
                self.assertTrue(dispatcher.wait_idle(1.0))

            resolve.assert_called_once_with(context, 2)
            self.assertEqual(config.calls, [("delay-1", "feedback", 0.75)])
            self.assertEqual(result["stackId"], "secondary")
            self.assertEqual(result["pedalId"], "delay-1")
            context.shutdown_runtime_services()

    def test_unknown_amp_preview_never_materialises_authoritative_state(self) -> None:
        class MissingConfig:
            def preview_parameter(self, instance_id: str, parameter: str, value: float):
                del instance_id, parameter, value
                return None

            def ensure_amp_target(self, instance_id: str) -> bool:
                raise AssertionError(f"preview mutated amp target {instance_id}")

        config = MissingConfig()
        with tempfile.TemporaryDirectory() as temp_dir:
            context = BackendContext(data_root=Path(temp_dir))
            with mock.patch("backend.rpc._runtime_config_for_stack", return_value=("primary", config)):
                result = dispatch(
                    "runtime.virtualPedal.parameter.preview",
                    {
                        "stackId": "primary",
                        "pedalId": "amp-missing",
                        "parameter": "gain",
                        "value": 0.75,
                        "interactionId": "knob-missing",
                        "sequence": 1,
                    },
                    context=context,
                )
                dispatcher = next(
                    service
                    for service in context.runtime_services.values()
                    if isinstance(service, LatestValueDispatcher)
                )
                self.assertTrue(dispatcher.wait_idle(1.0))

            self.assertTrue(result["accepted"])
            self.assertEqual(dispatcher.status()["failed"], 1)
            context.shutdown_runtime_services()

    def test_recorder8_never_resizes_managed_jack(self) -> None:
        with mock.patch.object(backend_rpc, "_jack_buffer_size", return_value=32):
            with mock.patch.object(backend_rpc.jack_graph, "request_buffer_size") as resize:
                backend_rpc._prepare_recorder8_runtime()
        resize.assert_not_called()

        with mock.patch.object(backend_rpc, "_jack_buffer_size", return_value=64):
            with mock.patch.object(backend_rpc.jack_graph, "request_buffer_size") as resize:
                with self.assertRaisesRegex(RuntimeError, "Restart the managed audio session"):
                    backend_rpc._prepare_recorder8_runtime()
        resize.assert_not_called()

    def test_recorder8_uses_fixed_session_profile_and_probe_cannot_autostart_jack(self) -> None:
        completed = backend_rpc.subprocess.CompletedProcess(["jack_bufsize"], 0, stdout="128\n", stderr="")
        with mock.patch.dict("os.environ", {"JACK_FRAMES_PER_PERIOD": "128"}, clear=False):
            with mock.patch.object(backend_rpc.subprocess, "run", return_value=completed) as run:
                backend_rpc._prepare_recorder8_runtime()

        self.assertEqual(run.call_args.kwargs["env"]["JACK_NO_START_SERVER"], "1")

    def test_idless_preview_is_classified_as_notification(self) -> None:
        self.assertTrue(
            _is_json_rpc_notification(
                json.dumps(
                    {
                        "method": "runtime.mixer.level.preview",
                        "params": {"stripId": "bus-a-gain", "level": 50},
                    }
                )
            )
        )
        self.assertFalse(
            _is_json_rpc_notification(
                json.dumps(
                    {
                        "id": "commit-1",
                        "method": "runtime.mixer.control",
                        "params": {"action": "level", "stripId": "bus-a-gain", "level": 50},
                    }
                )
            )
        )

    def test_context_shutdown_drains_active_dispatch_and_rejects_new_work(self) -> None:
        entered = Event()
        release = Event()
        dispatch_finished = Event()
        shutdown_finished = Event()

        def blocking_handler(context: BackendContext, params: dict[str, object]) -> dict[str, object]:
            del context, params
            entered.set()
            release.wait(1.0)
            return {"completed": True}

        with tempfile.TemporaryDirectory() as temp_dir:
            context = BackendContext(data_root=Path(temp_dir))
            with mock.patch.dict(backend_rpc.METHODS, {"test.blocking": blocking_handler}):
                worker = Thread(
                    target=lambda: (
                        dispatch("test.blocking", context=context),
                        dispatch_finished.set(),
                    ),
                    daemon=True,
                )
                worker.start()
                self.assertTrue(entered.wait(1.0))

                shutdown = Thread(
                    target=lambda: (context.shutdown_runtime_services(), shutdown_finished.set()),
                    daemon=True,
                )
                shutdown.start()
                with context._dispatch_condition:
                    self.assertTrue(
                        context._dispatch_condition.wait_for(
                            lambda: context._runtime_stopping,
                            timeout=1.0,
                        )
                    )
                self.assertFalse(shutdown_finished.wait(0.05))
                with self.assertRaisesRegex(RpcError, "shutting down"):
                    dispatch("test.blocking", context=context)

                release.set()
                self.assertTrue(dispatch_finished.wait(1.0))
                self.assertTrue(shutdown_finished.wait(1.0))
                worker.join(timeout=1.0)
                shutdown.join(timeout=1.0)
