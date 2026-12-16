"""Pooled processors retain allocation, but must not inherit another effect's audio."""
from copy import deepcopy
import unittest
from unittest import mock
from backend.audio_session import build_resident_virtual_stack
from models.objects.base.lib.pytarix.models._board_engine import Pedalboard, RUNTIME_SCENE_INSTANCE_KEY
from tests.test_audio_session import FakeSocket


class HistorySocket(FakeSocket):
    def __init__(self):
        super().__init__('primary', [])
        self.values = {}
        self.history = 0.0
        self.reset_count = 0
        self.guard = True

    def request(self, method, params, **kwargs):
        result = super().request(method, params, **kwargs)
        if method in ('set_scene', 'set_scene_muted'):
            assert self.guard, 'DSP write before firmware guard acknowledgement'
            before = self.values.get('freeverb.on_off', 0)
            # Guitarix applies the whole parameter batch before publishing RT
            # state: an off/on pair in one batch does not reset a live effect.
            self.values.update(zip(params[::2], params[1::2]))
            if not before and self.values.get('freeverb.on_off', 0):
                self.history = 0.0
                self.reset_count += 1
        return result


class ResidentSceneHistoryTests(unittest.TestCase):
    def setUp(self):
        self.a = [{'id': 'reverb-freeverb', 'type': 'reverb', 'instance_id': 'pitch-verb',
                   'parameters': {'size': .5, 'mix': 60},
                   'metadata': {'runtime_gtx_prefix': 'freeverb'}}]
        self.b = deepcopy(self.a)
        self.b[0]['instance_id'] = 'purple-verb'
        self.b[0]['parameters']['size'] = .27
        self.pool = [self.a, self.b]
        self.sock = HistorySocket()
        self.board = Pedalboard(enable_runtime=True, sock=self.sock)
        self.sync(self.a)
        self.sock.history = .75
        self.sock.events.clear()
        self.sock.reset_count = 0

    def sync(self, scene, **kwargs):
        return self.board.sync(build_resident_virtual_stack(scene, self.pool),
                               retain_bypassed_plugins=True, externally_muted=True, **kwargs)

    def batches(self):
        return [dict(zip(e[3][::2], e[3][1::2])) for e in self.sock.events
                if e[0] == 'request' and e[2] == 'set_scene_muted']

    def test_new_owner_clears_old_audio_behind_guard_without_unloading(self):
        self.sock.guard = False
        gates = []
        def gate():
            gates.append(True)
            self.sock.guard = True
        self.sync(self.b, before_scene_commit=gate)
        self.assertEqual(self.sock.history, 0)
        self.assertEqual(self.sock.reset_count, 1)
        batches = self.batches()
        self.assertEqual(len(batches), 2)
        self.assertEqual(len(gates), 2)
        self.assertEqual(batches[0]['freeverb.on_off'], 0)
        self.assertEqual(batches[1]['freeverb.on_off'], 1)
        self.assertFalse(any(b.get('freeverb.scene_resident') == 0 for b in batches))
        self.assertEqual(self.board.pedals[0].instance_id, 'pitch-verb')
        self.assertEqual(self.board.pedals[0].extra[RUNTIME_SCENE_INSTANCE_KEY], 'purple-verb')

    def test_guard_wait_follows_planning_but_preserves_two_acknowledgements(self):
        planned = []
        original = self.board._apply_pedal_parameters

        def plan(pedal):
            original(pedal)
            planned.append(pedal.instance_id)

        def guard():
            self.assertIn('pitch-verb', planned)

        with mock.patch.object(self.board, '_apply_pedal_parameters', side_effect=plan):
            self.sync(self.b, before_scene_commit=guard)
        self.assertEqual([batch['freeverb.on_off'] for batch in self.batches()], [0, 1])

    def test_same_owner_parameter_edit_keeps_audio_history(self):
        changed = deepcopy(self.a)
        changed[0]['parameters']['size'] = .7
        self.sync(changed)
        self.assertEqual(self.sock.history, .75)
        self.assertEqual(self.sock.reset_count, 0)
        self.assertEqual(len(self.batches()), 1)

    def test_already_bypassed_owner_needs_no_extra_barrier(self):
        self.sync([])
        self.sock.events.clear()
        self.sync(self.b)
        self.assertEqual(self.sock.history, 0)
        self.assertEqual(len(self.batches()), 1)

    def test_failed_barrier_keeps_authoritative_owner_and_marks_recovery(self):
        self.sock.fail_method = 'set_scene_muted'
        with self.assertRaises(RuntimeError):
            self.sync(self.b)
        self.assertEqual(self.board.pedals[0].extra[RUNTIME_SCENE_INSTANCE_KEY], 'pitch-verb')
        self.assertTrue(self.board._runtime_sync_dirty)
        self.assertEqual(self.sock.history, .75)
        self.assertEqual(len(self.batches()), 1)

    def test_runtime_owner_survives_pool_rebuild_but_not_preset_save(self):
        resident = self.sync(self.b)
        rebuilt = build_resident_virtual_stack(resident, self.pool)
        self.assertEqual(rebuilt[0][RUNTIME_SCENE_INSTANCE_KEY], 'purple-verb')
        self.assertNotIn(RUNTIME_SCENE_INSTANCE_KEY, self.board.to_logical_list()[0])


if __name__ == '__main__':
    unittest.main()
