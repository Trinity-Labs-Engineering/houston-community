from types import SimpleNamespace
from unittest import TestCase, mock

from backend import guitarix_meters as meters


class NativeMeterTests(TestCase):
    def test_invalid_or_inactive_lane_is_unavailable_instead_of_silent(self):
        left = dict(active=True, meterPre=dict(peak=.2, rms=.1))
        for right in ({}, dict(left, active=False), dict(active=True, meterPre={}),
                      dict(active=True, meterPre=dict(peak=float("nan"), rms=.2))):
            self.assertEqual(meters.stereo_levels((left, right), "meterPre"), {"available": False})

    def test_share_stereo_reply_then_reconnect_after_a_lane_restart(self):
        reader = meters.MeterReader()
        self.addCleanup(reader.close)
        first, second, third, fourth = (mock.Mock() for _ in range(4))
        response = SimpleNamespace(result={"active": True})
        first.request.side_effect = [response, ConnectionError()]
        second.request.return_value = third.request.return_value = fourth.request.return_value = response
        with (mock.patch.object(meters, "_open_diagnostic_socket", side_effect=[first, second, third, fourth]),
             mock.patch.object(meters.time, "monotonic", return_value=1.0) as clock):
            self.assertIs(reader.read(), reader.read())
            first.request.assert_called_once_with("jack_status", [])
            clock.return_value = 2.0
            with self.assertRaises(ConnectionError):
                reader.read()
            first.s.close.assert_called_once()
            second.s.close.assert_called_once()
            self.assertEqual(reader.read(), [response.result, response.result])
