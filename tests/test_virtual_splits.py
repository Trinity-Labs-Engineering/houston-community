import unittest
from unittest.mock import Mock, call

from backend.virtual_splits import VirtualSplitMixer, available_inputs, split_inputs


ROUTE = {"routeIov": 0x50, "virtualRoute": {"v1": 1, "v2": 4}}


class VirtualSplitTests(unittest.TestCase):
    def setUp(self):
        self.graph = Mock()
        self.graph.set_split_taps.return_value = {1, 2}
        self.gain = Mock()
        self.mixer = VirtualSplitMixer(lambda: self.graph, self.gain)

    def test_cross_bus_pre_taps_and_same_bus_direction(self):
        inputs = split_inputs({"1": {"taps": ["pre"]}, "2": {"taps": ["post", "pre", "pre"]}})
        self.assertEqual(available_inputs(inputs, ROUTE), inputs)
        self.assertEqual(inputs[2].taps, ("pre", "post"))
        for positions, target in [((1, 3), 2), ((6, 5), 1)]:
            self.assertEqual(available_inputs(inputs, {"virtual_route": positions}), {target: inputs[target]})
        self.assertEqual(available_inputs(inputs, {"virtualRoute": [0, 2]}), {})
        with self.assertRaisesRegex(ValueError, "feed the loops back"):
            split_inputs({"1": {"taps": ["post"]}, "2": {"taps": ["pre", "post"]}})

    def test_bus_move_retimes_the_existing_post_cable_without_touching_blend(self):
        self.mixer.apply(ROUTE, split_inputs({"2": {"taps": ["post"]}}))
        self.gain.reset_mock()
        self.mixer.apply({**ROUTE, "virtualRoute": {"v1": 1, "v2": 3}})
        self.graph.set_split_taps.assert_called_with({2: ("post",)}, parallel_buses=False)
        self.gain.assert_not_called()

    def test_bypass_restores_dry_and_reengaging_recalls_the_blend(self):
        inputs = split_inputs({"2": {"taps": ["pre", "post"], "blend": 90}})
        self.mixer.apply(ROUTE, inputs)
        self.mixer.apply({**ROUTE, "routeIov": 0x58})
        self.mixer.apply(ROUTE)
        self.assertEqual(self.graph.set_split_taps.call_args_list, [
            call({2: ("pre", "post")}, parallel_buses=True), call({}, parallel_buses=True), call({2: ("pre", "post")}, parallel_buses=True),
        ])
        self.assertEqual(self.gain.call_args_list, [call(2, 90), call(2, 0), call(2, 90)])

    def test_blend_edits_keep_the_graph_and_failed_edit_restores_previous_input(self):
        self.mixer.apply(ROUTE, split_inputs({"1": {"taps": ["pre"]}}))
        self.mixer.apply(ROUTE, split_inputs({"1": {"taps": ["pre"], "blend": 25}}))
        self.graph.set_split_taps.assert_called_once_with({1: ("pre",)}, parallel_buses=True)
        self.gain.reset_mock()
        self.gain.side_effect = [RuntimeError("engine unavailable"), None, None, None, None]
        next_inputs = split_inputs({"2": {"taps": ["post"], "blend": 75}})
        with self.assertRaisesRegex(RuntimeError, "engine unavailable"):
            self.mixer.apply(ROUTE, next_inputs)
        self.assertEqual(self.graph.set_split_taps.call_args_list[-1], call({1: ("pre",)}, parallel_buses=True))
        self.assertCountEqual(self.gain.call_args_list[1:], [call(1, 25), call(2, 0)])
        self.mixer.apply(ROUTE, next_inputs)
        self.assertEqual(self.graph.set_split_taps.call_args_list[-1], call({2: ("post",)}, parallel_buses=True))
        self.assertCountEqual(self.gain.call_args_list[-2:], [call(1, 0), call(2, 75)])


    def test_guarded_gain_precedes_cable_change_and_failure_restores_both(self):
        calls = Mock()
        calls.attach_mock(self.gain, 'gain')
        calls.attach_mock(self.graph.set_split_taps, 'wire')
        original = split_inputs({"1": {"taps": ["pre"], "blend": 25}})
        self.mixer.apply(ROUTE, original)
        self.assertEqual(calls.mock_calls, [call.wire({1: ('pre',)}, parallel_buses=True), call.gain(1, 25)])
        calls.reset_mock()
        self.graph.set_split_taps.side_effect = [RuntimeError("JACK failed"), {1, 2}]
        with self.assertRaisesRegex(RuntimeError, "JACK failed"):
            self.mixer.apply(ROUTE, split_inputs({"2": {"taps": ["post"], "blend": 70}}), guarded=True)
        self.assertEqual(calls.mock_calls, [
            call.gain(1, 0), call.gain(2, 70), call.wire({2: ('post',)}, parallel_buses=True),
            call.wire({1: ('pre',)}, parallel_buses=True), call.gain(1, 25), call.gain(2, 0),
        ])
