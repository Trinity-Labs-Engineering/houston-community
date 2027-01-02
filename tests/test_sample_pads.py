import json
import signal
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock, patch

from plugins.sample_pads import SamplePads


class SamplePadsTests(unittest.TestCase):
    def test_shutdown_requests_juce_exit_only_for_our_player_then_falls_back(self):
        with TemporaryDirectory() as tmp:
            pads = SamplePads(Path(tmp), Mock(), Mock())
            pads._binary = "/usr/bin/sequencer8"
            pads.process = proc = Mock(pid=42)
            proc.poll.return_value = None
            proc.wait.side_effect = subprocess.TimeoutExpired("player", .5)
            with (patch.object(Path, "read_text", return_value="50 51 52"),
                  patch.object(Path, "samefile", side_effect=[False, True]),
                  patch("os.getpgid", side_effect=[99, 42, 42]),
                  patch("os.pidfd_open", side_effect=[10, 11, 12]),
                  patch("os.close") as close,
                  patch("signal.pidfd_send_signal") as send,
                  patch("plugins.sample_pads.Recorder8Bridge._terminate_process") as cleanup):
                pads.shutdown_service()
                send.assert_called_once_with(12, signal.SIGINT)
                self.assertEqual(close.call_count, 3)
                proc.wait.assert_called_once_with(timeout=.5)
                cleanup.assert_called_once_with(proc)
                self.assertIsNone(pads.process)

    def test_already_routed_pads_read_one_resident_snapshot(self):
        graph = Mock()
        peers = {
            "postL": ["system:playback_2"], "postR": ["system:playback_1"],
            "sequencer8:out_1": ["system:playback_2", "recorder8:in_1"],
            "sequencer8:out_2": ["system:playback_1", "recorder8:in_2"],
            "recorder8:in_1": [], "recorder8:in_2": [],
        }
        read = Mock(return_value=(peers, ["postL", "postR"]))
        legacy_outputs = Mock()
        SamplePads(Path("/tmp"), graph, legacy_outputs, read_route=read).route()
        read.assert_called_once_with()
        legacy_outputs.assert_not_called()
        self.assertFalse(graph.mock_calls)

    def test_sparse_kit_reloads_by_slot_and_edits_preserve_groovebox_notes(self):
        with TemporaryDirectory() as folder:
            root = Path(folder)
            (root / 'kits').mkdir()
            (root / 'samples').mkdir()
            for name in ('snare.wav', 'kick.wav'):
                (root / 'samples' / name).touch()
            path = root / 'kits/kit.json'
            path.write_text(json.dumps({'type': 'Kit', 'name': 'Test', 'samples': [
                {'slot': 6, 'label': 'Snare', 'note': 44, 'path': 'snare.wav'}
            ]}))
            with patch('plugins.sample_pads.data_root', return_value=root):
                pads = SamplePads(root / 'run', Mock(), lambda: [])
            pads.graph.connection_map.return_value = {}
            pads.process = Mock()
            pads.process.poll.return_value = None
            pads._command = Mock()
            with patch('plugins.sample_pads.prepare_data_root'):
                state = pads.action('prepare', {})
                self.assertEqual(state['pads'][6]['sample'], 'snare.wav')
                self.assertEqual(state['pads'][0]['sample'], '')
                pads.action('assign', {'kit': 'kit.json', 'pad': 0, 'sample': 'kick.wav'})
                pads.action('hit', {'pad': 6})
                pads._command.assert_called_with('note_on', 42, 32)
                pads.action('hit', {'pad': 6, 'volume': 100})
                pads._command.assert_called_with('note_on', 42, 127)
                pads._command.reset_mock()
                pads.action('hit', {'pad': 6, 'volume': 0})
                pads._command.assert_not_called()
                self.assertEqual(json.loads(path.read_text())['samples'][0]['note'], 44)
                reloaded = pads.action('prepare', {'kit': 'kit.json'})
                self.assertEqual(reloaded['pads'][0]['sample'], 'kick.wav')
                self.assertEqual(reloaded['pads'][6]['sample'], 'snare.wav')

    def test_playback_follows_graph_and_adds_separate_stereo_capture(self):
        graph = Mock()
        graph.connection_map.return_value = {
            'postL': ['system:playback_2'], 'postR': ['system:playback_1'],
            'recorder8:in_1': [], 'recorder8:in_2': [],
            'sequencer8:out_1': ['system:playback_1'], 'sequencer8:out_2': [],
        }
        pads = SamplePads(Path('/tmp'), graph, lambda: ['postL', 'postR'])
        pads.route()
        graph.disconnect_if_needed.assert_called_once_with('sequencer8:out_1', 'system:playback_1')
        for channel in (1, 2):
            graph.connect_if_needed.assert_any_call(f'sequencer8:out_{channel}', f'recorder8:in_{channel}')
            graph.connect_if_needed.assert_any_call(f'sequencer8:out_{channel}', f'system:playback_{3-channel}')

    def test_fresh_pads_first_assignment_reopen_missing_and_relink(self):
        with TemporaryDirectory() as folder:
            root = Path(folder)
            with patch('plugins.sample_pads.data_root', return_value=root):
                pads = SamplePads(root / "run", Mock(), lambda: [])
            pads._command = Mock()
            state = pads.action("prepare", {})
            self.assertEqual(state["kits"], [])
            self.assertEqual(state["samples"], [])
            self.assertEqual([p["note"] for p in state["pads"]], list(range(36, 44)))
            self.assertTrue(all(not p["sample"] for p in state["pads"]))
            pads.action("hit", {"pad": 3})
            pads._command.assert_not_called()
            self.assertIsNone(pads.process)
            self.assertFalse(list((root / "kits").iterdir()))
            sample = root / "samples/One.wav"
            sample.touch()
            pads.graph.connection_map.return_value = {}
            pads.process = Mock()
            pads.process.poll.return_value = None
            state = pads.action("assign", {"pad": 3, "sample": sample.name})
            path = root / "kits" / state["kit"]
            saved = path.read_bytes()
            self.assertEqual(json.loads(saved)["samples"][3]["path"], "samples/One.wav")
            self.assertEqual(pads.action("prepare", {})["pads"][3]["sample"], sample.name)
            pads.action("hit", {"pad": 3})
            pads._command.assert_called_with("note_on", 39, 32)
            sample.rename(root / "samples/Two.wav")
            missing = pads.action("prepare", {})["pads"][3]
            self.assertEqual(missing["missing"], sample.name)
            pads._command.assert_any_call("sample_clear", 3)
            pads._command.reset_mock()
            pads.action("hit", {"pad": 3})
            pads._command.assert_not_called()
            with patch("plugins.sample_pads.os.fsync", side_effect=OSError("full")), self.assertRaises(OSError):
                pads.action("assign", {"pad": 3, "sample": "Two.wav"})
            self.assertEqual(path.read_bytes(), saved)
            repaired = pads.action("assign", {"pad": 3, "sample": "Two.wav"})
            self.assertEqual(repaired["pads"][3]["sample"], "Two.wav")
            (root / "samples/alias.wav").symlink_to(root / "samples/Two.wav")
            for bad in ("alias.wav", "../Two.wav"):
                with self.assertRaises(ValueError):
                    pads.action("assign", {"pad": 2, "sample": bad})

class LegacyKitTests(unittest.TestCase):
    def test_upgraded_and_restored_library(self):
        import wave
        with TemporaryDirectory() as folder:
            root = Path(folder)
            (root / "samples").mkdir()
            (root / "kits").mkdir()
            with wave.open(str(root / "samples/test.wav"), "wb") as w:
                w.setparams((1, 2, 44100, 0, "NONE", "NONE"))
                w.writeframes(bytes(200))
            def reopen():
                with patch("plugins.sample_pads.data_root", return_value=root):
                    pads = SamplePads(root / "run", Mock(), lambda: [])
                pads.library_ready = True
                pads._start = pads.route = pads._command = Mock()
                return pads
            pads = reopen()
            for name in ("001-my-kit", "808"):
                (root / f"kits/{name}.json").write_text(json.dumps({
                    "name": name, "type": "Kit", "samples": [{"path": "samples/test.wav"}]}))
            snapshot = {p: p.read_bytes() for p in (root / "kits").iterdir()}
            for instance in (pads, reopen()):
                self.assertEqual(instance.action("prepare", {})["kit"], "808.json")
                self.assertEqual(instance.action("prepare", {"kit": "001-my-kit.json"})["kit"], "001-my-kit.json")
                self.assertEqual(instance.action("prepare", {"kit": ""})["kit"], "")
                with self.assertRaisesRegex(ValueError, "Missing"):
                    instance.action("prepare", {"kit": "gone.json"})
            self.assertEqual(snapshot, {p: p.read_bytes() for p in (root / "kits").iterdir()})
            (root / "kits/808.json").rename(root / "kits/other.json")
            self.assertTrue(pads.action("prepare", {})["needsKitChoice"])
            with self.assertRaisesRegex(ValueError, "Choose"):
                pads.action("assign", {"pad": 0, "sample": "test.wav"})
