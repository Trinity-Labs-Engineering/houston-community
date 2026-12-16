import unittest
from unittest.mock import patch

from models.objects.base.lib.virtual_pedal import VirtualPedal
from models.objects.base.lib.pytarix.models._board_engine import Pedalboard


class VirtualCapoTests(unittest.TestCase):
    def test_catalogue_parameter_routing_and_preset_round_trip(self):
        board = Pedalboard()
        entry = next(p for p in board.get_virtual_pedal_library() if p['name'] == 'Virtual Capo')
        self.assertEqual(entry['id'], 'mod-virtual-capo')
        self.assertEqual(entry['type'], 'pitch')
        self.assertEqual(entry['parameters'], {'semitone': 2, 'bass_mode': 0})
        self.assertEqual(entry['metadata']['runtime_gtx_prefix'], 'virtual_capo')
        self.assertEqual([(p['key'], p['min'], p['max']) for p in entry['parameter_defs']],
                         [('semitone', -12, 12), ('bass_mode', 0, 1)])
        pedal = board._resolve_runtime_pedal(VirtualPedal.from_dict(entry), 0)
        board.pedals = [pedal]
        with patch.object(board, '_notify_set') as notify:
            board.set_parameter(pedal.instance_id, 'semitone', -7, _force=True)
            notify.assert_called_with('virtual_capo.semitone', -7)
            board.set_parameter(pedal.instance_id, 'bass_mode', 1, _force=True)
            notify.assert_called_with('virtual_capo.bass_mode', 1)
        restored = board._resolve_runtime_pedal(VirtualPedal.from_dict(pedal.to_storage_dict()), 0)
        self.assertEqual(restored.parameters, {'semitone': -7, 'bass_mode': 1})


if __name__ == '__main__':
    unittest.main()
