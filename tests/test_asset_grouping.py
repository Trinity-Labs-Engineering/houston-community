from __future__ import annotations

import json
import os
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest
from unittest import mock

from backend.asset_grouping import group_loose_assets
from backend.rpc import _ensure_asset_manifest, _ensure_asset_manifest_unlocked, _rename_asset_manifest_entry


class AssetGroupingTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)

    def files(self, *names):
        for name in names:
            path = self.root / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text('asset')

    def scan(self, kind='nam'):
        return _ensure_asset_manifest(self.root, kind, {'.nam'} if kind == 'nam' else {'.wav', '.flac'})

    def manifest(self, collections):
        (self.root / 'manifest.json').write_text(json.dumps({'version': 1, 'collections': collections}))

    def test_multiple_models_case_separators_and_collision_suffixes(self):
        self.files('Mesa_Rectifier_Clean.nam', 'mesa-rectifier-crunch.nam',
                   'Mesa Rectifier Clean (1).nam', 'Fender Twin Clean.nam', 'Fender Deluxe Clean.nam')
        result = self.scan()
        mesa = [v['id'] for k, v in result.items() if k.lower().startswith('mesa')]
        self.assertEqual(len(set(mesa)), 1)
        self.assertEqual(len({v['id'] for v in result.values()}), 3)
        self.assertEqual(result['Mesa_Rectifier_Clean.nam']['name'], 'Mesa Rectifier')

    def test_unrelated_same_batch_and_shared_maker_stay_separate(self):
        names = ['Capture 01.nam', 'Capture 02.nam', 'Fender Twin.nam', 'Fender Deluxe.nam',
                 'SLAMMIN_VOX_AC30_N_V3.nam', 'SLAMMIN_MARSHALL_J45_V3.nam',
                 'SLAMMIN_MARSHALL_JCM800_V3.nam']
        self.files(*names)
        result = self.scan()
        self.assertEqual(len({v['id'] for v in result.values()}), len(names))

    def test_short_names_need_arrival_time_and_strong_names_do_not(self):
        for names, times, expected in [
            (['Deluxe Clean.nam', 'Deluxe Crunch.nam'], [100, 110], 1),
            (['Deluxe Clean.nam', 'Deluxe Crunch.nam'], [100, 500], 2),
            (['JCM800 Clean.nam', 'JCM800 Crunch.nam'], [100, 500], 1),
            (['Mesa Rectifier Clean.nam', 'Mesa Rectifier Crunch.nam'], [100, 500], 1),
        ]:
            with self.subTest(names=names, times=times):
                collections = []
                with mock.patch.object(Path, 'stat', side_effect=[SimpleNamespace(st_ctime=t) for t in times]):
                    group_loose_assets(self.root, 'nam', names, collections, {'source': 'other'})
                self.assertEqual(len(collections), expected)

    def test_ir_grouping(self):
        self.files('Marshall 4x12 SM57.wav', 'Marshall_4x12_Royer.flac', 'Vox 2x12 Room.wav')
        result = self.scan('ir')
        self.assertEqual(result['Marshall 4x12 SM57.wav']['id'], result['Marshall_4x12_Royer.flac']['id'])
        self.assertNotEqual(result['Marshall 4x12 SM57.wav']['id'], result['Vox 2x12 Room.wav']['id'])

    def test_dotted_model_acronyms(self):
        self.files('IR Fender H.O.T. amp Cone SM57.wav', 'IR Fender H.O.T. amp off Cone SM57.wav')
        result = self.scan('ir')
        self.assertEqual(len({v['id'] for v in result.values()}), 1)
        self.assertEqual(next(iter(result.values()))['name'], 'IR Fender HOT amp')

    def test_import_arrival_overrides_library_copy_time(self):
        self.files('Deluxe Clean.nam', 'Deluxe Crunch.nam')
        result = _ensure_asset_manifest_unlocked(
            self.root, 'nam', {'.nam'},
            arrival_times={'Deluxe Clean.nam': 100, 'Deluxe Crunch.nam': 1000})
        self.assertEqual(len({v['id'] for v in result.values()}), 2)
        self.assertEqual(result['Deluxe Clean.nam']['grouping']['firstSeenAt'], 100)
        self.assertEqual(result['Deluxe Crunch.nam']['grouping']['firstSeenAt'], 1000)
        self.assertEqual(self.scan(), result)

    def test_legacy_migration_honours_explicit_collections_and_provenance(self):
        self.files('Mesa Rectifier Clean.nam', 'Mesa Rectifier Crunch.nam', 'Mesa Rectifier Lead.nam')
        self.manifest([
            {'id': 'existing:nam', 'name': 'Existing NAMs', 'files': ['Mesa Rectifier Clean.nam', 'Mesa Rectifier Crunch.nam']},
            {'id': 'archive:chosen', 'name': 'Chosen Pack', 'source': 't3k', 'origin': 'plugin',
             'sourceArchive': 'chosen.zip', 'files': ['Mesa Rectifier Lead.nam']},
        ])
        result = self.scan()
        self.assertEqual(result['Mesa Rectifier Lead.nam']['id'], 'archive:chosen')
        self.assertEqual(result['Mesa Rectifier Lead.nam']['source'], 't3k')
        self.assertEqual(result['Mesa Rectifier Clean.nam']['name'], 'Mesa Rectifier')
        self.assertNotIn('existing:nam', {v['id'] for v in result.values()})

    def test_generic_download_buckets_split_without_rebranding(self):
        self.files('Mesa Rectifier Clean.nam', 'Mesa Rectifier Crunch.nam', 'Vox AC30 Clean.nam')
        self.manifest([{'id': 'imports:nam:t3k:plugin', 'name': 'Imported NAMs',
                        'source': 't3k', 'origin': 'plugin',
                        'files': ['Mesa Rectifier Clean.nam', 'Vox AC30 Clean.nam']}])
        result = self.scan()
        self.assertEqual(len({v['id'] for v in result.values()}), 3)
        self.assertEqual(result['Mesa Rectifier Clean.nam']['origin'], 'plugin')
        self.assertEqual(result['Mesa Rectifier Crunch.nam']['source'], 'other')

    def test_refresh_later_addition_and_rename_keep_identity_and_timing(self):
        self.files('Mesa Rectifier Clean.nam')
        first = self.scan()['Mesa Rectifier Clean.nam']
        before = (self.root / 'manifest.json').read_bytes()
        self.scan()
        self.assertEqual((self.root / 'manifest.json').read_bytes(), before)
        self.files('Mesa Rectifier Crunch.nam')
        second = self.scan()
        self.assertEqual(second['Mesa Rectifier Crunch.nam']['id'], first['id'])
        old = self.root / 'Mesa Rectifier Clean.nam'
        new = self.root / 'My Favourite.nam'
        old.rename(new)
        _rename_asset_manifest_entry(self.root, old, new)
        result = self.scan()
        self.assertEqual(result[new.name]['id'], first['id'])
        self.assertEqual(result[new.name]['grouping']['firstSeenAt'], first['grouping']['firstSeenAt'])
        self.assertEqual(result[new.name]['files'], ['Mesa Rectifier Crunch.nam', 'My Favourite.nam'])

    def test_deleted_members_pruned_and_amp_pedal_roles_separate(self):
        self.files('Amps/Mesa Rectifier Clean.nam', 'Amps/Mesa Rectifier Crunch.nam',
                   'Pedals/Mesa Rectifier Clean.nam')
        result = self.scan()
        self.assertEqual(len({v['id'] for v in result.values()}), 2)
        (self.root / 'Amps/Mesa Rectifier Clean.nam').unlink()
        result = self.scan()
        self.assertNotIn('Amps/Mesa Rectifier Clean.nam', result)
        self.assertEqual(result['Amps/Mesa Rectifier Crunch.nam']['files'], ['Amps/Mesa Rectifier Crunch.nam'])

    def test_malformed_manifest_metadata_is_ignored(self):
        self.files('Mesa Rectifier Clean.nam', 'Mesa Rectifier Crunch.nam')
        self.manifest([{'id': 'broken', 'name': 'Broken', 'files': None},
                       {'id': 'user:keep', 'name': 'My Choice', 'files': ['Mesa Rectifier Clean.nam'],
                        'grouping': {'method': 'name-v1', 'tokens': None}}])
        result = self.scan()
        self.assertEqual(result['Mesa Rectifier Clean.nam']['name'], 'My Choice')
        self.assertNotIn('grouping', result['Mesa Rectifier Clean.nam'])
        self.assertIn('Mesa Rectifier Crunch.nam', result)


if __name__ == '__main__':
    unittest.main()
