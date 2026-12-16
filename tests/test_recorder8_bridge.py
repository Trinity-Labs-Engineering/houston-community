from __future__ import annotations

import json
import os
from pathlib import Path
import tempfile
import time
import unittest
import wave
from unittest import mock

from plugins.recorder8 import Recorder8Bridge


class JackGraph:
    def __init__(self, edges: set[tuple[str, str]]) -> None:
        self.edges = set(edges)

    def connections(self, port: str) -> list[str]:
        peers: list[str] = []
        for source, destination in self.edges:
            if source == port:
                peers.append(destination)
            elif destination == port:
                peers.append(source)
        return peers

    def connect(self, source: str, destination: str) -> None:
        self.edges.add((source, destination))

    def disconnect(self, source: str, destination: str) -> None:
        self.edges.discard((source, destination))


class Recorder8BridgeTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temporary = tempfile.TemporaryDirectory()
        self.root = Path(self.temporary.name)
        self.state_path = self.root / "recorder8-state.json"
        self.environment = mock.patch.dict(
            os.environ,
            {
                "HOUSTON_RECORDER8_BINARY": "",
                "HOUSTON_RECORDER8_STATE_FILE": str(self.state_path),
            },
            clear=False,
        )
        self.environment.start()
        self.ports = [
            "system:capture_1",
            "system:capture_2",
            "houston_vl1_amp:in_0",
            "houston_vl2_amp:in_0",
            "gx_head_fx:out_0",
            "gx_head_fx:out_1",
            "system:playback_1",
            "system:playback_2",
            "houston_meter_post:post_in_l",
            "houston_meter_post:post_in_r",
            "recorder8:input FL",
            "recorder8:input FR",
            "recorder8:output FL",
            "recorder8:output FR",
        ]
        self.graph = JackGraph({
            ("system:capture_1", "houston_vl1_amp:in_0"),
            ("system:capture_2", "houston_vl2_amp:in_0"),
            ("gx_head_fx:out_0", "system:playback_1"),
            ("gx_head_fx:out_1", "system:playback_2"),
            ("gx_head_fx:out_0", "houston_meter_post:post_in_l"),
            ("gx_head_fx:out_1", "houston_meter_post:post_in_r"),
        })
        self.bridge = Recorder8Bridge(
            self.root,
            self.root / "logs",
            self.root / "Recordings",
            self.root / "Imports",
            self.root / "run",
            1.0,
            jack_list_ports=lambda: list(self.ports),
            jack_port_exists=lambda name: name in self.ports,
            jack_connections=self.graph.connections,
            jack_connect_if_needed=self.graph.connect,
            jack_disconnect_if_needed=self.graph.disconnect,
            pre_guitarix_entry_ports=lambda: ["houston_vl1_amp:in_0", "houston_vl2_amp:in_0"],
            preferred_pre_guitarix_input_sources=lambda _excluded: ["system:capture_1", "system:capture_2"],
            post_guitarix_output_ports=lambda: ["gx_head_fx:out_0", "gx_head_fx:out_1"],
        )

    def tearDown(self) -> None:
        self.environment.stop()
        self.temporary.cleanup()

    def test_prefers_the_binary_staged_inside_houston(self) -> None:
        self.assertEqual(
            self.bridge._binary_candidates()[0],
            self.root / "plugins" / "recorder8" / "bin" / "recorder8",
        )

    def test_switches_parallel_capture_taps_without_replacing_live_paths(self) -> None:
        # Model unwanted standalone auto-connections that disagree with the
        # authoritative Guitarix destinations.
        self.graph.connect("recorder8:output FL", "system:playback_2")
        self.graph.connect("recorder8:output FR", "system:playback_1")
        pre = self.bridge.apply_routing("pre")
        self.assertEqual(pre["topology"], "parallel-loop-mix")
        self.assertIn(("system:capture_1", "recorder8:input FL"), self.graph.edges)
        self.assertIn(("recorder8:output FL", "system:playback_1"), self.graph.edges)
        self.assertIn(("system:capture_1", "houston_vl1_amp:in_0"), self.graph.edges)
        self.assertIn(("gx_head_fx:out_0", "system:playback_1"), self.graph.edges)
        self.assertNotIn(("recorder8:output FL", "system:playback_2"), self.graph.edges)
        self.assertNotIn(("recorder8:output FL", "houston_meter_post:post_in_l"), self.graph.edges)
        self.assertIn(("gx_head_fx:out_0", "houston_meter_post:post_in_l"), self.graph.edges)

        post = self.bridge.apply_routing("post")
        self.assertEqual(post["source"], "post")
        self.assertIn(("system:capture_1", "houston_vl1_amp:in_0"), self.graph.edges)
        self.assertIn(("gx_head_fx:out_0", "recorder8:input FL"), self.graph.edges)
        self.assertIn(("recorder8:output FL", "system:playback_1"), self.graph.edges)
        self.assertIn(("gx_head_fx:out_0", "system:playback_1"), self.graph.edges)

        self.bridge.restore_direct_routing()
        self.assertIn(("system:capture_1", "houston_vl1_amp:in_0"), self.graph.edges)
        self.assertIn(("gx_head_fx:out_0", "system:playback_1"), self.graph.edges)

    def test_pads_connect_to_both_capture_sources_without_loop_playback_feedback(self) -> None:
        self.ports.extend(["sequencer8:out_1", "sequencer8:out_2"])
        for source in ("post", "pre", "post"):
            self.bridge.apply_routing(source)
            for channel, name in enumerate(("FL", "FR"), start=1):
                target = f"recorder8:input {name}"
                self.assertIn(f"sequencer8:out_{channel}", self.graph.connections(target))
                self.assertNotIn(f"recorder8:output {name}", self.graph.connections(target))

    def test_exit_detaches_capture_but_keeps_loop_output_and_live_path(self) -> None:
        self.bridge.apply_routing("post")

        with mock.patch.object(
            self.bridge,
            "state",
            return_value={"transport": {"playing": True}},
        ):
            self.assertTrue(self.bridge.release_routing_if_idle())

        self.assertNotIn(("gx_head_fx:out_0", "recorder8:input FL"), self.graph.edges)
        self.assertNotIn(("gx_head_fx:out_1", "recorder8:input FR"), self.graph.edges)
        self.assertIn(("recorder8:output FL", "system:playback_1"), self.graph.edges)
        self.assertIn(("recorder8:output FR", "system:playback_2"), self.graph.edges)
        self.assertIn(("gx_head_fx:out_0", "system:playback_1"), self.graph.edges)
        self.assertIn(("gx_head_fx:out_1", "system:playback_2"), self.graph.edges)
        self.assertFalse(self.bridge._input_routing_applied)

    def test_mute_round_trip_uses_engine_acknowledgements(self) -> None:
        raw = {"ready": True, "selectedTrack": 4, "syncSequence": 0,
               "tracks": [{"index": i, "length": 64 if i == 7 else 0, "muted": False} for i in range(8)]}
        self.bridge._process = mock.Mock(pid=831)
        self.bridge._process.poll.return_value = None

        def send(address, args):
            if address == "/recorder8/mute":
                index, muted = args
                raw["tracks"][index]["muted"] = bool(muted)
            if address == "/recorder8/sync":
                raw["syncSequence"] = args[0]
                self.state_path.write_text(json.dumps(raw))

        self.state_path.write_text(json.dumps(raw))
        with mock.patch.object(self.bridge, "ensure_service"), mock.patch.object(self.bridge, "_send", side_effect=send):
            for muted in (True, False, True):
                state = self.bridge.action("track.mute.toggle", {"track": 7})["state"]
                self.assertEqual(state["tracks"][7]["muted"], muted)
                self.assertFalse(state["tracks"][4]["muted"])
                self.assertEqual(state["transport"]["selected_track_index"], 4)

    def test_scene_change_never_disconnects_active_loop_outputs(self) -> None:
        self.bridge.apply_routing("post")
        edges = set(self.graph.edges)
        self.assertFalse(self.bridge.suspend_routing_for_scene(stereo=True))
        self.assertEqual(self.graph.edges, edges)
        self.assertTrue(self.bridge.suspend_routing_for_scene())

        self.assertIn(("recorder8:output FL", "system:playback_1"), self.graph.edges)
        self.assertIn(("recorder8:output FR", "system:playback_2"), self.graph.edges)
        self.assertNotIn(("gx_head_fx:out_0", "recorder8:input FL"), self.graph.edges)

        self.bridge.resume_routing_after_scene(mono_input_channel=1)
        self.assertIn(("recorder8:output FL", "system:playback_1"), self.graph.edges)
        self.assertIn(("gx_head_fx:out_1", "recorder8:input FL"), self.graph.edges)
        self.assertIn(("gx_head_fx:out_1", "recorder8:input FR"), self.graph.edges)

    def test_duplicates_the_only_active_virtual_loop_into_both_recorder_inputs(self) -> None:
        routing = self.bridge.apply_routing("post", mono_input_channel=1)

        self.assertEqual(routing["mode"], "mono")
        self.assertEqual(routing["inputVirtualLoop"], 2)
        self.assertIn(("gx_head_fx:out_1", "recorder8:input FL"), self.graph.edges)
        self.assertIn(("gx_head_fx:out_1", "recorder8:input FR"), self.graph.edges)
        self.assertNotIn(("gx_head_fx:out_0", "recorder8:input FL"), self.graph.edges)
        self.assertIn(("recorder8:output FL", "system:playback_1"), self.graph.edges)
        self.assertIn(("recorder8:output FR", "system:playback_2"), self.graph.edges)

        state = {
            "ready": True,
            "sampleRate": 48000,
            "selectedTrack": 0,
            "tracks": [{"index": index, "length": 0, "looping": False} for index in range(8)],
            "waveform": {"track": 0, "points": []},
        }
        transport = self.bridge._normalise_state(state)["transport"]
        self.assertEqual(transport["input_mode"], "mono")
        self.assertEqual(transport["input_virtual_loop"], 2)

    def test_defaults_to_post_fx_and_restores_loop_mode_when_reset(self) -> None:
        self.assertEqual(self.bridge.routing_source, "post")
        raw = {
            "ready": True,
            "sampleRate": 48000,
            "selectedTrack": 0,
            "tracks": [{"index": index, "length": 0, "looping": False} for index in range(8)],
            "waveform": {"track": 0, "points": []},
        }
        process = mock.Mock()
        process.poll.return_value = None
        self.bridge._process = process

        with (
            mock.patch.object(self.bridge, "ensure_service"),
            mock.patch.object(self.bridge, "_read_raw_state", return_value=raw),
            mock.patch.object(self.bridge, "_state_mtime", return_value=1),
            mock.patch.object(self.bridge, "_wait_for_state", return_value=raw),
            mock.patch.object(self.bridge, "state", return_value={"transport": {"session_frames": 0}}),
            mock.patch.object(self.bridge, "_send") as send,
        ):
            self.bridge.action("session.reset")

        self.assertIn(mock.call("/recorder8/loop-all", (1,)), send.call_args_list)

    def test_loop_mode_requires_every_track_to_confirm_the_requested_value(self) -> None:
        all_looping = {
            "tracks": [{"index": index, "looping": True} for index in range(8)],
        }
        one_track_one_shot = {
            "tracks": [{"index": index, "looping": index != 5} for index in range(8)],
        }

        self.assertTrue(self.bridge._loop_state_matches(all_looping, True))
        self.assertFalse(self.bridge._loop_state_matches(one_track_one_shot, True))
        self.assertFalse(self.bridge._loop_state_matches({"tracks": []}, True))

    def test_loop_action_waits_for_a_complete_loop_state(self) -> None:
        raw = {
            "ready": True,
            "sampleRate": 48000,
            "selectedTrack": 0,
            "tracks": [{"index": index, "length": 0, "looping": True} for index in range(8)],
            "waveform": {"track": 0, "points": []},
        }
        process = mock.Mock()
        process.poll.return_value = None
        self.bridge._process = process

        with (
            mock.patch.object(self.bridge, "ensure_service"),
            mock.patch.object(self.bridge, "_read_raw_state", return_value=raw),
            mock.patch.object(self.bridge, "_state_mtime", return_value=1),
            mock.patch.object(self.bridge, "_wait_for_state", return_value=raw) as wait_for_state,
            mock.patch.object(self.bridge, "state", return_value={"transport": {"session_frames": 0}}),
            mock.patch.object(self.bridge, "_send") as send,
        ):
            self.bridge.action("loop.set", {"enabled": True})

        self.assertEqual(send.call_args_list, [mock.call("/recorder8/loop-all", (1,))])
        predicate = wait_for_state.call_args.args[2]
        self.assertFalse(predicate({"tracks": [{"index": index, "looping": index != 3} for index in range(8)]}))
        self.assertTrue(predicate(raw))

    def test_loop_mode_retries_when_the_first_osc_update_is_not_acknowledged(self) -> None:
        raw = {"tracks": [{"index": index, "looping": True} for index in range(8)]}

        with (
            mock.patch.object(self.bridge, "_state_mtime", return_value=1),
            mock.patch.object(
                self.bridge,
                "_wait_for_state",
                side_effect=[RuntimeError("no state update"), raw],
            ),
            mock.patch.object(self.bridge, "_send") as send,
        ):
            result = self.bridge._set_loop_mode(True)

        self.assertEqual(result, raw)
        self.assertEqual(send.call_args_list, [mock.call("/recorder8/loop-all", (1,))] * 2)

    def test_normalises_selected_stereo_waveform_and_all_track_statuses(self) -> None:
        raw = {
            "version": 1,
            "ready": True,
            "sampleRate": 48000,
            "selectedTrack": 1,
            "updatedAtMs": int(time.time() * 1000),
            "tracks": [
                {
                    "index": index,
                    "playing": index == 0,
                    "recording": index == 1,
                    "overdubbing": False,
                    "looping": index == 0,
                    "playhead": 120 if index == 1 else 0,
                    "length": 480 if index < 2 else 0,
                    "trimStart": 0,
                    "trimEnd": 480 if index < 2 else 0,
                }
                for index in range(8)
            ],
            "waveform": {
                "track": 1,
                "samplesPerPoint": 2,
                "points": [[-0.5, 0.75, -0.25, 0.4], [-0.2, 0.3, -0.8, 0.9]],
            },
        }
        self.state_path.write_text(json.dumps(raw), encoding="utf-8")
        process = mock.Mock()
        process.poll.return_value = None
        self.bridge._process = process

        state = self.bridge.state()

        self.assertEqual(state["transport"]["selected_track_id"], "track-2")
        self.assertTrue(state["transport"]["recording"])
        self.assertTrue(state["tracks"][0]["playing"])
        self.assertTrue(state["tracks"][0]["looping"])
        self.assertEqual(state["tracks"][1]["waveform_left"], [[-0.5, 0.75], [-0.2, 0.3]])
        self.assertEqual(state["tracks"][1]["waveform_right"], [[-0.25, 0.4], [-0.8, 0.9]])
        self.assertEqual(state["tracks"][2]["waveform_left"], [])

    def test_normalised_loop_mode_is_false_for_a_mixed_track_state(self) -> None:
        raw = {
            "ready": True,
            "sampleRate": 48000,
            "selectedTrack": 0,
            "tracks": [{"index": index, "length": 0, "looping": index != 2} for index in range(8)],
            "waveform": {"track": 0, "points": []},
        }

        self.assertFalse(self.bridge._normalise_state(raw)["transport"]["loop_enabled"])

    def test_song_export_preserves_track_numbers_and_sums_both_channels(self) -> None:
        raw = {"tracks": [{"index": 1, "length": 2, "muted": True}, {"index": 7, "length": 1}]}
        def export(_address, args):
            index, path, quality = args
            self.assertEqual(quality, 0)
            samples = [3, -4, 5, -6] if index == 1 else [9, -11]
            with wave.open(path, "wb") as target:
                target.setparams((2, 3, 48000, 0, "NONE", "not compressed"))
                target.writeframes(b"".join(v.to_bytes(3, "little", signed=True) for v in samples))
        with mock.patch.object(self.bridge, "_send", side_effect=export):
            first = self.bridge._export_recording(raw, "My Song")
            second = self.bridge._export_recording(raw, "My Song")
        self.assertRegex(first, r"^My Song_\d{2}_\d{2}_\d{4}$")
        self.assertNotEqual(first, second)
        folder = self.root / "Recordings" / first
        self.assertEqual(sorted(p.name for p in (folder / "stems").iterdir()), ["track_2.wav", "track_8.wav"])
        with wave.open(str(folder / "My Song.wav"), "rb") as result:
            output = result.readframes(2)
            self.assertEqual([int.from_bytes(output[i:i+3], "little", signed=True) for i in range(0, 12, 3)],
                             [12, -15, 5, -6])

    def test_short_loop_repeats_and_bounce_uses_one_stereo_gain(self) -> None:
        from plugins.recorder8.mixdown import bounce
        def stem(name, samples):
            path = self.root / name
            with wave.open(str(path), "wb") as target:
                target.setparams((2, 3, 48000, 0, "NONE", "not compressed"))
                target.writeframes(b"".join(v.to_bytes(3, "little", signed=True) for v in samples))
            return path
        kick = stem("kick.wav", [4000000, -4000000])
        bass = stem("bass.wav", [4000000, -6000000, 0, 1000000, -4000000, 4000000])
        destination = self.root / "bounce.wav"
        bounce([kick, bass], [True, False], destination)
        with wave.open(str(destination), "rb") as result:
            output = result.readframes(3)
        gain = 8388608 / 10000000
        expected = [round(value * gain) for value in [8000000, -10000000, 4000000, -3000000, 0, 0]]
        self.assertEqual([int.from_bytes(output[i:i+3], "little", signed=True) for i in range(0, 18, 3)], expected)

    def test_practice_click_connects_only_the_outputs_and_survives_closing_recorder(self) -> None:
        original = self.graph.edges.copy()
        with mock.patch.object(self.bridge, "ensure_service"), mock.patch.object(self.bridge, "_send") as send, \
             mock.patch.object(self.bridge, "_wait_for_state"):
            self.bridge.set_click(True)
            added = self.graph.edges - original
            self.assertEqual(added, {("recorder8:output FL", "system:playback_1"),
                                     ("recorder8:output FR", "system:playback_2")})
            send.assert_called_with("/recorder8/metronome", (1,))
            self.bridge.apply_routing("post")
            self.bridge.restore_direct_routing()
            self.assertEqual(self.graph.edges, original | added)
            self.bridge.set_click(False)
            send.assert_called_with("/recorder8/metronome", (0,))
            self.assertFalse(self.bridge.tempo_status()["clickEnabled"])

    def test_song_tempo_updates_clock_without_starting_recorder(self) -> None:
        changed = mock.Mock()
        self.bridge._on_tempo_change = changed
        with mock.patch.object(self.bridge, "ensure_service") as ensure, mock.patch.object(self.bridge, "_send") as send:
            state = self.bridge.set_tempo(135, source="manual", song_id="song-one")
            self.assertEqual(state, {"clickEnabled": False, "bpm": 135, "effectiveBpm": 135, "source": "manual", "songId": "song-one"})
            self.assertEqual(self.bridge.tempo_status(), state)
            changed.assert_called_once_with(135)
            ensure.assert_not_called()
            send.assert_not_called()
            # A MIDI-page edit belongs to the same song until navigation changes it.
            self.assertEqual(self.bridge.set_tempo(96)["songId"], "song-one")
            self.bridge.set_tempo(None, source="unset", song_id="song-two")
            changed.assert_called_with(120)
            self.assertEqual(self.bridge.tempo_status()["songId"], "song-two")

    def test_discovery_updates_shared_clock_and_preserves_song(self) -> None:
        changed = mock.Mock()
        self.bridge._on_tempo_change = changed
        self.bridge._tempo_song_id = "song-one"
        with mock.patch.object(self.bridge, "_send"):
            self.bridge._normalise_state({"discoveredTempo": 127.4})
        changed.assert_called_once_with(127.4)
        self.assertEqual(self.bridge.tempo_status()["source"], "auto")
        self.assertEqual(self.bridge.tempo_status()["songId"], "song-one")

    def test_discovered_tempo_sets_only_an_unset_song_tempo(self) -> None:
        raw = {
            "ready": True,
            "sampleRate": 48000,
            "selectedTrack": 0,
            "discoveredTempo": 127.4,
            "tracks": [{"index": index, "length": 0, "looping": False} for index in range(8)],
            "waveform": {"track": 0, "points": []},
        }
        with mock.patch.object(self.bridge, "_send") as send:
            state = self.bridge._normalise_state(raw)
            self.assertEqual(state["transport"]["tempo_display"], 127.4)
            self.assertEqual(state["transport"]["tempo_source"], "auto")
            self.assertIn(mock.call("/recorder8/tempo", (127.4,)), send.call_args_list)

            self.bridge._tempo_bpm = 90.0
            self.bridge._tempo_source = "manual"
            state = self.bridge._normalise_state({**raw, "discoveredTempo": 140.0})
            self.assertEqual(state["transport"]["tempo_display"], 90.0)
            self.assertEqual(state["transport"]["tempo_source"], "manual")

    def test_clearing_tempo_resets_discovery_and_ignores_the_stale_result(self) -> None:
        stale = {
            "ready": True,
            "sampleRate": 48000,
            "selectedTrack": 0,
            "discoveredTempo": 127.4,
            "tracks": [{"index": index, "length": 48000 if index == 0 else 0} for index in range(8)],
            "waveform": {"track": 0, "points": []},
        }
        process = mock.Mock()
        process.poll.return_value = None
        self.bridge._process = process
        self.bridge._tempo_bpm = 127.4
        self.bridge._tempo_source = "auto"

        with (
            mock.patch.object(self.bridge, "ensure_service"),
            mock.patch.object(self.bridge, "_read_raw_state", return_value=stale),
            mock.patch.object(self.bridge, "_state_mtime", return_value=1),
            mock.patch.object(self.bridge, "_wait_for_state", return_value=stale),
            mock.patch.object(self.bridge, "state", return_value={"transport": {"session_frames": 48000}}),
            mock.patch.object(self.bridge, "_send") as send,
        ):
            self.bridge.action("tempo.set", {"bpm": None, "manual": False})
            state = self.bridge._normalise_state(stale)

        self.assertIsNone(state["transport"]["tempo_display"])
        self.assertEqual(state["transport"]["tempo_source"], "unset")
        self.assertIn(mock.call("/recorder8/tempo-discovery-reset"), send.call_args_list)
        self.assertIn(mock.call("/recorder8/tempo", (120.0,)), send.call_args_list)

        reset = {**stale, "discoveredTempo": 0.0}
        self.bridge._normalise_state(reset)
        newly_discovered = self.bridge._normalise_state({**stale, "discoveredTempo": 96.0})
        self.assertEqual(newly_discovered["transport"]["tempo_display"], 96.0)
        self.assertEqual(newly_discovered["transport"]["tempo_source"], "auto")

    def test_trim_action_snaps_both_handles_to_the_tempo_grid(self) -> None:
        raw = {
            "ready": True,
            "sampleRate": 48000,
            "selectedTrack": 0,
            "tracks": [{"index": index, "length": 48000 if index == 0 else 0} for index in range(8)],
            "waveform": {"track": 0, "points": []},
        }
        process = mock.Mock()
        process.poll.return_value = None
        self.bridge._process = process
        self.bridge._tempo_bpm = 120.0
        self.bridge._tempo_source = "manual"
        with (
            mock.patch.object(self.bridge, "ensure_service"),
            mock.patch.object(self.bridge, "_read_raw_state", return_value=raw),
            mock.patch.object(self.bridge, "_state_mtime", return_value=1),
            mock.patch.object(self.bridge, "_wait_for_state", return_value=raw),
            mock.patch.object(self.bridge, "state", return_value={"transport": {"session_frames": 0}}),
            mock.patch.object(self.bridge, "_send") as send,
        ):
            result = self.bridge.action("tracks.trim", {"start": 0.4, "end": 0.9})

        self.assertIn(mock.call("/recorder8/trim", (0, 0.5, 1.0)), send.call_args_list)
        self.assertEqual(result["result"]["trim"], {"start": 0.5, "end": 1.0})

    def test_timing_action_validates_and_sends_signature_and_count_in_bars(self) -> None:
        raw = {
            "ready": True,
            "sampleRate": 48000,
            "selectedTrack": 0,
            "tracks": [{"index": index, "length": 0} for index in range(8)],
            "waveform": {"track": 0, "points": []},
        }
        with (
            mock.patch.object(self.bridge, "ensure_service"),
            mock.patch.object(self.bridge, "_read_raw_state", return_value=raw),
            mock.patch.object(self.bridge, "_state_mtime", return_value=1),
            mock.patch.object(self.bridge, "_wait_for_state", return_value=raw),
            mock.patch.object(self.bridge, "state", return_value={"transport": {"session_frames": 0}}),
            mock.patch.object(self.bridge, "_send") as send,
        ):
            result = self.bridge.action("timing.set", {
                "numerator": 7,
                "denominator": 8,
                "count_in_bars": 3,
            })

        self.assertEqual(result["result"]["timing"], {
            "numerator": 7,
            "denominator": 8,
            "count_in_bars": 3,
        })
        self.assertIn(mock.call("/recorder8/time-signature", (7, 8)), send.call_args_list)
        self.assertIn(mock.call("/recorder8/count-in-bars", (3,)), send.call_args_list)

        with self.assertRaisesRegex(ValueError, "power of two"):
            with mock.patch.object(self.bridge, "ensure_service"), mock.patch.object(
                self.bridge, "_read_raw_state", return_value=raw
            ):
                self.bridge.action("timing.set", {"numerator": 4, "denominator": 3, "count_in_bars": 1})

    def test_grid_alignment_sends_a_signed_time_offset_to_the_selected_track(self) -> None:
        raw = {
            "ready": True,
            "sampleRate": 48000,
            "selectedTrack": 2,
            "tracks": [{"index": index, "length": 48000 if index == 2 else 0} for index in range(8)],
            "waveform": {"track": 2, "points": []},
        }
        with (
            mock.patch.object(self.bridge, "ensure_service"),
            mock.patch.object(self.bridge, "_read_raw_state", return_value=raw),
            mock.patch.object(self.bridge, "_state_mtime", return_value=1),
            mock.patch.object(self.bridge, "_wait_for_state", return_value=raw),
            mock.patch.object(self.bridge, "state", return_value={"transport": {"session_frames": 48000}}),
            mock.patch.object(self.bridge, "_send") as send,
        ):
            result = self.bridge.action("grid.align", {"offset_seconds": -0.125})

        self.assertEqual(result["result"]["grid_alignment"], {
            "track": 2,
            "offset_seconds": -0.125,
        })
        self.assertIn(mock.call("/recorder8/grid-align", (2, -0.125)), send.call_args_list)

    def test_catalogues_only_supported_audio_below_import_and_recording_roots(self) -> None:
        imports = self.root / "Imports"
        recordings = self.root / "Recordings" / "session"
        imports.mkdir(parents=True)
        recordings.mkdir(parents=True)
        (imports / "loop.mp3").write_bytes(b"audio")
        (imports / "notes.txt").write_text("not audio", encoding="utf-8")
        (recordings / "take.wav").write_bytes(b"audio")
        (recordings / "stem.flac").write_bytes(b"audio")

        files = self.bridge._list_import_files()

        self.assertEqual(
            [(item["source"], item["relative_path"]) for item in files],
            [("Imports", "loop.mp3"), ("Recordings", "session/stem.flac"), ("Recordings", "session/take.wav")],
        )

    def test_import_action_rejects_paths_outside_catalog_roots(self) -> None:
        outside = self.root / "outside.wav"
        outside.write_bytes(b"audio")

        with self.assertRaisesRegex(ValueError, "no longer exists"):
            self.bridge._resolve_import_file("Imports:../outside.wav")

    def test_seek_clear_and_import_actions_send_track_scoped_osc(self) -> None:
        source = self.root / "Imports" / "song.flac"
        source.parent.mkdir(parents=True)
        source.write_bytes(b"audio")
        raw = {
            "ready": True,
            "sampleRate": 48000,
            "selectedTrack": 2,
            "tracks": [{"index": index, "length": 16 if index == 2 else 0} for index in range(8)],
            "waveform": {"track": 2, "points": []},
        }
        process = mock.Mock()
        process.poll.return_value = None
        self.bridge._process = process

        with (
            mock.patch.object(self.bridge, "ensure_service"),
            mock.patch.object(self.bridge, "_read_raw_state", return_value=raw),
            mock.patch.object(self.bridge, "_state_mtime", return_value=1),
            mock.patch.object(self.bridge, "_wait_for_state", return_value=raw),
            mock.patch.object(self.bridge, "state", return_value={"transport": {"session_frames": 0}}),
            mock.patch.object(self.bridge, "_send") as send,
        ):
            self.bridge.action("transport.seek", {"position": 0.75})
            self.bridge.action("tracks.clear", {"track": 4})
            result = self.bridge.action("tracks.import", {"track": 1, "file_id": "Imports:song.flac"})

        self.assertIn(mock.call("/recorder8/seek", (2, 0.75)), send.call_args_list)
        self.assertIn(mock.call("/recorder8/clear", (4,)), send.call_args_list)
        self.assertIn(mock.call("/recorder8/import", (1, str(source.resolve()))), send.call_args_list)
        self.assertEqual(result["result"]["file"]["relative_path"], "song.flac")

    def test_record_stop_keeps_the_selected_track_playing(self) -> None:
        raw = {
            "ready": True,
            "sampleRate": 48000,
            "selectedTrack": 3,
            "tracks": [
                {"index": index, "length": 48000 if index == 3 else 0, "recording": index == 3}
                for index in range(8)
            ],
            "waveform": {"track": 3, "points": []},
        }
        process = mock.Mock()
        process.poll.return_value = None
        self.bridge._process = process

        with (
            mock.patch.object(self.bridge, "ensure_service"),
            mock.patch.object(self.bridge, "_read_raw_state", return_value=raw),
            mock.patch.object(self.bridge, "_state_mtime", return_value=1),
            mock.patch.object(self.bridge, "_wait_for_state", return_value=raw),
            mock.patch.object(self.bridge, "state", return_value={"transport": {"session_frames": 48000}}),
            mock.patch.object(self.bridge, "_send") as send,
        ):
            self.bridge.action("record.stop", {"track": 3})

        self.assertIn(mock.call("/recorder8/capture-stop", (3, 1)), send.call_args_list)

    def test_exported_track_is_listed_and_can_be_imported_after_clear(self) -> None:
        raw = {
            "ready": True,
            "sampleRate": 48000,
            "selectedTrack": 1,
            "tracks": [{"index": index, "length": 16 if index == 1 else 0} for index in range(8)],
            "waveform": {"track": 1, "points": []},
        }
        process = mock.Mock()
        process.poll.return_value = None
        self.bridge._process = process

        def send(address: str, arguments: tuple = ()) -> None:
            if address == "/recorder8/export":
                with wave.open(arguments[1], "wb") as output:
                    output.setnchannels(2)
                    output.setsampwidth(3)
                    output.setframerate(48000)
                    output.writeframes(b"\0" * 96)

        with (
            mock.patch.object(self.bridge, "ensure_service"),
            mock.patch.object(self.bridge, "_read_raw_state", return_value=raw),
            mock.patch.object(self.bridge, "_state_mtime", return_value=1),
            mock.patch.object(self.bridge, "_wait_for_state", return_value=raw),
            mock.patch.object(self.bridge, "state", return_value={"transport": {"session_frames": 0}}),
            mock.patch.object(self.bridge, "_send", side_effect=send) as send_mock,
        ):
            exported = self.bridge.action("tracks.export", {"track": 1, "song_name": "My Song"})["result"]["file"]
            self.bridge.action("tracks.clear", {"track": 1})
            catalogued = self.bridge.action("imports.list")["result"]["files"]
            imported = self.bridge.action("tracks.import", {"track": 1, "file_id": exported["id"]})

        self.assertEqual(exported["source"], "Recordings")
        self.assertEqual(exported["extension"], ".wav")
        self.assertRegex(exported["relative_path"], r"^My Song-2-\d{6}-\d{4}\.wav$")
        self.assertIn(exported, catalogued)
        self.assertEqual(imported["result"]["file"]["id"], exported["id"])
        self.assertIn(mock.call("/recorder8/export", (1, str(self.root / "Recordings" / exported["relative_path"]), 0)), send_mock.call_args_list)
        self.assertIn(mock.call("/recorder8/import", (1, str(self.root / "Recordings" / exported["relative_path"]))), send_mock.call_args_list)

    def test_export_rejects_empty_and_active_tracks(self) -> None:
        empty = {"tracks": [{"index": 0, "length": 0}]}
        active = {"tracks": [{"index": 0, "length": 16, "recording": True}]}

        with self.assertRaisesRegex(ValueError, "no audio"):
            self.bridge._export_track(0, empty)
        with self.assertRaisesRegex(ValueError, "Stop recording"):
            self.bridge._export_track(0, active)

    def test_session_save_preserves_hidden_audio_and_trim_metadata(self) -> None:
        raw = {
            "ready": True,
            "sampleRate": 48000,
            "selectedTrack": 0,
            "tracks": [{
                "index": 0,
                "length": 100,
                "trimStart": 10,
                "trimEnd": 90,
                "looping": True,
            }],
        }
        self.bridge._signature_numerator = 7
        self.bridge._signature_denominator = 8
        self.bridge._count_in_bars = 3
        with (
            mock.patch.object(self.bridge, "_read_raw_state", return_value=raw),
            mock.patch.object(self.bridge, "_wait_for_export"),
            mock.patch.object(self.bridge, "_send") as send,
        ):
            summary = self.bridge._save_recording("trimmed", "Trimmed")

        self.assertIsNotNone(summary)
        metadata = json.loads(
            (self.root / "Recordings" / "trimmed" / "recording.json").read_text(encoding="utf-8")
        )
        self.assertEqual(metadata["version"], 2)
        self.assertEqual(metadata["tracks"][0]["trim_start_ratio"], 0.1)
        self.assertEqual(metadata["tracks"][0]["trim_end_ratio"], 0.9)
        self.assertEqual(metadata["signature_numerator"], 7)
        self.assertEqual(metadata["signature_denominator"], 8)
        self.assertEqual(metadata["count_in_bars"], 3)
        self.assertIn(
            mock.call(
                "/recorder8/export",
                (0, str(self.root / "Recordings" / "trimmed" / "track-01.wav"), 0, 1),
            ),
            send.call_args_list,
        )


if __name__ == "__main__":
    unittest.main()
