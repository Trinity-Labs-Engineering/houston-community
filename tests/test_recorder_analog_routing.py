from contextlib import contextmanager
from copy import deepcopy
from types import SimpleNamespace
import unittest
from backend.recorder_routing import RecorderAnalogRouting


class Session:
    def __init__(self, route):
        self.route = deepcopy(route)
        self.generation = 1
        self.activations = []
        self.updates = []

    @contextmanager
    def serialized_recovery(self):
        yield self.generation

    def status(self):
        return {'status': 'known', 'applied': deepcopy(self.route)}

    def activate(self, route, **kwargs):
        self.activations.append(kwargs)
        self.route = deepcopy(route)
        self.generation += 1
        return {'generation': self.generation}

    def update_virtual_loops(self, route_override, **kwargs):
        assert kwargs['expected_generation'] == self.generation
        self.updates.append(kwargs)
        self.route = deepcopy(route_override)
        self.generation += 1
        return {'generation': self.generation}


class RecorderAnalogRoutingTests(unittest.TestCase):
    def setUp(self):
        self.original = {'routeIov': 0xda, 'routeSlots': 45, 'routeMisc': 0x30,
                         'virtualRoute': {'v1': 0, 'v2': 0},
                         'physicalOrder': {'A': [4, 1, 3, 2, 5], 'B': [2, 3, 1]}}
        self.session = Session(self.original)
        self.routing = RecorderAnalogRouting(SimpleNamespace(firmware_routes=self.session), lambda: self.session)

    def test_both_loops_move_without_changing_analog_route_and_restore_on_exit(self):
        for source, positions in [('post', (3, 6)), ('pre', (1, 4)), ('post', (3, 6))]:
            self.routing.prepare(source)
            self.assertEqual(self.session.route['virtualRoute'], dict(zip(('v1', 'v2'), positions)))
            for key in ('routeSlots', 'routeMisc', 'physicalOrder'):
                self.assertEqual(self.session.route[key], self.original[key])
            self.assertEqual(self.session.route['routeIov'], self.original['routeIov'] & ~0x0a)
        self.assertEqual(self.session.activations, [{'primary': [], 'secondary': [], 'group': 'recorder'}])
        self.routing.release()
        self.assertEqual(self.session.route, self.original)

    def test_leaves_assigned_virtual_loops_alone_even_when_bypassed(self):
        for enabled in (False, True):
            self.session.route['virtualRoute'] = {'v1': 3, 'v2': 6}
            if enabled:
                self.session.route['routeIov'] &= ~0x0a
            before = deepcopy(self.session.route)
            self.routing.prepare('pre')
            self.assertEqual(self.session.route, before)
        self.assertFalse(self.session.activations)

    def test_does_not_restore_over_a_newer_preset(self):
        self.routing.prepare('post')
        newer = {**self.original, 'routeSlots': 22}
        self.session.activate(newer)
        self.routing.release()
        self.assertEqual(self.session.route, newer)

    def test_reborrows_the_new_analog_scene_and_restores_that_scene(self):
        self.routing.prepare('post')
        newer = {**self.original, 'routeSlots': 22}
        self.session.activate(newer)
        self.routing.prepare('pre')
        self.routing.release()
        self.assertEqual(self.session.route, newer)

    def test_pads_and_recorder_share_returns_until_the_last_owner_leaves(self):
        self.routing.acquire('pads', 'post')
        self.routing.acquire('recorder', 'pre')
        self.routing.acquire('pads', 'post')
        self.assertEqual(self.session.route['virtualRoute'], {'v1': 1, 'v2': 4})
        self.routing.relinquish('pads')
        self.assertEqual(self.session.route['virtualRoute'], {'v1': 1, 'v2': 4})
        self.routing.relinquish('recorder')
        self.assertEqual(self.original, self.session.route)

    def test_repeated_prepare_is_idempotent(self):
        self.routing.prepare('pre')
        self.routing.prepare('pre')
        self.assertEqual(len(self.session.activations), 1)
        self.assertFalse(self.session.updates)

    def test_restore_preserves_live_mute_and_phase(self):
        self.routing.prepare('post')
        self.session.route['routeMisc'] |= 3
        self.routing.release()
        self.assertEqual(self.session.route['routeMisc'], self.original['routeMisc'] | 3)

    def test_rejects_invalid_source_without_touching_audio(self):
        with self.assertRaises(ValueError):
            self.routing.prepare('invalid')
        self.assertFalse(self.session.activations)

    def test_borrowed_codec_gains_are_unity_and_restored_after_relay_bypass(self):
        levels = {'virtual-loop-in-1': 40.0, 'virtual-loop-in-2': 60.0,
                  'virtual-loop-out-1': 70.0, 'virtual-loop-out-2': 80.0}
        applied = []
        original_activate = self.session.activate
        def activate(route, **kwargs):
            prepare = kwargs.pop('prepare_output')
            prepare()
            return original_activate(route, **kwargs)
        self.session.activate = activate
        self.routing.read_levels = lambda: dict(levels)
        self.routing.apply_levels = lambda value: applied.append((dict(value), deepcopy(self.session.route)))
        self.routing.prepare('post')
        self.assertEqual(applied[0][0], dict.fromkeys(levels, 100.0))
        self.routing.release()
        self.assertEqual(applied[1], (levels, self.original))
