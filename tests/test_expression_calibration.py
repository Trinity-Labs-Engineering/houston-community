from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

from backend import artemis_acp_runtime as runtime
from backend.expression_calibration import Ranges, correct, IDENTITY


class CalibrationTest(unittest.TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = Path(folder.name) / "settings/ranges.json"
        self.ranges = Ranges(self.path)
        self.client = Mock()
        self.events = []
        self.enterContext(patch.multiple(runtime, _footswitch_client=self.client,
            _expression_callbacks={1: self.events.append}, _ranges=self.ranges,
            _capture=None, _expression_listener_registered=False))
        self.output(58)
        runtime._register_expression_listener(self.client)

    def output(self, value):
        self.client.text_exec.return_value.output = f"EXP1 raw=43 midi={value}\nEXP2 raw=21 midi=83"

    def run_action(self, action):
        return runtime.expression_calibration(self, action, 1)

    def read(self, *samples):
        for sample in samples:
            self.output(sample)
            result = self.run_action("read")
        return result

    def test_rounding_clamping_invalid_or_independently_damaged_record(self):
        for limits, samples, expected in (
                (IDENTITY, [0,64,116,127], [0,64,116,127]),
                ((0,116), [0,58,116,127], [0,64,127,127]),
                ((5,115), [0,5,60,115,127], [0,0,64,127,127])):
            self.assertEqual([correct(v, limits) for v in samples], expected)
        self.ranges.save(1, (5,115))
        self.path.write_text('{"version":1,"EXP1":[5,115],"EXP2":[true,91]}')
        self.assertEqual(Ranges(self.path).values, {1:(5,115),2:IDENTITY})
        self.path.write_text('{')
        self.assertEqual(Ranges(self.path).values, {1:IDENTITY,2:IDENTITY})

    def test_stationary_save_replay_reconnect_reset_and_other_jack(self):
        self.ranges.save(2, (0,100))
        self.run_action("begin")
        for jack in (1, 2):
            runtime._publish_expression_event(self.client, SimpleNamespace(pedal=jack, value=50))
        self.assertEqual([e["pedal"] for e in self.events], [2])
        self.assertEqual([e["value"] for e in runtime.latest_expression_events()], [64])
        self.assertEqual(self.read(0,0,0,0,65,116,116,116,116)["corrected"], 127)
        self.run_action("save")
        self.assertEqual(Ranges(self.path).values, {1:(0,116),2:(0,100)})
        self.assertEqual(self.events[-1]["value"], 127)
        self.assertEqual(self.events[-1]["rawValue"], 116)
        self.assertTrue(self.events[-1]["calibrationChanged"])
        runtime._expression_listener_registered = False
        self.output(58)
        runtime._register_expression_listener(self.client)
        self.assertEqual(runtime.latest_expression_events()[0]["value"], 64)
        self.run_action("begin")
        self.run_action("reset")
        self.assertEqual(self.events[-1]["value"], 58)
        self.assertEqual(Ranges(self.path).values, {1:IDENTITY,2:(0,100)})

    def test_spikes_short_travel_corrupt_read_timeout_cancel_and_failed_save(self):
        self.ranges.save(1, (6,105))
        self.run_action("begin")
        self.assertIsNone(self.read(8,8,8,8,127,20,20,20,20)["toe"])
        with self.assertRaises(ValueError):
            self.run_action("save")
        with self.assertRaises(ValueError):
            runtime.expression_calibration(object(), 'begin', 2)
        with self.assertRaisesRegex(ValueError, "No valid"):
            self.read(199)
        self.run_action("begin")
        runtime._capture.expires = 0
        with self.assertRaises(ValueError):
            self.run_action("read")
        self.run_action("begin")
        self.read(110,110,110,110,5,5,5,5)
        with patch("os.replace", side_effect=OSError):
            with self.assertRaises(OSError):
                self.run_action("save")
        self.run_action("cancel")
        self.assertEqual(len(runtime.latest_expression_events()), 2)
        self.assertEqual(self.ranges.values[1], (6,105))
        self.assertEqual(Ranges(self.path).values[1], (6,105))

    def move(self, value, pedal=1):
        runtime._publish_expression_event(self.client, SimpleNamespace(pedal=pedal, value=value))

    def replay(self):
        return next(e for e in runtime.latest_expression_events() if e['pedal'] == 1)

    def test_move_before_first_poll_then_reset(self):
        self.run_action("begin")
        self.move(116)
        self.assertFalse(self.events)
        self.run_action("reset")
        self.assertEqual(self.events[-1]["value"], 116)
        self.assertEqual(self.replay()["rawValue"], 116)

    def test_cancel_close_expiry_retry_and_failed_write_only_refresh_replay(self):
        self.ranges.save(1, (0, 116))
        for end in ("cancel", "close", "expire", "retry", "failed-save", "offline"):
            with self.subTest(end=end):
                self.move(58)
                self.events.clear()
                self.run_action("begin")
                if end == "failed-save":
                    self.read(5,5,5,5,115,115,115,115)
                self.move(116)
                self.move(-2)
                self.move(150)
                if end == "expire":
                    runtime._capture.expires = 0
                elif end == "close":
                    runtime.cancel_expression_calibration(self)
                elif end == "failed-save":
                    with patch("os.replace", side_effect=OSError), self.assertRaises(OSError):
                        self.run_action("save")
                elif end == "offline":
                    with patch.object(self.client, 'text_exec', side_effect=TimeoutError), self.assertRaises(ValueError):
                        self.run_action('read')
                else:
                    if end == "retry":
                        self.run_action('begin')
                    self.run_action('cancel')
                self.assertEqual(self.events, [])
                self.assertEqual(self.replay()['rawValue'], 116)
                self.assertEqual(self.replay()['value'], 127)
                self.assertEqual(self.ranges.values[1], (0,116))
                self.move(2)
                self.assertEqual(len(self.events), 1)

    def test_event_between_last_poll_and_save_wins_without_changing_endpoints(self):
        self.run_action('begin')
        self.read(0,0,0,0,116,116,116,116)
        self.move(58)
        self.run_action('save')
        self.assertEqual(self.ranges.values[1], (0,116))
        self.assertEqual(self.events[-1]['value'], 64)
        self.assertEqual(self.replay()['rawValue'], 58)

    def test_event_during_poll_beats_delayed_response(self):
        self.run_action('begin')
        def delayed(command):
            self.assertFalse(runtime._footswitch_lock._is_owned())
            self.move(116)
            self.move(91, 2)
            return SimpleNamespace(output="EXP1 raw=43 midi=58")
        with patch.object(self.client, 'text_exec', side_effect=delayed):
            self.assertEqual(self.run_action('read')['raw'], 116)
        self.assertEqual([e['pedal'] for e in self.events], [2])
        self.run_action('cancel')
        self.assertEqual(self.replay()['value'], 116)

    def test_late_poll_cannot_cancel_replacement_capture(self):
        self.run_action('begin')
        def timeout(command):
            self.run_action('begin')
            self.move(116)
            raise TimeoutError()
        with patch.object(self.client, 'text_exec', side_effect=timeout), self.assertRaises(ValueError):
            self.run_action('read')
        self.assertIsNotNone(runtime._capture)
        self.run_action('reset')
        self.assertEqual(self.replay()['value'], 116)

    def test_client_disconnect_invalidates_capture_and_old_callbacks(self):
        self.run_action('begin')
        self.move(116)
        replacement = SimpleNamespace(_houston_expression_positions={})
        with patch.object(runtime, '_footswitch_client', replacement):
            self.move(37)
            self.assertEqual(runtime.latest_expression_events(), [])
            with self.assertRaises(ValueError):
                self.run_action('save')
            self.assertIsNone(runtime._capture)
