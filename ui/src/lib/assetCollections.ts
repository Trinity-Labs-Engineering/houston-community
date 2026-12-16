import type { AmpAssetFile } from '../components/views/models/virtual-stack/types';

export interface AssetCollection {
  id: string;
  name: string;
  sourceArchive?: string;
  files: AmpAssetFile[];
}

export function assetCollections(files: AmpAssetFile[]): AssetCollection[] {
  const grouped = new Map<string, AssetCollection>();
  for (const file of files) {
    const id = String(file.collectionId || '').trim() || 'uncategorised';
    const name = String(file.collectionName || '').trim() || 'Uncategorised';
    const collection = grouped.get(id) ?? {
      id,
      name,
      sourceArchive: file.sourceArchive,
      files: [],
    };
    collection.files.push(file);
    grouped.set(id, collection);
  }
  return [...grouped.values()]
    .map((collection) => ({
      ...collection,
      files: [...collection.files].sort((left, right) => left.name.localeCompare(right.name)),
    }))
    .sort((left, right) => left.name.localeCompare(right.name));
}

export function collectionForPath(files: AmpAssetFile[], path: string | undefined): string | null {
  if (!path) return null;
  return files.find((file) => file.path === path)?.collectionId ?? null;
}
