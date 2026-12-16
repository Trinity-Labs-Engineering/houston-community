import { selectedCabCollection } from './cabCollections';
import catalog from '@pytarix/cab_models.json';
import placeholder from '../../../../assets/amps/PrototypeCab.svg';
import type { AmpAssetFile, AmpStageConfig } from './types';

// Retain legacy identities for saved presets while curating new library choices.
const ALL_GTX_CAB_MODELS = catalog.models;
export const GTX_CAB_MODELS = ALL_GTX_CAB_MODELS.filter(model => model.selectable !== false);
export const FLAT_CAB_TONE = { ir_tone_bass: 0, ir_tone_middle: 0, ir_tone_treble: 0 };
export const GTX_CAB_CONTROLS = catalog.controls;
export const CAB_PLACEHOLDER_ARTWORK = placeholder;
export const getGTXCabModel = (id: unknown) => ALL_GTX_CAB_MODELS.find(model => model.id === id);

export function migrateCabControls(controls?: Record<string, number>): Record<string, number> {
  const result = { ...controls };
  if (result.cab_level_db === undefined && result.cab_level !== undefined) {
    const raw = Number(result.cab_level);
    const level = Number.isFinite(raw) ? Math.min(5, Math.max(.5, raw)) : 1;
    result.cab_level_db = Math.round((20 * Math.log10(level) - 2 * (level - 1)) * 2) / 2;
  }
  delete result.cab_level;
  return result;
}
// Cabinet cards are shown repeatedly while the virtual loop scrolls and is
// dragged. Use compact raster thumbnails instead of the 1900px cabinet masters.
const artwork = import.meta.glob('../../../../assets/artemis-ui-assets/cab-assemblies/*/thumbnail.png',
  { eager: true, query: '?url', import: 'default' }) as Record<string, string>;

export function cabArtwork(id = 'ir'): string {
  return artwork[`../../../../assets/artemis-ui-assets/cab-assemblies/${id}/thumbnail.png`] ?? placeholder;
}

// Library identities only; the runtime receives modelId, never these as file paths.
export const builtinCabPath = (id: string) => `guitarix://cab/${id}`;
const CAB_DISPLAY_NAMES = new Map([
  ['bassman', 'American'],
  ['marshall', 'British'],
  ['princeton', 'American 2'],
  ['mesa-boogie', 'Groovie'],
]);
export const GTX_CAB_FILES: AmpAssetFile[] = GTX_CAB_MODELS.map(model => ({
  id: model.id, name: CAB_DISPLAY_NAMES.get(model.id) ?? model.name, kind: 'ir', path: builtinCabPath(model.id),
  source: 'guitarix', collectionId: 'guitarix-cabinets', collectionName: 'Guitarix cabinets', loadable: true,
}));
export const cabModelForFile = (file: AmpAssetFile) => ALL_GTX_CAB_MODELS.find(model => builtinCabPath(model.id) === file.path);
// Branding follows recorded provenance, never a filename, folder name or import method.
export const cabFileArtworkId = (file: AmpAssetFile) =>
  cabModelForFile(file)?.id ?? (file.assetSource === 't3k' ? 'tone3000' : 'ir');
export const cabSelectionName = (ir: AmpStageConfig['ir']) =>
  getGTXCabModel(ir.modelId)?.name ?? selectedCabCollection(ir)?.name ?? ir.cabFile?.split('/').pop();
export const cabSelectionDisplayName = (ir: AmpStageConfig['ir']) =>
  CAB_DISPLAY_NAMES.get(ir.modelId ?? '') ?? cabSelectionName(ir);
