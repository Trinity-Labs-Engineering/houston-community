import { cabCollectionUpdates, type CabCollection } from './cabCollections';
import { namFolderUpdates, type NamAmpFolder } from './namAmpFolders';
import { cabModelForFile, cabFileArtworkId } from './gtxCabModels';
import type { AmpAssetFile, AmpStageConfig } from './types';
import { getGTXAmpModel } from './gtxAmpModels';

export type AmpStackLibraryItem =
  | { kind: 'head'; modelId: string }
  | { kind: 'nam'; file: AmpAssetFile; namSlot: 'fileA' | 'fileB'; folder?: NamAmpFolder }
  | { kind: 'ir'; file: AmpAssetFile; collection?: CabCollection };

export function ampLibraryItemKey(item: AmpStackLibraryItem): string {
  return item.kind === 'head' ? item.modelId : item.file.path;
}

export function ampLibraryItemUpdates(item: AmpStackLibraryItem, singleNam = false, currentNam?: AmpStageConfig['nam']): Record<string, unknown> {
  if (item.kind === 'head') {
    const model = getGTXAmpModel(item.modelId);
    return { modelId: item.modelId, enabled: true,
      controls: Object.fromEntries(model?.controls.map(control => [control.id, control.default]) ?? []) };
  }
  if (item.kind === 'nam') {
    const addingSecond = item.namSlot === 'fileB' ? Boolean(currentNam?.fileA ?? true)
      : Boolean(currentNam?.fileB && !currentNam.fileA);
    return {
      ...(item.folder ? namFolderUpdates(item.folder, item.file, item.namSlot) : { [item.namSlot]: item.file.path, enabled: true }),
      ...(!singleNam && addingSecond ? { dualMode: true } : {}),
    };
  }
  if (item.collection) return cabCollectionUpdates(item.collection, item.file);
  const cabinet = cabModelForFile(item.file);
  return { modelId: cabinet?.id ?? '', artworkId: cabFileArtworkId(item.file),
    cabFile: cabinet ? '' : item.file.path, micFile: '', enabled: true };
}
