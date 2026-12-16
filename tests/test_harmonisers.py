import unittest
from unittest.mock import patch

from models.objects.base.lib.virtual_pedal import VirtualPedal
from models.objects.base.lib.pytarix.models._board_engine import Pedalboard


class HarmoniserTests(unittest.TestCase):
    def test_catalog_runtime_routing_and_preset_roundtrip(self):
        for name, prefix, keys in (
            ('Harmoniser', 'harmoniser', ['tonic', 'mode', 'interval', 'wet', 'dry', 'bass_mode']),
            ('Dual Harmoniser', 'dual_harmoniser', ['tonic', 'mode', 'voice_1_interval', 'voice_2_interval', 'voice_mix', 'dry', 'bass_mode']),
        ):
            with self.subTest(name=name):
                board = Pedalboard()
                entry = next(p for p in board.get_virtual_pedal_library() if p['name'] == name)
                self.assertEqual(entry['metadata']['runtime_gtx_prefix'], prefix)
                self.assertEqual([p['key'] for p in entry['parameter_defs']], keys)
                native_keys = ['tonic', 'mode', 'voice1', 'voice2', 'mix', 'dry', 'bass_mode'] if prefix == 'dual_harmoniser' else keys
                self.assertEqual([p['gtx_name'] for p in entry['parameter_defs']], [prefix+'.'+key for key in native_keys])
                pedal = board._resolve_runtime_pedal(VirtualPedal.from_dict(entry), 0)
                board.pedals = [pedal]
                self.assertEqual(pedal.parameters['tonic'], 3)
                self.assertEqual(pedal.parameters['mode'], 0)
                self.assertEqual(pedal.parameters['dry'], 50)
                with patch.object(board, '_notify_set') as notify:
                    board._activate_pedal(pedal, 0)
                    self.assertIn(((f'ui.{prefix}', 1),), notify.call_args_list)
                    self.assertIn(((f'{prefix}.on_off', 1),), notify.call_args_list)
                    for definition in pedal.parameter_defs:
                        key = definition['key']
                        for value in (definition['min'], definition['max']):
                            self.assertEqual(board.set_parameter(pedal.instance_id, key, value, _force=True), value)
                            notify.assert_called_with(definition['gtx_name'], value)
                    self.assertEqual(board.set_parameter(pedal.instance_id, 'tonic', 4.6, _force=True), 5)
                    notify.assert_called_with(prefix+'.tonic', 5)
                pedal.metadata['expression_assignments'] = {'tonic': {'pedal': 1, 'minimum': 0, 'maximum': 11}}
                restored = board._resolve_runtime_pedal(VirtualPedal.from_dict(pedal.to_storage_dict()), 0)
                self.assertEqual(restored.parameters, pedal.parameters)
                self.assertEqual(restored.metadata['expression_assignments'], pedal.metadata['expression_assignments'])


if __name__ == '__main__':
    unittest.main()
