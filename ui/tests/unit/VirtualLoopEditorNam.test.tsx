import { describe, expect, it } from 'vitest';
import {
  buildStandaloneNamPedalVariants,
  buildStandaloneNamCollectionFolders,
  standaloneNamPedalPrefix,
  standaloneNamPedalDisplayName,
  virtualPedalPlacementIdentity,
} from '../../src/components/views/VirtualLoopEditor';
import type { AmpAssetFile, Pedal } from '../../src/components/views/models/virtual-stack/types';
import { standaloneNamArtworkSlug, withStandaloneNamFileArtwork } from '../../src/lib/standaloneNamPedal';
import { hydrateVirtualStack, serialiseVirtualStack } from '../../src/lib/presetEditorState';

const files: AmpAssetFile[] = [
  {
    id: 'centaur',
    kind: 'nam',
    name: 'Centaur',
    path: '/data/artemis/houston/data/NAM/centaur.nam',
    loadable: true,
    collectionId: 'archive:drive-pack',
    collectionName: 'Drive Pack',
  },
  {
    id: 'ts9',
    kind: 'nam',
    name: 'TS9',
    path: '/data/artemis/houston/data/NAM/ts9.nam',
    loadable: true,
    collectionId: 'archive:drive-pack',
    collectionName: 'Drive Pack',
  },
];

describe('VirtualLoopEditor standalone NAM pedals', () => {
  const pedal = (name: string, gtxName: string): Pedal => ({
    id: `neural-${name.toLowerCase()}`,
    name,
    type: 'neural',
    color: '#334155',
    shape: 'rounded',
    parameterDefs: [{ key: 'input', label: 'Input', gtx_name: gtxName, min: -20, max: 6 }],
  });

  it('recognises NAM and retained legacy SNAM instances for editing', () => {
    expect(standaloneNamPedalPrefix(pedal('NAM', 'nam.input'))).toBe('nam');
    expect(standaloneNamPedalPrefix(pedal('SNAM', 'snam.input'))).toBe('snam');
    expect(standaloneNamPedalPrefix(pedal('Multi NAM', 'mnam.input'))).toBeNull();
    expect(standaloneNamPedalPrefix({
      ...pedal('Centaur', ''),
      parameterDefs: undefined,
      metadata: { source_id: 'neural-nam' },
    })).toBe('nam');
  });

  it('turns every pedal NAM file into a named drawer card backed by the NAM plugin', () => {
    const template = pedal('NAM', 'nam.input');
    const variants = buildStandaloneNamPedalVariants(template, files);

    expect(variants.map((variant) => variant.name)).toEqual(['Centaur', 'TS9']);
    expect(new Set(variants.map((variant) => variant.id)).size).toBe(2);
    expect(variants.map((variant) => variant.metadata)).toEqual([
      expect.objectContaining({ source_id: template.id, nam_path: files[0].path }),
      expect.objectContaining({ source_id: template.id, nam_path: files[1].path }),
    ]);
    expect(variants.every((variant) => standaloneNamPedalPrefix(variant) === 'nam')).toBe(true);
  });

  it('groups loadable captures into pedal folders and sorts variants naturally', () => {
    const folders = buildStandaloneNamCollectionFolders(pedal('NAM', 'nam.input'), [
      { ...files[0], name: 'Variant 10' },
      { ...files[1], name: 'Variant 2' },
      { ...files[0], path: '/other/skipped.nam', collectionId: 'unavailable', loadable: false },
    ]);
    expect(folders).toHaveLength(1);
    expect(folders[0].name).toBe('Drive Pack');
    expect(folders[0].metadata).toMatchObject({ nam_path: files[1].path, nam_collection_count: 2 });
    expect(standaloneNamArtworkSlug(folders[0])).toBe('tone3000');
    const [restored] = hydrateVirtualStack(serialiseVirtualStack([{ ...folders[0], id: 'neural-nam', instanceId: 'nam-1' }]));
    expect(standaloneNamArtworkSlug(restored)).toBe('tone3000');
    expect(restored.metadata?.nam_collection_id).toBe('archive:drive-pack');
  });

  it('treats all file-specific cards as one effect per virtual loop', () => {
    const variants = buildStandaloneNamPedalVariants(pedal('NAM', 'nam.input'), files);

    expect(virtualPedalPlacementIdentity(variants[0])).toBe('standalone-nam:nam');
    expect(virtualPedalPlacementIdentity(variants[1])).toBe('standalone-nam:nam');
  });

  it('selects and retains the TONE3000 skin while keeping the canonical NAM identity', () => {
    const template = pedal('NAM', 'nam.input');
    const [variant] = buildStandaloneNamPedalVariants(template, [{ ...files[0], assetSource: 't3k', importOrigin: 'plugin' }]);
    expect(standaloneNamArtworkSlug(variant)).toBe('tone3000');
    expect(variant.metadata).toMatchObject({ source_id: template.id, nam_path: files[0].path, artwork_slug: 'tone3000', nam_source: 't3k', nam_import_origin: 'plugin' });
    expect(variant.parameterDefs).toBe(template.parameterDefs);
    expect(virtualPedalPlacementIdentity(variant)).toBe('standalone-nam:nam');
    const [restored] = hydrateVirtualStack(serialiseVirtualStack([{ ...variant, id: template.id, instanceId: 'nam-1' }]));
    expect(standaloneNamArtworkSlug(restored)).toBe('tone3000');
    expect(restored.metadata?.nam_path).toBe(files[0].path);
    expect(standaloneNamArtworkSlug(withStandaloneNamFileArtwork(variant, files[1]))).toBe('nam');
    expect(withStandaloneNamFileArtwork(variant, files[1]).metadata?.nam_import_origin).toBeUndefined();
    expect(standaloneNamArtworkSlug(withStandaloneNamFileArtwork(restored))).toBe('tone3000');
  });

  it('only brands an explicit TONE3000 source, keeping all legacy names and paths generic', () => {
    const template = pedal('NAM', 'nam.input');
    for (const file of [
      { ...files[0], source: 'tone3000' },
      { ...files[0], path: '/models/TONE3000/Centaur.nam' },
      { ...files[0], sourceArchive: 'tone3000-drive-pack.zip' },
      { ...files[0], collectionName: 'TONE3000 Captures' },
      { ...files[0], assetSource: 'other' as const, importOrigin: 'plugin' as const },
    ]) {
      expect(standaloneNamArtworkSlug(withStandaloneNamFileArtwork(template, file))).toBe('nam');
    }
    for (const importOrigin of ['plugin', 'webkiosk'] as const) {
      expect(standaloneNamArtworkSlug(withStandaloneNamFileArtwork(template, { ...files[0], assetSource: 't3k', importOrigin }))).toBe('tone3000');
    }
    expect(standaloneNamArtworkSlug({ ...template, name: 'TONE3000', metadata: { artwork_slug: 'tone3000', nam_path: '/TONE3000/capture.nam' } })).toBe('nam');
    expect(standaloneNamArtworkSlug(pedal('Multi NAM', 'mnam.input'))).toBeNull();
    expect(standaloneNamArtworkSlug(pedal('SNAM', 'snam.input'))).toBe('nam');
  });

  it('styles legacy preset instances with the selected model name', () => {
    const existing = {
      ...pedal('NAM', 'nam.input'),
      metadata: { nam_path: files[0].path },
    };
    const missingFromCatalog = {
      ...existing,
      metadata: { nam_path: '/archived/pedal/Capture Name.nam' },
    };

    expect(standaloneNamPedalDisplayName(existing, files)).toBe('Centaur');
    expect(standaloneNamPedalDisplayName(missingFromCatalog, files)).toBe('Capture Name');
  });
});
