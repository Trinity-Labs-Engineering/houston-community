import { describe, expect, it } from 'vitest';
import { cabCollections, cabCollectionUpdates, selectedCabCollection } from '../../src/components/views/models/virtual-stack/cabCollections';
import { ampLibraryItemUpdates } from '../../src/components/views/models/virtual-stack/ampStackLibrary';
import { DEFAULT_STAGE_CONFIG, normaliseStageConfig, withAmpStageUpdate } from '../../src/components/views/models/virtual-stack/ampStageConfig';
import { GTX_CAB_FILES, cabSelectionName } from '../../src/components/views/models/virtual-stack/gtxCabModels';
import type { AmpAssetFile, Pedal } from '../../src/components/views/models/virtual-stack/types';

const file = (name: string, path: string, extra = {}): AmpAssetFile => ({ id: path, kind: 'ir', name, path, source: 'file', ...extra });
const amp: Pedal = { id: 'amp', type: 'amp', name: 'Amp', color: '#000', shape: 'square',
  parameters: { jconv_mono_mix: 0.65 }, metadata: { amp_stage_config: { ...DEFAULT_STAGE_CONFIG,
    nam: { ...DEFAULT_STAGE_CONFIG.nam, fileA: '/keep.nam' } } } };

describe('imported cab collections', () => {
  it('groups by manifest identity and sorts numbered variants naturally', () => {
    const files = [file('Mic 10', '/ir/10.wav'), file('Mic 2', '/ir/2.wav')]
      .map(file => ({ ...file, collectionId: 'pack', collectionName: 'Mesa 4x12' }));
    const collections = cabCollections([...files, ...GTX_CAB_FILES]);
    expect(collections).toHaveLength(1);
    expect(collections[0].files.map(file => file.name)).toEqual(['Mic 2', 'Mic 10']);
    expect(collections[0]).toMatchObject({ id: 'pack', name: 'Mesa 4x12', artworkId: 'ir' });
  });
  it('supports old directory-only libraries and ignores empty paths', () => {
    const collections = cabCollections([file('A', '/legacy/a.wav'), file('B', '/legacy/b.wav'), file('Missing', '')]);
    expect(collections).toHaveLength(1);
    expect(collections[0].name).toBe('legacy');
    expect(collections[0].files).toHaveLength(2);
  });
  it('preserves collection identity, chosen variant, bypass and controls through a preset round-trip', () => {
    const collection = cabCollections([file('Mic 1', '/pack/1.wav'), file('Mic 2', '/pack/2.wav')])[0];
    const first = withAmpStageUpdate(amp, 'ir', ampLibraryItemUpdates({ kind: 'ir', collection, file: collection.files[0] }));
    const next = withAmpStageUpdate(first, 'ir', cabCollectionUpdates(collection, collection.files[1], false));
    const restored = JSON.parse(JSON.stringify(next));
    const config = normaliseStageConfig(restored.metadata);
    expect(config.ir).toMatchObject({ cabFile: '/pack/2.wav', modelId: '', enabled: false, artworkId: 'ir' });
    expect(selectedCabCollection(config.ir)).toMatchObject({ id: '/pack', name: 'pack', path: '/pack/2.wav' });
    expect(cabSelectionName(config.ir)).toBe('pack');
    expect(config.nam.fileA).toBe('/keep.nam');
    expect(restored.parameters.jconv_mono_mix).toBe(0.65);
  });
  it('drops stale collection identity when selecting a different file or a built-in cabinet', () => {
    const collection = cabCollections([file('A', '/pack/a.wav')])[0];
    const selected = withAmpStageUpdate(amp, 'ir', cabCollectionUpdates(collection, collection.files[0]));
    for (const updates of [{ cabFile: '/other.wav' }, { modelId: '4x12' }, { cabFile: '' }]) {
      const config = normaliseStageConfig(withAmpStageUpdate(selected, 'ir', updates).metadata);
      expect(selectedCabCollection(config.ir)).toBeUndefined();
      expect(config.ir.collection).toBeUndefined();
    }
  });
});
