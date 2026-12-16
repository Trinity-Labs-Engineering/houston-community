from __future__ import annotations

import threading
import unittest
from types import SimpleNamespace
from unittest import mock

from backend import artemis_acp_runtime
from backend.expression_assignments import PresetExpressionAssignmentRuntime

from backend.midi_clock_output import MidiClockOutput


class MidiClockOutputTests(unittest.TestCase):
    def test_sends_start_clock_ticks_and_stop(self) -> None:
        commands: list[str] = []
        enough_ticks = threading.Event()

        def send(command: str) -> None:
            commands.append(command)
            if commands.count("CLOCK") >= 3:
                enough_ticks.set()

        output = MidiClockOutput(send)
        status = output.start(300)
        self.assertTrue(status["running"])
        self.assertTrue(enough_ticks.wait(1.0))
        stopped = output.stop()

        self.assertFalse(stopped["running"])
        self.assertEqual(commands[0], "START")
        self.assertEqual(commands[-1], "STOP")
        self.assertGreaterEqual(commands.count("CLOCK"), 3)
        self.assertEqual(stopped["ticksSent"], commands.count("CLOCK"))

    def test_updates_tempo_without_starting_a_second_thread(self) -> None:
        first_clock = threading.Event()
        commands: list[str] = []

        def send(command: str) -> None:
            commands.append(command)
            if command == "CLOCK":
                first_clock.set()

        output = MidiClockOutput(send)
        output.start(120)
        self.assertTrue(first_clock.wait(1.0))
        updated = output.start(90)
        output.stop()

        self.assertEqual(updated["bpm"], 90)
        self.assertEqual(commands.count("START"), 1)
        self.assertEqual(commands.count("STOP"), 1)

    def test_output_reaches_runtime_subscribers_and_effects_with_source_priority(self) -> None:
        pedal = SimpleNamespace(
            instance_id="delay-1",
            metadata={"expression_assignments": {"bpm": {"source": "clock", "subdivision": 2}}},
            parameter_defs=[{"key": "bpm", "min": 24, "max": 360, "step": 1}],
        )
        config = mock.MagicMock()
        config.__iter__.side_effect = lambda: iter([pedal])
        context = SimpleNamespace(
            runtime_services_lock=threading.RLock(),
            runtime_virtual_configs={"primary": config},
            audio_session=None,
        )
        runtime = PresetExpressionAssignmentRuntime(context)
        output = MidiClockOutput(lambda _command: None, artemis_acp_runtime.publish_midi_event)
        events = []
        applied = threading.Event()
        expected_value = 240

        def parameter_changed(_instance, _parameter, value):
            if value == expected_value:
                applied.set()

        config.set_parameter.side_effect = parameter_changed

        def realtime(status, *, source="firmware", timestamp=10.0):
            artemis_acp_runtime.publish_midi_event(SimpleNamespace(
                source=source, status=status, data=(status,),
                kind={0xF8: "clock", 0xFC: "stop", 0xB0: "controlchange"}[status],
                timestamp=timestamp, fields={},
            ))

        with mock.patch("backend.expression_assignments.subscribe_midi_events", return_value=lambda: None), \
             mock.patch.dict(artemis_acp_runtime._midi_callbacks, {1: events.append, 2: runtime._handle_midi_event}, clear=True), \
             mock.patch.object(artemis_acp_runtime, "_append_rate_limited_event_history"):
            try:
                runtime.install()
                output.start(120)
                self.assertTrue(applied.wait(1))
                self.assertEqual(config.set_parameter.call_args.args, ("delay-1", "bpm", 240))
                realtime(0xF8)  # Physical loopback must not double the local rate.
                realtime(0xFC)  # External transport must not stop the system clock.
                artemis_acp_runtime.publish_midi_event(SimpleNamespace(data=(0xF8,), kind="clock"))
                artemis_acp_runtime.publish_midi_event(SimpleNamespace(kind="TimingClock"))
                realtime(0xB0)  # Other MIDI messages still flow.
                self.assertFalse(any(event["source"] == "firmware" and event["status"] != 0xB0 for event in events))
                self.assertTrue(any(event["status"] == 0xB0 for event in events))

                expected_value = 180
                applied.clear()
                output.start(90)
                self.assertTrue(applied.wait(1))
                self.assertEqual(config.set_parameter.call_args.args, ("delay-1", "bpm", 180))
                output.stop()
                self.assertEqual(events[-1]["status"], 0xFC)
                self.assertEqual(events[-1]["source"], "system-clock")
                expected_value = 240
                applied.clear()
                for index in range(24):
                    realtime(0xF8, timestamp=20 + index / 48)
                self.assertTrue(applied.wait(1))
                self.assertEqual(config.set_parameter.call_args.args, ("delay-1", "bpm", 240))
                self.assertTrue(all(events[i]["sequence"] < events[i + 1]["sequence"] for i in range(len(events) - 1)))
            finally:
                output.stop()
                runtime.shutdown_service()

    def test_failed_start_does_not_publish_and_failed_stop_releases_local_clock(self) -> None:
        events = []
        with mock.patch.object(artemis_acp_runtime, "_append_rate_limited_event_history"), \
             mock.patch.dict(artemis_acp_runtime._midi_callbacks, {1: events.append}, clear=True):
            failed = MidiClockOutput(mock.Mock(side_effect=RuntimeError("send failed")), artemis_acp_runtime.publish_midi_event)
            failed.start(120)
            failed.stop()
            self.assertEqual(events, [])
            tick = threading.Event()

            def send(command):
                if command == "STOP":
                    raise RuntimeError("STOP failed")
                if command == "CLOCK":
                    tick.set()

            output = MidiClockOutput(send, artemis_acp_runtime.publish_midi_event)
            try:
                output.start(120)
                self.assertTrue(tick.wait(1))
            finally:
                output.stop()
            self.assertEqual(events[-1]["status"], 0xFC)
            self.assertFalse(artemis_acp_runtime._system_clock_active)

    def test_tempo_update_does_not_start_stopped_clock(self) -> None:
        sender = mock.Mock()
        output = MidiClockOutput(sender)
        self.assertEqual(output.set_tempo(360)["bpm"], 360)
        self.assertFalse(output.status()["running"])
        sender.assert_not_called()

    def test_rejects_out_of_range_tempo(self) -> None:
        output = MidiClockOutput(lambda _command: None)
        with self.assertRaisesRegex(ValueError, "between 20 and 360"):
            output.start(10)


if __name__ == "__main__":
    unittest.main()
