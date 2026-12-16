import tempfile
import unittest
from copy import deepcopy
from unittest.mock import patch
from models.objects.base.lib.virtual_pedal import VirtualPedal
from models.objects.base.lib.pytarix.models._board_engine import Pedalboard
from models.objects.base.lib.artemis_eq_migration import migrate_artemis_eq
from backend.rpc import BackendContext, _method_guitarix_spectrum

class ArtemisEqTests(unittest.TestCase):
    def test_catalog_routing_and_full_state_roundtrip(self):
        board = Pedalboard()
        catalog = board.get_virtual_pedal_library()
        self.assertFalse(any(p['name'].startswith('11-Band') for p in catalog))
        entry = next(p for p in catalog if p['name'] == 'Artemis EQ')
        self.assertIn('graphiceq',board._known_effect_prefixes())
        self.assertEqual(entry['id'], 'eq-artemis-eq')
        self.assertEqual(entry['metadata']['runtime_gtx_prefix'], 'artemis_eq')
        pedal = board._resolve_runtime_pedal(VirtualPedal.from_dict(entry),0)
        board.pedals = [pedal]
        with patch.object(board, '_notify_set') as notify:
            board._activate_pedal(pedal,0)
            self.assertIn((("artemis_eq.on_off",1),), notify.call_args_list)
            self.assertEqual(len(pedal.parameters), 80)
            for index in range(1,17):
                self.assertEqual(pedal.parameters[f'b{index}_gain'], 0)
                self.assertEqual(pedal.parameters[f'b{index}_enabled'], 0)
            for key,value in [('b1_frequency',1379),('b1_gain',-8.2),('b1_q',2.4),('b1_shape',3),('b1_enabled',1),('b2_shape',4),('b2_enabled',1),('b3_shape',5),('b4_shape',6),('b5_shape',7)]:
                board.set_parameter(pedal.instance_id,key,value,_force=True)
                notify.assert_called_with('artemis_eq.'+key,value)
            restored = board._resolve_runtime_pedal(VirtualPedal.from_dict(pedal.to_storage_dict()),0)
            self.assertEqual(restored.parameters,pedal.parameters)
            self.assertEqual(restored.metadata['runtime_gtx_prefix'],'artemis_eq')

    def test_existing_artemis_definitions_accept_and_preserve_cuts(self):
        board = Pedalboard()
        entry = next(p for p in board.get_virtual_pedal_library() if p['name'] == 'Artemis EQ')
        old_defs = deepcopy(VirtualPedal.from_dict(entry).parameter_defs)
        for definition in old_defs:
            if definition['gtx_name'].endswith('_shape'):
                definition.update(max=2, max_val=2)
        for location in ('parameter_defs', 'metadata'):
            original = {**entry, 'instance_id':'existing-eq', 'enabled':False,
                        'parameters':{**entry['parameters'], 'b1_enabled':1, 'b1_shape':3, 'b2_enabled':1, 'b2_shape':4, 'b3_shape':7},
                        'metadata':{**entry['metadata'], 'parameter_defs':old_defs}}
            if location == 'parameter_defs':
                original['parameter_defs'] = old_defs
            else:
                original.pop('parameter_defs',None)
            pedal = board._resolve_runtime_pedal(VirtualPedal.from_dict(original),0)
            self.assertEqual(pedal.instance_id,'existing-eq')
            self.assertFalse(pedal.enabled)
            self.assertEqual(pedal.parameters['b1_shape'],3)
            self.assertEqual(pedal.parameters['b2_shape'],4)
            self.assertEqual(pedal.parameters['b3_shape'],7)
            self.assertTrue(all(d['max'] == 7 for d in pedal.parameter_defs if d['gtx_name'].endswith('_shape')))
            self.assertEqual(VirtualPedal.from_dict(pedal.to_storage_dict()).parameters,pedal.parameters)
            migrated = migrate_artemis_eq(original)
            self.assertIs(migrate_artemis_eq(migrated),migrated)
        self.assertTrue(all(d['max'] == 2 for d in old_defs if d['gtx_name'].endswith('_shape')))

    def test_migration_is_idempotent_and_preserves_originals_and_instance(self):
        for name,params in [('11-Band Graphic EQ',{'graphiceq.g1':-30,'graphiceq.g6':6}),
                            ('11-Band Parametric EQ',{'eqs.fs31_25':-40,'eqs.fs1k':6,'eqs.Qs1k':7})]:
            original = {'name':name,'id':'old-eq','instance_id':'placed-eq','parameters':params,'enabled':False}
            result = migrate_artemis_eq(original)
            self.assertEqual(result['name'],'Artemis EQ')
            self.assertEqual(result['parameters']['b1_gain'],-24)
            self.assertEqual(result['parameters']['b1_shape'],1)
            self.assertEqual(result['parameters']['b6_gain'],6)
            self.assertEqual(result['parameters']['b6_frequency'],1000)
            self.assertEqual(result['parameters']['b2_enabled'],0)
            self.assertEqual(result['metadata']['artemis_eq_migration']['parameters'],params)
            self.assertEqual(migrate_artemis_eq(result),result)
            pedal = VirtualPedal.from_dict(original)
            self.assertEqual(pedal.instance_id,'placed-eq')
            self.assertFalse(pedal.enabled)
            self.assertEqual(pedal.parameters,result['parameters'])
            self.assertEqual(original['name'],name)

    def test_missing_legacy_values_are_flat_and_other_eqs_unchanged(self):
        result = VirtualPedal.from_dict({'name':'11-Band Graphic EQ'})
        self.assertTrue(all(value == 0 for key,value in result.parameters.items() if key.endswith(('_gain','_enabled'))))
        source = {'name':'4-Band EQ','parameters':{'eq.level1':3}}
        self.assertIs(migrate_artemis_eq(source),source)

    def test_native_endpoint_does_not_start_services_or_use_preset_socket(self):
        with tempfile.TemporaryDirectory() as directory, patch('backend.rpc._spectrum_service') as service, patch('backend.rpc.shared_socket_for_port') as socket:
            context = BackendContext(data_root=directory)
            with patch.dict('os.environ',{'HOUSTON_GUITARIX_PORT_A':'7000','HOUSTON_GUITARIX_PORT_B':'7012'}):
                self.assertEqual(_method_guitarix_spectrum(context,{'stackId':'loop1'})['spectrum']['apiUrl'],'http://127.0.0.1:17000')
                self.assertEqual(_method_guitarix_spectrum(context,{'stackId':'loop2'})['spectrum']['apiUrl'],'http://127.0.0.1:17012')
            service.assert_not_called(); socket.assert_not_called()

if __name__ == '__main__': unittest.main()
