import { assetCollections, type AssetCollection } from '../../../../lib/assetCollections';
import type { AmpAssetFile, AmpStageConfig } from './types';

export interface CabCollection extends AssetCollection { artworkId: string }
export interface CabCollectionSelection { id: string; name: string; path: string; artworkId: string; tone3000?: AmpAssetFile['tone3000'] }

export function cabCollections(files: AmpAssetFile[]): CabCollection[] {
  return assetCollections(files.filter(file => file.source !== 'guitarix' && file.path.trim()).map(file => {
    const directory = file.path.slice(0, file.path.lastIndexOf('/'));
    return file.collectionId ? file : { ...file, collectionId: directory || 'uncategorised',
      collectionName: directory.split('/').pop() || 'Uncategorised' };
  })).map(collection => ({ ...collection,
    artworkId: collection.files.every(file => file.assetSource === 't3k') ? 'tone3000' : 'ir',
    files: collection.files.slice().sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })),
  }));
}

export function cabCollectionUpdates(collection: CabCollection, file: AmpAssetFile, enabled = true): Record<string, unknown> {
  return { modelId: '', cabFile: file.path, micFile: '', enabled, artworkId: collection.artworkId,
    collection: { id: collection.id, name: collection.name, path: file.path, artworkId: collection.artworkId, ...(file.tone3000 ? { tone3000: file.tone3000 } : {}) } };
}

export function selectedCabCollection(ir: Partial<AmpStageConfig['ir']>): CabCollectionSelection | undefined {
  const selection = ir.collection;
  return !ir.modelId && ir.cabFile && selection?.path === ir.cabFile
    && typeof selection.id === 'string' && typeof selection.name === 'string' && typeof selection.artworkId === 'string'
    ? selection : undefined;
}
