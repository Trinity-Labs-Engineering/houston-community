import { dismissOnScreenKeyboard } from '@artemis-os/on-screen-keyboard';
import { ChoiceStepper } from '../../../../ChoiceStepper';
import { useFitNavbarText } from '../navigation/useFitNavbarText';
import {
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  ReactNode,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import {
  ArrowUpDown,
  Search,
  X,
} from 'lucide-react';
import {
  normaliseHexColor,
  paletteColor,
  useColorPaletteConfig,
  type ColorPaletteContext,
} from '../../../../lib/colorPalettes';
import { useKeyboardDialogScroll } from '../../../../lib/useKeyboardDialogScroll';
import {
  EDIT_DIALOG_OVERLAY,
  EDIT_DIALOG_RADIUS,
  EDIT_DIALOG_SURFACE_STYLE,
  EDIT_DIALOG_WIDTH,
} from '../ui/EditDialogTheme';
import { PaletteSwatchSelector } from '../ui/PaletteSwatchSelector';

export type ManagerSortDirection = 'asc' | 'desc';

export interface ManagerSortOption {
  value: string;
  label: string;
}

export interface ManagerItem {
  id: string;
  name: string;
  path: string;
  relativePath: string;
  tag?: string;
  subtitle?: string;
  badge?: string;
  accentClass?: string;
  icon?: ReactNode;
}

function splitTagTokens(value: string | undefined): string[] {
  if (!value) {
    return [];
  }

  return value
    .split(',')
    .map((token) => token.trim())
    .filter(Boolean);
}

export function collectUniqueTags(values: Array<string | undefined>): string[] {
  const deduped = new Set<string>();
  values.forEach((value) => {
    splitTagTokens(value).forEach((tag) => deduped.add(tag));
  });
  return Array.from(deduped).sort((left, right) => left.localeCompare(right));
}

export interface ManagerDirectoryEntry {
  kind: 'directory';
  id: string;
  name: string;
  relativePath: string;
  badge: string;
}

export type ManagerFileEntry<T extends ManagerItem = ManagerItem> = T & {
  kind: 'file';
};

export interface ManagerBreadcrumb {
  label: string;
  path: string;
}

export function slugifyName(value: string): string {
  const trimmed = value.trim().toLowerCase();
  const normalised = trimmed.replace(/[^a-z0-9_-]+/g, '-').replace(/-{2,}/g, '-').replace(/^-|-$/g, '');
  return normalised || 'item';
}

/**
 * Returns the next numbered duplicate name in an item's family. A copy of
 * "Verse" is "Verse [2]"; copying either member of that family continues the
 * same sequence rather than nesting copy suffixes.
 */
export function nextDuplicateName(sourceName: string, existingNames: Iterable<string>): string {
  const trimmedSourceName = sourceName.trim() || 'Untitled';
  const sourceMatch = /^(.*?)(?:\s+\[(\d+)\])?$/.exec(trimmedSourceName);
  const baseName = sourceMatch?.[1]?.trim() || trimmedSourceName;
  const escapedBaseName = baseName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const numberedNamePattern = new RegExp(`^${escapedBaseName}\\s+\\[(\\d+)\\]$`, 'i');
  let highestDuplicateNumber = 1;

  for (const candidate of [trimmedSourceName, ...existingNames]) {
    const trimmedCandidate = candidate.trim();
    if (trimmedCandidate.localeCompare(baseName, undefined, { sensitivity: 'accent' }) === 0) {
      highestDuplicateNumber = Math.max(highestDuplicateNumber, 1);
      continue;
    }
    const match = numberedNamePattern.exec(trimmedCandidate);
    if (match) {
      highestDuplicateNumber = Math.max(highestDuplicateNumber, Number(match[1]));
    }
  }

  return `${baseName} [${highestDuplicateNumber + 1}]`;
}

export function normaliseManagerPath(value: string): string {
  const normalised = value
    .replace(/\\/g, '/')
    .split('/')
    .filter((segment) => segment && segment !== '.')
    .join('/');
  return normalised;
}

export function relativeDirectoryForPath(relativePath: string): string {
  const normalised = normaliseManagerPath(relativePath);
  const parts = normalised.split('/').filter(Boolean);
  parts.pop();
  return parts.join('/');
}

export function parentManagerPath(value: string): string {
  const normalised = normaliseManagerPath(value);
  const parts = normalised.split('/').filter(Boolean);
  parts.pop();
  return parts.join('/');
}

export function fileNameFromRelativePath(relativePath: string): string {
  const normalised = normaliseManagerPath(relativePath);
  const parts = normalised.split('/').filter(Boolean);
  return parts[parts.length - 1] ?? normalised;
}

export function buildManagerBreadcrumbs(currentPath: string): ManagerBreadcrumb[] {
  const normalised = normaliseManagerPath(currentPath);
  if (!normalised) {
    return [{ label: 'Root', path: '' }];
  }

  const parts = normalised.split('/');
  return [
    { label: 'Root', path: '' },
    ...parts.map((part, index) => ({
      label: part,
      path: parts.slice(0, index + 1).join('/'),
    })),
  ];
}

export function buildManagerEntries<T extends ManagerItem>(
  items: T[],
  currentPath: string,
  searchQuery: string,
): { directories: ManagerDirectoryEntry[]; files: Array<ManagerFileEntry<T>>; isSearching: boolean } {
  const normalisedPath = normaliseManagerPath(currentPath);
  const query = searchQuery.trim().toLowerCase();

  if (query) {
    const files = items
      .filter((item) => {
        const haystack = [
          item.name,
          item.tag ?? '',
          item.subtitle ?? '',
          item.relativePath,
        ]
          .join(' ')
          .toLowerCase();
        return haystack.includes(query);
      })
      .sort((left, right) => left.relativePath.localeCompare(right.relativePath))
      .map((item) => ({ ...item, kind: 'file' as const }));
    return { directories: [], files, isSearching: true };
  }

  const directoryCounts = new Map<string, number>();
  const files: Array<ManagerFileEntry<T>> = [];

  items.forEach((item) => {
    const itemDirectory = relativeDirectoryForPath(item.relativePath);
    if (itemDirectory === normalisedPath) {
      files.push({ ...item, kind: 'file' });
      return;
    }

    const remainder = normalisedPath
      ? itemDirectory.startsWith(`${normalisedPath}/`)
        ? itemDirectory.slice(normalisedPath.length + 1)
        : null
      : itemDirectory;
    if (!remainder) {
      return;
    }

    const [nextSegment] = remainder.split('/');
    if (!nextSegment) {
      return;
    }

    const nextPath = normaliseManagerPath(normalisedPath ? `${normalisedPath}/${nextSegment}` : nextSegment);
    directoryCounts.set(nextPath, (directoryCounts.get(nextPath) ?? 0) + 1);
  });

  const directories = Array.from(directoryCounts.entries())
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([path, count]) => ({
      kind: 'directory' as const,
      id: `dir:${path}`,
      name: fileNameFromRelativePath(path),
      relativePath: path,
      badge: `${count}`,
    }));

  files.sort((left, right) => left.name.localeCompare(right.name));
  return { directories, files, isSearching: false };
}

export function paginateEntries<T>(entries: T[], page: number, pagesize: number): T[] {
  const start = Math.max(0, page);
  return entries.slice(start, start + pagesize);
}

interface SwipeScrollViewportProps {
  direction: 'horizontal' | 'vertical';
  'aria-disabled'?: boolean;
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
  viewportRef?: RefObject<HTMLDivElement | null>;
  onBoundarySwipe?: (direction: 'start' | 'end') => void;
  nativeTouchScroll?: boolean;
}

export function SwipeScrollViewport({
  direction,
  'aria-disabled': ariaDisabled,
  className = '',
  style,
  children,
  viewportRef: externalViewportRef,
  onBoundarySwipe,
  nativeTouchScroll = direction === 'horizontal',
}: SwipeScrollViewportProps) {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const activePointerIdRef = useRef<number | null>(null);
  const pointerStartRef = useRef<{ x: number; y: number } | null>(null);
  const latestPointerRef = useRef<{ x: number; y: number } | null>(null);
  const scrollStartRef = useRef<{ left: number; top: number }>({ left: 0, top: 0 });
  const velocitySamplesRef = useRef<Array<{ position: number; time: number }>>([]);
  const velocityRef = useRef(0);
  const dragRafRef = useRef<number | null>(null);
  const momentumRafRef = useRef<number | null>(null);
  const momentumTimeRef = useRef(0);
  const isDraggingRef = useRef(false);
  const boundaryPullRef = useRef<{ direction: 'start' | 'end'; distance: number } | null>(null);
  const isSwipingVisualRef = useRef(false);
  const suppressClickUntilRef = useRef(0);

  const readAxisPointer = (point: { x: number; y: number }): number => (
    direction === 'horizontal' ? point.x : point.y
  );

  const readAxisScroll = (element: HTMLDivElement): number => (
    direction === 'horizontal' ? element.scrollLeft : element.scrollTop
  );

  const writeAxisScroll = (element: HTMLDivElement, value: number) => {
    if (direction === 'horizontal') {
      element.scrollLeft = value;
      return;
    }
    element.scrollTop = value;
  };

  const axisBounds = (element: HTMLDivElement): { min: number; max: number } => (
    direction === 'horizontal'
      ? { min: 0, max: Math.max(0, element.scrollWidth - element.clientWidth) }
      : { min: 0, max: Math.max(0, element.scrollHeight - element.clientHeight) }
  );

  const cancelDragFrame = () => {
    if (dragRafRef.current !== null) {
      cancelAnimationFrame(dragRafRef.current);
      dragRafRef.current = null;
    }
  };

  const stopMomentum = () => {
    if (momentumRafRef.current !== null) {
      cancelAnimationFrame(momentumRafRef.current);
      momentumRafRef.current = null;
    }
    velocityRef.current = 0;
    momentumTimeRef.current = 0;
  };

  const stepMomentum = (time: number) => {
    const viewport = viewportRef.current;
    if (!viewport) {
      stopMomentum();
      return;
    }

    if (!momentumTimeRef.current) {
      momentumTimeRef.current = time;
    }

    const deltaMs = Math.max(1, Math.min(40, time - momentumTimeRef.current));
    momentumTimeRef.current = time;

    const decayPerMs = 0.996;
    velocityRef.current = velocityRef.current * Math.pow(decayPerMs, deltaMs);

    if (Math.abs(velocityRef.current) < 0.02) {
      stopMomentum();
      return;
    }

    const current = readAxisScroll(viewport);
    const bounds = axisBounds(viewport);
    const next = Math.max(bounds.min, Math.min(bounds.max, current + (velocityRef.current * deltaMs)));
    writeAxisScroll(viewport, next);

    if (next === bounds.min || next === bounds.max) {
      stopMomentum();
      return;
    }

    momentumRafRef.current = requestAnimationFrame(stepMomentum);
  };

  const recordVelocitySample = (point: { x: number; y: number }, time: number) => {
    const position = readAxisPointer(point);
    const samples = velocitySamplesRef.current;
    const previous = samples[samples.length - 1];
    if (previous && previous.position === position) {
      return;
    }

    samples.push({ position, time });
    const cutoff = time - 100;
    while (samples.length > 2 && samples[0].time < cutoff) {
      samples.shift();
    }
    if (samples.length > 8) {
      samples.splice(0, samples.length - 8);
    }
  };

  const releaseVelocity = (releaseTime: number): number => {
    const samples = velocitySamplesRef.current;
    const latest = samples[samples.length - 1];
    if (!latest || releaseTime - latest.time > 80) {
      return 0;
    }

    const earliest = samples.find((sample) => latest.time - sample.time <= 100) ?? latest;
    const elapsed = latest.time - earliest.time;
    if (elapsed <= 0) {
      return 0;
    }

    // Pointer motion and scroll motion run in opposite directions.
    const velocity = -(latest.position - earliest.position) / elapsed;
    return Math.max(-3, Math.min(3, velocity));
  };

  const applyLatestDrag = () => {
    dragRafRef.current = null;
    const viewport = viewportRef.current;
    const start = pointerStartRef.current;
    const latest = latestPointerRef.current;
    if (!viewport || !start || !latest || !isDraggingRef.current) {
      return;
    }

    const pointerDelta = readAxisPointer(latest) - readAxisPointer(start);
    const bounds = axisBounds(viewport);
    const scrollStart = direction === 'horizontal' ? scrollStartRef.current.left : scrollStartRef.current.top;
    const attemptedScroll = scrollStart - pointerDelta;
    const nextScroll = Math.max(bounds.min, Math.min(bounds.max, attemptedScroll));
    writeAxisScroll(viewport, nextScroll);

    if (attemptedScroll < bounds.min) {
      boundaryPullRef.current = {
        direction: 'start',
        distance: bounds.min - attemptedScroll,
      };
    } else if (attemptedScroll > bounds.max) {
      boundaryPullRef.current = {
        direction: 'end',
        distance: attemptedScroll - bounds.max,
      };
    } else {
      boundaryPullRef.current = null;
    }
  };

  const scheduleDragFrame = () => {
    if (dragRafRef.current === null) {
      dragRafRef.current = requestAnimationFrame(applyLatestDrag);
    }
  };

  const resetPointerState = () => {
    cancelDragFrame();
    activePointerIdRef.current = null;
    pointerStartRef.current = null;
    latestPointerRef.current = null;
    velocitySamplesRef.current = [];
    isDraggingRef.current = false;
    boundaryPullRef.current = null;
    if (isSwipingVisualRef.current && viewportRef.current) {
      viewportRef.current.dataset.swiping = 'false';
      isSwipingVisualRef.current = false;
    }
  };

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    // Leave touch scrolling on the compositor thread. QtWebEngine may cancel
    // JS-owned pointer streams before React captures them, which previously
    // left horizontal gestures with only their first few pixels of movement.
    if (nativeTouchScroll && event.pointerType === 'touch') {
      return;
    }
    if (event.pointerType === 'mouse' && event.button !== 0) {
      return;
    }

    const target = event.target;
    if (target instanceof HTMLElement && target.closest('[data-no-swipe="true"]')) {
      return;
    }

    const viewport = viewportRef.current;
    if (!viewport) {
      return;
    }

    stopMomentum();
    activePointerIdRef.current = event.pointerId;
    pointerStartRef.current = { x: event.clientX, y: event.clientY };
    latestPointerRef.current = { x: event.clientX, y: event.clientY };
    scrollStartRef.current = { left: viewport.scrollLeft, top: viewport.scrollTop };
    velocitySamplesRef.current = [];
    recordVelocitySample(latestPointerRef.current, performance.now());
    isDraggingRef.current = false;
    viewport.dataset.swiping = 'false';
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (activePointerIdRef.current !== event.pointerId || !pointerStartRef.current || !viewportRef.current) {
      return;
    }

    const deltaX = event.clientX - pointerStartRef.current.x;
    const deltaY = event.clientY - pointerStartRef.current.y;
    const primaryDelta = direction === 'horizontal' ? Math.abs(deltaX) : Math.abs(deltaY);
    const secondaryDelta = direction === 'horizontal' ? Math.abs(deltaY) : Math.abs(deltaX);

    if (!isDraggingRef.current && primaryDelta >= 6 && primaryDelta > (secondaryDelta + 1)) {
      isDraggingRef.current = true;
      viewportRef.current.dataset.swiping = 'true';
      isSwipingVisualRef.current = true;
      if (!event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.setPointerCapture(event.pointerId);
      }
    }

    if (!isDraggingRef.current) {
      return;
    }

    event.preventDefault();
    const now = performance.now();
    latestPointerRef.current = { x: event.clientX, y: event.clientY };
    recordVelocitySample(latestPointerRef.current, now);
    scheduleDragFrame();
  };

  const handlePointerRelease = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (activePointerIdRef.current !== event.pointerId) {
      return;
    }

    const wasDragging = isDraggingRef.current;
    if (wasDragging) {
      latestPointerRef.current = { x: event.clientX, y: event.clientY };
      cancelDragFrame();
      applyLatestDrag();
      suppressClickUntilRef.current = performance.now() + 220;
      if (onBoundarySwipe && boundaryPullRef.current && boundaryPullRef.current.distance >= 72) {
        onBoundarySwipe(boundaryPullRef.current.direction);
      }
      velocityRef.current = releaseVelocity(performance.now());
    }

    // Clear the gesture before releasing capture. Some browsers dispatch
    // lostpointercapture synchronously, which previously erased the drag state
    // before momentum could be started.
    resetPointerState();
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }

    if (wasDragging) {
      if (Math.abs(velocityRef.current) > 0.02) {
        momentumTimeRef.current = 0;
        momentumRafRef.current = requestAnimationFrame(stepMomentum);
      } else {
        stopMomentum();
      }
    }
  };

  const handlePointerCancel = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (activePointerIdRef.current !== event.pointerId) {
      return;
    }
    resetPointerState();
  };

  const handleLostPointerCapture = (event: ReactPointerEvent<HTMLDivElement>) => {
    // Pointer-capture events bubble. When this viewport takes capture from a
    // child card, that card emits lostpointercapture before the viewport emits
    // gotpointercapture. Do not mistake the child's handoff for the viewport
    // losing its own active swipe.
    if (event.target !== event.currentTarget) {
      return;
    }
    resetPointerState();
  };

  const handleClickCapture = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (performance.now() < suppressClickUntilRef.current) {
      event.preventDefault();
      event.stopPropagation();
    }
  };

  const bindViewportRef = useCallback((node: HTMLDivElement | null) => {
    viewportRef.current = node;
    if (externalViewportRef) {
      externalViewportRef.current = node;
    }
  }, [externalViewportRef]);

  useEffect(() => () => {
    cancelDragFrame();
    if (momentumRafRef.current !== null) {
      cancelAnimationFrame(momentumRafRef.current);
    }
  }, []);

  return (
    <div
      ref={bindViewportRef}
      data-swiping="false"
      data-native-touch-scroll={nativeTouchScroll ? 'true' : 'false'}
      aria-disabled={ariaDisabled}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerRelease}
      onPointerCancel={handlePointerCancel}
      onLostPointerCapture={handleLostPointerCapture}
      onClickCapture={handleClickCapture}
      className={`swipe-scroll-viewport ${direction === 'horizontal' ? 'overflow-x-auto overflow-y-hidden' : 'overflow-y-auto overflow-x-hidden'} overscroll-contain ${className}`}
      style={{
        touchAction: nativeTouchScroll
          ? direction === 'horizontal' ? 'pan-x' : 'pan-y'
          : direction === 'horizontal' ? 'pan-y' : 'pan-x',
        scrollBehavior: 'auto',
        ...style,
      }}
    >
      {children}
    </div>
  );
}

interface ManagerToolbarProps {
  breadcrumbs: ManagerBreadcrumb[];
  canGoUp: boolean;
  onGoUp: () => void;
  onNavigateToPath: (path: string) => void;
  searchQuery: string;
  onSearchQueryChange: (value: string) => void;
  sortBy: string;
  sortDirection: ManagerSortDirection;
  sortDirectionLabel: string;
  sortOptions: ManagerSortOption[];
  onSortByChange: (value: string) => void;
  onToggleSortDirection: () => void;
  onCreate?: () => void;
  onArchive?: () => void;
  createLabel?: string;
  searchPlaceholder: string;
  showArchiveButton?: boolean;
  showCreateButton?: boolean;
  searchSuggestions?: string[];
  createButtonVariant?: 'default' | 'navSelected';
}

export interface ManagerNavbarControlsProps {
  id: string;
  searchQuery: string;
  onSearchQueryChange: (value: string) => void;
  sortBy: string;
  sortDirection: ManagerSortDirection;
  sortDirectionLabel: string;
  sortOptions: ManagerSortOption[];
  onSortByChange: (value: string) => void;
  onToggleSortDirection: () => void;
  onCreate: () => void;
  createLabel: string;
  searchPlaceholder: string;
}

/** Publishes the active manager's controls to the shared top navigation bar. */
export function ManagerNavbarControls(props: ManagerNavbarControlsProps) {
  useEffect(() => {
    (window as any).__managerNavbarControls = props;
    window.dispatchEvent(new CustomEvent('manager-navbar-controls-change', { detail: props }));
  }, [props]);

  useEffect(() => {
    return () => {
      if ((window as any).__managerNavbarControls?.id === props.id) {
        (window as any).__managerNavbarControls = null;
        window.dispatchEvent(new CustomEvent('manager-navbar-controls-change', { detail: null }));
      }
    };
  }, [props.id]);

  return null;
}

export function ManagerToolbar({
  breadcrumbs: _breadcrumbs,
  canGoUp: _canGoUp,
  onGoUp: _onGoUp,
  onNavigateToPath: _onNavigateToPath,
  searchQuery,
  onSearchQueryChange,
  sortBy,
  sortDirection,
  sortDirectionLabel,
  sortOptions,
  onSortByChange,
  onToggleSortDirection,
  onCreate,
  onArchive,
  createLabel = 'Create',
  searchPlaceholder,
  showArchiveButton = true,
  showCreateButton = true,
  searchSuggestions: _searchSuggestions = [],
  createButtonVariant = 'default',
}: ManagerToolbarProps) {
  const navbarCentreRef = useRef<HTMLDivElement>(null);
  useFitNavbarText(navbarCentreRef);
  const toolbarSurfaceStyle = {
    backgroundColor: 'var(--app-surface)',
    borderColor: 'var(--app-topbar-border)',
  } as const;
  const segmentDividerStyle = { borderColor: 'var(--app-topbar-border)' } as const;
  const segmentTextStyle = { color: 'var(--app-topbar-text)' } as const;
  const iconMutedStyle = { color: '#FFFFFF' } as const;
  const trailingActionLabel = showCreateButton ? createLabel : showArchiveButton ? 'Archive' : '';
  const trailingActionHandler = showCreateButton ? onCreate : showArchiveButton ? onArchive : undefined;

  return (
    <div
      data-houston-navbar className="grid h-20 min-w-0 grid-cols-8 items-stretch overflow-hidden border-b"
      style={toolbarSurfaceStyle}
    >
      <div className="relative col-span-2 min-w-0" style={segmentDividerStyle}>
        <ChoiceStepper label="Sort By" value={sortBy} options={sortOptions} onChange={onSortByChange} />
      </div>

      <div ref={navbarCentreRef} className="relative col-span-4 flex h-full min-w-0 items-center border-l px-4" style={segmentDividerStyle}>
        <Search className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2" style={iconMutedStyle} />
        <input
          type="text"
          value={searchQuery}
          onChange={(event) => onSearchQueryChange(event.target.value)}
          placeholder={searchPlaceholder}
          className="h-full w-full bg-transparent pl-9 pr-10 text-[1.7rem] placeholder:text-white/30 focus:outline-none"
          style={segmentTextStyle}
        />
        {searchQuery ? (
          <button
            type="button"
            onClick={() => onSearchQueryChange('')}
            className="absolute right-3 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full transition-all hover:bg-white/10"
            aria-label="Clear search"
          >
            <X className="h-4 w-4" style={iconMutedStyle} />
          </button>
        ) : null}
      </div>

      <button
        type="button"
        onClick={onToggleSortDirection}
        className="col-span-1 flex h-full min-w-0 items-center justify-center gap-2 border-l px-3 text-[1.75rem] font-semibold transition-all hover:bg-white/5"
        style={{ ...segmentDividerStyle, ...segmentTextStyle }}
        aria-label="Reverse sort order"
        aria-pressed={sortDirection === 'desc'}
      >
        <ArrowUpDown className="h-4 w-4" style={iconMutedStyle} />
        <span className="truncate">{sortDirectionLabel}</span>
      </button>

      <div className="col-span-1 min-w-0 border-l" style={segmentDividerStyle}>
        {trailingActionLabel ? (
          <button
            type="button"
            onClick={trailingActionHandler}
            className="h-full w-full min-w-0 px-3 text-[1.75rem] font-semibold transition-all hover:brightness-105"
            style={
              createButtonVariant === 'navSelected'
                ? {
                    backgroundColor: 'var(--app-emphasis)',
                    color: 'var(--app-emphasis-contrast)',
                  }
                : {
                    backgroundColor: 'var(--app-emphasis)',
                    color: 'var(--app-emphasis-contrast)',
                  }
            }
          >
            <span className="block truncate">{trailingActionLabel}</span>
          </button>
        ) : (
          <div className="h-full w-full" aria-hidden="true" />
        )}
      </div>
    </div>
  );
}

interface ManagerPagingBarProps {
  orientation: 'horizontal' | 'vertical';
  currentPage: number;
  pageCount: number;
  onPageChange: (page: number) => void;
  label?: string;
}

const MANAGER_PAGING_THUMB_HORIZONTAL_WIDTH = 128;
const MANAGER_PAGING_THUMB_HORIZONTAL_HEIGHT = 112;
const MANAGER_PAGING_THUMB_VERTICAL_HEIGHT = 128;
const MANAGER_PAGING_THUMB_VERTICAL_WIDTH = 64;

export function ManagerPagingBar({
  orientation,
  currentPage,
  pageCount,
  onPageChange,
  label,
}: ManagerPagingBarProps) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const isVertical = orientation === 'vertical';
  const safePageCount = Math.max(1, pageCount);
  const maxPage = safePageCount - 1;
  const clampedPage = Math.max(0, Math.min(currentPage, maxPage));
  const displayLabel = label ?? `Page ${clampedPage + 1} / ${safePageCount}`;
  const thumbOffsetRatio = maxPage === 0 ? 0 : clampedPage / maxPage;
  const thumbOffset =
    maxPage === 0
      ? '0px'
      : `calc(${thumbOffsetRatio * 100}% - ${
          thumbOffsetRatio * (isVertical ? MANAGER_PAGING_THUMB_VERTICAL_HEIGHT : MANAGER_PAGING_THUMB_HORIZONTAL_WIDTH)
        }px)`;

  const updatePageFromPointer = (clientX: number, clientY: number) => {
    if (maxPage === 0) {
      onPageChange(0);
      return;
    }

    const track = trackRef.current;
    if (!track) {
      return;
    }

    const trackRect = track.getBoundingClientRect();
    const trackLength = isVertical ? trackRect.height : trackRect.width;
    if (trackLength <= 0) {
      return;
    }

    const pointerPosition = isVertical ? clientY - trackRect.top : clientX - trackRect.left;
    const nextRatio = Math.max(0, Math.min(1, pointerPosition / trackLength));
    onPageChange(Math.round(nextRatio * maxPage));
  };

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) {
      return;
    }

    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    updatePageFromPointer(event.clientX, event.clientY);
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) {
      return;
    }

    event.preventDefault();
    updatePageFromPointer(event.clientX, event.clientY);
  };

  const handlePointerRelease = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    switch (event.key) {
      case 'ArrowLeft':
      case 'ArrowUp':
      case 'PageUp':
        event.preventDefault();
        onPageChange(Math.max(0, clampedPage - 1));
        break;
      case 'ArrowRight':
      case 'ArrowDown':
      case 'PageDown':
        event.preventDefault();
        onPageChange(Math.min(maxPage, clampedPage + 1));
        break;
      case 'Home':
        event.preventDefault();
        onPageChange(0);
        break;
      case 'End':
        event.preventDefault();
        onPageChange(maxPage);
        break;
      default:
        break;
    }
  };

  return (
    <div
      className={`rounded-2xl border backdrop-blur-xl ${
        isVertical ? 'w-14 h-full p-2 flex items-center justify-center' : 'h-36 px-4 flex items-center'
      }`}
      style={{
        borderColor: 'var(--app-border)',
        backgroundColor: 'var(--app-surface-panel)',
      }}
    >
      <div
        ref={trackRef}
        role="slider"
        tabIndex={safePageCount > 1 ? 0 : -1}
        aria-label="Page scrollbar"
        aria-orientation={orientation}
        aria-valuemin={1}
        aria-valuemax={safePageCount}
        aria-valuenow={clampedPage + 1}
        aria-valuetext={displayLabel}
        aria-disabled={safePageCount <= 1}
        onKeyDown={handleKeyDown}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerRelease}
        onPointerCancel={handlePointerRelease}
        className={`relative select-none rounded-full ${
          isVertical ? 'mx-auto h-full w-10' : 'h-28 flex-1'
        } ${safePageCount > 1 ? 'cursor-grab active:cursor-grabbing' : 'cursor-default opacity-70'}`}
        style={{
          touchAction: 'none',
        }}
      >
        <div
          className={`absolute rounded-full ${
            isVertical ? 'bottom-0 left-1/2 top-0 w-2 -translate-x-1/2' : 'left-0 top-1/2 h-2 w-full -translate-y-1/2'
          }`}
          style={{ backgroundColor: 'rgba(255, 255, 255, 0.08)' }}
        />
        {safePageCount > 1
          ? Array.from({ length: safePageCount }, (_, index) => {
              const ratio = maxPage === 0 ? 0 : index / maxPage;
              const markerOffset = `${ratio * 100}%`;
              return (
                <div
                  key={`marker-${index + 1}`}
                  className="absolute rounded-full"
                  style={{
                    width: isVertical ? '12px' : '3px',
                    height: isVertical ? '3px' : '12px',
                    top: isVertical ? `calc(${markerOffset} - 1.5px)` : '50%',
                    left: isVertical ? '50%' : `calc(${markerOffset} - 1.5px)`,
                    transform: 'translate(-50%, -50%)',
                    backgroundColor: index === clampedPage ? 'rgba(255, 255, 255, 0.92)' : 'rgba(255, 255, 255, 0.32)',
                    boxShadow: index === clampedPage ? '0 0 0 2px rgba(var(--app-highlight-rgb), 0.24)' : 'none',
                  }}
                />
              );
            })
          : null}
        <div
          className="absolute rounded-[1.25rem] border shadow-lg transition-all hover:brightness-110"
          style={{
            width: isVertical ? `${MANAGER_PAGING_THUMB_VERTICAL_WIDTH}px` : `${MANAGER_PAGING_THUMB_HORIZONTAL_WIDTH}px`,
            height: isVertical ? `${MANAGER_PAGING_THUMB_VERTICAL_HEIGHT}px` : `${MANAGER_PAGING_THUMB_HORIZONTAL_HEIGHT}px`,
            top: isVertical ? thumbOffset : '50%',
            left: isVertical ? '50%' : thumbOffset,
            transform: isVertical ? 'translateX(-50%)' : 'translateY(-50%)',
            borderColor: 'rgba(255, 255, 255, 0.18)',
            backgroundColor: 'var(--app-highlight)',
            boxShadow: '0 14px 28px rgba(var(--app-highlight-rgb), 0.28)',
          }}
        >
          <div
            className={`absolute ${
              isVertical
                ? 'left-1/2 top-1/2 flex h-20 w-8 -translate-x-1/2 -translate-y-1/2 flex-col items-center justify-center gap-2'
                : 'left-1/2 top-1/2 flex h-8 w-20 -translate-x-1/2 -translate-y-1/2 items-center justify-center gap-2'
            }`}
          >
            <span className={isVertical ? 'h-3 w-full rounded-full' : 'h-full w-3 rounded-full'} style={{ backgroundColor: 'rgba(255, 255, 255, 0.65)' }} />
            <span className={isVertical ? 'h-3 w-full rounded-full' : 'h-full w-3 rounded-full'} style={{ backgroundColor: 'rgba(255, 255, 255, 0.65)' }} />
            <span className={isVertical ? 'h-3 w-full rounded-full' : 'h-full w-3 rounded-full'} style={{ backgroundColor: 'rgba(255, 255, 255, 0.65)' }} />
          </div>
        </div>
      </div>
    </div>
  );
}

interface NameEntryModalProps {
  open: boolean;
  title: string;
  subtitle: string;
  confirmLabel: string;
  nameLabel: string;
  tagLabel?: string;
  initialName?: string;
  fallbackName?: string;
  initialTag?: string;
  initialColor?: string;
  showColorPicker?: boolean;
  colorContext?: ColorPaletteContext;
  colorDefaultIndex?: number;
  tagSuggestions?: string[];
  onConfirm: (value: { name: string; tag: string; color?: string }) => void;
  onClose: () => void;
}

export function NameEntryModal({
  open,
  title,
  subtitle,
  confirmLabel,
  nameLabel,
  tagLabel,
  initialName = '',
  fallbackName = '',
  initialTag = '',
  initialColor,
  showColorPicker = false,
  colorContext = 'preset',
  colorDefaultIndex = 0,
  tagSuggestions: _tagSuggestions = [],
  onConfirm,
  onClose,
}: NameEntryModalProps) {
  const id = useId();
  const [name, setName] = useState(initialName);
  const [tag, setTag] = useState(initialTag);
  const colorPalettes = useColorPaletteConfig();
  const contextPalette = colorPalettes[colorContext];
  const fallbackColor = paletteColor(colorContext, colorDefaultIndex, colorPalettes);
  const [selectedColor, setSelectedColor] = useState(normaliseHexColor(initialColor, fallbackColor));
  const primaryActionLabel = (confirmLabel.trim().split(/\s+/)[0] ?? confirmLabel).replace(/[^A-Za-z]/g, '') || confirmLabel;
  const dialogRef = useKeyboardDialogScroll(open);

  useEffect(() => {
    if (!open) {
      return;
    }
    setName(initialName);
    setTag(initialTag);
    setSelectedColor(normaliseHexColor(initialColor, fallbackColor));
  }, [fallbackColor, initialColor, initialName, initialTag, open]);

  const dismissKeyboard = () => {
    dismissOnScreenKeyboard();
  };

  const handleClose = () => {
    dismissKeyboard();
    onClose();
  };

  const handleConfirm = () => {
    if (!name.trim() && !fallbackName) {
      return;
    }

    dismissKeyboard();
    onConfirm({ name: name.trim() || fallbackName, tag: tag.trim(), color: showColorPicker ? selectedColor : undefined });
  };

  if (!open) {
    return null;
  }

  return (
    <div
      data-osk-overlay="true"
      data-osk-persistent="true"
      data-osk-no-scroll="true"
      className="fixed inset-0 z-[340] flex items-center justify-center overflow-hidden backdrop-blur-sm"
      style={{
        background: EDIT_DIALOG_OVERLAY,
        paddingTop: 'var(--dialog-edge-gap)',
        paddingRight: 'var(--dialog-edge-gap)',
        paddingBottom: 'calc(var(--osk-visible-height, 0px) + var(--dialog-edge-gap))',
        paddingLeft: 'var(--dialog-edge-gap)',
      }}
      onClick={handleClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        ref={dialogRef}
        data-osk-modal="true"
        data-osk-persistent="true"
        data-osk-no-scroll="true"
        data-osk-keep-controls="true"
        className="w-full min-h-0 overflow-y-auto overscroll-contain border shadow-2xl"
        style={{
          ...EDIT_DIALOG_SURFACE_STYLE,
          ['--dialog-modal-width' as '--dialog-modal-width']: EDIT_DIALOG_WIDTH,
          width: EDIT_DIALOG_WIDTH,
          maxWidth: EDIT_DIALOG_WIDTH,
          maxHeight: '100%',
          borderRadius: EDIT_DIALOG_RADIUS,
        }}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="grid min-w-0 content-start gap-3 p-4 lg:p-5">
          <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,0.95fr)] items-center gap-4">
            <div className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-3">
              <label htmlFor={`${id}-name`} className="text-[1.22rem] font-semibold tracking-wide leading-none" style={{ color: 'var(--app-text-secondary)' }}>
                {nameLabel}
              </label>
              <input
                id={`${id}-name`}
                type="text"
                value={name}
                placeholder={fallbackName || undefined}
                onChange={(event) => setName(event.target.value)}
                maxLength={32}
                className="h-[3.6rem] w-full rounded-[1rem] border px-5 text-[1.3rem] font-semibold placeholder:text-white/30 focus:outline-none"
                style={{
                  borderColor: 'var(--app-border)',
                  backgroundColor: 'var(--app-surface-inset)',
                  color: 'var(--app-text-primary)',
                }}
                autoFocus
              />
              {subtitle ? <p className="sr-only">{subtitle}</p> : null}
            </div>
            <div className="grid grid-cols-2 gap-2 justify-self-end w-full max-w-[24rem]">
              <button
                onClick={handleClose}
                className="app-dialog-control app-dialog-control--nav app-dialog-control--neutral"
              >
                Back
              </button>
              <button
                onClick={handleConfirm}
                disabled={!name.trim() && !fallbackName}
                className="app-dialog-control app-dialog-control--nav app-dialog-control--primary"
              >
                {primaryActionLabel}
              </button>
            </div>
          </div>
            {tagLabel ? (
              <div className="grid grid-cols-[minmax(7rem,8.75rem)_minmax(0,1fr)] items-center gap-3">
                <label htmlFor={`${id}-tag`} className="text-[1.22rem] font-semibold tracking-wide leading-none" style={{ color: 'var(--app-text-secondary)' }}>
                  {tagLabel}
                </label>
                <input
                  id={`${id}-tag`}
                  type="text"
                  value={tag}
                  onChange={(event) => setTag(event.target.value)}
                  maxLength={32}
                  className="h-[3.6rem] w-full rounded-[1rem] border px-5 text-[1.3rem] font-semibold placeholder:text-white/30 focus:outline-none"
                  style={{
                    borderColor: 'var(--app-border)',
                    backgroundColor: 'var(--app-surface-inset)',
                    color: 'var(--app-text-primary)',
                  }}
                />
              </div>
            ) : null}

            {showColorPicker ? (
              <div className="grid grid-cols-[8.5rem_minmax(0,1fr)] items-center gap-3 pt-1">
                <label className="text-[1.05rem] font-semibold tracking-wide leading-none" style={{ color: 'var(--app-text-secondary)' }}>
                  Colour
                </label>
                <PaletteSwatchSelector
                  value={selectedColor}
                  onChange={setSelectedColor}
                  colors={contextPalette}
                  ariaLabel={`${title} colour options`}
                  optionLabel={title.toLowerCase()}
                />
              </div>
            ) : null}
          </div>
      </div>
    </div>
  );
}
