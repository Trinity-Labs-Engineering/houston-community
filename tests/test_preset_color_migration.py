import json
from pathlib import Path
import tempfile
import unittest

from backend.preset_color_migration import migrate_preset_colors
from models.objects.base.color import normalise_preset_color
from models.objects.preset import Preset


class PresetColourMigrationTests(unittest.TestCase):
    def test_scoped_idempotent_migration_with_backups(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            documents = {
                'presets/a/preset.json': {'type': 'Preset', 'color': '#826aed', 'name': 'A', 'data': ['mixer.json']},
                'presets/a/virtual-primary.json': {'type': 'VirtualConfig', 'color': '#826AED'},
                'presets/custom/preset.json': {'type': 'Preset', 'color': '#123456'},
                'songs/a.json': {'type': 'Song', 'color': '#826AED', 'presets': [{'color': '#826AED', 'path': '../presets/a/preset.json'}]},
                'setlists/a.json': {'type': 'Setlist', 'color': '#826AED', 'data': [{'type': 'Preset', 'color': '#826AED'}]},
            }
            for name, payload in documents.items():
                path = root / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text(json.dumps(payload))
            result = migrate_preset_colors(root)
            self.assertEqual(len(result['changed']), 3)
            self.assertEqual(result['errors'], [])
            self.assertEqual(json.loads((root / 'presets/a/preset.json').read_text())['color'], '#FF00FF')
            self.assertEqual(json.loads((root / 'songs/a.json').read_text())['presets'][0]['color'], '#FF00FF')
            for name in result['changed']:
                self.assertEqual(json.loads((Path(result['backupRoot']) / name).read_text()), documents[name])
            self.assertEqual(json.loads((root / 'presets/a/virtual-primary.json').read_text()), documents['presets/a/virtual-primary.json'])
            self.assertEqual(json.loads((root / 'songs/a.json').read_text())['color'], '#826AED')
            self.assertEqual(migrate_preset_colors(root)['changed'], [])

    def test_older_imports_normalise_without_rewriting_custom_colours(self):
        self.assertEqual(normalise_preset_color('from-[#826AED] to-[#E63946]'), '#FF00FF')
        self.assertEqual(normalise_preset_color('#123456'), '#123456')
        self.assertEqual(Preset.from_dict({'type': 'Preset', 'name': 'Old', 'color': '#826AED'}).color, '#FF00FF')
