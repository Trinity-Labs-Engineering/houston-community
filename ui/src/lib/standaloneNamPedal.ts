import type { AmpAssetFile, Pedal } from '../components/views/models/virtual-stack/types';

type StandaloneNamPrefix = 'nam' | 'snam';

export function standaloneNamPedalPrefix(pedal: Pedal): StandaloneNamPrefix | null {
  if (pedal.metadata?.ltvir_path || pedal.id === 'mod-ltvir' || pedal.id === 'mod-ltvir-dual' || pedal.metadata?.runtime_gtx_prefix === 'ltvir_dual') return null;
  const prefixes = new Set((pedal.parameterDefs ?? []).map((definition) => (
    String(definition.gtx_name || '').split('.', 1)[0].trim().toLowerCase()
  )));
  if (prefixes.has('snam')) return 'snam';
  if (prefixes.has('nam')) return 'nam';
  const name = pedal.name.trim().toLowerCase();
  if (name === 'snam' || name === 'nam') return name;
  // Saved stacks omit source_id when it duplicates the canonical pedal id.
  const sourceId = String(pedal.metadata?.source_id || pedal.id)
    .trim().toLowerCase().replace(/^neural-/, '');
  return sourceId === 'snam' || sourceId === 'nam' ? sourceId : null;
}

export function standaloneNamArtworkSlug(pedal: Pedal): 'nam' | 'tone3000' | null {
  if (pedal.type === 'amp' || !standaloneNamPedalPrefix(pedal)) return null;
  // Folder pedals share the TONE3000 faceplate; nam_source still records file provenance.
  return pedal.metadata?.tone3000 || pedal.metadata?.tone3000_browser || pedal.metadata?.nam_collection_id || pedal.metadata?.nam_source === 't3k' ? 'tone3000' : 'nam';
}

/** Retain the skin with the selected capture when it becomes a saved pedal. */
export function withStandaloneNamFileArtwork(pedal: Pedal, file?: AmpAssetFile): Pedal {
  if (!file || pedal.type === 'amp' || !standaloneNamPedalPrefix(pedal)) return pedal;
  const source = file.assetSource === 't3k' ? 't3k' : 'other';
  const metadata = { ...pedal.metadata };
  delete metadata.nam_import_origin;
  delete metadata.tone3000;
  return {
    ...pedal,
    metadata: {
      ...metadata,
      nam_source: source,
      ...(file.tone3000 ? { tone3000: file.tone3000 } : {}),
      ...(file.importOrigin ? { nam_import_origin: file.importOrigin } : {}),
      artwork_slug: pedal.metadata?.nam_collection_id || source === 't3k' ? 'tone3000' : 'nam',
    },
  };
}

/** Swap the capture without replacing the processor, its controls or assignments. */
export function withStandaloneNamVariant(pedal: Pedal, file: AmpAssetFile): Pedal {
  return withStandaloneNamFileArtwork({
    ...pedal,
    name: file.name || file.path.split('/').pop()?.replace(/\.nam$/i, '') || 'NAM',
    metadata: { ...pedal.metadata, nam_path: file.path },
  }, file);
}

export function isInlineIr(pedal: Pedal): boolean {
  return pedal.id === 'neural-inline-ir' || pedal.metadata?.runtime_gtx_prefix === 'inline_ir';
}

export function withInlineIrFile(pedal: Pedal, file: AmpAssetFile): Pedal {
  return { ...pedal, name: file.name || file.path.split('/').pop() || 'Inline IR',
    metadata: { ...pedal.metadata, source_id: 'neural-inline-ir', runtime_gtx_prefix: 'inline_ir',
      ir_path: file.path, ir_source: file.assetSource, ir_collection_id: file.collectionId, ir_collection_name: file.collectionName,
      tone3000: file.tone3000, ir_import_origin: file.importOrigin } };
}
