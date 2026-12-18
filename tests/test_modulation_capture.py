import hashlib
import json
import os
import struct
from pathlib import Path
import tempfile
import threading
import unittest
from unittest.mock import Mock, patch

from backend.capture import CaptureService, CaptureStopped
from backend.capture_audio import _live_comparison_scale
from backend.modulation_capture import _calibrate, _keep_recording, _workspace
from backend.prepared_scenes import _file_content_identity, _file_stamp
from backend.tone3000 import Tone3000Client, ToneError
from models.objects.base.lib.pytarix.models import _board_engine as engine
from models.objects.base.lib.virtual_config import VirtualConfig
from test_audio_session import FakeSocket


class ModulationTests(unittest.TestCase):
    def test_diagnostics_are_opt_in_and_isolated_per_take(self):
        target = self.root / "first.vir"
        with patch.dict(os.environ, HOUSTON_LTVIR_DIAGNOSTICS=""):
            with _workspace(target, 1) as tmp:
                self.assertFalse((tmp / "gains.jsonl").exists())
            self.assertFalse(tmp.exists())
        with patch.dict(os.environ, HOUSTON_LTVIR_DIAGNOSTICS=str(self.root)):
            with self.assertRaises(CaptureStopped):
                with _workspace(target, 1) as folder:
                    self.assertEqual(folder.name, "first")
                    self.assertTrue((folder / "gains.jsonl").is_file())
                    (folder / "pilot-adc.wav").write_bytes(b"raw")
                    raise CaptureStopped("stop")
            self.assertEqual((folder / "pilot-adc.wav").read_bytes(), b"raw")
            with self.assertRaises(FileExistsError), _workspace(target, 1):
                self.fail("Must not reuse a previous take")

    def test_diagnostics_check_space_before_recording(self):
        with patch.dict(os.environ, HOUSTON_LTVIR_DIAGNOSTICS=str(self.root)), \
                patch("backend.modulation_capture.shutil.disk_usage", return_value=Mock(free=100 * 1024**2)):
            with self.assertRaisesRegex(RuntimeError, "Free at least"), _workspace(self.root / "first.vir", 96):
                self.fail("Insufficient room for raw and trimmed WAVs")
            self.assertFalse((self.root / "first").exists())

    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.client = Tone3000Client(self.root / "account.json")
        self.client.opener.open = Mock(side_effect=AssertionError("network access"))
        self.service = CaptureService(self.client, self.record, Mock())
        self.addCleanup(self.service.shutdown_service)
        self.request = dict(kind="ltvir", name="mY trem", loops=[1])

    def record(self, loops, source, output, **options):
        output.mkdir()
        (output / "metadata.json").write_text(json.dumps(dict(version=0, layout="mono", fs=48000)))
        (output / "snapshots.wav").write_bytes(b"fixture")
        options["progress"](stage="measuring", elapsed=1, duration=192, peak=0.5)
        return dict(hz=2.2, sendDb=-18, returnDb=5, delay=100, noiseDb=-26, guitarDb=-23)

    def capture(self, **kwargs):
        state = self.service.start({**self.request, **kwargs})
        self.assertTrue(state["locked"])
        self.service.recorder.join(3)
        self.assertFalse(self.service.locked)
        return self.service.status()["jobs"][0]

    def test_offline_library_archive_rename_and_missing_bank(self):
        with self.assertRaises(ToneError):
            self.service.start(dict(self.request, profile="invalid"))
        a = self.capture()
        b = self.capture(profile="denser")
        self.assertEqual((a["profile"], b["profile"]), ("detail", "denser"))
        self.assertNotEqual(a["bankPath"], b["bankPath"])
        self.assertTrue(b["downloaded"])
        self.service.rename(dict(id=b["id"], name="New TREM"))
        self.service.state_file.unlink()
        restarted = CaptureService(self.client, self.record, Mock())
        self.addCleanup(restarted.shutdown_service)
        self.assertEqual(restarted.jobs[b["id"]]["name"], "New TREM")
        self.assertEqual(restarted.jobs[b["id"]]["localPath"], b["bankPath"])
        (Path(a["bankPath"]) / "snapshots.wav").unlink()
        with self.assertRaisesRegex(ToneError, "missing"):
            restarted.preview(dict(id=a["id"], compare="model", input=1))
        restarted.remove(dict(id=b["id"]))
        self.assertFalse(Path(b["bankPath"]).exists())
        self.client.opener.open.assert_not_called()

    def test_current_and_previous_profiles_survive_library_rebuild(self):
        profiles = ("fast", "detail", "extended", "quick", "dense", "denser", "long")
        jobs = {name: self.capture(profile=name)["id"] for name in profiles}
        self.service.state_file.unlink()
        restarted = CaptureService(self.client, self.record, Mock())
        self.addCleanup(restarted.shutdown_service)
        for name, key in jobs.items():
            with self.subTest(profile=name):
                self.assertEqual(restarted.jobs[key]["profile"], name)

    def test_fit_mode_routes_and_survives_restart(self):
        with self.assertRaises(ToneError):
            self.service.start(dict(self.request, fitMode="unknown"))
        with self.assertRaises(ToneError):
            self.service.start(dict(self.request, profile="long", fitMode="refined"))
        self.service.record = Mock(wraps=self.record)
        self.capture()
        self.assertEqual(self.service.record.call_args.kwargs["fit_mode"], "standard")
        for mode in ("enhanced", "refined"):
            job = self.capture(fitMode=mode)
            self.assertEqual(job["fitMode"], mode)
            self.assertEqual(self.service.record.call_args.kwargs["fit_mode"], mode)
        self.service.state_file.unlink()
        restarted = CaptureService(self.client, self.record, Mock())
        self.addCleanup(restarted.shutdown_service)
        self.assertEqual(restarted.jobs[job["id"]]["fitMode"], "refined")
        self.client.opener.open.assert_not_called()

    def test_desktop_sources_survive_workspace_cleanup(self):
        bank = self.root / "example.vir"
        bank.mkdir()
        with tempfile.TemporaryDirectory(dir=self.root) as tmp:
            folder = Path(tmp)
            for stage in ("loop", "pilot", "take"):
                for side in ("send", "return"):
                    (folder / f"{stage}-{side}.wav").write_bytes(b"frames")
            (folder / "session.json").write_text("{}")
            (folder / "private.log").touch()
            _keep_recording(folder, bank)
        from models.objects.base.lib.modulation_bank import valid_modulation_bank
        (bank / "metadata.json").write_text(json.dumps(dict(version=0, layout="mono", fs=48000)))
        (bank / "snapshots.wav").write_bytes(b"fixture")
        self.assertTrue(valid_modulation_bank(bank))
        identity = _file_content_identity(bank)
        self.assertIsNotNone(identity)
        src = bank / "refinement"
        self.assertFalse((src / "private.log").exists())
        lines = (src / "SHA256SUMS").read_text().splitlines()
        self.assertEqual(len(lines), 7)
        for line in lines:
            digest, name = line.split("  ")
            self.assertEqual(hashlib.sha256((src / name).read_bytes()).hexdigest(), digest)

        (src / "session.json").write_text("changed")
        self.assertEqual(identity, _file_content_identity(bank))
        (src / "take-return.wav").unlink()
        self.assertFalse(valid_modulation_bank(bank))
        (src / "take-return.wav").symlink_to(bank / "snapshots.wav")
        self.assertFalse(valid_modulation_bank(bank))
        self.assertIsNone(_file_content_identity(bank))

    def test_cancel_does_not_publish_partial_bank(self):
        started = threading.Event()

        def wait(loops, source, output, **options):
            self.record(loops, source, output, **options)
            started.set()
            options["cancel"].wait(3)
            raise CaptureStopped()

        self.service.record = wait
        job = self.service.start(self.request)["jobs"][0]
        self.assertTrue(started.wait(2))
        self.assertEqual(self.service.status()["jobs"][0]["peakDb"], -6)
        self.service.cancel(job)
        self.service.recorder.join(3)
        self.assertEqual(self.service.status()["jobs"][0]["status"], "cancelled")
        self.assertFalse(list(self.service.library.iterdir()))

    def test_calibration_reduces_clipped_send_and_rejects_silence(self):
        with patch("backend.modulation_capture._measure", side_effect=[1, 0.2, 0, 1, 1]) as measure:
            args = (self.root, (), (0, 0), threading.Event(), Mock())
            self.assertEqual(_calibrate(*args), (-24, 6))
            self.assertEqual(measure.call_args_list[0].args[3], (-18, 0))
            with self.assertRaisesRegex(RuntimeError, "No usable"):
                _calibrate(*args)
            with self.assertRaisesRegex(RuntimeError, "too loud"):
                _calibrate(*args)

    def test_quiet_pedal_uses_available_send_before_digital_gain(self):
        with patch("backend.modulation_capture._measure", side_effect=[0.013, 0.052]) as measure:
            result = _calibrate(self.root, (), (-6, 0), threading.Event(), Mock())
            self.assertEqual([call.args[3] for call in measure.call_args_list], [(-18, 0), (-6, 0)])
            self.assertEqual(result, (-6, 17.7))

    def test_level_dependent_pedal_gets_a_fresh_lower_probe(self):
        def measure(folder, stage, ports, levels, cancel, progress, *, probe):
            peak, probe["rms"] = {-18: (0.025, 0.003), 0: (0.14, 0.019),
                                  -12: (0.047, 0.0058)}[levels[0]]
            return peak

        with patch("backend.modulation_capture._measure", side_effect=measure) as calls:
            result = _calibrate(self.root, (), (0, 0), threading.Event(), Mock())
        self.assertEqual([call.args[3][0] for call in calls.call_args_list], [-18, 0, -12])
        self.assertEqual(result, (-12, 15.6))

    def test_peak_variation_alone_does_not_reduce_send(self):
        def measure(folder, stage, ports, levels, cancel, progress, *, probe):
            peak, probe["rms"] = {-18: (0.025, 0.003), 0: (0.14, 0.024)}[levels[0]]
            return peak

        with patch("backend.modulation_capture._measure", side_effect=measure):
            self.assertEqual(_calibrate(self.root, (), (0, 0), threading.Event(), Mock()), (0, 9.1))

    def test_compact_bank_requires_matching_controls_and_dimensions(self):
        from models.objects.base.lib.modulation_bank import valid_modulation_bank
        bank = self.root / "echo.vir"
        bank.mkdir()
        (bank / "metadata.json").write_text(json.dumps(dict(
            layout="mono", fs=48000, version=5, codec="nm2-live-1", N=1, L=50)))
        (bank / "packed.grid").write_bytes(b"test")
        for mode, extra in enumerate(["bank.cmp", None, "envelope.f64", "reverse.f64",
                                      "swell.f64", "bank.rows"]):
            marker = bank / "nm2.live"
            marker.write_bytes(struct.pack("<IIIId", 0x314C4D4E, mode, 1, 50, 2.0))
            if extra:
                self.assertFalse(valid_modulation_bank(bank))
                (bank / extra).write_bytes(b"test")
            self.assertTrue(valid_modulation_bank(bank))
            marker.write_bytes(struct.pack("<IIIId", 0x314C4D4E, mode, 1, 51, 2.0))
            self.assertFalse(valid_modulation_bank(bank))
        for mode in (6, 0xffffffff):
            marker.write_bytes(struct.pack("<IIIId", 0x314C4D4E, mode, 1, 50, 2.0))
            self.assertFalse(valid_modulation_bank(bank))

    def test_monitor_scale_only_for_calibrated_banks(self):
        bank = self.root / "test.vir"
        bank.mkdir()
        for scale, expected in [(None, 1), (0, 1), (-0.41, -0.41), (1.1, 1.1), (5, 1), ("bad", 1)]:
            data = {"source": {"artemis": {"playback_scale": scale}}}
            (bank / "metadata.json").write_text(json.dumps(data))
            self.assertEqual(_live_comparison_scale(str(bank)), expected)
        self.assertEqual(_live_comparison_scale(str(self.root / "old.vir")), 1)

    def test_prepare_recall_and_directory_invalidation(self):
        bank = Path(self.capture()["bankPath"])
        self.enterContext(patch.object(engine, "LOCAL_DATA_DIR", self.root))
        pedal = dict(id="mod-ltvir", name="mY trem", type="mod", enabled=True, instance_id="first",
                     metadata=dict(runtime_gtx_prefix="ltvir", ltvir_path=str(bank), ltvir_hz=2.2))
        template = next(item for item in engine.Pedalboard().get_virtual_pedal_library()
                        if item["id"] == "mod-ltvir")
        pedal = {**template, **pedal, "parameters": dict(rate=1.34, mix=0.56, freeze=1, phase_position=0.325)}
        saved = VirtualConfig.from_list([pedal]).to_dict()
        scene = VirtualConfig.from_dict(saved).to_list()
        self.assertEqual(scene[0]["metadata"], pedal["metadata"])
        events = []
        board = engine.Pedalboard(enable_runtime=True, sock=FakeSocket("primary", events))
        board.prepare_sync_source(scene)
        self.assertIn(("ltvir.prepare", str(bank)), [event[-1] for event in events])
        board.sync(scene)
        pairs = next(event[-1] for event in events if event[2] == "set_scene")
        applied = dict(zip(pairs[::2], pairs[1::2]))
        self.assertEqual(applied["ltvir.bank"], str(bank))
        for field, value in pedal["parameters"].items():
            self.assertEqual(applied["ltvir." + field], value)
        with self.assertRaisesRegex(ValueError, "Only one"):
            board.sync([pedal, dict(pedal, instance_id="second")])
        before, stamp = _file_content_identity(bank), _file_stamp(bank)
        self.assertIsNotNone(before)
        (bank / "snapshots.wav").write_bytes(b"changed")
        self.assertNotEqual(_file_stamp(bank), stamp)
        self.assertNotEqual(_file_content_identity(bank), before)
        (bank / "external").symlink_to(self.root)
        self.assertIsNone(_file_content_identity(bank))
        with self.assertRaisesRegex(ValueError, "incomplete"):
            board.prepare_sync_source(scene)

    def test_clip_preview_uses_saved_job_and_no_account(self):
        job = self.capture()
        received = threading.Event()

        def preview(loops, source, output, **options):
            self.assertTrue(options["clips"])
            self.assertEqual(options["model_path"], job["bankPath"])
            self.assertEqual(options["levels"], (-18, 5))
            options["comparison"](("gear", 0))
            received.set()
            options["cancel"].wait(3)

        self.service.record = preview
        token = self.service.preview(dict(id=job["id"], input=1, compare="gear", clips=True))
        self.assertTrue(received.wait(2))
        self.assertEqual(self.service.preview_tick(token)["source"], "gear")
        self.service.end_preview(token)
        self.client.opener.open.assert_not_called()
