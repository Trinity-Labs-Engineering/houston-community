import { ManagerDecisionDialog, useManagerDecision } from './models/manager/ManagerDecisionDialog';
import { displayManagerName, presetPathKey, setlistsUsingSong } from './models/manager/managerReferences';
import { ManagerWarningBand } from './models/manager/ManagerWarning';
import { normaliseJamFootswitchMode } from '../../lib/jamFootswitchMode';
/**
 * Overview: This file defines part of the components/views/SongManager.tsx module used by the app UI/runtime.
 */
import { normaliseJamUtilityAction } from '../../lib/jamUtilities';
import {
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  useState,
  useEffect,
  useMemo,
  useRef,
  useCallback,
} from 'react';
import { Trash2, Folder, Search } from 'lucide-react';
import { connectHoustonApi, type HoustonApi } from '../../lib/houstonApi';
import {
  EMPTY_COLOR,
  normaliseHexColor,
  paletteColor,
  useColorPaletteConfig,
} from '../../lib/colorPalettes';
import {
  normaliseSongTapeAttachment,
  type SongTapeAttachment,
} from '../../lib/songPluginState';
import { SongEditor } from './SongEditor';
import { PaletteSettingsDialog } from './models/ui/PaletteSettingsDialog';
import { SongLibraryCard } from './models/library/SongLibraryCard';
import {
  ManagerNavbarControls,
  NameEntryModal,
  SwipeScrollViewport,
  collectUniqueTags,
  buildManagerEntries,
  nextDuplicateName,
  relativeDirectoryForPath,
  slugifyName,
} from './models/manager/managerBrowser';
import {
  createEmptySongPresets,
  compareSongLibraryEntries,
  defaultSongLibrarySortDirection,
  songLibrarySortDirectionLabel,
  defaultPresetSlotForSong,
  type Song,
  type SongLibrarySortBy,
  type SongLibrarySortDirection,
  type SongPreset,
} from './models/song-editor/songModels';
import {
  ManagerFootswitchHintOverlay,
  ManagerFootswitchTileFrame,
  useManagerFootswitchNavigation,
  type ManagerFootswitchTile,
} from '../../lib/managerFootswitchNavigation';

export interface SongManagerSetlistPlayRequestSong {
  id: string;
  name: string;
  artist?: string;
  tag?: string;
  color?: string;
  presets: SongPreset[];
  deletedSlots: Set<number>;
  defaultPresetSlot?: number;
  tape?: SongTapeAttachment;
  tempo?: number | null;
  tempoSource?: 'unset' | 'auto' | 'manual';
  timeSignatureNumerator?: number;
  timeSignatureDenominator?: number;
  countInBars?: number;
}

export interface SongManagerSetlistPlayRequest {
  source: 'setlist';
  setlistId?: string;
  setlistName?: string;
  startIndex: number;
  songs: SongManagerSetlistPlayRequestSong[];
}

export interface SongManagerLibrarySong {
  id: string;
  name: string;
  artist: string;
  notes: string;
  presets: SongPreset[];
  deletedSlots: Set<number>;
  createdAt: string;
  presetCount: number;
  tag?: string;
  color?: string;
  path?: string;
  relativePath?: string;
  defaultPresetSlot?: number;
  midiIndex?: number;
  tape?: SongTapeAttachment;
  tempo?: number | null;
  tempoSource?: 'unset' | 'auto' | 'manual';
  timeSignatureNumerator?: number;
  timeSignatureDenominator?: number;
  countInBars?: number;
}

// Type contract: describes structured data used by this module.
interface SongManagerProps {
  onCreatePreset?: (presetPath?: string) => void;
  onSongDetailChange?: (isInDetail: boolean) => void;
  onSongActivate?: (song: { id: string; name: string; artist?: string; tag?: string; color?: string; presets: SongPreset[]; deletedSlots: Set<number>; defaultPresetSlot?: number; tape?: SongTapeAttachment; tempo?: number | null; tempoSource?: 'unset' | 'auto' | 'manual'; timeSignatureNumerator?: number; timeSignatureDenominator?: number; countInBars?: number }) => void;
  onPlaySetlistInJam?: (request: SongManagerSetlistPlayRequest) => void;
  onLibraryChange?: (songs: SongManagerLibrarySong[]) => void;
  onPersistSongLibrary?: (songs: SongManagerLibrarySong[]) => Promise<SongManagerLibrarySong[] | null>;
  savedSongs?: SongManagerLibrarySong[];
}

// Type contract: describes structured data used by this module.
interface PersistedSong {
  id: string;
  path?: string;
  relativePath?: string;
  tag?: string;
  color?: string;
  defaultPresetSlot?: number;
  name: string;
  artist?: string;
  createdAt?: string;
  midiIndex?: number;
  presetCount: number;
  presets: SongPreset[];
  deletedSlots: number[];
  preset_paths?: string[];
  tape?: SongTapeAttachment;
  tempo?: number | null;
  tempoSource?: 'unset' | 'auto' | 'manual';
  timeSignatureNumerator?: number;
  timeSignatureDenominator?: number;
  countInBars?: number;
}

interface PersistedSetlistSongEntry {
  id: string;
  songId: string;
  name: string;
  defaultPresetSlot: number;
}

interface PersistedSetlistEntry {
  id: string;
  path?: string;
  relativePath?: string;
  tag?: string;
  color?: string;
  name: string;
  currentSetlistSongs: PersistedSetlistSongEntry[];
  songCount: number;
  createdAt: string;
}

// Shared constants keep reusable configuration in one place.
const SONG_SETLIST_LONG_PRESS_MS = 420;
const SONG_SETLIST_LONG_PRESS_MOVE_PX = 12;

function footswitchMouseEvent(): ReactMouseEvent {
  return { stopPropagation: () => undefined } as ReactMouseEvent;
}

/**
 * Handle colorForIndex behavior for this module.
 */
function colorForIndex(index: number): string {
  return paletteColor('preset', index);
}

function selectedPresetForSong(song: Song): SongPreset | null {
  const preferredSlot = defaultPresetSlotForSong(song.deletedSlots, song.defaultPresetSlot);
  const preferredPreset = song.presets.find((preset) => preset.id === preferredSlot && !song.deletedSlots.has(preset.id));
  if (preferredPreset) {
    return preferredPreset;
  }

  return song.presets.find((preset) => !song.deletedSlots.has(preset.id)) ?? null;
}

function selectedPresetColorForSong(song: Song): string {
  return song.color ?? selectedPresetForSong(song)?.color ?? '#4B5563';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Handle deserialiseSong behavior for this module.
 */
function deserialiseSong(source: unknown): Song | null {
  if (!source || typeof source !== 'object') {
    return null;
  }

  const raw = source as Partial<PersistedSong>;
  if (typeof raw.id !== 'string' || typeof raw.name !== 'string' || !Array.isArray(raw.presets)) {
    return null;
  }

  const presetPaths = Array.isArray(raw.preset_paths)
    ? raw.preset_paths.map((value) => (typeof value === 'string' ? value : ''))
    : [];

  const presets: SongPreset[] = raw.presets
    .map((preset, index) => ({
      id: typeof preset.id === 'number' ? preset.id : index + 1,
      name: typeof preset.name === 'string' ? preset.name : `Preset ${index + 1}`,
      description: typeof preset.description === 'string' ? preset.description : '',
      color: normaliseHexColor(preset.color, EMPTY_COLOR),
      footswitchMode: normaliseJamFootswitchMode(preset.footswitchMode),
      utilityAction: normaliseJamUtilityAction(preset.utilityAction),
      path:
        typeof preset.path === 'string'
          ? preset.path
          : typeof presetPaths[index] === 'string' && presetPaths[index].trim()
            ? presetPaths[index]
            : undefined,
    }))
    .slice(0, 5);

  while (presets.length < 5) {
    presets.push({
      id: presets.length + 1,
      name: `Preset ${presets.length + 1}`,
      description: 'Empty preset',
      color: EMPTY_COLOR,
    });
  }

  const deleted = Array.isArray(raw.deletedSlots)
    ? new Set(raw.deletedSlots.map((value) => Number(value)).filter((value) => Number.isInteger(value) && value >= 1 && value <= 5))
    : new Set<number>();

  for (let slot = presets.length + 1; slot <= 5; slot += 1) {
    deleted.add(slot);
  }

  const presetCount = Number.isInteger(raw.presetCount) ? Number(raw.presetCount) : 5 - deleted.size;

  return {
    id: raw.id,
    path: typeof raw.path === 'string' ? raw.path : undefined,
    relativePath:
      typeof raw.relativePath === 'string'
        ? raw.relativePath
        : typeof raw.path === 'string'
          ? raw.path
          : `${slugifyName(raw.name)}.json`,
    tag: typeof raw.tag === 'string' ? raw.tag : undefined,
    color: typeof raw.color === 'string' ? normaliseHexColor(raw.color) : undefined,
    defaultPresetSlot:
      typeof raw.defaultPresetSlot === 'number'
        ? defaultPresetSlotForSong(deleted, raw.defaultPresetSlot)
        : defaultPresetSlotForSong(deleted),
    name: raw.name,
    artist: typeof raw.artist === 'string' ? raw.artist : undefined,
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : undefined,
    midiIndex:
      typeof raw.midiIndex === 'number' && Number.isInteger(raw.midiIndex) && raw.midiIndex >= 0
        ? raw.midiIndex
        : undefined,
    presetCount,
    presets,
    deletedSlots: deleted,
    tape: normaliseSongTapeAttachment(raw.tape),
    tempo: typeof raw.tempo === 'number' ? Math.max(20, Math.min(360, raw.tempo)) : null,
    tempoSource: raw.tempoSource === 'auto' || raw.tempoSource === 'manual' ? raw.tempoSource : 'unset',
    timeSignatureNumerator: typeof raw.timeSignatureNumerator === 'number' ? Math.max(2, Math.min(128, Math.trunc(raw.timeSignatureNumerator))) : 4,
    timeSignatureDenominator: [2, 4, 8, 16, 32, 64, 128].includes(raw.timeSignatureDenominator ?? 0) ? raw.timeSignatureDenominator : 4,
    countInBars: typeof raw.countInBars === 'number' ? Math.max(1, Math.min(4, Math.trunc(raw.countInBars))) : 1,
  };
}

/**
 * Handle serialiseSong behavior for this module.
 */
function serialiseSong(song: Song): PersistedSong {
  return {
    id: song.id,
    path: song.path,
    relativePath: song.relativePath,
    tag: song.tag,
    color: normaliseHexColor(song.color),
    defaultPresetSlot: defaultPresetSlotForSong(song.deletedSlots, song.defaultPresetSlot),
    name: song.name,
    artist: song.artist,
    createdAt: song.createdAt,
    midiIndex: song.midiIndex,
    presetCount: song.presetCount,
    presets: song.presets,
    deletedSlots: Array.from(song.deletedSlots).sort((a, b) => a - b),
    tape: song.tape,
    tempo: song.tempo,
    tempoSource: song.tempoSource,
    timeSignatureNumerator: song.timeSignatureNumerator ?? 4,
    timeSignatureDenominator: song.timeSignatureDenominator ?? 4,
    countInBars: song.countInBars ?? 1,
  };
}

function toLibrarySongs(songs: Song[]) {
  return songs.map((song) => ({
    id: song.id,
    name: song.name,
    artist: song.artist || '',
    notes: '',
    presets: song.presets,
    deletedSlots: new Set(song.deletedSlots),
    createdAt: song.createdAt || new Date().toISOString(),
    presetCount: song.presetCount,
    midiIndex: song.midiIndex,
    tag: song.tag,
    color: song.color,
    path: song.path,
    relativePath: song.relativePath,
    defaultPresetSlot: song.defaultPresetSlot ?? 1,
    tape: song.tape,
    tempo: song.tempo,
    tempoSource: song.tempoSource,
    timeSignatureNumerator: song.timeSignatureNumerator ?? 4,
    timeSignatureDenominator: song.timeSignatureDenominator ?? 4,
    countInBars: song.countInBars ?? 1,
  }));
}

function songFromLibrarySong(saved: SongManagerLibrarySong, index: number): Song {
  const deletedSlots = new Set(
    Array.from(saved.deletedSlots).filter((slot) => Number.isInteger(slot) && slot >= 1 && slot <= 5),
  );
  const presets = Array.from({ length: 5 }, (_, presetIndex): SongPreset => {
    const preset = saved.presets[presetIndex];
    if (!preset) {
      deletedSlots.add(presetIndex + 1);
      return {
        id: presetIndex + 1,
        name: `Preset ${presetIndex + 1}`,
        description: 'Empty preset',
        color: EMPTY_COLOR,
      };
    }
    return {
      ...preset,
      id: presetIndex + 1,
      color: normaliseHexColor(preset.color, EMPTY_COLOR),
      footswitchMode: normaliseJamFootswitchMode(preset.footswitchMode),
      utilityAction: normaliseJamUtilityAction(preset.utilityAction),
    };
  });

  return {
    id: saved.id,
    path: saved.path,
    relativePath: saved.relativePath ?? saved.path ?? `${slugifyName(saved.name)}.json`,
    tag: saved.tag,
    color: normaliseHexColor(saved.color, paletteColor('song', index)),
    name: saved.name,
    artist: saved.artist || 'Jam Session',
    createdAt: saved.createdAt,
    midiIndex: saved.midiIndex,
    defaultPresetSlot: defaultPresetSlotForSong(deletedSlots, saved.defaultPresetSlot),
    presetCount: Math.max(0, Math.min(5, saved.presetCount ?? 5 - deletedSlots.size)),
    presets,
    deletedSlots,
    tape: normaliseSongTapeAttachment(saved.tape),
    tempo: saved.tempo ?? null,
    tempoSource: saved.tempoSource ?? 'unset',
    timeSignatureNumerator: saved.timeSignatureNumerator ?? 4,
    timeSignatureDenominator: saved.timeSignatureDenominator ?? 4,
    countInBars: saved.countInBars ?? 1,
  };
}

function serialisedSongLibrarySignature(songs: Song[]): string {
  return JSON.stringify(songs.map(serialiseSong));
}

/**
 * Handle SongManager behavior for this module.
 */
export function SongManager({
  onCreatePreset,
  onSongDetailChange,
  onSongActivate,
  onPlaySetlistInJam,
  onLibraryChange,
  onPersistSongLibrary,
  savedSongs,
}: SongManagerProps) {
  const [songs, setSongs] = useState<Song[]>([]);
  const colorPalettes = useColorPaletteConfig();

  const [sortBy, setSortBy] = useState<SongLibrarySortBy>('createdAt');
  const [sortDirection, setSortDirection] = useState<SongLibrarySortDirection>(
    defaultSongLibrarySortDirection('createdAt'),
  );
  const [selectedSongId, setSelectedSongId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [currentSongPath, setCurrentSongPath] = useState('');
  const [showCreateSongModal, setShowCreateSongModal] = useState(false);
  const [showCreateSetlistModal, setShowCreateSetlistModal] = useState(false);
  const [setlistColorDefaultIndex, setSetlistColorDefaultIndex] = useState(0);
  const [setlistComposeSongIds, setSetlistComposeSongIds] = useState<string[]>([]);
  const [editSongId, setEditSongId] = useState<string | null>(null);
  const [songSettingsDraft, setSongSettingsDraft] = useState({ name: '', tag: '', color: paletteColor('song', 0) });
  const [songStatus, setSongStatus] = useState('');
  const apiClientRef = useRef<HoustonApi | null>(null);
  const songsRef = useRef<Song[]>([]);
  const hasHydratedRef = useRef(false);
  // A library response started before an edit must never replace the newer UI
  // state when it eventually returns.
  const libraryMutationVersionRef = useRef(0);
  const syncedSavedSongIdsRef = useRef<Set<string>>(new Set());
  const pendingDeletedSongIdsRef = useRef<Set<string>>(new Set());
  const [deletingSongIds, setDeletingSongIds] = useState<Set<string>>(() => new Set());
  const decision = useManagerDecision();
  const [availablePresets, setAvailablePresets] = useState<SongPreset[]>([]);
  const [presetsLoaded, setPresetsLoaded] = useState(false);
  const composeLongPressTimerRef = useRef<number | null>(null);
  const composeLongPressContextRef = useRef<{ songId: string; pointerId: number; startX: number; startY: number } | null>(null);
  const composeLongPressConsumedSongIdRef = useRef<string | null>(null);

  const getApiClient = useCallback(async (): Promise<HoustonApi | null> => {
    if (apiClientRef.current) {
      return apiClientRef.current;
    }

    const api = await connectHoustonApi();
    apiClientRef.current = api;
    return api;
  }, []);

  // Side effects keep timers, subscriptions, and external data in sync.
  useEffect(() => {
    let cancelled = false;

    (async () => {
      const api = await getApiClient();
      if (!api) {
        hasHydratedRef.current = true;
        return;
      }

      const requestMutationVersion = libraryMutationVersionRef.current;
      const response = await api.loadSongLibrary();
      if (cancelled) {
        return;
      }

      if (!response.ok || !Array.isArray(response.songs)) {
        hasHydratedRef.current = true;
      } else {
        const loadedSongs = response.songs
          .map(deserialiseSong)
          .filter((song): song is Song => song !== null);

        if (loadedSongs.length > 0 && requestMutationVersion === libraryMutationVersionRef.current) {
          const currentSongs = loadedSongs.filter((song) => !pendingDeletedSongIdsRef.current.has(song.id));
          currentSongs.forEach((song) => syncedSavedSongIdsRef.current.add(song.id));
          songsRef.current = currentSongs;
          setSongs(currentSongs);
        }
      }

      const presetResponse = await api.listPresets();
      if (presetResponse.ok && Array.isArray(presetResponse.presets)) {
        const nextPresets = presetResponse.presets
          .filter((entry): entry is {
            id?: string;
            name?: string;
            path?: string;
            tag?: string;
            pedals?: number;
            createdAt?: string;
            creation_time?: string;
            color?: string;
            metadata?: Record<string, unknown>;
          } => Boolean(entry && typeof entry === 'object'))
          .map((entry, index) => {
            const metadata = entry.metadata && typeof entry.metadata === 'object' ? entry.metadata : {};
            const tag = typeof entry.tag === 'string'
              ? entry.tag
              : typeof metadata.tag === 'string'
                ? metadata.tag
                : undefined;
            const createdAt = typeof entry.createdAt === 'string'
              ? entry.createdAt
              : typeof metadata.created_at === 'string'
                ? metadata.created_at
                : typeof metadata.createdAt === 'string'
                  ? metadata.createdAt
                  : typeof entry.creation_time === 'string'
                    ? entry.creation_time
                    : undefined;
            return {
              id: index + 1,
              name: typeof entry.name === 'string' ? entry.name : `Preset ${index + 1}`,
              description: tag || 'Library preset',
              tag,
              color: normaliseHexColor(entry.color ?? metadata.color, colorForIndex(index)),
              path: typeof entry.path === 'string' ? entry.path : undefined,
              pedals: Number.isFinite(entry.pedals) ? Number(entry.pedals) : 0,
              createdAt,
            };
          });
        setAvailablePresets(nextPresets);
        setPresetsLoaded(true);
      }

      hasHydratedRef.current = true;
    })().catch(() => {
      hasHydratedRef.current = true;
    });

    // Render the UI tree for the current state and props.
    return () => {
      cancelled = true;
    };
  }, [getApiClient]);

  const selectedSong = songs.find(s => s.id === selectedSongId);
  const editTargetSong = songs.find((song) => song.id === editSongId) ?? null;
  const songBrowserState = buildManagerEntries(
    songs.map((song) => ({
      ...song,
      path: song.path ?? song.relativePath ?? `${slugifyName(song.name)}.json`,
      relativePath: song.relativePath ?? `${slugifyName(song.name)}.json`,
      subtitle: `${song.artist || 'Unknown artist'} • ${song.presetCount}/5 presets`,
      badge: `${song.presetCount}`,
      accentClass: selectedPresetColorForSong(song),
    })),
    currentSongPath,
    searchQuery,
  );
  const sortedSongFiles = [...songBrowserState.files].sort((left, right) =>
    compareSongLibraryEntries(left, right, sortBy, sortDirection),
  );
  const songEntries = [...songBrowserState.directories, ...sortedSongFiles];
  const availableTags = collectUniqueTags(songs.map((song) => song.tag));
  const isSetlistComposeMode = setlistComposeSongIds.length > 0;
  const isSongDeletionPending = deletingSongIds.size > 0;
  const selectedSetlistOrderBySongId = new Map<string, number>();
  setlistComposeSongIds.forEach((songId, index) => {
    selectedSetlistOrderBySongId.set(songId, index + 1);
  });

  useEffect(() => {
    songsRef.current = songs;
  }, [songs]);

  useEffect(() => {
    setSetlistComposeSongIds((current) => {
      const validSongIds = new Set(songs.map((song) => song.id));
      return current.filter((songId) => validSongIds.has(songId));
    });
  }, [songs]);

  // The AppShell library is the canonical view of the persisted song data. Replace
  // local entries wholesale so edits to existing names, tags and colours cannot go stale.
  useEffect(() => {
    if (!savedSongs) {
      return;
    }

    // Both the shell and this view hydrate asynchronously on startup. Do not let the
    // shell's initial placeholder array erase a library that is still being loaded.
    if (!hasHydratedRef.current && savedSongs.length === 0) {
      return;
    }

    const savedIds = new Set(savedSongs.map((song) => song.id));
    pendingDeletedSongIdsRef.current.forEach((songId) => {
      if (!savedIds.has(songId)) {
        pendingDeletedSongIdsRef.current.delete(songId);
      }
    });

    const nextSongs = savedSongs
      .filter((song) => !pendingDeletedSongIdsRef.current.has(song.id))
      .map(songFromLibrarySong);
    nextSongs.forEach((song) => syncedSavedSongIdsRef.current.add(song.id));

    setSongs((current) => (
      serialisedSongLibrarySignature(current) === serialisedSongLibrarySignature(nextSongs)
        ? current
        : nextSongs
    ));
  }, [savedSongs]);

  const emitLibraryChange = useCallback((nextSongs: Song[]) => {
    if (!onLibraryChange || (!hasHydratedRef.current && savedSongs === undefined)) {
      return;
    }

    onLibraryChange(toLibrarySongs(nextSongs));
  }, [onLibraryChange, savedSongs]);

  // Side effects keep timers, subscriptions, and external data in sync.
  useEffect(() => {
    if (!hasHydratedRef.current || onLibraryChange) {
      return;
    }

    const timer = window.setTimeout(async () => {
      const api = await getApiClient();
      if (!api) {
        return;
      }

      await api.saveSongLibrary(songs.map(serialiseSong), { progressIntent: 'background' });
    }, 400);

    // Render the UI tree for the current state and props.
    return () => {
      window.clearTimeout(timer);
    };
  }, [getApiClient, onLibraryChange, songs]);

  const persistSongLibraryNow = useCallback(async (
    nextSong?: Song,
    replacementSongs?: Song[],
  ): Promise<boolean> => {
    const nextSongs = replacementSongs ?? (nextSong
      ? (
          songsRef.current.some((song) => song.id === nextSong.id)
            ? songsRef.current.map((song) => (song.id === nextSong.id ? nextSong : song))
            : [...songsRef.current, nextSong]
        )
      : songsRef.current);
    libraryMutationVersionRef.current += 1;
    if (onPersistSongLibrary) {
      const persistedLibrary = await onPersistSongLibrary(toLibrarySongs(nextSongs));
      if (!persistedLibrary) {
        return false;
      }
      const canonicalSongs = persistedLibrary.map(songFromLibrarySong);
      songsRef.current = canonicalSongs;
      setSongs(canonicalSongs);
      return true;
    }

    if (!hasHydratedRef.current) {
      return false;
    }

    const api = await getApiClient();
    if (!api) {
      return false;
    }

    const response = await api.saveSongLibrary(nextSongs.map(serialiseSong));
    if (!response.ok) {
      return false;
    }
    const canonicalSongs = Array.isArray(response.songs)
      ? response.songs.map(deserialiseSong).filter((song): song is Song => song !== null)
      : [];
    const persistedSongs = canonicalSongs.length === nextSongs.length ? canonicalSongs : nextSongs;
    songsRef.current = persistedSongs;
    setSongs(persistedSongs);
    emitLibraryChange(persistedSongs);
    return true;
  }, [emitLibraryChange, getApiClient, onPersistSongLibrary]);

  const updateSelectedSong = useCallback((updater: (song: Song) => Song) => {
    if (!selectedSongId) {
      return;
    }

    setSongs((prev) =>
      prev.map((song) => (song.id === selectedSongId ? updater(song) : song)),
    );
  }, [selectedSongId]);

  const handleCreateSong = () => {
    setShowCreateSongModal(true);
  };

  const handleConfirmCreateSong = async ({ name, tag, color }: { name: string; tag: string; color?: string }) => {
    const trimmedName = name.trim() || 'New Song';
    const relativeDirectory = currentSongPath ? `${currentSongPath}/` : '';
    const newSong: Song = {
      id: `song-${Date.now()}`,
      path: undefined,
      relativePath: `${relativeDirectory}${slugifyName(trimmedName)}.json`,
      tag: tag.trim() || undefined,
      color: color || paletteColor('song', songs.length),
      defaultPresetSlot: 1,
      name: trimmedName,
      artist: 'Untitled',
      createdAt: new Date().toISOString(),
      presetCount: 0,
      presets: createEmptySongPresets(),
      deletedSlots: new Set([1, 2, 3, 4, 5]),
    };
    setShowCreateSongModal(false);
    const didSave = await persistSongLibraryNow(newSong);
    if (!didSave) {
      setSongStatus('Cannot create song: save failed');
      setShowCreateSongModal(true);
      return;
    }
    onSongActivate?.({
      id: newSong.id,
      name: newSong.name,
      artist: newSong.artist,
      tag: newSong.tag,
      color: newSong.color,
      presets: newSong.presets,
      deletedSlots: new Set(newSong.deletedSlots),
      defaultPresetSlot: newSong.defaultPresetSlot,
      tape: newSong.tape,
      tempo: newSong.tempo,
      tempoSource: newSong.tempoSource,
      timeSignatureNumerator: newSong.timeSignatureNumerator,
      timeSignatureDenominator: newSong.timeSignatureDenominator,
      countInBars: newSong.countInBars,
    });
  };

  const missingPresetsForSong = useCallback((song: Song) => presetsLoaded ? song.presets.filter((preset) =>
    !song.deletedSlots.has(preset.id) && preset.path &&
    !availablePresets.some((available) => presetPathKey(available.path) === presetPathKey(preset.path))
  ) : [], [availablePresets, presetsLoaded]);

  const runWithSongWarning = (song: Song, action: () => void) => {
    const missing = missingPresetsForSong(song);
    if (!missing.length) { action(); return; }
    decision.warn(song.name, 'This Song Needs A Preset That This Device No Longer Has',
      missing.map((preset) => `Preset ${preset.id}: ${displayManagerName(preset.name)}`), action);
  };

  const handleOpenSongSettings = useCallback((songId: string, event?: ReactMouseEvent) => {
    event?.stopPropagation();
    const song = songs.find((entry) => entry.id === songId);
    if (!song) {
      return;
    }
    runWithSongWarning(song, () => {
      setSongSettingsDraft({
        name: song.name,
        tag: song.tag ?? '',
        color: normaliseHexColor(song.color, paletteColor('song', songs.indexOf(song))),
      });
      setEditSongId(song.id);
    });
  }, [songs, missingPresetsForSong, decision]);

  const handleConfirmSongSettings = useCallback(async () => {
    if (!editTargetSong) {
      return;
    }
    const name = songSettingsDraft.name.trim() || editTargetSong.name;
    const didRename = name !== editTargetSong.name;
    const currentDirectory = editTargetSong.relativePath
      ? relativeDirectoryForPath(editTargetSong.relativePath)
      : currentSongPath;
    const updatedSong: Song = {
      ...editTargetSong,
      name,
      tag: songSettingsDraft.tag.trim() || undefined,
      color: normaliseHexColor(songSettingsDraft.color, editTargetSong.color),
      path: didRename ? undefined : editTargetSong.path,
      relativePath: didRename
        ? `${currentDirectory ? `${currentDirectory}/` : ''}${slugifyName(name)}.json`
        : editTargetSong.relativePath,
    };

    setEditSongId(null);
    const didSave = await persistSongLibraryNow(updatedSong);
    if (!didSave) {
      setSongStatus('Cannot update song: save failed');
      setEditSongId(editTargetSong.id);
      return;
    }
    setSongStatus(`Song updated: ${name}`);
  }, [currentSongPath, editTargetSong, persistSongLibraryNow, songSettingsDraft]);

  const handleDeleteSong = (songId: string, e?: React.MouseEvent) => {
    e?.stopPropagation();
    if (deletingSongIds.has(songId) || pendingDeletedSongIdsRef.current.has(songId)) {
      return;
    }

    pendingDeletedSongIdsRef.current.add(songId);
    setDeletingSongIds((current) => new Set(current).add(songId));
    const nextSongs = songsRef.current.filter((song) => song.id !== songId);

    void persistSongLibraryNow(undefined, nextSongs).then((didSave) => {
      if (!didSave) {
        pendingDeletedSongIdsRef.current.delete(songId);
        setSongStatus('Cannot delete song: save failed');
      } else {
        setSetlistComposeSongIds((current) => current.filter((id) => id !== songId));
        syncedSavedSongIdsRef.current.delete(songId);
        if (selectedSongId === songId) {
          setSelectedSongId(null);
        }
        setSongStatus('Song deleted');
      }
      setDeletingSongIds((current) => {
        const next = new Set(current);
        next.delete(songId);
        return next;
      });
    });
  };

  const requestDeleteSong = (song: Song, event: React.MouseEvent) => {
    event.stopPropagation();
    if (deletingSongIds.has(song.id) || pendingDeletedSongIdsRef.current.has(song.id)) return;
    decision.remove(song.name, 'Setlists', () => handleDeleteSong(song.id), async () => {
      const api = await getApiClient();
      if (!api) throw new Error('Backend unavailable');
      const response = await api.loadSetlistLibrary();
      if (!response.ok || !Array.isArray(response.setlists)) throw new Error('Unable to load setlists');
      return setlistsUsingSong(response.setlists, song, songsRef.current);
    });
  };

  const handleDuplicateSong = (songId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const songToDuplicate = songs.find(s => s.id === songId);
    if (songToDuplicate) {
      const duplicateDirectory = songToDuplicate.relativePath ? relativeDirectoryForPath(songToDuplicate.relativePath) : currentSongPath;
      const duplicateName = nextDuplicateName(
        songToDuplicate.name,
        songs
          .filter((song) => (song.relativePath ? relativeDirectoryForPath(song.relativePath) : currentSongPath) === duplicateDirectory)
          .map((song) => song.name),
      );
      const newSong: Song = {
        ...songToDuplicate,
        id: `song-${Date.now()}`,
        path: undefined,
        relativePath: `${duplicateDirectory ? `${duplicateDirectory}/` : ''}${slugifyName(duplicateName)}.json`,
        name: duplicateName,
        createdAt: new Date().toISOString(),
        midiIndex: undefined,
        defaultPresetSlot: defaultPresetSlotForSong(songToDuplicate.deletedSlots, songToDuplicate.defaultPresetSlot),
      };
      void persistSongLibraryNow(newSong).then((didSave) => {
        setSongStatus(didSave ? `Song duplicated: ${duplicateName}` : 'Cannot duplicate song: save failed');
      });
    }
  };

  const handleActivateSong = useCallback((songId: string) => {
    const song = songs.find((entry) => entry.id === songId);
    if (!song) {
      return;
    }

    onSongActivate?.({
      id: song.id,
      name: song.name,
      artist: song.artist,
      tag: song.tag,
      color: song.color,
      presets: song.presets,
      deletedSlots: new Set(song.deletedSlots),
      defaultPresetSlot: song.defaultPresetSlot,
      tape: song.tape,
      tempo: song.tempo,
      tempoSource: song.tempoSource,
      timeSignatureNumerator: song.timeSignatureNumerator,
      timeSignatureDenominator: song.timeSignatureDenominator,
      countInBars: song.countInBars,
    });
  }, [onSongActivate, songs]);

  const clearComposeLongPress = useCallback(() => {
    if (composeLongPressTimerRef.current !== null) {
      window.clearTimeout(composeLongPressTimerRef.current);
      composeLongPressTimerRef.current = null;
    }
    composeLongPressContextRef.current = null;
  }, []);

  useEffect(() => () => {
    clearComposeLongPress();
  }, [clearComposeLongPress]);

  const startSetlistComposeFromSong = useCallback((songId: string) => {
    const song = songs.find((entry) => entry.id === songId);
    if (!song) {
      return;
    }
    setSetlistComposeSongIds([song.id]);
    setSongStatus(`Setlist draft started with ${song.name}`);
  }, [songs]);

  const toggleSetlistComposeSong = useCallback((songId: string) => {
    setSetlistComposeSongIds((current) => {
      if (current.includes(songId)) {
        return current.filter((id) => id !== songId);
      }
      return [...current, songId];
    });
  }, []);

  const handleSongTilePointerDown = useCallback((songId: string, event: ReactPointerEvent<HTMLButtonElement>) => {
    if (isSetlistComposeMode) {
      return;
    }

    if (event.pointerType === 'mouse' && event.button !== 0) {
      return;
    }

    clearComposeLongPress();
    composeLongPressContextRef.current = {
      songId,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
    };
    composeLongPressTimerRef.current = window.setTimeout(() => {
      composeLongPressTimerRef.current = null;
      composeLongPressContextRef.current = null;
      composeLongPressConsumedSongIdRef.current = songId;
      startSetlistComposeFromSong(songId);
    }, SONG_SETLIST_LONG_PRESS_MS);
  }, [clearComposeLongPress, isSetlistComposeMode, startSetlistComposeFromSong]);

  const handleSongTilePointerMove = useCallback((event: ReactPointerEvent<HTMLButtonElement>) => {
    const context = composeLongPressContextRef.current;
    if (!context || context.pointerId !== event.pointerId) {
      return;
    }

    const movedX = Math.abs(event.clientX - context.startX);
    const movedY = Math.abs(event.clientY - context.startY);
    if (movedX > SONG_SETLIST_LONG_PRESS_MOVE_PX || movedY > SONG_SETLIST_LONG_PRESS_MOVE_PX) {
      clearComposeLongPress();
    }
  }, [clearComposeLongPress]);

  const handleSongTilePointerEnd = useCallback((event: ReactPointerEvent<HTMLButtonElement>) => {
    const context = composeLongPressContextRef.current;
    if (context && context.pointerId === event.pointerId) {
      clearComposeLongPress();
    }
  }, [clearComposeLongPress]);

  const handleSongPrimaryAction = useCallback((songId: string) => {
    const consumedSongId = composeLongPressConsumedSongIdRef.current;
    if (consumedSongId === songId) {
      composeLongPressConsumedSongIdRef.current = null;
      return;
    }
    if (consumedSongId) {
      composeLongPressConsumedSongIdRef.current = null;
    }

    if (isSetlistComposeMode) {
      toggleSetlistComposeSong(songId);
      return;
    }

    const song = songs.find((entry) => entry.id === songId);
    if (song) runWithSongWarning(song, () => handleActivateSong(songId));
  }, [handleActivateSong, isSetlistComposeMode, toggleSetlistComposeSong, songs, missingPresetsForSong, decision]);
  const songFootswitchTiles = useMemo<ManagerFootswitchTile[]>(() => (
    songEntries.map((entry) => (
      entry.kind === 'directory'
        ? {
          id: `song-manager-${entry.id}`,
          label: entry.name,
          onSelect: () => setCurrentSongPath(entry.relativePath),
        }
        : {
          id: `song-manager-${entry.id}`,
          label: entry.name,
          onSelect: () => handleSongPrimaryAction(entry.id),
          onAction1: isSetlistComposeMode || isSongDeletionPending ? undefined : () => handleOpenSongSettings(entry.id),
          onAction2: isSetlistComposeMode || isSongDeletionPending ? undefined : () => handleDuplicateSong(entry.id, footswitchMouseEvent()),
        }
    ))
  ), [
    handleDuplicateSong,
    handleOpenSongSettings,
    handleSongPrimaryAction,
    isSongDeletionPending,
    isSetlistComposeMode,
    songEntries,
  ]);
  const songFootswitchNav = useManagerFootswitchNavigation({
    active: !selectedSongId &&
      !showCreateSongModal &&
      !showCreateSetlistModal &&
      !editSongId &&
      !isSongDeletionPending &&
      !decision.decision,
    scope: `song-manager-${currentSongPath}-${searchQuery}-${sortBy}-${sortDirection}-${isSetlistComposeMode ? 'compose' : 'normal'}`,
    tiles: songFootswitchTiles,
    labels: isSetlistComposeMode
      ? ['-', '-', 'Left', 'Select', 'Right']
      : ['Edit', 'Duplicate', 'Left', 'Open', 'Right'],
  });

  const handleBeginSetlistSave = useCallback(() => {
    if (setlistComposeSongIds.length === 0) {
      return;
    }
    setShowCreateSetlistModal(true);
    void (async () => {
      const api = await getApiClient();
      if (!api) {
        return;
      }
      const response = await api.loadSetlistLibrary();
      if (response.ok && Array.isArray(response.setlists)) {
        setSetlistColorDefaultIndex(response.setlists.length);
      }
    })().catch(() => undefined);
  }, [getApiClient, setlistComposeSongIds.length]);

  const handleConfirmCreateSetlistFromSelection = useCallback(({ name, tag, color }: { name: string; tag: string; color?: string }) => {
    const selectedSongs = setlistComposeSongIds
      .map((songId) => songs.find((song) => song.id === songId))
      .filter((song): song is Song => song !== undefined);
    if (selectedSongs.length === 0) {
      setSongStatus('Cannot create setlist: no songs selected');
      return;
    }

    const now = new Date().toISOString();
    const setlistId = `setlist-${Date.now()}`;
    const relativePath = `${slugifyName(name)}.json`;
    const currentSetlistSongs: PersistedSetlistSongEntry[] = selectedSongs.map((song, index) => ({
      id: `song-${Date.now()}-${index}`,
      songId: song.id,
      name: song.name,
      defaultPresetSlot: defaultPresetSlotForSong(new Set(song.deletedSlots), song.defaultPresetSlot),
    }));
    const nextSetlistEntry: PersistedSetlistEntry = {
      id: setlistId,
      path: undefined,
      relativePath,
      tag: tag.trim() || undefined,
      color: color || paletteColor('setlist', setlistColorDefaultIndex),
      name: name.trim() || 'New Setlist',
      currentSetlistSongs,
      songCount: currentSetlistSongs.length,
      createdAt: now,
    };

    (async () => {
      const api = await getApiClient();
      if (!api) {
        setSongStatus('Cannot create setlist: backend unavailable');
        return;
      }

      const loadResponse = await api.loadSetlistLibrary();
      if (!loadResponse.ok || !Array.isArray(loadResponse.setlists)) {
        setSongStatus(`Cannot create setlist: ${loadResponse.error ?? 'Could not load existing setlists'}`);
        return;
      }
      const existingSetlists = loadResponse.setlists.filter((entry) => isRecord(entry));
      const usedPaths = new Set(existingSetlists.map((entry) => String(entry.relativePath ?? entry.relative_path ?? '').toLowerCase()));
      let uniquePath = relativePath;
      let suffix = 0;
      while (usedPaths.has(uniquePath.toLowerCase())) {
        uniquePath = `${slugifyName(name)}-${setlistId}${suffix ? `-${suffix}` : ''}.json`;
        suffix += 1;
      }
      nextSetlistEntry.relativePath = uniquePath;
      const saveResponse = await api.saveSetlistLibrary([...existingSetlists, nextSetlistEntry]);
      if (!saveResponse.ok) {
        setSongStatus(`Cannot create setlist: ${saveResponse.error ?? 'Unknown error'}`);
        return;
      }

      setShowCreateSetlistModal(false);
      composeLongPressConsumedSongIdRef.current = null;
      setSetlistComposeSongIds([]);
      setSongStatus(`Setlist created: ${nextSetlistEntry.name}`);

      onPlaySetlistInJam?.({
        source: 'setlist',
        setlistId,
        setlistName: nextSetlistEntry.name,
        startIndex: 0,
        songs: selectedSongs.map((song) => ({
          id: song.id,
          name: song.name,
          artist: song.artist,
          tag: song.tag,
          color: song.color,
          presets: song.presets.map((preset) => ({ ...preset })),
          deletedSlots: new Set(song.deletedSlots),
          defaultPresetSlot: defaultPresetSlotForSong(new Set(song.deletedSlots), song.defaultPresetSlot),
          tape: song.tape,
          tempo: song.tempo,
          tempoSource: song.tempoSource,
          timeSignatureNumerator: song.timeSignatureNumerator,
          timeSignatureDenominator: song.timeSignatureDenominator,
          countInBars: song.countInBars,
        })),
      });
    })().catch((error) => {
      setSongStatus(`Cannot create setlist: ${error instanceof Error ? error.message : String(error)}`);
    });
  }, [getApiClient, onPlaySetlistInJam, setlistColorDefaultIndex, setlistComposeSongIds, songs]);

  const handleBackFromSongDetail = () => {
    setSelectedSongId(null);
    if (onSongDetailChange) {
      onSongDetailChange(false);
    }
  };

  // Register/unregister back handler when song detail view changes
  useEffect(() => {
    if (selectedSongId) {
      // Notify parent that we're in song detail view
      if (onSongDetailChange) {
        onSongDetailChange(true);
      }
      // Register the back handler
      (window as any).__songManagerBackHandler = handleBackFromSongDetail;
    } else {
      // Clean up when not viewing a song
      if (onSongDetailChange) {
        onSongDetailChange(false);
      }
      delete (window as any).__songManagerBackHandler;
    }
    // Render the UI tree for the current state and props.
    return () => {
      delete (window as any).__songManagerBackHandler;
    };
  }, [onSongDetailChange, selectedSongId]);

  // If a song is selected, show the detailed view
  if (selectedSongId && selectedSong) {
    return (
      <SongEditor
        song={selectedSong}
        songLibrary={songs}
        availablePresets={availablePresets}
        onCreatePreset={onCreatePreset}
        onUpdateSong={updateSelectedSong}
        getApiClient={getApiClient}
        persistSongLibraryNow={async (nextSong) => {
          await persistSongLibraryNow(nextSong);
        }}
      />
    );
  }

  // Otherwise show the song list
  return (
    <div className="flex-1 flex flex-col gap-4 overflow-hidden" data-footswitch-manager-scope="manager">
      <ManagerDecisionDialog state={decision} />
      {songEntries.length === 0 ? (
        <div className="flex-1 rounded-3xl border border-dashed border-white/10 bg-black/20 flex items-center justify-center">
          <div className="text-center">
            {searchQuery ? (
              <Search className="w-14 h-14 text-white/20 mx-auto mb-4" />
            ) : (
              <Folder className="w-14 h-14 text-white/20 mx-auto mb-4" />
            )}
            <h3 className="text-2xl font-bold text-white/60 mb-2">
              {searchQuery ? 'No Matching Songs' : 'This Folder Is Empty'}
            </h3>
            <p className="text-sm text-white/35">
              {searchQuery ? 'Try a different search term.' : 'Create a song or open another folder.'}
            </p>
          </div>
        </div>
      ) : (
        <div className="flex-1 min-h-0">
          <SwipeScrollViewport direction="horizontal" nativeTouchScroll className="h-full min-w-0 px-1 pb-1">
            <div className="flex h-full items-stretch gap-4 pr-1">
              {songEntries.map((entry) =>
              entry.kind === 'directory' ? (
                <ManagerFootswitchTileFrame
                  key={entry.id}
                  id={`song-manager-${entry.id}`}
                  nav={songFootswitchNav}
                  className="aspect-square h-full shrink-0"
                >
                  <button
                    onClick={() => setCurrentSongPath(entry.relativePath)}
                    data-footswitch-primary-action="true"
                    className="h-full w-full rounded-3xl border border-white/10 bg-black/40 backdrop-blur-xl p-6 text-left transition-all hover:border-[#ff9500]/40 hover:bg-white/5 flex flex-col justify-between"
                  >
                    <div className="w-14 h-14 rounded-2xl bg-[#ff9500]/15 text-[#ff9500] flex items-center justify-center mb-6">
                      <Folder className="w-7 h-7" />
                    </div>
                    <div>
                      <h3 className="text-xl font-bold text-white">{entry.name}</h3>
                      <p className="text-sm text-white/45 mt-1">{entry.badge} songs</p>
                    </div>
                  </button>
                </ManagerFootswitchTileFrame>
              ) : (() => {
                const missingPresets = missingPresetsForSong(entry);
                const selectedOrder = selectedSetlistOrderBySongId.get(entry.id);
                const isSelectedForSetlist = typeof selectedOrder === 'number';
                return (
                  <ManagerFootswitchTileFrame
                    key={entry.id}
                    id={`song-manager-${entry.id}`}
                    nav={songFootswitchNav}
                    className="aspect-square h-full shrink-0"
                  >
                    <SongLibraryCard
                      song={entry}
                      reserveWarningSpace
                      warningKey={missingPresets.map((preset) => preset.path).join('\n')}
                      warning={missingPresets.length ? <ManagerWarningBand label="Missing Preset" name={missingPresets[0].name} more={missingPresets.length > 1} /> : undefined}
                      selected={isSelectedForSetlist}
                      onPrimaryAction={() => handleSongPrimaryAction(entry.id)}
                      markPrimaryAction
                      onPrimaryPointerDown={(event) => handleSongTilePointerDown(entry.id, event)}
                      onPrimaryPointerMove={handleSongTilePointerMove}
                      onPrimaryPointerUp={handleSongTilePointerEnd}
                      onPrimaryPointerCancel={handleSongTilePointerEnd}
                      onPrimaryPointerLeave={handleSongTilePointerEnd}
                      topRightAdornment={isSelectedForSetlist ? (
                        <div className="absolute right-4 top-4 h-10 w-10 rounded-xl border border-[#ff9500]/50 bg-[#ff9500]/20 text-[#ff9500] text-sm font-bold flex items-center justify-center">
                          {selectedOrder}
                        </div>
                      ) : null}
                      footer={(
                        <div className="mt-auto flex min-h-0 flex-1 border-t border-white/10">
                          <button
                            data-no-swipe="true"
                            onClick={(event) => handleOpenSongSettings(entry.id, event)}
                            disabled={isSetlistComposeMode || isSongDeletionPending}
                            className="h-full min-w-0 flex-1 rounded-none rounded-bl-3xl bg-white/5 text-[1.75rem] font-semibold leading-none text-white/80 transition-all hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            Edit
                          </button>
                          <button
                            data-no-swipe="true"
                            onClick={(event) => requestDeleteSong(entry, event)}
                            disabled={isSetlistComposeMode || isSongDeletionPending}
                            aria-label={deletingSongIds.has(entry.id) ? `Deleting ${entry.name}` : `Delete ${entry.name}`}
                            className="flex h-full aspect-square shrink-0 items-center justify-center rounded-none bg-[#b91c1c] text-white transition-all hover:brightness-110 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            <Trash2 aria-hidden="true" className="h-9 w-9" />
                          </button>
                          <button
                            data-no-swipe="true"
                            onClick={(event) => handleDuplicateSong(entry.id, event)}
                            disabled={isSetlistComposeMode || isSongDeletionPending}
                            className="h-full min-w-0 flex-1 rounded-none rounded-br-3xl bg-white/5 text-[1.75rem] font-semibold leading-none text-white/80 transition-all hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            Duplicate
                          </button>
                        </div>
                      )}
                    />
                  </ManagerFootswitchTileFrame>
                );
              })(),
            )}
            </div>
          </SwipeScrollViewport>
        </div>
      )}

      <ManagerNavbarControls
        id="song-manager"
        searchQuery={searchQuery}
        onSearchQueryChange={setSearchQuery}
        sortBy={sortBy}
        sortDirection={sortDirection}
        sortDirectionLabel={songLibrarySortDirectionLabel(sortBy, sortDirection)}
        sortOptions={[
          { value: 'name', label: 'Sort: Name' },
          { value: 'artist', label: 'Sort: Artist' },
          { value: 'presets', label: 'Sort: Preset Count' },
          { value: 'createdAt', label: 'Sort: Date Added' },
        ]}
        onSortByChange={(value) => {
          const nextSortBy = value as SongLibrarySortBy;
          setSortBy(nextSortBy);
          setSortDirection(defaultSongLibrarySortDirection(nextSortBy));
        }}
        onToggleSortDirection={() => setSortDirection((current) => (current === 'asc' ? 'desc' : 'asc'))}
        onCreate={isSetlistComposeMode ? handleBeginSetlistSave : handleCreateSong}
        createLabel={isSetlistComposeMode ? 'Create setlist' : 'Create song'}
        searchPlaceholder="Search songs by name or tag..."
      />
      <ManagerFootswitchHintOverlay nav={songFootswitchNav} />

      <NameEntryModal
        open={showCreateSongModal}
        title="Create Song"
        subtitle="Add a new song file to the current folder."
        confirmLabel="Create Song"
        nameLabel="Song name"
        tagLabel="Tag"
        showColorPicker
        colorContext="song"
        colorDefaultIndex={songs.length}
        initialName="New Song"
        onConfirm={handleConfirmCreateSong}
        onClose={() => setShowCreateSongModal(false)}
        tagSuggestions={availableTags}
      />

      <NameEntryModal
        open={showCreateSetlistModal}
        title="Create Setlist"
        subtitle={songStatus.startsWith('Cannot create setlist:')
          ? songStatus : 'Save the selected songs in this order and start playing from song one.'}
        confirmLabel="Create Setlist"
        nameLabel="Setlist name"
        tagLabel="Tag"
        showColorPicker
        colorContext="setlist"
        colorDefaultIndex={setlistColorDefaultIndex}
        initialName="New Setlist"
        onConfirm={handleConfirmCreateSetlistFromSelection}
        onClose={() => setShowCreateSetlistModal(false)}
        tagSuggestions={availableTags}
      />

      <PaletteSettingsDialog
        open={Boolean(editSongId)}
        itemLabel="Song"
        name={songSettingsDraft.name}
        tag={songSettingsDraft.tag}
        color={songSettingsDraft.color}
        colors={colorPalettes.song}
        onClose={() => setEditSongId(null)}
        onDone={() => {
          void handleConfirmSongSettings();
        }}
        onNameChange={(name) => setSongSettingsDraft((current) => ({ ...current, name }))}
        onTagChange={(tag) => setSongSettingsDraft((current) => ({ ...current, tag }))}
        onColorChange={(color) => setSongSettingsDraft((current) => ({ ...current, color }))}
      />

    </div>
  );
}
