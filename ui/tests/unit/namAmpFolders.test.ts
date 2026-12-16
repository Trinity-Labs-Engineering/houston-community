import { describe, expect, it } from 'vitest';
import { namAmpFolders, namFolderUpdates, selectedNamFolder } from '../../src/components/views/models/virtual-stack/namAmpFolders';
import { normaliseStageConfig } from '../../src/components/views/models/virtual-stack/ampStageConfig';
import type { AmpAssetFile } from '../../src/components/views/models/virtual-stack/types';
const file = (name: string, path: string, extra = {}): AmpAssetFile => ({ id: path, kind: 'nam', name, path, ...extra });

describe('NAM folders', () => {
  it('groups legacy imports by directory and orders numbered variants naturally', () => {
    const folders = namAmpFolders([file('Variant 10', '/amps/one/10.nam'), file('Variant 2', '/amps/one/2.nam'), file('Other', '/amps/two/a.nam')]);
    expect(folders).toHaveLength(2);
    expect(folders[0].name).toBe('one');
    expect(folders[0].files.map(file => file.name)).toEqual(['Variant 2', 'Variant 10']);
  });
  it('requires explicit TONE3000 provenance for the entire folder, regardless of its name', () => {
    expect(namAmpFolders([file('tone3000', '/tone3000/a.nam')])[0].artworkId).toBe('nam');
    expect(namAmpFolders([file('A', '/pack/a.nam', { assetSource: 't3k' }), file('B', '/pack/b.nam')])[0].artworkId).toBe('nam');
    expect(namAmpFolders([file('A', '/pack/a.nam', { assetSource: 't3k' })])[0].artworkId).toBe('tone3000');
  });
  it('restores artwork from saved metadata without a catalogue and ignores it when the path changes', () => {
    const folder = namAmpFolders([file('A', '/pack/a.nam', { assetSource: 't3k' })])[0];
    const updates = namFolderUpdates(folder, folder.files[0], 'fileB');
    const config = normaliseStageConfig(JSON.parse(JSON.stringify({ amp_stage_config: { nam: updates } })));
    expect(selectedNamFolder(config.nam, 'fileB')?.artworkId).toBe('tone3000');
    expect(selectedNamFolder({ ...config.nam, fileB: '/other.nam' }, 'fileB')).toBeUndefined();
    expect(selectedNamFolder({ ...config.nam, fileB: '' }, 'fileB')).toBeUndefined();
  });
});
