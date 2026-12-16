import { assetCollections } from '../../../../lib/assetCollections';
import type { AmpAssetFile, AmpStageConfig } from './types';

export interface NamAmpFolder { id: string; name: string; files: AmpAssetFile[]; artworkId: string }
export interface NamFolderSelection { id: string; name: string; path: string; artworkId: string; tone3000?: AmpAssetFile['tone3000'] }
export type NamSlot = 'fileA' | 'fileB';
export const namFolderKey = (slot: NamSlot) => slot === 'fileA' ? 'folderA' : 'folderB';
export function namAmpFolders(files: AmpAssetFile[]): NamAmpFolder[] {
  return assetCollections(files.filter(file => file.path.trim()).map(file => {
    const directory = file.path.slice(0, file.path.lastIndexOf('/'));
    return file.collectionId ? file : { ...file, collectionId: directory || 'uncategorised', collectionName: directory.split('/').pop() || 'Uncategorised' };
  })).map(folder => ({ ...folder,
    files: folder.files.slice().sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })),
    artworkId: folder.files.every(file => file.assetSource === 't3k') ? 'tone3000' : 'nam',
  }));
}
export function namFolderUpdates(folder: NamAmpFolder, file: AmpAssetFile, slot: NamSlot): Record<string, unknown> {
  return { [slot]: file.path, enabled: true, [namFolderKey(slot)]: { id: folder.id, name: folder.name, path: file.path, artworkId: folder.artworkId, ...(file.tone3000 ? { tone3000: file.tone3000 } : {}) } };
}
export function selectedNamFolder(nam: AmpStageConfig['nam'], slot: NamSlot): NamFolderSelection | undefined {
  const folder = nam[namFolderKey(slot)];
  return folder && folder.path === nam[slot] && typeof folder.name === 'string' ? folder : undefined;
}
