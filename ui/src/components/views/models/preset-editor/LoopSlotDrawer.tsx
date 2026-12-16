import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpDown,
  AudioLines,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Folder,
  Library,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import { motion, type PanInfo, useDragControls } from 'motion/react';
import {
  FootswitchSelectionOverlay,
  type ExpressionPedalId,
} from '../../../../lib/footswitchNavigation';
import type { LoopDrawerItem } from '../../../../lib/presetEditorState';
import { isVirtualPedalDrawerVisible, virtualPedalCategoryLabel } from '../../../../lib/virtualPedalCategories';
import { HardwarePedalTile } from '../pedals/HardwarePedalTile';
import { WindowedPedalLibrary } from '../pedals/WindowedPedalLibrary';
import { VirtualPedalArtwork } from '../pedals/VirtualPedalArtwork';
import type {
  ActivePresetPointerDrag,
  BeginPresetPointerDrag,
} from './usePresetPointerDrag';
import type { Pedal } from '../virtual-stack/types';
import type { AmpAssetFile } from '../virtual-stack/types';
import { FLAME_THEME_COLOR, VIRTUAL_LOOP_COLORS } from '../../../../lib/themeColorChoices';
import { SwipeScrollViewport } from '../manager/managerBrowser';
import { HOME_CAROUSEL_SLIDE_STYLE } from '../manager/homeCarouselTheme';
import {
  PHYSICAL_LOOP_CAPABILITY_PRESENTATION,
  physicalLoopCapabilities,
} from '../../../../lib/physicalLoopCapabilities';
import { connectHoustonApi } from '../../../../lib/houstonApi';
import { assetCollections } from '../../../../lib/assetCollections';
import { withStandaloneNamFileArtwork } from '../../../../lib/standaloneNamPedal';
import { organiseVirtualPedalLibrary } from '../../../../lib/presetPedalCatalog';

export type PedalDrawerTab = 'physical' | 'virtual';
export type PedalDrawerSortDirection = 'asc' | 'desc';

const EMPTY_LOCATIONS: string[] = [];
const PRESET_PEDAL_LIBRARY_DRAWER_HEIGHT_VH = 56;
const PRESET_PEDAL_LIBRARY_DRAWER_HANDLE_HEIGHT_PX = 52;
const DRAWER_HEIGHT = `var(--preset-pedal-drawer-height, ${PRESET_PEDAL_LIBRARY_DRAWER_HEIGHT_VH}vh)`;

function isStandaloneNamTemplate(pedal: Pedal): boolean {
  return (pedal.parameterDefs ?? []).some((definition) => (
    String(definition.gtx_name || '').split('.', 1)[0].trim().toLowerCase() === 'nam'
  )) || pedal.name.trim().toLowerCase() === 'nam';
}

function namCollectionIdForPedal(pedal: Pedal): string | null {
  const value = pedal.metadata?.nam_collection_id;
  return typeof value === 'string' && value.trim() ? value : null;
}

function buildPresetNamEntries(template: Pedal, files: AmpAssetFile[], collectionId: string | null): Pedal[] {
  const sourceId = typeof template.metadata?.source_id === 'string' && template.metadata.source_id.trim()
    ? template.metadata.source_id.trim()
    : template.id;
  if (collectionId) {
    return files.filter((file) => file.collectionId === collectionId).map((file, index) => withStandaloneNamFileArtwork({
      ...template,
      id: `${sourceId}::${file.id || 'model'}::${index}`,
      name: file.name,
      metadata: { ...(template.metadata ?? {}), source_id: sourceId, nam_path: file.path },
    }, file));
  }
  return assetCollections(files).map((collection) => ({
    ...template,
    id: `${sourceId}::collection::${collection.id}`,
    name: collection.name,
    metadata: {
      ...(template.metadata ?? {}),
      source_id: sourceId,
      nam_collection_id: collection.id,
      nam_collection_count: collection.files.length,
    },
  }));
}

function PhysicalLoopCapabilityDots({ loopId }: { loopId: string }) {
  const capabilities = physicalLoopCapabilities(loopId);
  if (capabilities.length === 0) {
    return <div className="h-4" aria-hidden="true" />;
  }

  return (
    <div
      data-preset-physical-loop-capabilities={loopId}
      className="flex h-4 -translate-y-1 items-center justify-center gap-1.5"
    >
      {capabilities.map((capability) => {
        const presentation = PHYSICAL_LOOP_CAPABILITY_PRESENTATION[capability];
        return (
          <span
            key={capability}
            data-preset-loop-capability={capability}
            className="h-4 w-4 rounded-full border border-white/20 shadow-sm"
            style={{ backgroundColor: presentation.color }}
            aria-label={`${loopId}: ${presentation.label}`}
            title={`${loopId}: ${presentation.label}`}
          />
        );
      })}
    </div>
  );
}

function PhysicalLoopCapabilityLegend() {
  return (
    <div
      aria-label="Physical pedal capability legend"
      className="grid shrink-0 content-center gap-2 border-l border-white/10 pl-4 pr-2 text-[0.9rem] font-semibold leading-none text-white/65"
    >
      {Object.entries(PHYSICAL_LOOP_CAPABILITY_PRESENTATION).map(([capability, presentation]) => (
        <div key={capability} className="flex items-center gap-2 whitespace-nowrap">
          <span
            className="h-4 w-4 shrink-0 rounded-full border border-white/20 shadow-sm"
            style={{ backgroundColor: presentation.color }}
            aria-hidden="true"
          />
          <span>{presentation.label}</span>
        </div>
      ))}
    </div>
  );
}

function drawerCategory(value: string | undefined): string {
  return String(value || 'other').trim().toLowerCase() || 'other';
}

function sortByName<T>(
  entries: T[],
  nameForEntry: (entry: T) => string,
  sorted: boolean,
  direction: PedalDrawerSortDirection,
): T[] {
  if (!sorted) {
    return entries;
  }
  return [...entries].sort((left, right) => (
    direction === 'asc'
      ? nameForEntry(left).localeCompare(nameForEntry(right))
      : nameForEntry(right).localeCompare(nameForEntry(left))
  ));
}

export function presetPedalDrawerCategories(
  tab: PedalDrawerTab,
  loopDrawerItems: LoopDrawerItem[],
  virtualLibrary: Pedal[],
): string[] {
  const categories = tab === 'physical'
    ? loopDrawerItems.flatMap((item) => item.pedal ? [drawerCategory(item.pedal.type)] : [])
    : virtualLibrary.map((pedal) => drawerCategory(pedal.type));
  return ['all', ...Array.from(new Set(categories))];
}

export function displayedPhysicalDrawerItems(
  items: LoopDrawerItem[],
  category: string,
  sorted: boolean,
  direction: PedalDrawerSortDirection,
): LoopDrawerItem[] {
  const filtered = category === 'all'
    ? items
    : items.filter((item) => item.pedal && drawerCategory(item.pedal.type) === category);
  return sortByName(
    filtered,
    (item) => item.pedal?.name ?? item.loopId,
    sorted,
    direction,
  );
}

export function displayedVirtualDrawerPedals(
  pedals: Pedal[],
  category: string,
  sorted: boolean,
  direction: PedalDrawerSortDirection,
): Pedal[] {
  const filtered = organiseVirtualPedalLibrary(pedals).filter((pedal) => (
    isVirtualPedalDrawerVisible(pedal)
    && (category === 'all' || drawerCategory(pedal.type) === category)
  ));
  return sortByName(filtered, (pedal) => pedal.name, sorted, direction);
}

function DraggableLoopSlot({
  item,
  currentLocation,
  selected = false,
  disabled = false,
  onSelect,
  activePointerDrag,
  onPointerDragStart,
  footswitchId,
  footswitchSelected = false,
  footswitchFineMode = false,
  footswitchExpressionPedal = null,
}: {
  item: LoopDrawerItem;
  currentLocation?: string;
  selected?: boolean;
  disabled?: boolean;
  onSelect?: () => void;
  activePointerDrag: ActivePresetPointerDrag | null;
  onPointerDragStart: BeginPresetPointerDrag;
  footswitchId?: string;
  footswitchSelected?: boolean;
  footswitchFineMode?: boolean;
  footswitchExpressionPedal?: ExpressionPedalId | null;
}) {
  const isDragging = activePointerDrag?.sourceKey === `drawer:${item.loopId}`;
  return (
    <div
      data-footswitch-nav-id={footswitchId}
      data-footswitch-selected={footswitchSelected || undefined}
      data-footswitch-fine={footswitchSelected && footswitchFineMode ? true : undefined}
      className={`relative h-[168px] w-[168px] shrink-0 select-none transition-all ${disabled ? 'cursor-not-allowed' : 'cursor-move hover:scale-[1.02]'}`}
      style={{
        opacity: disabled || isDragging ? 0.3 : undefined,
        transform: isDragging ? 'scale(0.95)' : undefined,
        filter: disabled ? 'grayscale(1)' : selected ? 'drop-shadow(0 0 18px rgba(var(--app-highlight-rgb), 0.35))' : undefined,
      }}
      onClick={(event) => {
        event.stopPropagation();
        if (!disabled && !isDragging) {
          onSelect?.();
        }
      }}
    >
      {item.pedal ? (
        <>
          <div
            data-preset-drag-preview="true"
            className={selected ? 'rounded-xl ring-2 ring-offset-2 ring-offset-transparent' : ''}
            style={selected ? { ['--tw-ring-color' as const]: 'rgba(var(--app-highlight-rgb), 0.9)' } : undefined}
          >
            <HardwarePedalTile
              name={item.pedal.name}
              category={item.pedal.type} colorClass={item.pedal.color}
              ledOn={item.pedal.active !== false}
            />
          </div>
          <div className="pointer-events-none absolute left-4 top-4 rounded-full px-2.5 py-1 text-[11px] font-semibold uppercase tracking-[0.2em]" style={{ backgroundColor: 'rgba(0, 0, 0, 0.28)', color: 'rgba(255,255,255,0.72)' }}>
            {item.loopId}
          </div>
          {currentLocation ? (
            <div className="pointer-events-none absolute right-4 top-4 rounded-full px-2 py-1 text-[9px] font-semibold uppercase tracking-[0.16em]" style={{ backgroundColor: 'rgba(0, 0, 0, 0.24)', color: 'var(--app-highlight)' }}>
              {currentLocation}
            </div>
          ) : null}
        </>
      ) : (
        <div
          data-preset-drag-preview="true"
          className={`relative flex h-full w-full flex-col items-center justify-center rounded-xl border-2 border-dashed px-4 text-center transition-colors ${
            selected ? 'ring-2 ring-offset-2 ring-offset-transparent' : ''
          }`}
          style={{
            borderColor: selected ? 'rgba(var(--app-highlight-rgb), 0.9)' : 'rgba(255, 255, 255, 0.15)',
            backgroundColor: selected ? 'var(--app-highlight-soft)' : 'rgba(0, 0, 0, 0.12)',
            ...(selected ? { ['--tw-ring-color' as const]: 'rgba(var(--app-highlight-rgb), 0.9)' } : {}),
          }}
        >
          <div className="absolute left-4 top-4 rounded-full px-2.5 py-1 text-[11px] font-semibold uppercase tracking-[0.2em]" style={{ backgroundColor: 'rgba(0, 0, 0, 0.22)', color: 'rgba(255,255,255,0.72)' }}>
            {item.loopId}
          </div>
          <div className="text-[1rem] font-semibold text-white/65">Empty</div>
          <div className="mt-1 text-[11px] uppercase tracking-[0.18em] text-white/35">Loop Slot</div>
        </div>
      )}
      <button
        type="button"
        className="touch-none absolute inset-0 z-30 cursor-grab rounded-xl active:cursor-grabbing"
        aria-label={`Move ${item.loopId}${item.pedal ? ` ${item.pedal.name}` : ''}. Press Enter to select it for placement.`}
        disabled={disabled}
        title={`Drag ${item.loopId}, or select it and then select a target slot`}
        onClick={(event) => {
          event.stopPropagation();
          if (!disabled && event.detail === 0) {
            onSelect?.();
          }
        }}
        onPointerDown={disabled ? undefined : (event) => onPointerDragStart(
          event,
          {
            kind: 'drawer',
            sourceKey: `drawer:${item.loopId}`,
            label: `${item.loopId} · ${item.pedal?.name ?? 'Empty'}`,
            item: {
              loopId: item.loopId,
              pedal: item.pedal ? { ...item.pedal, loopId: item.loopId } : null,
            },
          },
          onSelect,
          'drawer-card',
        )}
      />
      <FootswitchSelectionOverlay
        selected={footswitchSelected}
        fineMode={footswitchFineMode}
        expressionPedal={footswitchExpressionPedal}
      />
    </div>
  );
}

const DraggableVirtualPedal = memo(function DraggableVirtualPedal({
  pedal,
  onSelect,
  locations,
  isDragging,
  onPointerDragStart,
  footswitchId,
  footswitchSelected = false,
  footswitchFineMode = false,
  footswitchExpressionPedal = null,
}: {
  pedal: Pedal;
  onSelect?: () => void;
  locations: string[];
  isDragging: boolean;
  onPointerDragStart: BeginPresetPointerDrag;
  footswitchId?: string;
  footswitchSelected?: boolean;
  footswitchFineMode?: boolean;
  footswitchExpressionPedal?: ExpressionPedalId | null;
}) {
  const sourceKey = `virtual-library:${pedal.id}`;

  return (
    <div
      data-footswitch-nav-id={footswitchId}
      data-footswitch-selected={footswitchSelected || undefined}
      data-footswitch-fine={footswitchSelected && footswitchFineMode ? true : undefined}
      className="relative h-[220px] w-[168px] shrink-0 select-none transition-all hover:scale-[1.02]"
      style={{ opacity: isDragging ? 0.3 : undefined, transform: isDragging ? 'scale(0.95)' : undefined }}
    >
      <div data-preset-drag-preview="true" className="absolute inset-0">
        <VirtualPedalArtwork
          pedal={pedal}
          bypassed={pedal.enabled === false}
          showName
          className="h-full w-full rounded-xl"
        />
      </div>
      <div className="pointer-events-none absolute left-4 top-4 rounded-full bg-black/30 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-white/76">
        {virtualPedalCategoryLabel(pedal.type)}
      </div>
      {locations.length > 0 ? (
        <div className="pointer-events-none absolute inset-x-3 bottom-3 flex justify-center gap-1">
          {locations.map((location) => (
            <span
              key={location}
              className="rounded-full border px-2 py-1 text-[9px] font-black uppercase tracking-[0.12em]"
              style={{
                borderColor: 'rgba(var(--app-highlight-rgb), 0.42)',
                backgroundColor: 'rgba(0, 0, 0, 0.45)',
                color: 'var(--app-highlight)',
              }}
            >
              {location}
            </span>
          ))}
        </div>
      ) : null}
      <button
        type="button"
        className="touch-none absolute inset-0 z-30 cursor-grab rounded-xl active:cursor-grabbing"
        aria-label={`Drag ${pedal.name} into a virtual loop folder or slot`}
        title={`Drag ${pedal.name} into VL-1, VL-2, or an Exposed Virtual Slot`}
        onClick={(event) => { if (event.detail === 0) onSelect?.(); }}
        onPointerDown={(event) => onPointerDragStart(event, {
          kind: 'virtual-library',
          sourceKey,
          label: `Virtual · ${pedal.name}`,
          pedal,
        }, onSelect, 'drawer-card')}
      />
      <FootswitchSelectionOverlay
        selected={footswitchSelected}
        fineMode={footswitchFineMode}
        expressionPedal={footswitchExpressionPedal}
        radius="0.95rem"
      />
    </div>
  );
});

const PresetNamCollectionFolder = memo(function PresetNamCollectionFolder({
  pedal,
  onOpen,
}: {
  pedal: Pedal;
  onOpen: (collectionId: string) => void;
}) {
  const collectionId = namCollectionIdForPedal(pedal) ?? '';
  const count = Number(pedal.metadata?.nam_collection_count ?? 0);
  return (
    <button
      type="button"
      onClick={() => onOpen(collectionId)}
      aria-label={`Open ${pedal.name} folder`}
      className="flex h-[220px] w-[168px] shrink-0 flex-col items-center justify-center rounded-xl border border-orange-200/28 bg-orange-300/10 px-5 text-center text-orange-50 transition-transform hover:scale-[1.02]"
    >
      <Folder className="h-16 w-16" strokeWidth={1.5} />
      <span className="mt-4 line-clamp-3 text-[1rem] font-black tracking-[0.08em]">{pedal.name}</span>
      <span className="mt-2 text-[0.68rem] font-bold uppercase tracking-[0.16em] text-orange-100/54">{count} {count === 1 ? 'Capture' : 'Captures'}</span>
    </button>
  );
});

function DrawerAddButton({ label, text, onClick }: { label: string; text: string; onClick: () => void }) {
  return <button type="button" aria-label={label} onClick={onClick}
    onPointerDown={(event) => event.stopPropagation()}
    className="h-[44px] shrink-0 touch-manipulation rounded-full px-4 text-base font-semibold text-white"
    style={{ backgroundColor: FLAME_THEME_COLOR }}>{text}</button>;
}

interface LoopSlotDrawerProps {
  drawerHeight: number;
  isDndActive: boolean;
  onDragEnd: (event: MouseEvent | TouchEvent | PointerEvent, info: PanInfo) => void;
  onRequestOpen: () => void;
  onRequestClose: () => void;
  loopDrawerItems: LoopDrawerItem[];
  loopLocations: Map<string, string>;
  selectedLoopId: string | null;
  onLoopSelect: (loopId: string) => void;
  onOpenPedalboard?: () => void;
  floatingHandle?: boolean;
  compactHeader?: boolean;
  runtimeAssetsEnabled?: boolean;
  showPhysicalCapabilities?: boolean;
  showVirtualEffects?: boolean;
  virtualLoopLayout?: 'stacked' | 'tiles';
  showFiltersAndSort?: boolean;
  placementKind?: 'physical' | 'virtual';
  virtualLoopLocations?: Map<1 | 2, string>;
  virtualLoopIcon?: LucideIcon;
  onVirtualLoopSelect?: (loop: 1 | 2) => void;
  onVirtualPedalSelect?: (pedal: Pedal) => void;
  virtualLibrary: Pedal[];
  virtualLoop1Stack: Pedal[];
  virtualLoop2Stack: Pedal[];
  activePointerDrag: ActivePresetPointerDrag | null;
  onPointerDragStart: BeginPresetPointerDrag;
  activeTab: PedalDrawerTab;
  onActiveTabChange: (tab: PedalDrawerTab) => void;
  categoryFilter?: string;
  onCategoryFilterChange?: (category: string) => void;
  isSortedAlphabetically?: boolean;
  onSortedAlphabeticallyChange?: (sorted: boolean) => void;
  sortDirection?: PedalDrawerSortDirection;
  onSortDirectionChange?: (direction: PedalDrawerSortDirection) => void;
  footswitchSelectedId?: string | null;
  footswitchFineMode?: boolean;
  footswitchExpressionPedal?: ExpressionPedalId | null;
}

export function LoopSlotDrawer({
  drawerHeight,
  isDndActive,
  onDragEnd,
  onRequestOpen,
  onRequestClose,
  loopDrawerItems,
  loopLocations,
  selectedLoopId,
  onLoopSelect,
  onOpenPedalboard,
  floatingHandle = false,
  compactHeader = false,
  runtimeAssetsEnabled = true,
  showPhysicalCapabilities = true,
  showVirtualEffects = true,
  virtualLoopLayout = 'stacked',
  showFiltersAndSort: requestedFiltersAndSort = true,
  placementKind,
  virtualLoopLocations,
  virtualLoopIcon: VirtualLoopIcon = AudioLines,
  onVirtualLoopSelect,
  onVirtualPedalSelect,
  virtualLibrary,
  virtualLoop1Stack,
  virtualLoop2Stack,
  activePointerDrag,
  onPointerDragStart,
  activeTab: requestedActiveTab,
  onActiveTabChange,
  categoryFilter: requestedCategoryFilter = 'all',
  onCategoryFilterChange,
  isSortedAlphabetically = false,
  onSortedAlphabeticallyChange,
  sortDirection = 'asc',
  onSortDirectionChange,
  footswitchSelectedId = null,
  footswitchFineMode = false,
  footswitchExpressionPedal = null,
}: LoopSlotDrawerProps) {
  // An insertion target always offers virtual folders, independent of the
  // library tab or category that was selected before opening the drawer.
  const activeTab = placementKind || !showVirtualEffects ? 'physical' : requestedActiveTab;
  const categoryFilter = placementKind || compactHeader ? 'all' : requestedCategoryFilter;
  const showFiltersAndSort = !placementKind && requestedFiltersAndSort;
  const drawerDragControls = useDragControls();
  const handleWasDragged = useRef(false);
  const drawerCssHeight = compactHeader ? `min(calc(100dvh - 64px), ${placementKind ? 292 : 264}px)` : floatingHandle ? DRAWER_HEIGHT : `${PRESET_PEDAL_LIBRARY_DRAWER_HEIGHT_VH}vh`;
  const [namFiles, setNamFiles] = useState<AmpAssetFile[]>([]);
  const [namCollectionId, setNamCollectionId] = useState<string | null>(null);

  useEffect(() => {
    if (drawerHeight <= 0 || !runtimeAssetsEnabled) return;
    let cancelled = false;
    const refresh = () => {
      void connectHoustonApi()
        .then((api) => api?.getAmpAssetCatalog())
        .then((response) => {
          if (!cancelled && response?.ok) {
            setNamFiles((response.pedalNamFiles ?? response.namFiles ?? []).filter((file) => (
              file.loadable !== false && typeof file.path === 'string' && Boolean(file.path.trim())
            )));
          }
        })
        .catch(() => undefined);
    };
    refresh();
    window.addEventListener('houston:amp-assets-changed', refresh);
    return () => {
      cancelled = true;
      window.removeEventListener('houston:amp-assets-changed', refresh);
    };
  }, [drawerHeight, runtimeAssetsEnabled]);

  useEffect(() => {
    if (drawerHeight <= 0 || activeTab !== 'virtual' || !['all', 'neural'].includes(categoryFilter)) {
      setNamCollectionId(null);
    }
  }, [activeTab, categoryFilter, drawerHeight]);

  useEffect(() => {
    if (namCollectionId && !namFiles.some((file) => file.collectionId === namCollectionId)) {
      setNamCollectionId(null);
    }
  }, [namCollectionId, namFiles]);

  const groupedVirtualLibrary = useMemo(() => {
    const folders: Pedal[] = [];
    const ordinary: Pedal[] = [];
    virtualLibrary.forEach((pedal) => {
      if (isStandaloneNamTemplate(pedal) && namFiles.length > 0) {
        folders.push(...buildPresetNamEntries(pedal, namFiles, namCollectionId));
      } else {
        ordinary.push(pedal);
      }
    });
    return namCollectionId ? folders : [...folders, ...ordinary];
  }, [namCollectionId, namFiles, virtualLibrary]);
  const categories = presetPedalDrawerCategories(activeTab, loopDrawerItems, groupedVirtualLibrary);
  const displayedPhysicalItems = displayedPhysicalDrawerItems(
    loopDrawerItems,
    categoryFilter,
    isSortedAlphabetically,
    sortDirection,
  );
  const displayedVirtualPedals = useMemo(() => {
    const displayed = displayedVirtualDrawerPedals(
      groupedVirtualLibrary,
      categoryFilter,
      isSortedAlphabetically,
      sortDirection,
    );
    if (namCollectionId) return displayed;
    return [...displayed].sort((left, right) => (
      Number(Boolean(namCollectionIdForPedal(right))) - Number(Boolean(namCollectionIdForPedal(left)))
    ));
  }, [groupedVirtualLibrary, categoryFilter, isSortedAlphabetically, namCollectionId, sortDirection]);
  const displayedCount = activeTab === 'physical'
    ? displayedPhysicalItems.length + (categoryFilter === 'all' ? 2 : 0)
    : displayedVirtualPedals.length;
  const virtualLocations = useMemo(() => {
    const virtualLocations = new Map<string, string[]>();
    virtualLoop1Stack.forEach((pedal) => {
      virtualLocations.set(pedal.id, [...(virtualLocations.get(pedal.id) ?? []), 'VL-1']);
    });
    virtualLoop2Stack.forEach((pedal) => {
      virtualLocations.set(pedal.id, [...(virtualLocations.get(pedal.id) ?? []), 'VL-2']);
    });
    return virtualLocations;
  }, [virtualLoop1Stack, virtualLoop2Stack]);
  const dragSourceKey = activePointerDrag?.sourceKey;
  const virtualLoopLocation = (loop: 1 | 2) => virtualLoopLocations
    ? virtualLoopLocations.get(loop) ?? 'Available'
    : `L${loop}${loopLocations.has(`L${loop}`) ? ` · ${loopLocations.get(`L${loop}`)}` : ''}`;
  const renderVirtualPedal = useCallback((pedal: Pedal) => {
    if (namCollectionIdForPedal(pedal)) {
      return <PresetNamCollectionFolder pedal={pedal} onOpen={setNamCollectionId} />;
    }
    return (
      <DraggableVirtualPedal
        pedal={pedal}
        onSelect={onVirtualPedalSelect ? () => onVirtualPedalSelect(pedal) : undefined}
        locations={virtualLocations.get(pedal.id) ?? EMPTY_LOCATIONS}
        isDragging={dragSourceKey === `virtual-library:${pedal.id}`}
        onPointerDragStart={onPointerDragStart}
        footswitchId={`preset-drawer-virtual-${pedal.id}`}
        footswitchSelected={footswitchSelectedId === `preset-drawer-virtual-${pedal.id}`}
        footswitchFineMode={footswitchFineMode}
        footswitchExpressionPedal={footswitchExpressionPedal}
      />
    );
  }, [virtualLocations, dragSourceKey, onPointerDragStart, onVirtualPedalSelect, footswitchSelectedId, footswitchFineMode, footswitchExpressionPedal]);
  const isDrawerOpen = drawerHeight > 0;
  const keepDrawerContentMounted = isDrawerOpen || Boolean(
    activePointerDrag?.kind === 'drawer' || activePointerDrag?.kind === 'virtual-library' || activePointerDrag?.kind === 'virtual-loop',
  );

  return (
    <>
      {isDrawerOpen ? (
        <button
          type="button"
          className="fixed left-0 right-0 top-0 z-40"
          style={{ bottom: drawerCssHeight }}
          onClick={onRequestClose}
          aria-label="Dismiss preset pedal library drawer"
        />
      ) : null}
      <motion.div
        drag={isDndActive ? false : 'y'}
        dragControls={drawerDragControls}
        dragConstraints={{ top: 0, bottom: 0 }}
        dragElastic={0.1}
        onDragStart={() => { handleWasDragged.current = true; }}
        onDragEnd={onDragEnd}
        dragListener={false}
        initial={false}
        animate={{
          y: drawerHeight === 0 || isDndActive
            ? `calc(100% - ${PRESET_PEDAL_LIBRARY_DRAWER_HANDLE_HEIGHT_PX}px)`
            : 0,
        }}
        transition={isDndActive ? { duration: 0 } : { type: 'spring', damping: 30, stiffness: 300 }}
        data-preset-pedal-library-drawer="true"
        data-floating-handle={floatingHandle || undefined}
        data-drawer-open={isDrawerOpen}
        className="fixed bottom-0 left-0 right-0 z-50 rounded-t-2xl border-t border-white/10"
        style={{
          ...HOME_CAROUSEL_SLIDE_STYLE,
          backgroundColor: floatingHandle && !isDrawerOpen ? 'transparent' : '#131313',
          borderColor: floatingHandle && !isDrawerOpen ? 'transparent' : undefined,
          pointerEvents: floatingHandle && !isDrawerOpen ? 'none' : undefined,
          height: drawerCssHeight,
        }}
      >
        <div
          className="relative flex h-[52px] cursor-grab items-center justify-center active:cursor-grabbing"
          onPointerDown={(event) => {
            if (!isDndActive) {
              drawerDragControls.start(event);
            }
          }}
        >
          {compactHeader && isDrawerOpen && <>
            <div className="absolute left-6 flex items-center gap-3">
              <Library className="h-6 w-6" style={{ color: FLAME_THEME_COLOR }} />
              <h2 className="text-xl font-semibold text-white">Library</h2>
            </div>
            {onOpenPedalboard && <button type="button" onPointerDown={(event) => event.stopPropagation()}
              onClick={onOpenPedalboard} className="absolute right-6 flex items-center gap-2 text-lg text-white">
              <Wrench className="h-6 w-6" /> My Pedalboard
            </button>}
          </>}
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              if (event.detail !== 0 && handleWasDragged.current) return;
              if (drawerHeight === 0) {
                onRequestOpen();
              } else {
                onRequestClose();
              }
            }}
            data-preset-drawer-handle
            onPointerDown={(event) => {
              event.stopPropagation();
              handleWasDragged.current = false;
              if (!isDndActive) drawerDragControls.start(event);
            }}
            className="pointer-events-auto mt-1 flex h-11 w-24 touch-none select-none items-center justify-center rounded-2xl border text-white shadow-lg transition-transform hover:scale-105 active:scale-95"
            style={{
              backgroundColor: FLAME_THEME_COLOR,
              borderColor: 'rgba(255, 255, 255, 0.22)',
              boxShadow: '0 5px 15px rgba(241, 80, 37, 0.28)',
              ...(floatingHandle ? { width: 116, height: 44, marginTop: 4, borderRadius: 14 } : {}),
            }}
            aria-label={isDrawerOpen ? 'Close preset pedal library drawer' : 'Open preset pedal library drawer'}
            aria-expanded={isDrawerOpen}
          >
            {isDrawerOpen ? (
              <ChevronDown className="h-7 w-7" strokeWidth={3} />
            ) : (
              <ChevronUp className="h-7 w-7" strokeWidth={3} />
            )}
          </button>
        </div>

        {keepDrawerContentMounted ? (
          <div
            className={`flex flex-col overflow-hidden px-5 ${compactHeader ? "" : "pb-3 pt-2"}`}
            style={{
              height: `calc(${drawerCssHeight} - ${PRESET_PEDAL_LIBRARY_DRAWER_HANDLE_HEIGHT_PX}px)`,
            }}
          >
            {!compactHeader && <div data-preset-library-toolbar className="flex h-[64px] shrink-0 items-center gap-3 border-b border-white/10 px-1">
              <div className="flex shrink-0 items-center gap-2.5">
                <Library className="h-5 w-5" style={{ color: FLAME_THEME_COLOR }} />
                <h2 className="text-[1rem] font-semibold text-white/90">{placementKind === 'virtual' ? 'Add Virtual Loop' : placementKind === 'physical' ? 'Add Pedal' : 'Library'}</h2>
                <div className="text-[0.9rem] text-white/45">{displayedCount}</div>
              </div>

              {!placementKind && <div className="flex shrink-0 items-center gap-2">
                {(['physical', ...(showVirtualEffects ? ['virtual'] : [])] as PedalDrawerTab[]).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => onActiveTabChange(tab)}
                    className="h-12 whitespace-nowrap rounded-xl border px-4 text-[0.92rem] font-semibold capitalize transition-all"
                    style={activeTab === tab
                      ? {
                          backgroundColor: FLAME_THEME_COLOR,
                          borderColor: FLAME_THEME_COLOR,
                          color: 'white',
                        }
                      : {
                          backgroundColor: 'rgba(255, 255, 255, 0.05)',
                          borderColor: 'rgba(255, 255, 255, 0.1)',
                          color: 'rgba(255, 255, 255, 0.7)',
                        }}
                    aria-pressed={activeTab === tab}
                  >
                    {tab}
                  </button>
                ))}
              </div>}

              {showFiltersAndSort && <div
                aria-label="Preset pedal library categories"
                className="grid min-w-0 flex-1 grid-cols-[1.5rem_minmax(0,1fr)_1.5rem] items-center gap-1"
              >
                <ChevronLeft
                  data-preset-library-category-chevron="left"
                  className="h-6 w-6 text-white/55"
                  strokeWidth={2.5}
                  aria-hidden="true"
                />
                <SwipeScrollViewport direction="horizontal" nativeTouchScroll className="h-12 min-w-0">
                  <div className="flex min-w-max items-center gap-2.5 pr-2">
                    {namCollectionId ? (
                      <button
                        type="button"
                        onClick={() => setNamCollectionId(null)}
                        aria-label="Back to NAM folders"
                        className="flex h-12 items-center gap-2 whitespace-nowrap rounded-xl border border-orange-200/24 bg-orange-300/10 px-5 text-[1rem] font-semibold text-orange-100"
                      >
                        <ChevronLeft className="h-5 w-5" /> NAM Folders
                      </button>
                    ) : null}
                    {categories.map((category) => (
                      <button
                        key={category}
                        type="button"
                        onClick={() => onCategoryFilterChange?.(category)}
                        className="h-12 whitespace-nowrap rounded-xl border px-5 text-[1rem] font-semibold transition-all"
                        style={categoryFilter === category
                          ? {
                              backgroundColor: FLAME_THEME_COLOR,
                              borderColor: FLAME_THEME_COLOR,
                              color: 'white',
                            }
                          : {
                              backgroundColor: 'rgba(255, 255, 255, 0.05)',
                              borderColor: 'rgba(255, 255, 255, 0.1)',
                              color: 'rgba(255, 255, 255, 0.7)',
                            }}
                      >
                        {virtualPedalCategoryLabel(category)}
                      </button>
                    ))}
                  </div>
                </SwipeScrollViewport>
                <ChevronRight
                  data-preset-library-category-chevron="right"
                  className="h-6 w-6 text-white/55"
                  strokeWidth={2.5}
                  aria-hidden="true"
                />
              </div>}

              {(showFiltersAndSort || onOpenPedalboard) && <div className="flex shrink-0 items-center gap-2.5">
                {onOpenPedalboard && <button
                  type="button"
                  onClick={onOpenPedalboard}
                  className="flex h-12 items-center rounded-xl border px-4 text-[0.95rem] font-semibold text-white shadow-lg transition-all hover:brightness-110"
                  style={{
                    backgroundColor: FLAME_THEME_COLOR,
                    borderColor: 'rgba(255, 255, 255, 0.22)',
                  }}
                >
                  <Wrench className="mr-1.5 h-5 w-5" />
                  My Pedalboard
                </button>}
                {showFiltersAndSort && <><button
                  type="button"
                  onClick={() => onSortedAlphabeticallyChange?.(!isSortedAlphabetically)}
                  className="flex h-12 items-center rounded-xl border px-4 text-[0.95rem] font-semibold shadow-lg transition-all"
                  style={isSortedAlphabetically
                    ? {
                        backgroundColor: FLAME_THEME_COLOR,
                        borderColor: FLAME_THEME_COLOR,
                        color: 'white',
                      }
                    : {
                        backgroundColor: 'rgba(255, 255, 255, 0.05)',
                        borderColor: 'rgba(255, 255, 255, 0.1)',
                        color: 'rgba(255, 255, 255, 0.7)',
                      }}
                >
                  <ArrowUpDown className="mr-1.5 h-5 w-5" />
                  Sort Name
                </button>
                <button
                  type="button"
                  onClick={() => onSortDirectionChange?.(sortDirection === 'asc' ? 'desc' : 'asc')}
                  disabled={!isSortedAlphabetically}
                  className="flex h-12 items-center rounded-xl border border-white/10 bg-white/5 px-4 text-[0.95rem] font-semibold text-white/70 shadow-lg transition-all hover:bg-white/10 disabled:opacity-40"
                >
                  <ArrowUpDown className="mr-1.5 h-5 w-5" />
                  {sortDirection === 'asc' ? 'A-Z' : 'Z-A'}
                </button></>}
              </div>}
            </div>}

            <div className="min-h-0 flex-1 px-1">
              {displayedCount > 0 ? (
                <div
                  aria-label="Scrollable preset pedal library"
                  className={`grid h-full min-h-0 items-center gap-1 ${
                    activeTab === 'physical'
                      ? showPhysicalCapabilities ? 'grid-cols-[minmax(0,1fr)_auto] gap-x-4' : 'grid-cols-1'
                      : 'grid-cols-[2.25rem_minmax(0,1fr)_2.25rem]'
                  }`}
                >
                  {activeTab === 'virtual' ? (
                    <div
                      data-preset-library-scroll-chevron="left"
                      className="pointer-events-none flex h-12 w-9 items-center justify-center rounded-full border border-white/10 bg-black/25 text-white/65 shadow-lg"
                      aria-hidden="true"
                    >
                      <ChevronLeft className="h-8 w-8" strokeWidth={2.75} />
                    </div>
                  ) : null}
                  {activeTab === 'virtual' ? (
                    <WindowedPedalLibrary
                      key={`${categoryFilter}:${isSortedAlphabetically}:${sortDirection}`}
                      pedals={displayedVirtualPedals}
                      renderPedal={renderVirtualPedal}
                      selectedPedalId={displayedVirtualPedals.find((pedal) => footswitchSelectedId === `preset-drawer-virtual-${pedal.id}`)?.id}
                      draggedPedalId={displayedVirtualPedals.find((pedal) => dragSourceKey === `virtual-library:${pedal.id}`)?.id}
                      gap={16}
                      align="top"
                      nativeTouchScroll={false}
                    />
                  ) : (
                    <SwipeScrollViewport direction="horizontal" nativeTouchScroll={false} className="h-full min-w-0">
                      <div className="flex min-w-max items-start gap-3 p-2">
                        {categoryFilter === 'all' ? (
                          <div className={`flex shrink-0 gap-3 ${virtualLoopLayout === 'tiles' ? placementKind ? 'h-[224px]' : 'h-[196px]' : 'h-[220px] w-24 flex-col'}`}>
                            {([1, 2] as const).map((loop) => {
                              const placed = virtualLoopLocations?.has(loop);
                              const location = virtualLoopLocation(loop);
                              const loopColor = VIRTUAL_LOOP_COLORS[loop];
                              return (
                                <div key={`virtual-loop-${loop}`} data-preset-drawer-virtual-loop={loop}
                                  className={`flex min-h-0 flex-col items-center gap-2 ${virtualLoopLayout === 'tiles' ? 'w-[168px] shrink-0' : 'w-full flex-1'}`}
                                  style={placementKind === 'physical' ? { opacity: .45 } : undefined}>
                                  <button
                                    type="button"
                                    disabled={placementKind === 'physical'}
                                    aria-label={`Move Virtual Loop ${loop}`}
                                    title={`Drag Virtual Loop ${loop} into the Signal Chain`}
                                    onClick={onVirtualLoopSelect ? (event) => { if (event.detail === 0) onVirtualLoopSelect(loop); } : undefined}
                                    className={`relative flex min-h-0 touch-none flex-col items-center text-white cursor-grab active:cursor-grabbing disabled:cursor-not-allowed ${virtualLoopLayout === 'tiles' ? `${placementKind === 'virtual' ? 'h-[168px]' : 'h-[196px]'} w-[168px] shrink-0` : 'w-full flex-1 justify-center'}`}
                                    style={{ opacity: activePointerDrag?.sourceKey === `drawer:virtual-loop-${loop}` ? 0.3 : undefined }}
                                    onPointerDown={placementKind === 'physical' ? undefined : (event) => onPointerDragStart(event, {
                                      kind: 'virtual-loop',
                                      sourceKey: `drawer:virtual-loop-${loop}`,
                                      label: `Virtual Loop ${loop}`,
                                      loop,
                                    }, undefined, 'threshold')}
                                  >
                                    <div data-preset-drag-preview="true" className={`flex h-full w-full flex-col items-center ${virtualLoopLayout === 'tiles' ? 'gap-2' : 'justify-center gap-1'}`}>
                                      <span data-preset-virtual-loop-tile={loop} className={`flex shrink-0 flex-col items-center justify-center rounded-[1.2rem] border-2 bg-black/40 ${virtualLoopLayout === 'tiles' ? 'h-[168px] w-[168px] gap-3' : 'h-[82px] w-[88px] gap-1'}`}
                                        style={{ borderColor: loopColor, color: loopColor, opacity: placementKind === 'virtual' && placed ? .65 : undefined }}>
                                        <VirtualLoopIcon className={virtualLoopLayout === 'tiles' ? 'h-16 w-16' : 'h-11 w-11'} strokeWidth={1.75} aria-hidden="true" />
                                        <span className={`${virtualLoopLayout === 'tiles' ? 'text-base' : 'text-[10px]'} font-semibold tracking-wide`}>Virtual {loop}</span>
                                        {placementKind === 'virtual' && <span className="text-[14px] font-semibold leading-5 text-white/60">{location}</span>}
                                      </span>
                                      {placementKind !== 'virtual' && <span className={`${virtualLoopLayout === 'tiles' ? 'text-sm' : 'text-xs'} text-white/50`}>{location}</span>}
                                    </div>
                                  </button>
                                  {placementKind === 'virtual' && onVirtualLoopSelect && <DrawerAddButton
                                    label={placed ? `Move Virtual Loop ${loop} from ${location} to This Position` : `Add Virtual Loop ${loop} to Chain`}
                                    text={placed ? 'Move here' : 'Add to Chain'} onClick={() => onVirtualLoopSelect(loop)} />}
                                </div>
                              );
                            })}
                          </div>
                        ) : null}
                        {displayedPhysicalItems.map((item) => (
                          <div key={item.loopId} data-preset-drawer-physical-loop={item.loopId}
                            className={`flex ${placementKind ? 'h-[224px]' : 'h-[196px]'} w-[168px] shrink-0 flex-col items-center gap-2`}>
                            <DraggableLoopSlot
                              item={item}
                              disabled={placementKind === 'virtual' || placementKind === 'physical' && !item.pedal}
                              currentLocation={loopLocations.get(item.loopId)}
                              selected={selectedLoopId === item.loopId}
                              onSelect={() => onLoopSelect(item.loopId)}
                              activePointerDrag={activePointerDrag}
                              onPointerDragStart={onPointerDragStart}
                              footswitchId={`preset-drawer-${item.loopId}`}
                              footswitchSelected={footswitchSelectedId === `preset-drawer-${item.loopId}`}
                              footswitchFineMode={footswitchFineMode}
                              footswitchExpressionPedal={footswitchExpressionPedal}
                            />
                            {showPhysicalCapabilities && <PhysicalLoopCapabilityDots loopId={item.loopId} />}
                            {placementKind === 'physical' && item.pedal && <DrawerAddButton
                              label={`Add ${item.loopId} ${item.pedal.name} Pedal`} text="Add pedal" onClick={() => onLoopSelect(item.loopId)} />}
                          </div>
                        ))}
                      </div>
                    </SwipeScrollViewport>
                  )}
                  {activeTab === 'physical' ? (
                    showPhysicalCapabilities ? <PhysicalLoopCapabilityLegend /> : null
                  ) : (
                    <div
                      data-preset-library-scroll-chevron="right"
                      className="pointer-events-none flex h-12 w-9 items-center justify-center rounded-full border border-white/10 bg-black/25 text-white/65 shadow-lg"
                      aria-hidden="true"
                    >
                      <ChevronRight className="h-8 w-8" strokeWidth={2.75} />
                    </div>
                  )}
                </div>
              ) : (
                <div className="flex h-full items-center justify-center rounded-xl border border-dashed border-white/15 bg-white/[0.03] px-6 text-center">
                  <div>
                    <div className="text-mm font-semibold uppercase tracking-wide text-white/65">
                      No {activeTab} pedals in this category
                    </div>
                    <div className="mt-2 text-m text-white/45">
                      {activeTab === 'physical'
                        ? 'Use My Pedalboard to configure your real pedals.'
                        : 'Choose another category to browse the virtual library.'}
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        ) : null}
      </motion.div>
    </>
  );
}
