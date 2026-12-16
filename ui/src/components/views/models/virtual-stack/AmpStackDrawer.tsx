import './ampStackDrawer.css';
import { ToneBlock } from '../tone3000/ToneBlock';
import tone3000Wordmark from '../../../../assets/tone3000-wordmark.svg';
import { useLayoutEffect, useMemo, useState, type PointerEvent } from 'react';
import { LibraryCategoryButton } from '../library/LibraryCategoryButton';
import { ImageWithFallback } from '../ui/ImageWithFallback';
import { SwipeScrollViewport } from '../manager/managerBrowser';
import { cabCollections } from './cabCollections';
import { FootswitchHintOverlay, useFootswitchNavigation } from '../../../../lib/footswitchNavigation';
import { GTX_AMP_MODELS, getGTXAmpModel } from './gtxAmpModels';
import { getGTXAmpArtwork } from './gtxAmpArtwork';
import { type AmpStageId, virtualAmpStagePresent } from './ampStageConfig';
import { ampLibraryItemKey, type AmpStackLibraryItem } from './ampStackLibrary';
import type { AmpAssetFile, AmpStageConfig } from './types';
import { NamAmpPreview } from './NamAmpArtwork';
import { namAmpFolders } from './namAmpFolders';
import { CAB_PLACEHOLDER_ARTWORK, GTX_CAB_FILES, builtinCabPath, cabArtwork, cabFileArtworkId, cabSelectionDisplayName } from './gtxCabModels';

export function AmpStackLibraryArtwork({ item, graphicOnly = false }: { item: AmpStackLibraryItem; graphicOnly?: boolean }) {
  const name = item.kind === 'head' ? getGTXAmpModel(item.modelId)?.name : item.kind === 'nam' ? item.folder?.name ?? item.file.name : item.collection?.name ?? item.file.name;
  if (item.kind !== 'head' && item.file.tone3000) return <span className="relative block h-full w-full">
    <ToneBlock origin={item.file.tone3000} kind={item.kind} />
  </span>;
  const src = item.kind === 'head' ? getGTXAmpArtwork(item.modelId)?.thumbnailUrl
    : item.kind === 'ir' ? cabArtwork(item.collection?.artworkId ?? cabFileArtworkId(item.file)) : undefined;
  const graphic = item.kind === 'nam' ? <div data-amp-library-graphic="nam" className="h-full min-h-0 w-full flex-1">
    <NamAmpPreview name={name ?? 'NAM'} artworkId={item.folder?.artworkId} />
  </div> : src ? <ImageWithFallback data-amp-library-graphic={item.kind} src={src}
    fallbackSrc={item.kind === 'ir' ? CAB_PLACEHOLDER_ARTWORK : undefined}
    alt={name} draggable={false} loading={graphicOnly ? 'eager' : 'lazy'} decoding="async"
    className={graphicOnly ? 'block h-full w-full select-none object-contain' : 'min-h-0 w-full flex-1 select-none object-contain'} /> : null;
  if (graphicOnly) return graphic;
  return <div data-amp-library-artwork={item.kind} className="flex h-full min-h-0 flex-col items-center justify-center gap-1 overflow-hidden pb-1">
    {graphic}
    <span data-amp-library-title className="shrink-0 text-center text-sm font-semibold decoration-orange-400 decoration-2 underline-offset-8 group-aria-pressed:text-orange-300 group-aria-pressed:underline group-focus-visible:underline group-data-[footswitch-selected=true]:underline">{name}</span>
  </div>;
}

export function AmpStackDrawer({ stage, namSlot = 'fileA', config, namFiles, irFiles, busy, pendingKey, notice, loading,
  runtimeEnabled, onPlace, onEdit, onRename, onPointerDown, dragHandleProps, onSelectStage, onBrowseTones,
  search = '', onClearSearch, onCountChange,
}: {
  search?: string; onClearSearch?: () => void; onCountChange?: (counts: { modelled: number; imported: number }) => void;
  stage: AmpStageId; namSlot?: 'fileA' | 'fileB'; config: AmpStageConfig;
  namFiles: AmpAssetFile[]; irFiles: AmpAssetFile[]; busy: boolean; pendingKey?: string; notice?: string; loading: boolean;
  runtimeEnabled: boolean; onPlace: (item: AmpStackLibraryItem) => void;
  onBrowseTones?: () => void;
  onSelectStage?: (stage: 'head' | 'nam') => void;
  onEdit: () => void; onRename: (kind: 'nam' | 'ir', file: AmpAssetFile, name: string) => Promise<boolean>;
  onPointerDown: (item: AmpStackLibraryItem, event: PointerEvent<HTMLButtonElement>) => void;
  dragHandleProps: { onPointerMove: (event: PointerEvent<HTMLElement>) => void; onPointerUp: (event: PointerEvent<HTMLElement>) => void;
    onPointerCancel: (event: PointerEvent<HTMLElement>) => void; onLostPointerCapture: (event: PointerEvent<HTMLElement>) => void };
}) {
  const [cabSection, setCabSection] = useState<'cabs' | 'imported'>('cabs');
  const [renameTarget, setRenameTarget] = useState<AmpAssetFile | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [renaming, setRenaming] = useState(false);
  const files = (stage === 'nam' ? namFiles : irFiles).filter(file => file.path.trim());
  const cabLibrary = stage === 'ir';
  const collections = useMemo(() => cabLibrary ? cabCollections(irFiles) : [], [cabLibrary, irFiles]);
  const folders = useMemo(() => cabLibrary ? [] : namAmpFolders(namFiles), [cabLibrary, namFiles]);
  const query = search.trim().toLowerCase();
  const allCategories = Boolean(query && (stage === 'ir' || onSelectStage));
  const matches = (value?: string) => value?.toLowerCase().includes(query);
  function matchingVariant(name: string, variants: AmpAssetFile[], current?: string) {
    const candidates = matches(name) ? variants : variants.filter(file =>
      matches(file.name) || matches(file.relativePath) || matches(file.tone3000?.title) || matches(file.tone3000?.creator));
    return candidates.find(file => file.path === current && file.loadable !== false)
      ?? candidates.find(file => file.loadable !== false) ?? candidates[0];
  }
  const modelled: AmpStackLibraryItem[] = [];
  const imported: AmpStackLibraryItem[] = [];
  if (stage === 'ir') {
    for (const file of GTX_CAB_FILES) if (matches(file.name)) modelled.push({ kind: 'ir', file });
    for (const collection of collections) {
      const file = matchingVariant(collection.name, collection.files, config.ir.cabFile);
      if (file) imported.push({ kind: 'ir', collection, file });
    }
  } else {
    for (const model of GTX_AMP_MODELS) if (matches(model.name)) modelled.push({ kind: 'head', modelId: model.id });
    for (const folder of folders) {
      const file = matchingVariant(folder.name, folder.files, config.nam[namSlot]);
      if (file) imported.push({ kind: 'nam', folder, file, namSlot });
    }
  }
  const modelledSelected = stage === 'ir' ? cabSection === 'cabs' : stage === 'head';
  const items = allCategories ? [...modelled, ...imported] : modelledSelected ? modelled : imported;
  const modelledCount = modelled.length;
  const importedCount = imported.length;
  useLayoutEffect(() => {
    onCountChange?.({ modelled: modelledCount, imported: importedCount });
  }, [onCountChange, modelledCount, importedCount]);

  const chooseCabSection = (section: typeof cabSection) => { onClearSearch?.(); setCabSection(section); };
  const categories = stage === 'ir' ? [
    { id: 'cab-source-cabs', label: 'Modelled', select: () => chooseCabSection('cabs') },
    { id: 'cab-source-imported', label: 'IR', select: () => chooseCabSection('imported') },
  ] : onSelectStage ? [
    { id: 'amp-category-head', label: 'Modelled', select: () => onSelectStage('head') },
    { id: 'amp-category-nam', label: 'NAM', select: () => onSelectStage('nam') },
  ] : [];
  const title = stage === 'head' ? 'Amp Library' : stage === 'nam' ? 'NAM Library' : 'Cab Library';
  const selectedCabPath = config.ir.modelId ? builtinCabPath(config.ir.modelId) : config.ir.cabFile;
  const selectedPath = stage === 'head' ? config.head.modelId : stage === 'nam' ? config.nam[namSlot] : selectedCabPath;
  const summary = stage === 'head' ? getGTXAmpModel(selectedPath)?.name : files.find(file => file.path === selectedPath)?.name || (stage === 'ir' ? cabSelectionDisplayName(config.ir) : selectedPath?.split('/').pop());
  const fullCategoryRow = Boolean(onBrowseTones && categories.length);
  const nav = useFootswitchNavigation({ active: runtimeEnabled && !renameTarget,
    selectionScope: `amp-drawer-${stage}-${cabSection}-models`,
    initialSelectedId: items.length ? `amp-card-${ampLibraryItemKey(items[0])}` : undefined,
    items: [
      ...(virtualAmpStagePresent(stage, config) ? [{ id: 'amp-edit', row: fullCategoryRow ? 2 : 1, col: 0, label: 'Edit Controls', onSelect: onEdit, selectEntersFineMode: false, disabled: busy }] : []),
      ...categories.map((category, index) => ({ id: category.id, row: 1, col: 1 + index,
        label: category.label, onSelect: category.select, selectEntersFineMode: false })),
      ...(onBrowseTones ? [{ id: 'tone3000-browse', row: 1, col: 3, label: 'Browse TONE3000',
        onSelect: onBrowseTones, selectEntersFineMode: false, disabled: busy }] : []),
      ...items.map((item, col) => ({ id: `amp-card-${ampLibraryItemKey(item)}`, row: 2, col: col + 1,
        label: item.kind === 'head' ? getGTXAmpModel(item.modelId)?.name ?? '' : item.kind === 'nam' ? item.folder?.name ?? item.file.name : item.collection?.name ?? item.file.name,
        disabled: busy || (item.kind !== 'head' && item.file.loadable === false),
        onSelect: () => onPlace(item), selectEntersFineMode: false })),
    ],
  });
  function categoryButton(category: (typeof categories)[number], selected: boolean) {
    return <LibraryCategoryButton {...nav.selectableProps(category.id)} onClick={category.select}
      aria-pressed={!allCategories && selected}>{category.label}</LibraryCategoryButton>;
  }
  const selection = (summary || notice || busy || loading || virtualAmpStagePresent(stage, config)) && <div className={fullCategoryRow
    ? 'flex w-52 shrink-0 flex-col justify-center gap-2 border-r border-white/10 px-4'
    : 'flex h-full min-w-0 max-w-[40%] items-center gap-3 border-l border-white/10 px-4'}>
      <div className="min-w-0">
        <span className="block text-xs uppercase text-white/50">Current selection{stage === 'nam' ? ` · NAM ${namSlot === 'fileB' ? 'B' : 'A'}` : ''}</span>
        <p className="truncate">{notice || (loading ? 'Loading amp assets…' : busy ? 'Applying selection…' : summary || `No ${stage === 'head' ? 'Amp' : stage.toUpperCase()} selected`)}</p>
        {notice ? <span role="alert" className="sr-only">{notice}</span> : null}
        {loading ? <span role="status" className="sr-only">Loading amp assets…</span> : null}
        {busy ? <span role="status" className="sr-only">Applying selection…</span> : null}
      </div>
      {virtualAmpStagePresent(stage, config) ? <button type="button" disabled={busy} {...nav.selectableProps('amp-edit')}
        onClick={onEdit} className="min-h-12 shrink-0 rounded-xl border border-white/25 px-4">Edit Controls</button> : null}
    </div>;
  return <div data-amp-stack-drawer={stage} className="flex h-full min-h-0 flex-col overflow-hidden text-white">
    <div data-virtual-loop-category-selector className={`${fullCategoryRow ? 'amp-library-category-row h-21' : 'flex h-14'} shrink-0 items-center overflow-x-auto border-b border-white/10 bg-[var(--app-surface)]`}>
      <h2 className={categories.length ? 'sr-only' : 'shrink-0 px-5 text-lg font-bold'}>{title}</h2>
      {categories[0] && categoryButton(categories[0], modelledSelected)}
      {categories[1] && categoryButton(categories[1], !modelledSelected)}
      {onBrowseTones && <button type="button" aria-label="Browse TONE3000" title="Browse TONE3000"
        {...nav.selectableProps('tone3000-browse')} disabled={busy} onClick={onBrowseTones}
        className="flex h-full w-[11.25rem] shrink-0 items-center justify-center disabled:opacity-40">
        <img alt="" className="w-30" src={tone3000Wordmark} />
      </button>}
      {!fullCategoryRow && selection}
    </div>
    <div className="flex min-h-0 flex-1">
      {fullCategoryRow && selection}
      <SwipeScrollViewport key={`${stage}-${cabSection}-models`}
        direction="horizontal" nativeTouchScroll={false} className="flex min-h-0 flex-1 gap-4 p-2">
        {items.map(item => {
          const key = ampLibraryItemKey(item);
          const unavailable = item.kind !== 'head' && item.file.loadable === false;
          const canDragToDelete = item.kind !== 'head' && item.file.relativePath && item.file.source !== 'guitarix';
          const isAmp = item.kind !== 'ir';
          return <div key={key} className={`flex h-full shrink-0 flex-col overflow-hidden ${isAmp ? 'w-80 max-w-full' : 'w-56'}`}>
            <button type="button" aria-label={`Choose ${item.kind === 'head' ? getGTXAmpModel(item.modelId)?.name : item.kind === 'nam' ? item.folder?.name ?? item.file.name : item.collection?.name ?? item.file.name}`}
              aria-pressed={item.kind === 'head' ? key === config.head.modelId : item.kind === 'nam' ? key === config.nam[namSlot] : key === selectedCabPath} aria-busy={pendingKey === key || undefined}
              disabled={busy || (unavailable && !canDragToDelete)}
              {...nav.selectableProps(`amp-card-${key}`)} {...dragHandleProps}
              onPointerDown={event => onPointerDown(item, event)} onClick={() => { if (!unavailable) onPlace(item); }}
              className="group min-h-0 min-w-0 flex-1 touch-none border-0 bg-transparent p-0 focus-visible:outline focus-visible:-outline-offset-2 disabled:opacity-40">
              <AmpStackLibraryArtwork item={item} />
              {unavailable && <span>{canDragToDelete ? 'Unavailable · Drag to Delete' : 'Unavailable'}</span>}
            </button>
            {item.kind === 'ir' && item.file.source !== 'guitarix' ? <button type="button" disabled={busy}
              aria-label={`Rename ${item.file.name}`} className="min-h-9" onClick={() => { setRenameTarget(item.file); setRenameValue(item.file.name); }}>Rename</button> : null}
          </div>;
        })}
        {!loading && !items.length && <p className="m-auto text-xl font-semibold text-white/80">{query
          ? stage === 'ir' ? 'No Matching Cabs' : 'No Matching Amps' : 'No files available'}</p>}
      </SwipeScrollViewport>
    </div>
    {renameTarget ? <form role="dialog" aria-label="Rename Amp Asset" className="absolute inset-0 z-50 flex items-center justify-center gap-3 bg-black/95 p-6"
      onSubmit={event => { event.preventDefault(); setRenaming(true); void onRename(stage as 'nam' | 'ir', renameTarget, renameValue.trim()).then(ok => { if (ok) setRenameTarget(null); }).finally(() => setRenaming(false)); }}>
      <input autoFocus aria-label="Asset name" value={renameValue} disabled={renaming} onChange={event => setRenameValue(event.target.value)} className="h-12 bg-zinc-800 p-3" />
      <button type="submit" disabled={renaming || !renameValue.trim()}>Rename</button>
      <button type="button" disabled={renaming} onClick={() => setRenameTarget(null)}>Cancel</button>
    </form> : null}
    <FootswitchHintOverlay fineMode={nav.fineMode} expressionPedal={nav.expressionPedal} labels={nav.labels} visible={nav.labelsVisible} />
  </div>;
}
