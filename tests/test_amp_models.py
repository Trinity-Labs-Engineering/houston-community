"""Behavioral coverage of curated head topology, macros and preset round trips."""
from copy import deepcopy
from pathlib import Path
from types import SimpleNamespace
import json
import unittest
import tempfile
from unittest import mock

from models.objects.base.lib.pytarix.models import amp_models
from models.objects.base.lib.pytarix.models.pedals.rpc import gtx
from models.objects.base.lib.pytarix.models._board_engine import Pedalboard, normalise_amp_stage_config


class ModelSocket:
    def __init__(self):
        self.notifications = []
        self.requests = []
        self.parameter_ids = {'tube.select', 'ampstack.on_off', 'amp.tonestack.select', 'poweramp.mode', 'gain.gain', 'amp.clip.on_off'}
        for band in ('bass', 'middle', 'treble'):
            self.parameter_ids.update(f'{prefix}{band}' for prefix in
                                      ('cab.tone_', 'jconv_mono.tone_', 'mnam.tone_a_', 'mnam.tone_b_'))
        for model in amp_models.catalog()['models']:
            self.parameter_ids.update(model['fixed'])
            self.parameter_ids.update(t['parameter'] for c in model['controls'] for t in c['targets'] if not t['parameter'].startswith('houston.'))
        prefixes = ['amp.tonestack', *amp_models.MODEL_MODULES, 'gain', 'mnam', 'jconv_mono', 'noise_gate', 'amp.bass_boost', 'antyfizz', 'mrtneural', 'jconv']
        for prefix in prefixes:
            self.parameter_ids.update([f'ui.{prefix}', *(f'{prefix}.{suffix}' for suffix in ['on_off', 'position', 'pp', 'scene_resident'])])
        self.parameter_ids.update(['mnam.mix', 'mnam.falist', 'mnam.fblist', 'amp.out_master'])
        # Deliberately different from source enum order: IDs, never constants,
        # must select the expected circuit on each installed host.
        self.parameter_enums = {
            'tube.select': [['noamp', '---'], ['pre 12ax7/ push-pull 6V6', 'Integrated'], ['12ax7', '12ax7']],
            'amp.tonestack.select': [[name, name] for name in sorted({m['tonestack'] for m in amp_models.catalog()['models'] if m['tonestack']}, reverse=True)],
            'poweramp.mode': [[name, name] for name in ['supersonic', 'plexiel34', 'orangedarkterror', 'epiphone']],
        }

    def notify(self, method, payload):
        self.notifications.append((method, list(payload)))

    def request(self, method, payload):
        self.requests.append((method, list(payload)))
        if method == 'get_file_list':
            return SimpleNamespace(result=[])
        if method != 'set_scene':
            return SimpleNamespace(result={})
        for parameter, value in zip(payload[::2], payload[1::2]):
            self.notify('set', [parameter, value])
        return SimpleNamespace(result={'applied': len(payload)//2, 'topologyChanged': True, 'chainCommitted': True, 'chainSettled': True})

    def values(self):
        return dict(payload for method, payload in self.notifications if method == 'set')


class AmpModelTests(unittest.TestCase):
    def test_display_renames_preserve_saved_v3_recipes_and_controls(self):
        old_names = {
            'ampeg-reverbrocket': 'American Vintage', 'ampeg-vl501': 'American Drive',
            'epiphone-valve-junior': 'Class A Valve',
            'fender-princeton-aa1164': 'American Small Combo',
            'fender-twin-reverb': 'American Clean', 'marshall-jcm900': 'British Modern',
            'marshall-superlead': 'British Stack', 'orange-dark-terror': 'British Dark',
            'sovtek-mig100': 'Eastern Drive', 'vox-ac30': 'British Chime 30',
            'marshall-jcm800': 'British Lead',
        }
        for model_id, old_name in old_names.items():
            with self.subTest(model_id=model_id):
                model = amp_models.model_for_id(model_id)
                snapshot = deepcopy(next(m for m in amp_models.v3_catalog()['models'] if m['id'] == model_id))
                snapshot['name'] = old_name
                controls = {control['id']: .73 for control in model['controls']}
                restored = amp_models.normalize_head({
                    'modelId': model_id, 'modelVersion': 3,
                    'recipe': snapshot, 'controls': controls, 'enabled': True,
                })
                self.assertEqual(restored['modelId'], model_id)
                self.assertEqual(restored['controls'], controls)
                self.assertEqual(restored['recipe'], model)
                self.assertEqual(restored['modelVersion'], amp_models.catalog()['version'])

    def board(self, model_id=None):
        board = Pedalboard()
        amp = board.ensure_amp_target('amp-test')
        if model_id:
            board.set_amp_stage(amp.instance_id, 'head', {'modelId': model_id})
        socket = ModelSocket()
        board._sock = socket
        board._runtime_enabled = True
        board._amp_controller = None
        return board, amp, socket

    def test_catalog_only_ships_complete_existing_assemblies(self):
        assets = Path(__file__).parents[1] / 'ui/src/assets/artemis-ui-assets/amp-assemblies'
        models = amp_models.catalog()['models']
        self.assertEqual({m['id'] for m in models}, {p.parent.name for p in assets.glob('*/controls.json')} - {'nam', 'tone3000'})
        for model in models:
            self.assertEqual(model['controls'][-1]['id'], 'level')
            self.assertNotIn('con.on_off', model['fixed'])
            self.assertEqual(model['fixed']['pre.on_off'], 0)

    def test_metal_heads_switch_the_entire_preamp_and_recall_each_knob(self):
        board, amp, sock = self.board()
        previous = None
        knobs = {'gain': .82, 'bass': .43, 'mid': .29, 'treble': .68, 'level': .4}
        for model_id, prefix, power in [('peavey-5150-ii-lead', 'meridian', 'supersonic'),
                                        ('mesa-dual-rectifier-red', 'rectified', 'supersonic'),
                                        ('mesa-dc3-lead', 'caliber', 'orangedarkterror')]:
            with self.subTest(model=model_id):
                sock.notifications.clear()
                board.set_amp_stage(amp.instance_id, 'head', {'modelId': model_id, 'controls': knobs})
                values = sock.values()
                if previous:
                    self.assertEqual(values[previous + '.on_off'], 0)
                self.assertEqual(values[prefix + '.on_off'], 1)
                self.assertEqual(values['ampstack.on_off'], 0)
                self.assertEqual(values['amp.tonestack.on_off'], 0)
                self.assertLess(values[prefix + '.position'], values['poweramp.position'])
                self.assertEqual(values['poweramp.mode'], amp_models.selector_index(sock, 'poweramp.mode', power))
                self.assertAlmostEqual(values[prefix + '.gain'], .856)
                for tone in ('bass', 'mid', 'treble'):
                    self.assertAlmostEqual(values[prefix + '.' + tone], knobs[tone])
                restored = Pedalboard.from_source(board.to_list()).get_amp_stage_state()['head']
                self.assertEqual(restored['modelId'], model_id)
                self.assertEqual(restored['controls'], knobs)
                previous = prefix
        board.set_amp_stage(amp.instance_id, 'head', {'modelId': 'fender-twin-reverb'})
        self.assertEqual(sock.values()['caliber.on_off'], 0)

    def test_every_model_resolves_named_selectors_and_uses_one_power_path(self):
        for model in amp_models.catalog()['models']:
            with self.subTest(model=model['id']):
                board, amp, sock = self.board()
                board.set_amp_stage(amp.instance_id, 'head', {'modelId': model['id']})
                values = sock.values()
                self.assertEqual(values['tube.select'], amp_models.selector_index(sock, 'tube.select', model['tube']))
                self.assertEqual(values['ampstack.on_off'], int(model['tube'] != 'noamp'))
                if model['poweramp']:
                    self.assertEqual(values['poweramp.mode'], amp_models.selector_index(sock, 'poweramp.mode', model['poweramp']))
                    self.assertEqual(values['poweramp.on_off'], 1)
                else:
                    self.assertNotIn('poweramp.on_off', values)
                if model['tonestack']:
                    self.assertEqual(values['amp.tonestack.select'], amp_models.selector_index(sock, 'amp.tonestack.select', model['tonestack']))
                else:
                    self.assertEqual(values['amp.tonestack.on_off'], 0)
                for prefix in model['modules']:
                    self.assertEqual(values[f'{prefix}.pp'], 0)
                self.assertEqual(values['gain.pp'], 0)
                self.assertLess(values['gain.position'], values['jconv_mono.position'])
                self.assertTrue(any(method == 'set_scene' for method, _ in sock.requests))

    def test_volume_preview_fans_out_and_commit_round_trips(self):
        board, amp, sock = self.board('epiphone-valve-junior')
        name = 'amp_model.epiphone-valve-junior.volume'
        board.preview_parameter(amp.instance_id, name, 1)
        self.assertEqual(sock.values()['amp2.stage1.Pregain'], 8)
        self.assertEqual(sock.values()['poweramp.Pregain'], 10)
        self.assertEqual(board.get_amp_stage_state()['head']['controls']['volume'], .5)
        board.set_parameter(amp.instance_id, name, .5)
        self.assertEqual(sock.values()['amp2.stage1.Pregain'], 0)
        board.set_parameter(amp.instance_id, name, .7)
        saved = board.to_list()
        restored = Pedalboard.from_source(saved)
        self.assertEqual(restored.get_amp_stage_state()['head']['controls']['volume'], .7)
        self.assertEqual(restored.get_amp_stage_state()['head']['recipe'], amp_models.model_for_id('epiphone-valve-junior'))
        self.assertEqual(restored.pedals[0].parameters['amp_model_epiphone_valve_junior_volume'], .7)

    def test_model_switch_resets_macro_defaults_preserves_combined_nam_and_ir(self):
        board, amp, sock = self.board()
        board.set_amp_stage(amp.instance_id, 'head', {'modelId': 'marshall-jcm800'})
        config = amp.metadata['amp_stage_config']
        files = tempfile.TemporaryDirectory()
        self.addCleanup(files.cleanup)
        nam = Path(files.name) / 'independent.nam'
        ir = Path(files.name) / 'independent.wav'
        nam.write_text('{}')
        ir.write_bytes(b'RIFF')
        config['nam']['fileA'] = str(nam)
        config['ir'].update({'cabFile': str(ir), 'enabled': True})
        before = deepcopy(config)
        sock.notifications.clear()
        board.set_amp_stage(amp.instance_id, 'head', {'modelId': 'fender-princeton-aa1164'})
        state = board.get_amp_stage_state()
        self.assertEqual(state['nam'], before['nam'])
        self.assertEqual(state['ir'], before['ir'])
        self.assertEqual(state['head']['controls']['volume'], .5)
        values = sock.values()
        self.assertEqual(values['JCM800Pre.on_off'], 0)
        self.assertEqual(values['poweramp.on_off'], 0)
        self.assertEqual(values.get('eqs.on_off', 0), 0)
        self.assertNotIn('con.on_off', values)
        self.assertNotIn('jconv_mono.on_off', values)
        self.assertIsNone(board.set_parameter(amp.instance_id, 'amp_model.marshall-jcm800.gain', .8))
        self.assertIsNone(board.set_parameter(amp.instance_id, 'amp2.stage1.Pregain', 20))

    def test_amp_replacement_is_exclusive_and_removal_restores_no_valve(self):
        board, amp, sock = self.board()
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'NAM' / 'capture.nam'
            path.parent.mkdir()
            path.write_text('{}')
            with mock.patch.object(board, '_runtime_nam_file_list', return_value=['None', path.name]):
                board.set_amp_stage(amp.instance_id, 'head', {'modelId': 'marshall-jcm800', 'enabled': True})
                board.set_amp_stage(amp.instance_id, 'nam', {'fileA': str(path), 'fileB': str(path), 'dualMode': True, 'enabled': True})
                state = board.get_amp_stage_state()
                self.assertEqual(state['head'], {'enabled': False, 'tubeIndex': 18})
                self.assertEqual(sock.values()['tube.select'], 18)

                self.assertEqual(sock.values()['ampstack.on_off'], 0)
                self.assertEqual(sock.values()['JCM800Pre.on_off'], 0)
                self.assertEqual(sock.values()['mnam.on_off'], 1)
                self.assertFalse(any(key.startswith('amp_model') for key in amp.parameters))

                sock.notifications.clear()
                board.set_amp_stage(amp.instance_id, 'head', {'modelId': 'fender-princeton-aa1164', 'enabled': True})
                state = board.get_amp_stage_state()
                self.assertEqual(state['nam'], {'enabled': False, 'dualMode': False, 'fileA': '', 'fileB': ''})
                self.assertEqual(sock.values()['mnam.on_off'], 0)
                self.assertEqual(sock.values()['mrtneural.on_off'], 0)
                writes = [payload for method, payload in sock.notifications if method == 'set']
                self.assertLess(writes.index(['mnam.on_off', 0]), writes.index(['ampstack.on_off', 1]))

                board.set_amp_stage(amp.instance_id, 'head', {'modelId': '', 'tubeIndex': 18, 'enabled': False})
                self.assertEqual(sock.values()['tube.select'], 18)
                self.assertEqual(sock.values()['ampstack.on_off'], 0)
                self.assertEqual(sock.values()['mnam.on_off'], 0)
                board.set_amp_stage(amp.instance_id, 'nam', {'fileA': str(path), 'enabled': True})
                board.set_amp_stage(amp.instance_id, 'nam', {'fileA': '', 'fileB': '', 'dualMode': False, 'enabled': False})
                self.assertEqual(sock.values()['tube.select'], 18)
                self.assertEqual(sock.values()['mnam.on_off'], 0)
                self.assertFalse(board._amp_has_audible_stage(amp))
                board.set_amp_stage(amp.instance_id, 'head', {'modelId': 'marshall-jcm800', 'enabled': True})
                board.sync([])
                self.assertEqual(sock.values()['tube.select'], 18)
                self.assertEqual(sock.values()['ampstack.on_off'], 0)
                self.assertEqual(sock.values()['mnam.on_off'], 0)

    def test_prepared_recipes_remain_resident_when_the_head_switches_or_bypasses(self):
        from backend.audio_session import build_resident_virtual_stack

        first, _, _ = self.board('marshall-jcm800')
        second, _, _ = self.board('fender-princeton-aa1164')
        pool = [first.to_list(), second.to_list()]
        board, _, sock = self.board()
        sock.parameter_ids.update({'jconv_mono.gain', 'jconv_mono.wet_dry',
                                   'mnam.cdelay', 'mnam.input', 'mnam.inputb', 'mnam.output'})
        board.sync(build_resident_virtual_stack(second.to_list(), pool), retain_bypassed_plugins=True)
        values = sock.values()
        self.assertEqual(values['JCM800Pre.scene_resident'], 1)
        self.assertEqual(values['JCM800Pre.on_off'], 0)
        self.assertEqual(values['poweramp.scene_resident'], 1)
        board.sync(build_resident_virtual_stack(first.to_list(), pool), retain_bypassed_plugins=True)
        self.assertEqual(sock.values()['JCM800Pre.on_off'], 1)
        board.sync(build_resident_virtual_stack(second.to_list(), pool), retain_bypassed_plugins=True)
        self.assertEqual(sock.values()['JCM800Pre.on_off'], 0)
        self.assertEqual(sock.values()['JCM800Pre.scene_resident'], 1)
        self.assertEqual(sock.values()['poweramp.scene_resident'], 1)
        board.sync(build_resident_virtual_stack(second.to_list(), [second.to_list()]), retain_bypassed_plugins=True)
        self.assertEqual(sock.values()['JCM800Pre.scene_resident'], 0)

    def test_legacy_mixed_preset_preserves_both_stages_and_nam_only_loads_no_valve(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'NAM' / 'capture.nam'
            path.parent.mkdir()
            path.write_text('{}')
            for head in ({'modelId': 'marshall-jcm800'}, {'tubeIndex': 17}, {}):
                with self.subTest(head=head):
                    board, amp, sock = self.board()
                    amp.metadata['amp_stage_config'] = {
                        'head': head, 'nam': {'fileA': str(path), 'enabled': True},
                    }
                    with mock.patch.object(board, '_runtime_nam_file_list', return_value=['None', path.name]):
                        board._apply_amp_stage_config(amp, 0)
                    self.assertEqual(sock.values()['mnam.on_off'], 1)
                    if not head:
                        self.assertEqual(sock.values()['tube.select'], 18)
                        self.assertEqual(sock.values()['ampstack.on_off'], 0)
                    restored = Pedalboard.from_source(board.to_list()).get_amp_stage_state()
                    self.assertEqual(restored['nam']['fileA'], str(path))
                    if head:
                        for key, value in head.items():
                            self.assertEqual(restored['head'][key], value)

    def test_archived_diwk_stacks_retain_both_stages_parameters_and_order(self):
        fixture = json.loads((Path(__file__).parents[1] / 'ui/tests/fixtures/legacy-diwk.json').read_text())
        for name, lanes in fixture.items():
            for lane, stack in lanes.items():
                with self.subTest(preset=name, lane=lane):
                    board = Pedalboard.from_source(stack)
                    exported = board.to_list()
                    self.assertEqual([p['id'] for p in exported], [p['id'] for p in stack])
                    for original, restored in zip(stack, exported):
                        for key, value in original['parameters'].items():
                            self.assertEqual(restored['parameters'][key], value)
                        if 'amp_stage_config' in original['metadata']:
                            config = normalise_amp_stage_config(restored['metadata']['amp_stage_config'])
                            for stage in ('head', 'nam', 'ir'):
                                for key, value in original['metadata']['amp_stage_config'][stage].items():
                                    self.assertEqual(config[stage][key], value)

    def test_combined_legacy_scene_delta_does_not_disable_unchanged_nam(self):
        board, amp, sock = self.board()
        amp.metadata['amp_stage_config'] = {
            'head': {'tubeIndex': 17, 'enabled': True},
            'nam': {'fileA': '/archive/capture.nam', 'enabled': True},
        }
        previous = deepcopy(amp)
        amp.parameters['master'] = -10
        board._apply_amp_stage_delta(previous, amp)
        self.assertNotEqual(sock.values().get('mnam.on_off'), 0)

    def test_missing_selector_fails_without_writes_or_mutation(self):
        board, amp, sock = self.board()
        before = board.to_list()
        sock.parameter_enums['poweramp.mode'] = []
        with self.assertRaisesRegex(ValueError, 'no mode'):
            board.set_amp_stage(amp.instance_id, 'head', {'modelId': 'marshall-jcm800'})
        self.assertEqual(board.to_list(), before)
        self.assertFalse(sock.notifications)

    def test_clear_model_bypasses_only_head_and_keeps_other_stage_state(self):
        board, amp, sock = self.board()
        board.set_amp_stage(amp.instance_id, 'head', {'modelId': 'marshall-jcm800'})
        before = deepcopy(board.get_amp_stage_state())
        sock.notifications.clear()
        board.set_amp_stage(amp.instance_id, 'head', {'modelId': '', 'tubeIndex': 18})
        after = board.get_amp_stage_state()
        self.assertNotIn('modelId', after['head'])
        self.assertNotIn('recipe', after['head'])
        self.assertEqual(after['head']['tubeIndex'], 18)
        self.assertEqual(after['nam'], before['nam'])
        self.assertEqual(after['ir'], before['ir'])
        self.assertEqual(sock.values()['JCM800Pre.on_off'], 0)
        self.assertEqual(sock.values()['poweramp.on_off'], 0)
        self.assertEqual(sock.values().get('eqs.on_off', 0), 0)
        self.assertEqual(sock.values()['ampstack.on_off'], 0)
        self.assertNotIn('mnam.on_off', sock.values())
        self.assertNotIn('jconv_mono.on_off', sock.values())

    def test_head_enabled_bypasses_independently_without_changing_nam(self):
        board, amp, sock = self.board('marshall-jcm800')
        before_nam = deepcopy(board.get_amp_stage_state()['nam'])
        sock.notifications.clear()

        board.set_amp_stage(amp.instance_id, 'head', {'enabled': False})

        state = board.get_amp_stage_state()
        self.assertFalse(state['head']['enabled'])
        self.assertEqual(state['nam'], before_nam)
        self.assertTrue(amp.enabled)
        self.assertEqual(sock.values()['JCM800Pre.on_off'], 0)
        self.assertNotIn('mnam.on_off', sock.values())

        sock.notifications.clear()
        board.set_amp_stage(amp.instance_id, 'head', {'enabled': True})
        self.assertTrue(board.get_amp_stage_state()['head']['enabled'])
        self.assertEqual(sock.values()['JCM800Pre.on_off'], 1)
        self.assertNotIn('mnam.on_off', sock.values())

    def test_bypassed_legacy_head_cannot_reenable_reverb_from_saved_controls(self):
        board, amp, sock = self.board()
        board.set_amp_stage(amp.instance_id, 'head', {'enabled': False, 'tubeIndex': 10})
        board.set_parameter(amp.instance_id, 'reverb_2', 1, _force=True)
        board.set_parameter(amp.instance_id, 'bass_2', 1, _force=True)
        board._apply_pedal_parameters(amp)
        self.assertEqual(sock.values()['amp.feed_on_off'], 0)
        self.assertEqual(sock.values()['amp.highgain'], 0)
        self.assertEqual(amp.parameters['reverb_2'], 1)
        for name in ['reverb_2', 'amp.feed_on_off', 'noise_gate.on_off']:
            board.preview_parameter(amp.instance_id, name, 1)
            board.set_parameter(amp.instance_id, name, 1, _force=True)
        self.assertEqual(sock.values()['amp.feed_on_off'], 0)
        self.assertEqual(sock.values()['noise_gate.on_off'], 0)
        # Re-enabling restores the requested sound without reloading NAM/IR.
        before = deepcopy(board.get_amp_stage_state())
        sock.notifications.clear()
        board.set_amp_stage(amp.instance_id, 'head', {'enabled': True})
        self.assertEqual(sock.values()['amp.feed_on_off'], 1)
        self.assertEqual(sock.values()['amp.highgain'], 1)
        self.assertNotIn('mnam.on_off', sock.values())
        self.assertEqual(board.get_amp_stage_state()['nam'], before['nam'])
        self.assertEqual(board.get_amp_stage_state()['ir'], before['ir'])
        # No Amp and wrapper bypass must also keep retained controls inaudible.
        board.set_amp_stage(amp.instance_id, 'head', {'tubeIndex': 18})
        board._apply_pedal_parameters(amp)
        self.assertEqual(sock.values()['amp.feed_on_off'], 0)
        board.set_enabled(amp.instance_id, False)
        board.preview_parameter(amp.instance_id, 'reverb_2', 1)
        self.assertEqual(sock.values()['amp.feed_on_off'], 0)

    def test_unknown_model_and_nonfinite_controls(self):
        with self.assertRaisesRegex(ValueError, 'Unknown Guitarix amp'):
            normalise_amp_stage_config({'head': {'modelId': 'missing'}})
        head = normalise_amp_stage_config({'head': {'modelId': 'epiphone-valve-junior', 'controls': {'volume': float('nan'), 'level': 10}}})['head']
        self.assertEqual(head['controls'], {'volume': .5, 'level': 1})

    def test_princeton_level_uses_clean_post_amp_gain(self):
        board, amp, sock = self.board()
        board.set_amp_stage(amp.instance_id, 'head', {'modelId': 'fender-princeton-aa1164'})
        sock.notifications.clear()
        board.set_parameter(amp.instance_id, 'amp_model.fender-princeton-aa1164.level', 0)
        self.assertAlmostEqual(sock.values()['gain.gain'], 6.75 + amp_models.shared_output_level_db(amp_models.model_for_id('fender-princeton-aa1164'), {'level': 0}))
        self.assertNotIn('amp2.stage1.Pregain', sock.values())
        board.set_enabled(amp.instance_id, False)
        self.assertAlmostEqual(sock.values()['gain.gain'], 6.75)

    def test_disabled_effect_cannot_overwrite_model_owned_eq(self):
        board, amp, sock = self.board('ampeg-vl501')
        board._runtime_enabled = False
        effect = board.add({'id': 'custom-eq', 'instance_id': 'eq-test', 'name': 'EQ', 'type': 'eq', 'enabled': False,
            'parameter_defs': [{'key': 'high', 'gtx_name': 'eqs.fs16k', 'min': -40, 'max': 30, 'pot_type': 'Pot'}], 'parameters': {'high': 0}})
        board._runtime_enabled = True
        board.preview_parameter(effect.instance_id, 'high', 10)
        board.set_parameter(effect.instance_id, 'high', 10)
        self.assertFalse(sock.notifications)
        self.assertEqual(effect.parameters['high'], 10)
        with self.assertRaisesRegex(ValueError, 'internally'):
            board.set_enabled(effect.instance_id, True)
        self.assertFalse(effect.enabled)

    def test_partial_macro_failure_keeps_authoritative_state_and_marks_replay(self):
        board, amp, sock = self.board('epiphone-valve-junior')
        original = board._notify_set
        def fail_second(parameter, value):
            if parameter == 'poweramp.Pregain':
                raise OSError('transport failed')
            return original(parameter, value)
        with mock.patch.object(board, '_notify_set', side_effect=fail_second):
            with self.assertRaises(OSError):
                board.set_parameter(amp.instance_id, 'amp_model.epiphone-valve-junior.volume', 1)
        self.assertTrue(board._runtime_sync_dirty)
        self.assertEqual(board.get_amp_stage_state()['head']['controls']['volume'], .5)

    def test_model_version_prevents_silent_recipe_replacement(self):
        head = normalise_amp_stage_config({'head': {'modelId': 'marshall-jcm800'}})['head']
        self.assertEqual(head['modelVersion'], amp_models.catalog()['version'])
        with self.assertRaisesRegex(ValueError, 'recipe version'):
            normalise_amp_stage_config({'head': {**head, 'modelVersion': 999}})
        modified = deepcopy(head)
        modified['recipe']['fixed']['gxdistortion.drive'] = 1
        with self.assertRaisesRegex(ValueError, 'version migration'):
            normalise_amp_stage_config({'head': modified})

    def test_display_name_changes_preserve_saved_controls_and_recipe_validation(self):
        for model in amp_models.catalog()['models']:
            with self.subTest(model=model['id']):
                head = amp_models.normalize_head({'modelId': model['id'], 'controls': {'level': .7}})
                head['recipe']['name'] = 'Legacy amp name'
                restored = amp_models.normalize_head(head)
                self.assertEqual(restored['recipe'], model)
                self.assertEqual(restored['controls']['level'], .7)
                head['recipe']['controls'][0]['targets'][0]['points'][0][1] += 1
                with self.assertRaisesRegex(ValueError, 'version migration'):
                    amp_models.normalize_head(head)

    def test_orange_uses_independent_marshall_tonestack_controls(self):
        board, amp, sock = self.board()
        board.set_amp_stage(amp.instance_id, 'head', {'modelId': 'orange-dark-terror'})
        self.assertEqual(sock.values()['amp.tonestack.select'], amp_models.selector_index(sock, 'amp.tonestack.select', 'JCM-800'))
        self.assertEqual(sock.values()['amp.tonestack.on_off'], 1)
        self.assertEqual(sock.values().get('eqs.on_off', 0), 0)
        for control, parameter in [('bass', 'Bass'), ('mid', 'Middle'), ('treble', 'Treble')]:
            sock.notifications.clear()
            board.preview_parameter(amp.instance_id, f'amp_model.orange-dark-terror.{control}', .8)
            self.assertEqual(sock.values(), {f'amp.tonestack.{parameter}': .8})
        self.assertIsNone(board.set_parameter(amp.instance_id, 'amp_model.orange-dark-terror.shape', 1))

    def test_marshalls_have_no_presence_macro_or_presence_eq(self):
        for model in amp_models.catalog()['models']:
            if not model['id'].startswith('marshall-'):
                continue
            board, amp, sock = self.board()
            board.set_amp_stage(amp.instance_id, 'head', {'modelId': model['id']})
            self.assertEqual(sock.values().get('eqs.on_off', 0), 0)
            self.assertNotIn('presence', board.get_amp_stage_state()['head']['controls'])
            self.assertIsNone(board.set_parameter(amp.instance_id, f"amp_model.{model['id']}.presence", 1))

    def test_v1_presets_migrate_without_losing_surviving_controls(self):
        for old in amp_models.legacy_catalog()['models']:
            controls = {c['id']: .7 for c in old['controls']}
            head = amp_models.normalize_head({'modelId': old['id'], 'modelVersion': 1, 'recipe': old, 'controls': controls})
            self.assertEqual(head['modelVersion'], amp_models.catalog()['version'])
            self.assertEqual(head['recipe'], amp_models.model_for_id(old['id']))
            for control, value in head['controls'].items():
                self.assertEqual(value, .7 if control in controls else .5)
        old = deepcopy(amp_models.legacy_catalog()['models'][0])
        old['fixed']['gxdistortion.drive'] = 99
        with self.assertRaisesRegex(ValueError, 'version migration'):
            amp_models.normalize_head({'modelId': old['id'], 'modelVersion': 1, 'recipe': old})
        self.assertFalse(amp_models.model_for_id('vox-ac15')['selectable'])

    def test_removing_princeton_restores_clean_gain_baseline(self):
        board, amp, sock = self.board()
        board.set_amp_stage(amp.instance_id, 'head', {'modelId': 'fender-princeton-aa1164', 'controls': {'level': 0}})
        self.assertAlmostEqual(sock.values()['gain.gain'], 6.75 + amp_models.shared_output_level_db(amp_models.model_for_id('fender-princeton-aa1164'), {'level': 0}))
        board.remove(amp.instance_id)
        self.assertAlmostEqual(sock.values()['gain.gain'], 6.75)

    def test_v4_drive_range_uses_old_noon_to_max_and_keeps_tones_and_level(self):
        for old in amp_models.v3_catalog()['models']:
            model = amp_models.model_for_id(old['id'])
            for key in ('fixed', 'modules', 'tube', 'tonestack', 'poweramp'):
                self.assertEqual(model[key], old[key])
            for control, previous in zip(model['controls'], old['controls']):
                self.assertEqual(control['default'], .5)
                if control['id'] in ('gain', 'volume', 'master'):
                    for position in (0, .25, .5, .75, 1):
                        self.assertEqual(amp_models.mapped_values(control, position),
                                         amp_models.mapped_values(previous, .5 + .5 * position))
                else:
                    self.assertEqual(control, previous)
            compensation = model['outputCompensation']
            self.assertEqual(compensation['controls'], [c['id'] for c in model['controls'] if c['id'] in ('gain', 'volume', 'master')])
            self.assertEqual(compensation['positions'], [0, .25, .5, .75, 1])

    def test_v2_saved_presets_receive_new_staging_at_saved_knob_positions(self):
        for old in amp_models.v2_catalog()['models']:
            board, amp, sock = self.board(old['id'])
            saved = board.to_list()
            head = saved[0]['metadata']['amp_stage_config']['head']
            head.update(modelVersion=2, recipe=deepcopy(old), controls={c['id']: .8 if c['id'] == 'level' else .3 for c in old['controls']})
            for control, value in head['controls'].items():
                saved[0]['parameters'][amp_models.parameter_key(old['id'], control)] = value
            restored = Pedalboard.from_source(saved)
            state = restored.get_amp_stage_state()['head']
            self.assertEqual(state['modelVersion'], amp_models.catalog()['version'])
            self.assertEqual(state['controls'], head['controls'])
            model = amp_models.model_for_id(old['id'])
            level = next(c for c in model['controls'] if c['id'] == 'level')
            self.assertAlmostEqual(next(iter(amp_models.mapped_values(level, state['controls']['level']).values())), model['outputTrimDb'] + 3.6)
            self.assertEqual(Pedalboard.from_source(restored.to_list()).get_amp_stage_state(), restored.get_amp_stage_state())
        changed = deepcopy(amp_models.v2_catalog()['models'][0])
        changed['fixed']['poweramp.Pregain'] += 1
        with self.assertRaisesRegex(ValueError, 'version migration'):
            amp_models.normalize_head({'modelId': changed['id'], 'modelVersion': 2, 'recipe': changed})

    def test_calibration_keeps_scene_rpc_count_and_topology_writes(self):
        current = amp_models.catalog()
        for model in amp_models.v3_catalog()['models']:
            captured = []
            for catalog in (amp_models.v3_catalog(), current):
                with mock.patch.object(amp_models, 'catalog', return_value=catalog):
                    board, amp, sock = self.board()
                    board.set_amp_stage(amp.instance_id, 'head', {'modelId': model['id']})
                    captured.append((sock.requests, sock.values()))
            old_requests, old_values = captured[0]
            new_requests, new_values = captured[1]
            self.assertEqual([m for m, p in old_requests], [m for m, p in new_requests])
            self.assertEqual([len(p) for m, p in old_requests], [len(p) for m, p in new_requests])
            self.assertEqual(set(old_values), set(new_values))
            for key in old_values:
                if key not in ('gain.gain', 'amp2.stage1.Pregain', 'poweramp.Pregain', 'JCM800Pre.P6v'):
                    self.assertEqual(old_values[key], new_values[key], (model['id'], key))

    def test_v3_migration_is_validated_repeatable_and_preserves_knob_positions(self):
        for old in amp_models.v3_catalog()['models']:
            controls = {c['id']: .37 if c['id'] != 'level' else .8 for c in old['controls']}
            saved = {'modelId': old['id'], 'modelVersion': 3, 'recipe': deepcopy(old), 'controls': controls}
            head = amp_models.normalize_head(saved)
            self.assertEqual(head['controls'], controls)
            self.assertEqual(head['modelVersion'], 4)
            self.assertEqual(head, amp_models.normalize_head(head))
            self.assertEqual(saved['modelVersion'], 3)
            saved['recipe']['controls'][0]['targets'][0]['points'][0][1] += 1
            with self.assertRaisesRegex(ValueError, 'version migration'):
                amp_models.normalize_head(saved)

    def test_compensation_interpolates_gain_master_together_and_bounds_bad_values(self):
        model = {'controls': [{'id': 'gain', 'default': .5}, {'id': 'master', 'default': .5}],
                 'outputCompensation': {'controls': ['gain', 'master'], 'positions': [0, .5, 1],
                                        'trimDb': [[0, -4, -8], [-6, -8, -10], [-12, -12, -12]]}}
        self.assertEqual(amp_models.output_compensation_db(model, {'gain': .25, 'master': .25}), -4.5)
        self.assertEqual(amp_models.output_compensation_db(model, {'gain': float('nan')}), -8)
        self.assertEqual(amp_models.output_compensation_db(model, {'gain': 10, 'master': -1}), -12)
        self.assertEqual(amp_models.output_compensation_db({}, {}), 0)

    def test_measured_gain_sweep_has_unity_noon_and_a_gentle_output_rise(self):
        fixtures = Path(__file__).parent / 'fixtures'
        measured_models = [m for name in ('amp_gain_v4_baseline.json', 'metal_amp_gain_baseline.json')
                           for m in json.loads((fixtures / name).read_text())['models']]
        for measured in measured_models:
            model = amp_models.model_for_id(measured['id'])
            for sample in measured['samples']:
                values = dict(zip(measured['controls'], sample['positions']))
                expected = 6 * (sum(sample['positions']) / len(sample['positions']) - .5)
                actual = sample['relativeDb'] + amp_models.output_compensation_db(model, values)
                self.assertAlmostEqual(actual, expected, delta=.011, msg=(model['id'], values))
                # The same post-amp stages retain headroom across the Level range.
                for level in (0, .5, 1):
                    values['level'] = level
                    shared_gain = 6.75 + amp_models.shared_output_level_db(model, values)
                    self.assertGreaterEqual(shared_gain, -40)
                    self.assertLessEqual(shared_gain, 40)

    def test_gain_preview_compensates_without_changing_saved_level_or_rebuilding(self):
        for model_id in ('epiphone-valve-junior', 'ampeg-vl501', 'fender-princeton-aa1164'):
            board, amp, sock = self.board(model_id)
            model = amp_models.model_for_id(model_id)
            drive = model['outputCompensation']['controls'][0]
            name = amp_models.parameter_name(model_id, drive)
            saved = deepcopy(board.to_list())
            board.preview_parameter(amp.instance_id, name, 1)
            values = {drive: 1}
            self.assertAlmostEqual(sock.values()['gain.gain'], 6.75 + amp_models.shared_output_level_db(model, values))
            self.assertEqual(board.to_list(), saved)
            self.assertFalse(sock.requests)
            self.assertFalse(any(p.endswith(('.on_off', '.position', '.pp')) for p in sock.values()))
            board.set_parameter(amp.instance_id, name, .5)  # Cancel restores both drive and output.
            self.assertAlmostEqual(sock.values()['gain.gain'], 6.75 + amp_models.shared_output_level_db(model, {}))
            self.assertEqual(board.to_list(), saved)

    def test_interleaved_gain_master_previews_use_audible_values(self):
        model_id = 'ampeg-vl501'
        model = amp_models.model_for_id(model_id)
        board, amp, sock = self.board(model_id)
        for control in ('gain', 'master'):
            board.preview_parameter(amp.instance_id, amp_models.parameter_name(model_id, control), 1)
        expected = 6.75 + amp_models.shared_output_level_db(model, {'gain': 1, 'master': 1})
        self.assertAlmostEqual(sock.values()['gain.gain'], expected)
        board.set_parameter(amp.instance_id, amp_models.parameter_name(model_id, 'level'), .2)
        self.assertAlmostEqual(sock.values()['gain.gain'], expected)
        board.set_parameter(amp.instance_id, amp_models.parameter_name(model_id, 'gain'), 1)
        self.assertAlmostEqual(sock.values()['gain.gain'], expected)
        board.set_parameter(amp.instance_id, amp_models.parameter_name(model_id, 'master'), .5)
        self.assertAlmostEqual(sock.values()['gain.gain'], 6.75 + amp_models.shared_output_level_db(model, {'gain': 1}))
        self.assertFalse(board._amp_model_preview_values)

    def test_princeton_level_and_visible_gain_preserve_drive_compensation(self):
        model_id = 'fender-princeton-aa1164'
        model = amp_models.model_for_id(model_id)
        board, amp, sock = self.board(model_id)
        with mock.patch.object(board, '_visible_gain_pedal_db', return_value=4):
            board.preview_parameter(amp.instance_id, amp_models.parameter_name(model_id, 'volume'), 1)
            board.preview_parameter(amp.instance_id, amp_models.parameter_name(model_id, 'level'), .2)
            expected = 6.75 + 4 + amp_models.shared_output_level_db(model, {'volume': 1, 'level': .2})
            self.assertAlmostEqual(sock.values()['gain.gain'], expected)
            board._apply_virtual_loop_output_gain(force=True)
            self.assertAlmostEqual(sock.values()['gain.gain'], expected)
            board.set_parameter(amp.instance_id, amp_models.parameter_name(model_id, 'level'), .5)
            self.assertAlmostEqual(sock.values()['gain.gain'], 6.75 + 4 + amp_models.shared_output_level_db(model, {'volume': 1}))
            board.set_enabled(amp.instance_id, False)
            self.assertAlmostEqual(sock.values()['gain.gain'], 10.75)
            board.set_enabled(amp.instance_id, True)
            self.assertAlmostEqual(sock.values()['gain.gain'], 6.75 + 4 + amp_models.shared_output_level_db(model, {}))

    def test_scene_sync_discards_previews_and_restores_compensated_saved_values(self):
        board, amp, sock = self.board('ampeg-vl501')
        sock.parameter_ids.update(d['gtx_name'] for d in amp.parameter_defs if not d['gtx_name'].startswith('amp_model.'))
        saved = board.to_list()
        board.preview_parameter(amp.instance_id, 'amp_model.ampeg-vl501.gain', 1)
        board.preview_parameter(amp.instance_id, 'amp_model.ampeg-vl501.master', 1)
        board.sync(saved)
        self.assertAlmostEqual(sock.values()['gain.gain'], 6.75 + amp_models.shared_output_level_db(amp_models.model_for_id('ampeg-vl501'), {}))
        self.assertFalse(board._amp_model_preview_values)

    def test_output_transport_failure_keeps_saved_values_and_requires_replay(self):
        board, amp, sock = self.board('ampeg-vl501')
        saved = deepcopy(board.to_list())
        original = board._notify_set
        def fail_output(parameter, value):
            if parameter == 'gain.gain':
                raise OSError('output transport failed')
            original(parameter, value)
        with mock.patch.object(board, '_notify_set', side_effect=fail_output):
            with self.assertRaisesRegex(OSError, 'output transport failed'):
                board.set_parameter(amp.instance_id, 'amp_model.ampeg-vl501.gain', 1)
        self.assertEqual(board.to_list(), saved)
        self.assertTrue(board._runtime_sync_dirty)

    def test_bypassed_drive_edits_stay_silent_and_removal_restores_lane_trim(self):
        board, amp, sock = self.board('ampeg-vl501')
        board.set_enabled(amp.instance_id, False)
        self.assertEqual(sock.values()['gain.gain'], 6.75)
        sock.notifications.clear()
        board.preview_parameter(amp.instance_id, 'amp_model.ampeg-vl501.gain', 1)
        board.set_parameter(amp.instance_id, 'amp_model.ampeg-vl501.gain', 1)
        self.assertFalse(sock.notifications)
        board.set_enabled(amp.instance_id, True)
        self.assertAlmostEqual(sock.values()['gain.gain'], 6.75 + amp_models.shared_output_level_db(amp_models.model_for_id('ampeg-vl501'), {'gain': 1}))
        board.remove(amp.instance_id)
        self.assertEqual(sock.values()['gain.gain'], 6.75)

    def test_runtime_parameter_inventory_retains_named_enum_tables(self):
        payload = ['Enum', {'IntParameter': {'Parameter': {'id': 'poweramp.mode'}},
                            'value_names': ['supersonic', 'Push Pull 6L6', 'epiphone', 'Single ended EL84']},
                   'FloatEnum', {'FloatParameter': {'Parameter': {'id': 'float.selector'}},
                                 'value_names': [['named', 'Named mode']]},
                   'Float', {'Parameter': {'id': 'poweramp.Pregain'}}]
        socket = SimpleNamespace(request=mock.Mock(return_value=SimpleNamespace(result=payload)))
        with mock.patch.object(gtx, 'Guitarix', return_value=SimpleNamespace(sock=socket)):
            connected = gtx.open_connection(False)
        self.assertEqual(amp_models.selector_index(connected, 'poweramp.mode', 'epiphone'), 1)
        self.assertEqual(amp_models.selector_index(connected, 'float.selector', 'named'), 0)
        self.assertIn('poweramp.Pregain', connected.parameter_ids)

    def test_rpc_stage_dispatch_returns_scoped_controls_and_recipe_snapshot(self):
        from backend import rpc
        board, amp, sock = self.board()
        session = mock.Mock()
        with mock.patch.object(rpc, '_runtime_config_for_stack', return_value=('primary', board)), \
             mock.patch.object(rpc, 'resident_audio_session', return_value=session):
            response = rpc._method_runtime_virtual_amp_stage_set(mock.Mock(), {
                'instanceId': amp.instance_id, 'stage': 'head',
                'values': {'modelId': 'marshall-jcm800'},
            })
        self.assertEqual(response['ampStageConfig']['head']['modelId'], 'marshall-jcm800')
        self.assertEqual(response['ampStageConfig']['head']['recipe']['recipeId'], 'jcm800')
        self.assertIn('amp_model_marshall_jcm800_gain', response['virtualStack'][0]['parameters'])
        session.stage_stack.assert_called_once()
        self.assertEqual(sock.values()['JCM800Pre.on_off'], 1)


if __name__ == '__main__':
    unittest.main()
