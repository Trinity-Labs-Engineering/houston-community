from __future__ import annotations

import tempfile
import unittest
from pathlib import Path
from unittest import mock

from backend.rpc import BackendContext, RpcError, dispatch


class MidiClockRpcTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temp_dir = tempfile.TemporaryDirectory()
        self.context = BackendContext(data_root=Path(self.temp_dir.name))
        patcher = mock.patch("backend.rpc._recorder8_service")
        self.addCleanup(patcher.stop)
        self.recorder = patcher.start().return_value
        self.recorder.tempo_status.return_value = {"effectiveBpm": 128}
        self.recorder.set_tempo.return_value = {"effectiveBpm": 128}
        clock_patcher = mock.patch("backend.rpc.set_midi_clock_tempo")
        self.addCleanup(clock_patcher.stop)
        self.set_clock_tempo = clock_patcher.start()

    def tearDown(self) -> None:
        self.temp_dir.cleanup()

    def test_start_status_and_stop_methods(self) -> None:
        running = {"running": True, "bpm": 128.0}
        stopped = {"running": False, "bpm": 128.0}
        with mock.patch("backend.rpc.start_midi_clock_output", return_value=running) as start, \
             mock.patch("backend.rpc.midi_clock_output_status", return_value=running), \
             mock.patch("backend.rpc.stop_midi_clock_output", return_value=stopped) as stop:
            self.assertEqual(
                dispatch("runtime.midiClockOutput.start", {"bpm": 128}, self.context),
                {"midiClock": running},
            )
            self.assertEqual(
                dispatch("runtime.midiClockOutput.status", {}, self.context),
                {"midiClock": running},
            )
            self.assertEqual(
                dispatch("runtime.midiClockOutput.stop", {}, self.context),
                {"midiClock": stopped},
            )
        self.recorder.set_tempo.assert_called_once_with(128)
        self.set_clock_tempo.assert_not_called()
        start.assert_called_once_with(128)
        stop.assert_called_once_with()

    def test_song_tempo_rpc_preserves_song_identity_and_does_not_start_clock(self) -> None:
        tempo = {"bpm": 95, "effectiveBpm": 95, "source": "manual", "songId": "song-two"}
        self.recorder.set_tempo.return_value = tempo
        self.recorder.tempo_status.return_value = tempo
        with mock.patch("backend.rpc.start_midi_clock_output") as start:
            self.assertEqual(dispatch("runtime.tempo.set", {
                "bpm": 95, "source": "manual", "songId": "song-two",
            }, self.context), {"tempo": tempo})
            self.assertEqual(dispatch("runtime.tempo.status", {}, self.context), {"tempo": tempo})
            start.assert_not_called()
        self.recorder.set_tempo.assert_called_once_with(95, source="manual", song_id="song-two")

    def test_invalid_clock_tempo_does_not_modify_song(self) -> None:
        with self.assertRaises(RpcError):
            dispatch("runtime.midiClockOutput.start", {"bpm": 400}, self.context)
        self.recorder.set_tempo.assert_not_called()

    def test_start_preserves_detected_tempo_source_and_uses_recorder_precision(self) -> None:
        self.recorder.tempo_status.return_value = {"bpm": 127.4, "effectiveBpm": 127.4, "source": "auto"}
        with mock.patch("backend.rpc.start_midi_clock_output") as start:
            dispatch("runtime.midiClockOutput.start", {"bpm": 127.4}, self.context)
            self.recorder.set_tempo.assert_not_called()
            start.assert_called_with(127.4)
            self.recorder.set_tempo.return_value = {"effectiveBpm": 127.5}
            dispatch("runtime.midiClockOutput.start", {"bpm": 127.45}, self.context)
            start.assert_called_with(127.5)

    def test_start_requires_bpm(self) -> None:
        with self.assertRaisesRegex(RpcError, "bpm is required"):
            dispatch("runtime.midiClockOutput.start", {}, self.context)


if __name__ == "__main__":
    unittest.main()
