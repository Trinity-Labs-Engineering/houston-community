from copy import deepcopy
import unittest
from unittest.mock import patch

from models.objects.base.lib.virtual_pedal import VirtualPedal
from models.objects.base.lib.pytarix.models._board_engine import Pedalboard


class PitchInstrumentModeTests(unittest.TestCase):
    def test_mode_defaults_routing_and_old_expanded_presets(self):
        board = Pedalboard()
        for entry in board.get_virtual_pedal_library():
            if entry['name'] not in ('Pitch Shift', 'Dual Pitch', 'Harmoniser', 'Dual Harmoniser', 'Virtual Capo'):
                continue
            with self.subTest(name=entry['name']):
                self.assertEqual(entry['parameters']['bass_mode'], 0)
                legacy = deepcopy(entry)
                legacy['parameter_defs'] = [d for d in legacy['parameter_defs'] if d['key'] != 'bass_mode']
                legacy['metadata']['parameter_defs'] = legacy['parameter_defs']
                del legacy['parameters']['bass_mode']
                pedal = board._resolve_runtime_pedal(VirtualPedal.from_dict(legacy), 0)
                self.assertEqual(pedal.parameters, entry['parameters'])
                board.pedals = [pedal]
                prefix = entry['metadata']['runtime_gtx_prefix']
                with patch.object(board, '_notify_set') as notify:
                    self.assertEqual(board.set_parameter(pedal.instance_id, 'bass_mode', .8, _force=True), 1)
                    notify.assert_called_with(prefix + '.bass_mode', 1)
                restored = board._resolve_runtime_pedal(VirtualPedal.from_dict(pedal.to_storage_dict()), 0)
                self.assertEqual(restored.parameters['bass_mode'], 1)
                self.assertEqual(sum(d['key'] == 'bass_mode' for d in restored.parameter_defs), 1)
                self.assertEqual({k: v for k, v in restored.parameters.items() if k != 'bass_mode'}, legacy['parameters'])


if __name__ == '__main__':
    unittest.main()
