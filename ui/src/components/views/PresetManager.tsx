import { ManagerDecisionDialog, useManagerDecision } from './models/manager/ManagerDecisionDialog';
import { displayManagerName, songsUsingPreset } from './models/manager/managerReferences';
import { ManagerInfoSwitcher } from './models/manager/ManagerInfoSwitcher';
import { ManagerInfoGrid } from './models/manager/ManagerInfoGrid';
import { ManagerWarningBand } from './models/manager/ManagerWarning';
/**
 * Overview: This file defines part of the components/views/PresetManager.tsx module used by the app UI/runtime.
 */
import { useState, useEffect, useMemo, useRef } from 'react';
import { CircuitBoard, Folder, SlidersHorizontal, Trash2 } from 'lucide-react';
import {
  SongManager,
  type SongManagerLibrarySong,
  type SongManagerSetlistPlayRequest,
} from './SongManager';
import { BankManager } from './BankManager';
import { PresetManagerHomeScreen } from './PresetManagerHomeScreen';
import { ToneLibrary } from './models/library/ToneLibrary';
import { EffectSettingsManagerPage } from './models/effect-settings/EffectSettingsManagerPage';
import { connectHoustonApi, type HoustonApi } from '../../lib/houstonApi';
import { timestampForSort } from '../../lib/sortTimestamps';
import { presetSurfaceStyle, normaliseHexColor, paletteColor } from '../../lib/colorPalettes';
import {
  type SongTapeAttachment,
} from '../../lib/songPluginState';
import {
  buildManagerEntries,
  ManagerNavbarControls,
  NameEntryModal,
  nextDuplicateName,
  normaliseManagerPath,
  SwipeScrollViewport,
  relativeDirectoryForPath,
} from './models/manager/managerBrowser';
import {
  ManagerFootswitchHintOverlay,
  ManagerFootswitchTileFrame,
  useManagerFootswitchNavigation,
  type ManagerFootswitchTile,
} from '../../lib/managerFootswitchNavigation';

// Type contract: describes structured data used by this module.
interface Preset {
  id: string;
  path: string;
  relativePath: string;
  name: string;
  bank: string;
  pedals: number;
  realPedals: number | null;
  virtualEffects: number | null;
  virtualLoops: Array<{ id: number; position: string | null }> | null;
  tags: string[];
  color: string;
  tag?: string;
  createdAt?: string;
  resourceIssues: PresetResourceIssue[];
  looperEnabled: boolean;
}

interface PresetResourceIssue {
  kind: 'nam' | 'pedalboard' | string;
  name: string;
  path: string;
  status: 'missing' | 'inactive' | string;
}

// Type contract: describes structured data used by this module.
interface SongPreset {
  id: number;
  name: string;
  description: string;
  color: string;
}

// Type contract: describes structured data used by this module.
interface Song {
  id: string;
  name: string;
  presets: SongPreset[];
  deletedSlots: Set<number>;
}

// Type contract: describes structured data used by this module.
interface PresetManagerProps {
  looperActive?: boolean;
  onCreatePreset: (presetPath?: string, options?: { chooseTemplate?: boolean }) => void;
  onPresetActivate?: (preset: { path: string; name: string; color: string; tag?: string }) => void;
  onCreateSong?: () => void;
  onCreateSetlist?: () => void;
  onOpenSetlistManager?: () => void;
  onOpenCapture?: () => void;
  unreadCaptures?: number;
  onOpenPedalboard?: () => void;
  onSongDetailChange?: (isInDetail: boolean) => void;
  onModeChange?: (showModeSelector: boolean) => void;
  onManagerPageChange?: (page: 'home' | 'preset' | 'song' | 'effect' | 'nam') => void;
  onSongActivate?: (song: { id: string; name: string; artist?: string; tag?: string; color?: string; presets: { id: number; name: string; description: string; color: string; path?: string }[]; deletedSlots: Set<number>; defaultPresetSlot?: number; tape?: SongTapeAttachment }) => void;
  onSongManagerSetlistPlay?: (request: SongManagerSetlistPlayRequest) => void;
  onSongLibraryChange?: (songs: SongManagerLibrarySong[]) => void;
  onPersistSongLibrary?: (songs: SongManagerLibrarySong[]) => Promise<SongManagerLibrarySong[] | null>;
  onPresetDeleted?: (presetPath: string) => void;
  savedSongs?: SongManagerLibrarySong[];
  modeRequest?: {
    token: number;
    mode: 'preset' | 'song' | 'effect';
  } | null;
}

// Type contract: describes structured data used by this module.
interface ApiPreset {
  id: string;
  path: string;
  relativePath?: string;
  name: string;
  pedals?: number;
  tags?: unknown;
  managerSummary?: { realPedals?: unknown; virtualEffects?: unknown; virtualLoops?: unknown };
  createdAt?: string;
  creation_time?: string;
  color?: string;
  tag?: string;
  metadata?: Record<string, unknown>;
  resourceStatus?: {
    issues?: unknown[];
  };
}

// Shared constants keep reusable configuration in one place.
type PresetManagerSortBy = 'createdAt' | 'name' | 'tag' | 'pedals' | 'bank';
type PresetManagerSortDirection = 'asc' | 'desc';

function defaultPresetManagerSortDirection(sortBy: PresetManagerSortBy): PresetManagerSortDirection {
  return sortBy === 'createdAt' || sortBy === 'pedals' ? 'desc' : 'asc';
}

function presetManagerSortDirectionLabel(
  sortBy: PresetManagerSortBy,
  sortDirection: PresetManagerSortDirection,
): string {
  if (sortBy === 'createdAt') {
    return sortDirection === 'desc' ? 'Newest' : 'Oldest';
  }

  if (sortBy === 'pedals') {
    return sortDirection === 'desc' ? 'High-Low' : 'Low-High';
  }
  return sortDirection === 'desc' ? 'Z-A' : 'A-Z';
}

/**
 * Handle hashColorIndex behavior for this module.
 */
function hashColorIndex(key: string): number {
  let hash = 0;
  for (let i = 0; i < key.length; i += 1) {
    hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
  }
  return hash % 5;
}

function presetRelativePath(source: ApiPreset, index: number): string {
  const fallbackStem = source.id || source.name || `preset-${index + 1}`;
  const rawRelativePath = typeof source.relativePath === 'string' ? normaliseManagerPath(source.relativePath) : '';

  if (rawRelativePath) {
    const collapsedBundlePath = rawRelativePath.replace(/\/preset\.json$/i, '.json');
    return collapsedBundlePath || `${fallbackStem}.json`;
  }

  if (typeof source.path === 'string' && source.path.trim()) {
    const normalisedPath = source.path.replace(/\\/g, '/');
    const bundleMatch = normalisedPath.match(/\/presets\/(.+)\/preset\.json$/i);
    if (bundleMatch?.[1]) {
      return `${bundleMatch[1]}.json`;
    }
  }

  return `${fallbackStem}.json`;
}

/**
 * Handle toPreset behavior for this module.
 */
function toPreset(source: ApiPreset, index: number): Preset {
  const metadata = source.metadata && typeof source.metadata === 'object' ? source.metadata : {};
  const tag = typeof source.tag === 'string'
    ? source.tag
    : typeof (metadata as Record<string, unknown>).tag === 'string'
      ? String((metadata as Record<string, unknown>).tag)
      : undefined;
  const colorFromMetadata = typeof source.color === 'string'
    ? source.color
    : typeof (metadata as Record<string, unknown>).color === 'string'
      ? String((metadata as Record<string, unknown>).color)
      : undefined;
  const createdAt =
    typeof source.createdAt === 'string' && source.createdAt.trim()
      ? source.createdAt
      : typeof (metadata as Record<string, unknown>).created_at === 'string' && String((metadata as Record<string, unknown>).created_at).trim()
        ? String((metadata as Record<string, unknown>).created_at)
        : typeof (metadata as Record<string, unknown>).createdAt === 'string' && String((metadata as Record<string, unknown>).createdAt).trim()
          ? String((metadata as Record<string, unknown>).createdAt)
          : typeof source.creation_time === 'string' && source.creation_time.trim()
            ? source.creation_time
      : undefined;
  const resourceIssues = Array.isArray(source.resourceStatus?.issues)
    ? source.resourceStatus.issues.flatMap((issue) => {
        if (!issue || typeof issue !== 'object') {
          return [];
        }
        const entry = issue as Record<string, unknown>;
        if (typeof entry.kind !== 'string' || typeof entry.name !== 'string' || typeof entry.status !== 'string') {
          return [];
        }
        return [{
          kind: entry.kind,
          name: entry.name,
          path: typeof entry.path === 'string' ? entry.path : '',
          status: entry.status,
        }];
      })
    : [];
  const summary = source.managerSummary;
  const realPedals = typeof summary?.realPedals === 'number' ? summary.realPedals : null;
  const virtualEffects = typeof summary?.virtualEffects === 'number' ? summary.virtualEffects : null;
  const virtualLoops = Array.isArray(summary?.virtualLoops)
    ? summary.virtualLoops.flatMap((item: unknown) => {
        if (!item || typeof item !== 'object') return [];
        const loop = item as Record<string, unknown>;
        if (loop.enabled !== true || (loop.id !== 1 && loop.id !== 2)) return [];
        return [{ id: loop.id, position: typeof loop.position === 'string' ? loop.position : null }];
      })
    : null;
  const tags = Array.isArray(source.tags)
    ? source.tags.filter((value): value is string => typeof value === 'string' && Boolean(value.trim()))
    : tag?.trim() ? [tag] : [];
  const bank = String.fromCharCode(65 + (index % 26));

  return {
    id: source.path || source.id || source.name || `preset-${index + 1}`,
    path: source.path,
    relativePath: presetRelativePath(source, index),
    name: source.name || `Preset ${index + 1}`,
    bank,
    pedals: realPedals ?? 0,
    realPedals,
    virtualEffects,
    virtualLoops,
    tags,
    color: normaliseHexColor(
      colorFromMetadata,
      paletteColor('preset', hashColorIndex(source.path || source.id || source.name || String(index))),
    ),
    tag,
    createdAt,
    resourceIssues,
    looperEnabled: metadata.recorder_enabled === true,
  };
}

function presetResourceWarning(issues: PresetResourceIssue[]): string {
  if (issues.length === 0) {
    return '';
  }
  const missing = issues.filter((issue) => issue.status === 'missing');
  const inactive = issues.filter((issue) => issue.status === 'inactive');
  const parts: string[] = [];
  if (missing.length > 0) {
    parts.push(`Missing ${missing.map((issue) => `${issue.kind === 'nam' ? 'NAM' : 'Pedalboard'}: ${issue.name}`).join(', ')}`);
  }
  if (inactive.length > 0) {
    parts.push(`Not active: ${inactive.map((issue) => issue.name).join(', ')}`);
  }
  return parts.join(' · ');
}

/**
 * Handle PresetManager behavior for this module.
 */
export function PresetManager({
  looperActive = false,
  onCreatePreset,
  onPresetActivate,
  onCreateSong,
  onCreateSetlist,
  onOpenSetlistManager,
  onOpenCapture,
  unreadCaptures,
  onOpenPedalboard,
  onSongDetailChange,
  onModeChange,
  onManagerPageChange,
  onSongActivate,
  onSongManagerSetlistPlay,
  onSongLibraryChange,
  onPersistSongLibrary,
  onPresetDeleted,
  savedSongs,
  modeRequest = null,
}: PresetManagerProps) {
  const [presets, setPresets] = useState<Preset[]>([]);
  const decision = useManagerDecision();

  const [sortBy, setSortBy] = useState<PresetManagerSortBy>('createdAt');
  const [sortDirection, setSortDirection] = useState<PresetManagerSortDirection>(
    defaultPresetManagerSortDirection('createdAt'),
  );
  const [showBanks, setShowBanks] = useState(false);
  const [managerMode, setManagerMode] = useState<'preset' | 'song' | 'effect' | 'nam' | null>(null);
  // Local state drives reactive UI updates when values change.
  const [showModeSelector, setShowModeSelector] = useState(true);
  const [showCreateModal, setShowCreateModal] = useState(false);
  // Local state drives reactive UI updates when values change.
  const [searchQuery, setSearchQuery] = useState('');
  const [, setApiStatus] = useState<string>('');
  const [isPresetLibraryLoading, setIsPresetLibraryLoading] = useState(true);
  const [presetLoadError, setPresetLoadError] = useState<string | null>(null);
  const [currentPresetPath, setCurrentPresetPath] = useState('');
  const [isSongManagerDetail, setIsSongManagerDetail] = useState(false);
  const apiClientRef = useRef<HoustonApi | null>(null);
  const lastAppliedModeRequestRef = useRef<number>(0);
  const presetRefreshRequestRef = useRef(0);
  const presetRefreshPromiseRef = useRef<Promise<void> | null>(null);
  const deletingPresetPathsRef = useRef<Set<string>>(new Set());
  const [deletingPresetPaths, setDeletingPresetPaths] = useState<Set<string>>(() => new Set());

  const getApiClient = async (): Promise<HoustonApi | null> => {
    if (apiClientRef.current) {
      return apiClientRef.current;
    }
    const api = await connectHoustonApi();
    apiClientRef.current = api;
    return api;
  };

  const refreshPresets = (): Promise<void> => {
    // A scan may exceed the polling interval. Share the pending request so
    // later polls cannot invalidate every result or fill the storage queue.
    if (presetRefreshPromiseRef.current) return presetRefreshPromiseRef.current;
    const promise = (async () => {
      const requestId = ++presetRefreshRequestRef.current;
      setIsPresetLibraryLoading(true);
      setPresetLoadError(null);
      const api = await getApiClient();
      if (!api) throw new Error('Backend unavailable');

      const response = await api.listPresets();
      if (requestId !== presetRefreshRequestRef.current) return;
      if (!response.ok || !Array.isArray(response.presets)) {
        throw new Error(response.error ?? 'Unable to load presets');
      }
      const parsed = response.presets
        .filter((entry): entry is ApiPreset => Boolean(entry && typeof entry === 'object'))
        .map((entry, index) => toPreset(entry, index));
      setPresets(parsed);
      setApiStatus(parsed.length > 0 ? `${parsed.length} presets synced` : 'No presets yet');
    })().catch((error) => {
      const message = error instanceof Error ? error.message : String(error);
      setPresetLoadError(message);
      setApiStatus(`Preset load failed: ${message}`);
      // Keep the last successful library visible on transient failures.
    }).finally(() => {
      presetRefreshPromiseRef.current = null;
      setIsPresetLibraryLoading(false);
    });
    presetRefreshPromiseRef.current = promise;
    return promise;
  };

  // Side effects keep timers, subscriptions, and external data in sync.
  useEffect(() => {
    if (managerMode !== 'preset' || showModeSelector) return;
    const refresh = () => {
      if (document.visibilityState !== 'visible') {
        return;
      }
      refreshPresets().catch((error) => {
        setApiStatus(`Preset load failed: ${error instanceof Error ? error.message : String(error)}`);
      });
    };
    refresh();
    const timer = window.setInterval(refresh, 5000);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [managerMode, showModeSelector]);

  const presetBrowserState = buildManagerEntries(
    presets.map((preset) => ({
      ...preset,
      relativePath: preset.relativePath,
      subtitle: `${preset.pedals} pedals • Bank ${preset.bank}`,
      badge: preset.bank,
      accentClass: preset.color,
    })),
    currentPresetPath,
    searchQuery,
  );
  const sortedPresetFiles = [...presetBrowserState.files].sort((left, right) => {
    let comparison = 0;

    if (sortBy === 'createdAt') {
      comparison = timestampForSort(left.createdAt) - timestampForSort(right.createdAt);
    } else if (sortBy === 'name') {
      comparison = left.name.localeCompare(right.name);
    } else if (sortBy === 'tag') {
      comparison = (left.tag ?? '').localeCompare(right.tag ?? '');
    } else if (sortBy === 'pedals') {
      comparison = left.pedals - right.pedals;
    } else {
      comparison = left.bank.localeCompare(right.bank);
    }

    const directed = sortDirection === 'asc' ? comparison : -comparison;
    if (directed !== 0) {
      return directed;
    }

    return left.name.localeCompare(right.name);
  });
  const presetEntries = [...presetBrowserState.directories, ...sortedPresetFiles];
  const handleCreatePreset = () => {
    setShowCreateModal(true);
  };

  const handleConfirmCreate = ({ name, tag, color }: { name: string; tag: string; color?: string }) => {
    if (!name.trim()) {
      return;
    }

    (async () => {
      const api = await getApiClient();
      if (!api) {
        setApiStatus('Cannot create preset: backend unavailable');
        return;
      }

      const response = await api.createPresetAt(name.trim(), currentPresetPath);
      if (!response.ok || typeof response.path !== 'string') {
        setApiStatus(`Create preset failed: ${response.error ?? 'Unknown error'}`);
        return;
      }

      if (response.preset && typeof response.preset === 'object') {
        const metadata =
          response.preset.metadata && typeof response.preset.metadata === 'object'
            ? { ...response.preset.metadata }
            : {};
        const enrichedPreset = {
          ...response.preset,
          color: color ?? paletteColor('preset', presets.length),
          tag: tag.trim(),
          schema_version: '1.1',
          metadata: {
            ...metadata,
            tag: tag.trim(),
          },
        };
        await api.savePreset(enrichedPreset, response.path);
      }

      await refreshPresets();
      onCreatePreset(response.path, { chooseTemplate: true });
      setShowCreateModal(false);
    })().catch((error) => {
      setApiStatus(`Create preset failed: ${error instanceof Error ? error.message : String(error)}`);
    });
  };

  const handleDuplicatePreset = (preset: Preset) => {
    (async () => {
      const api = await getApiClient();
      if (!api) {
        setApiStatus('Cannot duplicate preset: backend unavailable');
        return;
      }

      const duplicateDirectory = relativeDirectoryForPath(preset.relativePath);
      const duplicateName = nextDuplicateName(
        preset.name,
        presets
          .filter((entry) => relativeDirectoryForPath(entry.relativePath) === duplicateDirectory)
          .map((entry) => entry.name),
      );
      const createResponse = await api.createPresetAt(duplicateName, duplicateDirectory);
      if (!createResponse.ok || typeof createResponse.path !== 'string') {
        setApiStatus(`Duplicate failed: ${createResponse.error ?? 'Unknown error'}`);
        return;
      }

      const loadResponse = await api.loadPreset(preset.path);
      if (!loadResponse.ok || !loadResponse.preset) {
        setApiStatus(`Duplicate failed: ${loadResponse.error ?? 'Unable to load source preset'}`);
        return;
      }

      await api.savePreset({
        ...loadResponse.preset,
        name: duplicateName,
        metadata: {
          ...(typeof loadResponse.preset.metadata === 'object' && loadResponse.preset.metadata !== null
            ? loadResponse.preset.metadata
            : {}),
          name: duplicateName,
        },
      }, createResponse.path);
      await refreshPresets();
      setApiStatus('Preset duplicated');
    })().catch((error) => {
      setApiStatus(`Duplicate failed: ${error instanceof Error ? error.message : String(error)}`);
    });
  };

  const runWithPresetWarning = (preset: Preset, action: () => void) => {
    if (!preset.resourceIssues.length) { action(); return; }
    const boardIssues = preset.resourceIssues.filter((issue) => issue.kind === 'pedalboard');
    const fileIssues = preset.resourceIssues.filter((issue) => issue.kind !== 'pedalboard');
    const description = boardIssues.length
      ? 'This Preset Was Set Up With A Different Saved Pedalboard Wiring'
      : 'This Preset Needs A File That This Device No Longer Has';
    const details = [
      ...(boardIssues.length && fileIssues.length ? ['This Preset Needs A File That This Device No Longer Has'] : []),
      ...preset.resourceIssues.map((issue) => `${issue.kind === 'pedalboard' ? 'Pedalboard' : issue.kind === 'nam' ? 'NAM' : 'File'}: ${issue.kind === 'pedalboard' ? issue.name : displayManagerName(issue.name)}${issue.status === 'inactive' ? ' (Not Active)' : ' (Missing)'}`),
    ];
    decision.warn(preset.name, description, details, action);
  };

  const handleEditPreset = (preset: Preset) => {
    if (looperActive && !preset.looperEnabled) return;
    runWithPresetWarning(preset, () => onCreatePreset(preset.path));
  };

  const handleActivatePreset = (preset: Preset) => {
    if (looperActive && !preset.looperEnabled) return;
    if (!deletingPresetPathsRef.current.has(preset.path)) {
      runWithPresetWarning(preset, () => onPresetActivate?.(preset));
    }
  };

  const handleDeletePreset = (preset: Preset) => {
    if (deletingPresetPathsRef.current.has(preset.path)) {
      return;
    }
    // Invalidate any poll that began before this delete. Its stale listing must
    // not make this card reappear while the delete is being committed.
    presetRefreshRequestRef.current += 1;
    deletingPresetPathsRef.current.add(preset.path);
    setDeletingPresetPaths((current) => new Set(current).add(preset.path));
    (async () => {
      const api = await getApiClient();
      if (!api) {
        setApiStatus('Cannot delete preset: backend unavailable');
        return;
      }

      const response = await api.deletePreset(preset.path);
      if (!response.ok) {
        setApiStatus(`Delete failed: ${response.error ?? 'Unknown error'}`);
        return;
      }

      onPresetDeleted?.(preset.path);
      await refreshPresets();
    })().catch((error) => {
      setApiStatus(`Delete failed: ${error instanceof Error ? error.message : String(error)}`);
    }).finally(() => {
      deletingPresetPathsRef.current.delete(preset.path);
      setDeletingPresetPaths((current) => {
        const next = new Set(current);
        next.delete(preset.path);
        return next;
      });
    });
  };
  const requestDeletePreset = (preset: Preset) => {
    if (deletingPresetPathsRef.current.has(preset.path)) return;
    decision.remove(preset.name, 'Songs', () => handleDeletePreset(preset), async () => {
      const api = await getApiClient();
      if (!api) throw new Error('Backend unavailable');
      const response = await api.loadSongLibrary();
      if (!response.ok || !Array.isArray(response.songs)) throw new Error('Unable to load songs');
      return songsUsingPreset(response.songs, preset.path);
    });
  };
  const presetFootswitchTiles = useMemo<ManagerFootswitchTile[]>(() => (
    presetEntries.map((entry) => (
      entry.kind === 'directory'
        ? {
          id: `preset-manager-${entry.id}`,
          label: entry.name,
          onSelect: () => setCurrentPresetPath(entry.relativePath),
        }
        : {
          id: `preset-manager-${entry.id}`,
          label: entry.name,
          onSelect: () => handleActivatePreset(entry),
          onAction1: () => handleEditPreset(entry),
          onAction2: () => handleDuplicatePreset(entry),
        }
    ))
  ), [handleActivatePreset, handleDuplicatePreset, handleEditPreset, presetEntries]);
  const presetFootswitchNav = useManagerFootswitchNavigation({
    active: managerMode === 'preset' &&
      !showModeSelector &&
      !showCreateModal &&
      !decision.decision,
    scope: `preset-manager-${currentPresetPath}-${searchQuery}-${sortBy}-${sortDirection}`,
    tiles: presetFootswitchTiles,
    labels: ['Edit', 'Duplicate', 'Left', 'Open', 'Right'],
  });

  // Notify parent when mode selector state changes
  useEffect(() => {
    if (onModeChange) {
      // Pass true when NOT showing mode selector (i.e., in a specific mode)
      onModeChange(!showModeSelector);
    }
  }, [showModeSelector, onModeChange]);

  useEffect(() => {
    if (!onManagerPageChange) {
      return;
    }
    if (showModeSelector || !managerMode) {
      onManagerPageChange('home');
      return;
    }
    onManagerPageChange(managerMode);
  }, [managerMode, onManagerPageChange, showModeSelector]);

  useEffect(() => {
    if (!modeRequest) {
      return;
    }
    if (modeRequest.token <= lastAppliedModeRequestRef.current) {
      return;
    }
    lastAppliedModeRequestRef.current = modeRequest.token;
    setManagerMode(modeRequest.mode);
    setShowModeSelector(false);
    setIsSongManagerDetail(false);
  }, [modeRequest]);

  // Register back handler for the sidebar
  useEffect(() => {
    (window as any).__presetManagerBackHandler = () => {
      setShowModeSelector(true);
      setManagerMode(null);
      setIsSongManagerDetail(false);
    };
    // Render the UI tree for the current state and props.
    return () => {
      delete (window as any).__presetManagerBackHandler;
    };
  }, []);

  // Render the UI tree for the current state and props.
  const isSongEditorFullscreen = managerMode === 'song' && !showModeSelector && isSongManagerDetail;

  return (
    <div className={`h-full flex flex-col ${isSongEditorFullscreen || showModeSelector ? 'p-0 gap-0' : 'p-3 gap-4'}`}>
      <ManagerDecisionDialog state={decision} />
      {/* Mode Selection - Full Screen Below Header */}
      {showBanks && <BankManager onClose={() => setShowBanks(false)} onEdit={path => onCreatePreset(path)}
        onSelect={snapshot => { setShowBanks(false); onPresetActivate?.(snapshot); }} />}
      {showModeSelector && !showBanks && (
        <PresetManagerHomeScreen
          unreadCaptures={unreadCaptures}
          onOpenCapture={() => onOpenCapture?.()}
          onOpenBankManager={() => setShowBanks(true)}
          onOpenPresetManager={() => {
            setManagerMode('preset');
            setShowModeSelector(false);
          }}
          onOpenSongManager={() => {
            setManagerMode('song');
            setShowModeSelector(false);
          }}
          onOpenSetlistManager={() => {
            onOpenSetlistManager?.();
          }}
          onOpenPedalboard={() => {
            onOpenPedalboard?.();
          }}
          onOpenNamLibrary={() => {
            setManagerMode('nam');
            setShowModeSelector(false);
          }}
          onCreatePreset={() => onCreatePreset()}
          onCreateSong={() => onCreateSong?.()}
          onCreateSetlist={() => onCreateSetlist?.()}
        />
      )}

      {managerMode === 'nam' && !showModeSelector && <ToneLibrary />}

      {/* Preset Manager Content */}
      {managerMode === 'preset' && !showModeSelector && (
        <div className="flex-1 flex flex-col gap-4 min-h-0" data-footswitch-manager-scope="manager">
          {presetEntries.length === 0 ? (
            <div className="flex-1 rounded-3xl border border-dashed border-white/10 bg-black/20 flex items-center justify-center">
              <div className="text-center">
                <Folder className="w-14 h-14 text-white/20 mx-auto mb-4" />
                <h3 className="text-2xl font-bold text-white/60 mb-2">
                  {isPresetLibraryLoading ? 'Loading Presets…' : presetLoadError ? 'Unable to Load Presets' : searchQuery ? 'No Matching Presets' : 'This Folder Is Empty'}
                </h3>
                <p className="text-sm text-white/35">
                  {isPresetLibraryLoading ? 'Reading your preset library.' : presetLoadError ?? (searchQuery ? 'Try a different search term.' : 'Create a preset or open another folder.')}
                </p>
                {presetLoadError && !isPresetLibraryLoading ? (
                  <button type="button" onClick={() => void refreshPresets()} className="mt-4 rounded-xl border border-white/20 px-5 py-3">Retry</button>
                ) : null}
              </div>
            </div>
          ) : (
            <div className="flex-1 min-h-0">
              <SwipeScrollViewport direction="horizontal" nativeTouchScroll className="h-full min-w-0">
                <div className="flex h-full items-stretch gap-4 pr-1">
                  {presetEntries.map((entry) =>
                    entry.kind === 'directory' ? (
                      <ManagerFootswitchTileFrame
                        key={entry.id}
                        id={`preset-manager-${entry.id}`}
                        nav={presetFootswitchNav}
                        className="aspect-square h-full shrink-0"
                      >
                        <button
                          onClick={() => setCurrentPresetPath(entry.relativePath)}
                          data-footswitch-primary-action="true"
                          className="h-full w-full rounded-3xl border border-white/10 bg-black/40 backdrop-blur-xl p-6 text-left hover:border-[#ff9500]/40 hover:bg-white/5 transition-all flex flex-col justify-between"
                        >
                          <div className="w-14 h-14 rounded-2xl bg-[#ff9500]/15 text-[#ff9500] flex items-center justify-center mb-6">
                            <Folder className="w-7 h-7" />
                          </div>
                          <div>
                            <h3 className="text-xl font-bold text-white">{entry.name}</h3>
                            <p className="text-sm text-white/45 mt-1">{entry.badge} items</p>
                          </div>
                        </button>
                      </ManagerFootswitchTileFrame>
                    ) : (
                      <ManagerFootswitchTileFrame
                        key={entry.id}
                        id={`preset-manager-${entry.id}`}
                        nav={presetFootswitchNav}
                        className="aspect-square h-full shrink-0"
                      >
                        <div
                          className="h-full rounded-3xl border border-white/10 bg-black/40 backdrop-blur-xl overflow-hidden hover:border-[#ff9500]/40 transition-all flex flex-col"
                          style={looperActive && !entry.looperEnabled ? { filter: 'grayscale(1)', opacity: 0.4 } : undefined}
                        >
                          <button
                            type="button"
                            onClick={() => handleActivatePreset(entry)}
                            data-footswitch-primary-action="true"
                            disabled={deletingPresetPaths.has(entry.path) || (looperActive && !entry.looperEnabled)}
                            aria-label={`Load ${entry.name}${entry.resourceIssues.length ? `. ${presetResourceWarning(entry.resourceIssues)}` : ''}`}
                            title={entry.resourceIssues.length ? presetResourceWarning(entry.resourceIssues) : undefined}
                            className="flex-[2_1_0] min-h-0 text-left flex flex-col items-stretch transition-colors hover:bg-white/5 disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            <div className="flex min-h-0 flex-1 items-center px-6 py-3"><h3 className="line-clamp-2 text-[2.625rem] font-semibold leading-tight text-white/90">{entry.name}</h3></div>

                          </button>
                          <ManagerInfoSwitcher
                            key={presetResourceWarning(entry.resourceIssues)}
                            name={entry.name}
                            infoStyle={presetSurfaceStyle(entry.color)}
                            warning={(() => {
                              const missing = entry.resourceIssues.filter((issue) => issue.status === 'missing');
                              const relevant = missing.length ? missing : entry.resourceIssues.filter((issue) => issue.status === 'inactive');
                              const first = relevant[0];
                              return first ? <ManagerWarningBand label={missing.length ? `Missing ${first.kind === 'nam' ? 'NAM' : 'Pedalboard'}` : 'Resource Not Active'} name={first.name} more={relevant.length > 1} /> : undefined;
                            })()}
                            info={<ManagerInfoGrid cells={[
                              { label: `Real Pedals: ${entry.realPedals ?? 'Unknown'}`, content: <><CircuitBoard aria-hidden="true" className="h-6 w-6 shrink-0" /><span>Real: {entry.realPedals ?? '—'}</span></> },
                              { label: `Virtual Effects: ${entry.virtualEffects ?? 'Unknown'}`, content: <><SlidersHorizontal aria-hidden="true" className="h-6 w-6 shrink-0" /><span>FX: {entry.virtualEffects ?? '—'}</span></> },
                              { label: `Virtual Loops: ${entry.virtualLoops === null ? 'Unknown' : entry.virtualLoops.length === 0 ? 'None' : entry.virtualLoops.map((loop) => `V${loop.id}${loop.position ? ` ${loop.position.replace(/-(pre|mid|post)$/, (_, position: string) => ` ${position[0].toUpperCase()}${position.slice(1)}`)}` : ' On'}`).join(' · ')}`, content: <span className="max-h-full overflow-y-auto">{entry.virtualLoops === null ? 'V1 / V2: —' : entry.virtualLoops.length === 0 ? 'V1 / V2: Off' : entry.virtualLoops.map((loop) => `V${loop.id}${loop.position ? ` ${loop.position.replace(/-(pre|mid|post)$/, (_, position: string) => ` ${position[0].toUpperCase()}${position.slice(1)}`)}` : ' On'}`).join(' · ')}</span> },
                              { label: `Tags: ${entry.tags.length ? entry.tags.join(', ') : 'None'}`, content: <span className="max-h-full overflow-y-auto break-words">{entry.tags.length ? `Tags: ${entry.tags.join(', ')}` : 'No Tags'}</span> },
                            ]} />}
                          />
                          <div className="mt-auto flex min-h-0 flex-1 border-t border-white/10">
                            <button
                              data-no-swipe="true"
                              onClick={() => handleEditPreset(entry)}
                              disabled={deletingPresetPaths.has(entry.path) || (looperActive && !entry.looperEnabled)}
                              className="h-full min-w-0 flex-1 rounded-none rounded-bl-3xl bg-white/5 text-[1.75rem] font-semibold leading-none text-white/80 transition-all hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-40"
                            >
                              Edit
                            </button>
                            <button
                              data-no-swipe="true"
                              onClick={() => requestDeletePreset(entry)}
                              disabled={deletingPresetPaths.has(entry.path)}
                              aria-label={deletingPresetPaths.has(entry.path) ? `Deleting ${entry.name}` : `Delete ${entry.name}`}
                              className="flex h-full aspect-square shrink-0 items-center justify-center rounded-none bg-[#b91c1c] text-white transition-all hover:brightness-110 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white disabled:cursor-not-allowed disabled:opacity-40"
                            >
                              <Trash2 aria-hidden="true" className="h-9 w-9" />
                            </button>
                            <button
                              data-no-swipe="true"
                              onClick={() => handleDuplicatePreset(entry)}
                              disabled={deletingPresetPaths.has(entry.path)}
                              className="h-full min-w-0 flex-1 rounded-none rounded-br-3xl bg-white/5 text-[1.75rem] font-semibold leading-none text-white/80 transition-all hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-40"
                            >
                              Duplicate
                            </button>
                          </div>
                        </div>
                      </ManagerFootswitchTileFrame>
                    ),
                  )}
                </div>
              </SwipeScrollViewport>
            </div>
          )}

          <ManagerNavbarControls
            id="preset-manager"
            searchQuery={searchQuery}
            onSearchQueryChange={setSearchQuery}
            sortBy={sortBy}
            sortDirection={sortDirection}
            sortDirectionLabel={presetManagerSortDirectionLabel(sortBy, sortDirection)}
            sortOptions={[
              { value: 'createdAt', label: 'Sort: Date Added' },
              { value: 'name', label: 'Sort: Name' },
              { value: 'tag', label: 'Sort: Tag' },
              { value: 'pedals', label: 'Sort: Pedal Count' },
              { value: 'bank', label: 'Sort: Bank' },
            ]}
            onSortByChange={(value) => {
              const nextSortBy = value as PresetManagerSortBy;
              setSortBy(nextSortBy);
              setSortDirection(defaultPresetManagerSortDirection(nextSortBy));
            }}
            onToggleSortDirection={() => setSortDirection((current) => (current === 'asc' ? 'desc' : 'asc'))}
            onCreate={handleCreatePreset}
            createLabel="Create preset"
            searchPlaceholder="Search presets by name or tag..."
          />
          <ManagerFootswitchHintOverlay nav={presetFootswitchNav} />
        </div>
      )}

      {/* Song Manager Content */}
      {managerMode === 'song' && !showModeSelector && (
        <SongManager
          onCreatePreset={onCreatePreset}
          onSongDetailChange={(isInDetail) => {
            setIsSongManagerDetail(isInDetail);
            onSongDetailChange?.(isInDetail);
          }}
          onSongActivate={onSongActivate}
          onPlaySetlistInJam={onSongManagerSetlistPlay}
          onLibraryChange={onSongLibraryChange}
          onPersistSongLibrary={onPersistSongLibrary}
          savedSongs={savedSongs}
        />
      )}

      {managerMode === 'effect' && !showModeSelector && (
        <EffectSettingsManagerPage embedded />
      )}

      <NameEntryModal
        open={showCreateModal}
        title="Create Preset"
        subtitle="Create a new preset entry."
        confirmLabel="Create Preset"
        nameLabel="Preset Name"
        tagLabel="Tag"
        showColorPicker
        colorContext="preset"
        colorDefaultIndex={presets.length}
        initialName="New Preset"
        onConfirm={handleConfirmCreate}
        onClose={() => setShowCreateModal(false)}
      />
    </div>
  );
}
