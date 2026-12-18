# SPDX-License-Identifier: GPL-2.0-or-later
"""Dual archive, ordered resource and generation tests with no audio service."""
from copy import deepcopy
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from backend.prepared_scenes import _prepared_resource_references, _prepared_resource_paths
from models.objects.base.lib.pytarix.models import _board_engine as engine
from models.objects.base.lib.virtual_config import VirtualConfig
from test_audio_session import FakeSocket


class DualCaptureTests(unittest.TestCase):
    def setUp(self) -> None:
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.object(engine, "LOCAL_DATA_DIR", self.root))
        self.pedal = next(p for p in engine.Pedalboard().get_virtual_pedal_library()
                          if p["id"] == "mod-ltvir-dual")
        self.pedal.update(instance_id="dual", enabled=True, name="NAM")
        self.pedal["metadata"].update(ltvir_version=1, runtime_gtx_prefix="ltvir_dual")
        for slot in "ab":
            key = slot * 32
            bank = self.root / "LTVIR" / (key + ".vir")
            bank.mkdir(parents=True)
            (bank / "capture.json").write_text(json.dumps(dict(id=key, kind="ltvir", status="ready")))
            (bank / "metadata.json").write_text(json.dumps(dict(fs=48000, layout="mono", N=8, version=0)))
            (bank / "snapshots.wav").write_bytes(b"fixture")
            self.pedal["metadata"]["ltvir_path_" + slot] = str(bank)
            self.pedal["metadata"]["ltvir_id_" + slot] = key
        self.pedal["parameters"].update(route=2, bias=.25, manual=1, phase_a=.325, link=1, p=3, q=2)

    def test_recall_preload_b_only_and_bypass(self) -> None:
        saved = VirtualConfig.from_list([self.pedal]).to_dict()
        scene = VirtualConfig.from_dict(saved).to_list()
        for loop in ("primary", "secondary"):
            events = []
            sock = FakeSocket(loop, events)
            sock.parameter_ids = ["ltvir_dual.prepare", "ltvir_dual.commit"]
            board = engine.Pedalboard(enable_runtime=True, sock=sock)
            board.prepare_sync_source(scene)
            prepare = next(json.loads(e[-1][1]) for e in events if e[-1][0] == "ltvir_dual.prepare")
            self.assertNotEqual(prepare["a"], prepare["b"])
            board.sync(scene)
            def applied():
                pairs = next(e[-1] for e in reversed(events) if e[2] == "set_scene")
                return dict(zip(pairs[::2], pairs[1::2]))
            first = json.loads(applied()["ltvir_dual.commit"])
            self.assertEqual(first["identity"], prepare["identity"])
            self.assertEqual(first["controls"]["phase_a"], .325)
            self.assertEqual(first["controls"]["p"], 3)
            other = deepcopy(scene)
            for key in ("ltvir_path_", "ltvir_id_"):
                other[0]["metadata"][key+"b"] = other[0]["metadata"][key+"a"]
            board.sync(other)
            second = json.loads(applied()["ltvir_dual.commit"])
            self.assertGreater(second["generation"], first["generation"])
            self.assertEqual(second["a"], second["b"])
            board.sync([dict(other[0], enabled=False)])
            self.assertEqual(applied()["ltvir_dual.on_off"], 0)
            board.sync(scene)
            self.assertEqual(applied()["ltvir_dual.on_off"], 1)
            with self.assertRaisesRegex(ValueError, "Only one"):
                board.sync([*scene,dict(self.pedal,instance_id="copy")])

    def test_assets_and_errors(self) -> None:
        scene = {"virtualStacks":{"primary":[self.pedal]}}
        self.assertEqual(len(_prepared_resource_paths(scene)), 2)
        self.assertEqual([field for _, _, field in _prepared_resource_references({1:scene})],
                         ["ltvir_path_a","ltvir_path_b"])
        sock = FakeSocket("primary", [])
        board = engine.Pedalboard(enable_runtime=True, sock=sock)
        with self.assertRaisesRegex(ValueError, "does not support"):
            board.prepare_sync_source([self.pedal])
        sock.parameter_ids = ["ltvir_dual.prepare","ltvir_dual.commit"]
        path = Path(self.pedal["metadata"]["ltvir_path_b"])
        (path / "capture.json").write_text('{"id":"wrong"}')
        with self.assertRaisesRegex(ValueError, "Capture B"):
            board.prepare_sync_source([self.pedal])
        (path / "escape").symlink_to(self.root)
        with self.assertRaisesRegex(ValueError, "Capture B"):
            board.prepare_sync_source([self.pedal])

    def test_single_dual_single_round_trip(self) -> None:
        single = next(p for p in engine.Pedalboard().get_virtual_pedal_library()
                      if p["id"] == "mod-ltvir")
        single.update(instance_id="single", enabled=True, name="Digital Delay",
                      parameters=dict(rate=1.34, mix=.56, freeze=1, phase_position=.325),
                      metadata=dict(runtime_gtx_prefix="ltvir", ltvir_hz=2.2,
                                    ltvir_path=self.pedal["metadata"]["ltvir_path_a"]))
        original = json.dumps(VirtualConfig.from_list([single]).to_dict(), sort_keys=True)
        events = []
        sock = FakeSocket("primary", events)
        sock.parameter_ids = ["ltvir.prepare", "ltvir.bank", "ltvir_dual.prepare", "ltvir_dual.commit"]
        board = engine.Pedalboard(enable_runtime=True, sock=sock)
        dual = json.dumps(VirtualConfig.from_list([self.pedal]).to_dict())
        for payload in (original, dual, original):
            scene = VirtualConfig.from_dict(json.loads(payload)).to_list()
            board.prepare_sync_source(scene)
            board.sync(scene)
            pairs = next(e[-1] for e in reversed(events) if e[2] == "set_scene")
            applied = dict(zip(pairs[::2], pairs[1::2]))
            if payload == dual:
                self.assertEqual(json.loads(applied["ltvir_dual.commit"])["controls"]["q"], 2)
            else:
                self.assertEqual(applied["ltvir.bank"], single["metadata"]["ltvir_path"])
                for field, value in single["parameters"].items():
                    self.assertEqual(applied["ltvir." + field], value)
        with self.assertRaisesRegex(ValueError, "Only one"):
            board.sync([single, self.pedal])

    def test_removed_after_preload(self) -> None:
        sock = FakeSocket("secondary", [])
        sock.parameter_ids = ["ltvir_dual.prepare", "ltvir_dual.commit"]
        board = engine.Pedalboard(enable_runtime=True, sock=sock)
        board.prepare_sync_source([self.pedal])
        (Path(self.pedal["metadata"]["ltvir_path_b"]) / "snapshots.wav").unlink()
        with self.assertRaisesRegex(ValueError, "Capture B"):
            board.sync([self.pedal])
