import { displayManagerName } from './models/manager/managerReferences';
import { ManagerDecisionDialog, useManagerDecision } from './models/manager/ManagerDecisionDialog';
import { ManagerInfoSwitcher } from './models/manager/ManagerInfoSwitcher';
import { ManagerInfoGrid } from './models/manager/ManagerInfoGrid';
import { ManagerWarningBand } from './models/manager/ManagerWarning';
import { normaliseJamFootswitchMode, type JamFootswitchMode } from '../../lib/jamFootswitchMode';
/**
 * Overview: Dedicated setlist library manager and editor workflow.
 */
import { normaliseJamUtilityAction, type JamUtilityAction } from '../../lib/jamUtilities';
import {
  memo,
  useState,
  useEffect,
  useMemo,
  useRef,
  useCallback,
  type PointerEvent as ReactPointerEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { Plus, Search, Music, Folder, SkipForward, SkipBack, Trash2 } from 'lucide-react';
import { connectHoustonApi, type HoustonApi } from '../../lib/houstonApi';
import {
  markBrowserInteractionEnd,
  markBrowserInteractionStart,
} from '../../lib/performanceTelemetry';
import {
  EMPTY_COLOR,
  presetSurfaceStyle,
  normaliseHexColor,
  paletteColor,
  useColorPaletteConfig,
} from '../../lib/colorPalettes';
import {
  normaliseSongTapeAttachment,
  type SongTapeAttachment,
} from '../../lib/songPluginState';
import { timestampForSort } from '../../lib/sortTimestamps';
import { SongLibraryCard } from './models/library/SongLibraryCard';
import { LibrarySelectionDialog } from './models/library/LibrarySelectionDialog';
import { LibrarySortChips } from './models/library/LibrarySortChips';
import {
  ManagerNavbarControls,
  NameEntryModal,
  SwipeScrollViewport,
  collectUniqueTags,
  buildManagerEntries,
  nextDuplicateName,
  slugifyName,
} from './models/manager/managerBrowser';
import { PresetSlotBoard } from './models/presets/PresetSlotBoard';
import { PaletteSettingsDialog } from './models/ui/PaletteSettingsDialog';
import {
  compareSongLibraryEntries,
  defaultSongLibrarySortDirection,
  SONG_LIBRARY_SORT_OPTIONS,
  songLibrarySortDirectionLabel,
  type SongLibrarySortBy,
  type SongLibrarySortDirection,
} from './models/song-editor/songModels';
import { SetlistSongRow } from './models/setlist/SetlistSongRow';
import {
  ManagerFootswitchHintOverlay,
  ManagerFootswitchTileFrame,
  useManagerFootswitchNavigation,
  type ManagerFootswitchTile,
} from '../../lib/managerFootswitchNavigation';

// Type contract: describes structured data used by this module.
interface Song {
  id: string;
  songId?: string;
  path?: string;
  name: string;
  defaultPresetSlot?: number;
}

// Type contract: describes structured data used by this module.
interface SongPreset {
  id: number;
  name: string;
  description: string;
  color: string;
  path?: string;
  footswitchMode?: JamFootswitchMode;
  utilityAction?: JamUtilityAction;
}

// Type contract: describes structured data used by this module.
interface SongWithPresets {
  id: string;
  path?: string;
  name: string;
  artist: string;
  tag?: string;
  color?: string;
  createdAt?: string;
  presetCount: number;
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

interface SetlistSongLibraryEntry {
  id: string;
  path?: string;
  name: string;
  artist?: string;
  tag?: string;
  color?: string;
  createdAt?: string;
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

export interface SetlistSongActivationRequest {
  songId: string;
  songName: string;
  presetPath: string | null;
  presetSlot: number | null;
  presetPaths: Array<string | null>;
  deletedSlots: number[];
  tape?: SongTapeAttachment;
  tempo?: number | null;
  tempoSource?: 'unset' | 'auto' | 'manual';
  timeSignatureNumerator?: number;
  timeSignatureDenominator?: number;
  countInBars?: number;
}

export interface SetlistJamPlayRequestSong {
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

export interface SetlistJamPlayRequest {
  source: 'setlist';
  setlistId?: string;
  setlistName?: string;
  setlistTag?: string;
  setlistColor?: string;
  startIndex: number;
  songs: SetlistJamPlayRequestSong[];
}

// Type contract: describes structured data used by this module.
export interface SetlistManagerProps {
  isActive?: boolean;
  createRequestToken?: number;
  songLibrary?: SetlistSongLibraryEntry[];
  onSongDetailChange: (isInDetail: boolean) => void;
  onSongActivationChange?: (request: SetlistSongActivationRequest | null) => void;
  onPlayInJam?: (request: SetlistJamPlayRequest) => void;
  onSongDefaultPresetChange?: (songId: string, defaultPresetSlot: number) => void;
}

// Type contract: describes structured data used by this module.
interface SetlistFile {
  id: string;
  path?: string;
  relativePath?: string;
  tag?: string;
  color?: string;
  name: string;
  currentSetlistSongs: Song[];
  songCount: number;
  createdAt?: string;
}

// Type contract: describes structured data used by this module.
interface PersistedSongLibraryEntry {
  id: string;
  path?: string;
  name: string;
  artist?: string;
  createdAt?: string;
  tag?: string;
  color?: string;
  relativePath?: string;
  presets?: SongPreset[];
  deletedSlots?: number[];
  defaultPresetSlot?: number;
  tape?: SongTapeAttachment;
  tempo?: number | null;
  tempoSource?: 'unset' | 'auto' | 'manual';
  timeSignatureNumerator?: number;
  timeSignatureDenominator?: number;
  countInBars?: number;
}

interface PersistedSetlistEntry {
  id: string;
  path?: string;
  relativePath?: string;
  tag?: string;
  color?: string;
  name?: string;
  currentSetlistSongs?: Song[];
  songCount?: number;
  createdAt?: string;
}

function normaliseSongReferencePath(value?: string): string {
  return (value ?? '').trim().replace(/\\/g, '/').replace(/\/+$/g, '').toLowerCase();
}

function restoredSongPathSuffix(value?: string): string {
  const path = normaliseSongReferencePath(value);
  const markerIndex = path.lastIndexOf('/songs/');
  return markerIndex >= 0 ? path.slice(markerIndex + 1) : path;
}

function uniqueSongMatch(
  songs: SongWithPresets[],
  predicate: (candidate: SongWithPresets) => boolean,
): SongWithPresets | null {
  const matches = songs.filter(predicate);
  return matches.length === 1 ? matches[0] : null;
}

/** Resolve archived references without allowing one stale field to mask valid fallbacks. */
function resolveSetlistSong(
  song: Song,
  songs: SongWithPresets[],
): SongWithPresets | null {
  if (song.songId) {
    const idMatch = uniqueSongMatch(songs, (entry) => entry.id === song.songId);
    if (idMatch) return idMatch;
  }

  const referencePath = normaliseSongReferencePath(song.path);
  if (referencePath) {
    const exactPathMatch = uniqueSongMatch(
      songs,
      (entry) => normaliseSongReferencePath(entry.path) === referencePath,
    );
    if (exactPathMatch) return exactPathMatch;

    // Archive restores can move the whole data root while retaining the path
    // beneath songs/. Only accept the suffix when it identifies one song.
    const referenceSuffix = restoredSongPathSuffix(song.path);
    const suffixMatch = uniqueSongMatch(
      songs,
      (entry) => restoredSongPathSuffix(entry.path) === referenceSuffix,
    );
    if (suffixMatch) return suffixMatch;
  }

  const referenceName = song.name.trim().toLowerCase();
  return referenceName
    ? uniqueSongMatch(songs, (entry) => entry.name.trim().toLowerCase() === referenceName)
    : null;
}

function missingSetlistSongsMessage(missingSongs: Song[]): string {
  const counts = new Map<string, number>();
  missingSongs.forEach((song) => {
    const name = song.name.trim() || 'Unnamed song';
    counts.set(name, (counts.get(name) ?? 0) + 1);
  });
  const names = Array.from(counts, ([name, count]) => count > 1 ? `${name} (${count} entries)` : name);
  const entryLabel = missingSongs.length === 1 ? 'song entry' : 'song entries';
  return `Cannot play setlist: missing ${missingSongs.length} ${entryLabel}: ${names.join(', ')}. Restore the songs or remove the red entries.`;
}

type SetlistManagerSortBy = 'name' | 'tag' | 'songCount' | 'createdAt';
type SetlistManagerSortDirection = 'asc' | 'desc';
const SETLIST_SONG_DELETE_CONFIRM_TIMEOUT_MS = 2400;

function defaultSetlistManagerSortDirection(sortBy: SetlistManagerSortBy): SetlistManagerSortDirection {
  return sortBy === 'songCount' || sortBy === 'createdAt' ? 'desc' : 'asc';
}

function setlistManagerSortDirectionLabel(
  sortBy: SetlistManagerSortBy,
  sortDirection: SetlistManagerSortDirection,
): string {
  if (sortBy === 'createdAt') {
    return sortDirection === 'desc' ? 'Newest' : 'Oldest';
  }

  if (sortBy === 'songCount') {
    return sortDirection === 'desc' ? 'High-Low' : 'Low-High';
  }

  return sortDirection === 'desc' ? 'Z-A' : 'A-Z';
}

/**
 * Normalise SongLibraryEntry.
 */
function normaliseSongLibraryEntry(source: unknown): SongWithPresets | null {
  if (!source || typeof source !== 'object') {
    return null;
  }

  const raw = source as PersistedSongLibraryEntry;
  if (typeof raw.id !== 'string' || typeof raw.name !== 'string') {
    return null;
  }

  const presets = Array.isArray(raw.presets)
    ? raw.presets.map((preset, index) => ({
        id: typeof preset.id === 'number' ? preset.id : index + 1,
        name: typeof preset.name === 'string' ? preset.name : `Preset ${index + 1}`,
        description: typeof preset.description === 'string' ? preset.description : '',
        color: normaliseHexColor(preset.color, EMPTY_COLOR),
        path: typeof preset.path === 'string' ? preset.path : undefined,
        footswitchMode: normaliseJamFootswitchMode(preset.footswitchMode),
      utilityAction: normaliseJamUtilityAction(preset.utilityAction),
      })).slice(0, 5)
    : [];

  const deletedSlots = Array.isArray(raw.deletedSlots)
    ? new Set(raw.deletedSlots.map((value) => Number(value)).filter((value) => Number.isInteger(value) && value >= 1 && value <= 5))
    : new Set<number>();

  for (let slot = presets.length + 1; slot <= 5; slot += 1) {
    deletedSlots.add(slot);
  }

  while (presets.length < 5) {
    presets.push({
      id: presets.length + 1,
      name: `Preset ${presets.length + 1}`,
      description: 'Empty preset',
      color: EMPTY_COLOR,
    });
    deletedSlots.add(presets.length);
  }

  return {
    id: raw.id,
    path: raw.path,
    name: raw.name,
    artist: typeof raw.artist === 'string' ? raw.artist : 'Unknown',
    tag: typeof raw.tag === 'string' ? raw.tag : undefined,
    color: typeof raw.color === 'string' ? normaliseHexColor(raw.color) : undefined,
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : undefined,
    presetCount: Math.max(0, 5 - deletedSlots.size),
    presets: presets.slice(0, 5),
    deletedSlots,
    tape: normaliseSongTapeAttachment(raw.tape),
    tempo: typeof raw.tempo === 'number' ? Math.max(20, Math.min(360, raw.tempo)) : null,
    tempoSource: raw.tempoSource === 'auto' || raw.tempoSource === 'manual' ? raw.tempoSource : 'unset',
    timeSignatureNumerator: typeof raw.timeSignatureNumerator === 'number' ? Math.max(2, Math.min(128, Math.trunc(raw.timeSignatureNumerator))) : 4,
    timeSignatureDenominator: [2, 4, 8, 16, 32, 64, 128].includes(raw.timeSignatureDenominator ?? 0) ? raw.timeSignatureDenominator : 4,
    countInBars: typeof raw.countInBars === 'number' ? Math.max(1, Math.min(4, Math.trunc(raw.countInBars))) : 1,
    defaultPresetSlot: defaultPresetSlotForSong({
      id: raw.id,
      name: raw.name,
      artist: typeof raw.artist === 'string' ? raw.artist : 'Unknown',
      tag: typeof raw.tag === 'string' ? raw.tag : undefined,
      color: typeof raw.color === 'string' ? normaliseHexColor(raw.color) : undefined,
      createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : undefined,
      presetCount: Math.max(0, 5 - deletedSlots.size),
      presets: presets.slice(0, 5),
      deletedSlots,
      defaultPresetSlot: typeof raw.defaultPresetSlot === 'number' ? raw.defaultPresetSlot : undefined,
      tape: normaliseSongTapeAttachment(raw.tape),
      tempo: typeof raw.tempo === 'number' ? Math.max(20, Math.min(360, raw.tempo)) : null,
      tempoSource: raw.tempoSource === 'auto' || raw.tempoSource === 'manual' ? raw.tempoSource : 'unset',
      timeSignatureNumerator: typeof raw.timeSignatureNumerator === 'number' ? Math.max(2, Math.min(128, Math.trunc(raw.timeSignatureNumerator))) : 4,
      timeSignatureDenominator: [2, 4, 8, 16, 32, 64, 128].includes(raw.timeSignatureDenominator ?? 0) ? raw.timeSignatureDenominator : 4,
      countInBars: typeof raw.countInBars === 'number' ? Math.max(1, Math.min(4, Math.trunc(raw.countInBars))) : 1,
    }),
  };
}

function normaliseSetlistEntry(source: unknown): SetlistFile | null {
  if (!source || typeof source !== 'object') {
    return null;
  }

  const raw = source as PersistedSetlistEntry;
  const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name : 'New Setlist';
  const currentSongs = Array.isArray(raw.currentSetlistSongs)
    ? raw.currentSetlistSongs
        .filter((song): song is Record<string, unknown> => Boolean(song) && typeof song === 'object')
        .map((song, index) => ({
          id: typeof song.id === 'string' ? song.id : `song-${index + 1}`,
          songId: typeof song.songId === 'string' ? song.songId : undefined,
          path: typeof song.path === 'string' ? song.path : undefined,
          name: typeof song.name === 'string' ? song.name : `Song ${index + 1}`,
          defaultPresetSlot:
            typeof song.defaultPresetSlot === 'number' && song.defaultPresetSlot >= 1 && song.defaultPresetSlot <= 5
              ? song.defaultPresetSlot
              : 1,
        }))
    : [];

  return {
    id: typeof raw.id === 'string' ? raw.id : slugifyName(name),
    path: typeof raw.path === 'string' ? raw.path : undefined,
    relativePath:
      typeof raw.relativePath === 'string'
        ? raw.relativePath
        : `${slugifyName(name)}.json`,
    tag: typeof raw.tag === 'string' ? raw.tag : undefined,
    color: typeof raw.color === 'string' ? normaliseHexColor(raw.color) : undefined,
    name,
    currentSetlistSongs: currentSongs,
    songCount:
      typeof raw.songCount === 'number'
        ? raw.songCount
        : currentSongs.length,
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : undefined,
  };
}

function setlistFileStem(name: string): string {
  return name
    .trim()
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '') || 'New-Setlist';
}

function canonicaliseSetlistPaths(setlists: SetlistFile[]): SetlistFile[] {
  const usedPaths = new Set<string>();
  return setlists.map((setlist) => {
    const currentRelativePath = (setlist.relativePath ?? '').replace(/\\/g, '/');
    const separatorIndex = currentRelativePath.lastIndexOf('/');
    const relativeDirectory = separatorIndex >= 0
      ? currentRelativePath.slice(0, separatorIndex + 1)
      : '';
    const stem = setlistFileStem(setlist.name);
    let relativePath = currentRelativePath || `${relativeDirectory}${stem}.json`;
    let suffix = 0;
    while (usedPaths.has(relativePath.toLowerCase())) {
      relativePath = `${relativeDirectory}${stem}-${setlist.id}${suffix ? `-${suffix}` : ''}.json`;
      suffix += 1;
    }
    usedPaths.add(relativePath.toLowerCase());
    const pathChanged = currentRelativePath !== relativePath;
    return {
      ...setlist,
      path: pathChanged ? undefined : setlist.path,
      relativePath,
    };
  });
}

function buildSetlistSavePayload(
  existingSetlists: SetlistFile[],
  currentSetlistId: string | null,
  setlistName: string,
  currentSetlistTag: string,
  currentSetlistColor: string,
  currentSetlistSongs: Song[],
): SetlistFile[] {
  if (!currentSetlistId) {
    return canonicaliseSetlistPaths(existingSetlists);
  }

  return canonicaliseSetlistPaths(existingSetlists.map((setlist) =>
    setlist.id === currentSetlistId
      ? {
          ...setlist,
          name: setlistName.trim() || 'New Setlist',
          tag: currentSetlistTag.trim() || undefined,
          color: currentSetlistColor,
          currentSetlistSongs,
          songCount: currentSetlistSongs.length,
        }
      : setlist,
  ));
}

function normaliseLiveSongLibraryEntry(source: SetlistSongLibraryEntry): SongWithPresets {
  const presets = source.presets
    .map((preset, index) => ({
      id: typeof preset.id === 'number' ? preset.id : index + 1,
      name: typeof preset.name === 'string' ? preset.name : `Preset ${index + 1}`,
      description: typeof preset.description === 'string' ? preset.description : '',
      color: normaliseHexColor(preset.color, EMPTY_COLOR),
      path: typeof preset.path === 'string' ? preset.path : undefined,
      footswitchMode: normaliseJamFootswitchMode(preset.footswitchMode),
      utilityAction: normaliseJamUtilityAction(preset.utilityAction),
    }))
    .slice(0, 5);
  const deletedSlots = new Set<number>();
  source.deletedSlots.forEach((value) => {
    const slot = Number(value);
    if (Number.isInteger(slot) && slot >= 1 && slot <= 5) {
      deletedSlots.add(slot);
    }
  });

  for (let slot = presets.length + 1; slot <= 5; slot += 1) {
    deletedSlots.add(slot);
  }

  while (presets.length < 5) {
    presets.push({
      id: presets.length + 1,
      name: `Preset ${presets.length + 1}`,
      description: 'Empty preset',
      color: EMPTY_COLOR,
    });
    deletedSlots.add(presets.length);
  }

  const normalised: SongWithPresets = {
    id: source.id,
    path: source.path,
    name: source.name,
    artist: source.artist || 'Unknown',
    tag: source.tag?.trim() ? source.tag : undefined,
    color: typeof source.color === 'string' ? normaliseHexColor(source.color) : undefined,
    createdAt: source.createdAt,
    presetCount: Math.max(0, 5 - deletedSlots.size),
    presets: presets.slice(0, 5),
    deletedSlots,
    tape: normaliseSongTapeAttachment(source.tape),
    tempo: source.tempo ?? null,
    tempoSource: source.tempoSource ?? 'unset',
    timeSignatureNumerator: source.timeSignatureNumerator ?? 4,
    timeSignatureDenominator: source.timeSignatureDenominator ?? 4,
    countInBars: source.countInBars ?? 1,
    defaultPresetSlot: source.defaultPresetSlot,
  };

  return {
    ...normalised,
    defaultPresetSlot: defaultPresetSlotForSong(normalised),
  };
}

function defaultPresetSlotForSong(song: SongWithPresets | null): number {
  if (!song) {
    return 1;
  }

  if (
    typeof song.defaultPresetSlot === 'number' &&
    song.defaultPresetSlot >= 1 &&
    song.defaultPresetSlot <= 5 &&
    !song.deletedSlots.has(song.defaultPresetSlot)
  ) {
    return song.defaultPresetSlot;
  }

  for (let slot = 1; slot <= 5; slot += 1) {
    if (!song.deletedSlots.has(slot)) {
      return slot;
    }
  }

  return 1;
}

function mergeLegacyVirtualStacks(primaryStack: unknown, fixedStack: unknown): unknown[] {
  const merged: unknown[] = [];
  if (Array.isArray(primaryStack)) {
    merged.push(...primaryStack);
  }
  if (Array.isArray(fixedStack)) {
    merged.push(...fixedStack);
  }
  return merged;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function getAvailablePresetSlots(song: SongWithPresets | null): number[] {
  if (!song) {
    return [];
  }

  const slots: number[] = [];
  for (let slot = 1; slot <= 5; slot += 1) {
    if (!song.deletedSlots.has(slot)) {
      slots.push(slot);
    }
  }
  return slots;
}

/**
 * Handle DraggableSong behavior for this module.
 */
interface SongDragGesture {
  interactionId: string;
  pointerId: number;
  handle: HTMLButtonElement;
  fromIndex: number;
  targetIndex: number;
  latestClientX: number;
  latestClientY: number;
  startClientX: number;
  startClientY: number;
  moved: boolean;
  frameId: number | null;
  targets: Array<{ index: number; midpoint: number }>;
}

let setlistPointerInteractionSequence = 0;
let lastHandledSetlistCreateRequestToken = 0;

function nextSetlistPointerInteractionId(): string {
  setlistPointerInteractionSequence += 1;
  return `setlist-dnd-${Date.now()}-${setlistPointerInteractionSequence}`;
}

interface SongDragVisual {
  fromIndex: number;
  targetIndex: number;
  songName: string;
  clientX: number;
  clientY: number;
}

/**
 * Set listView.
 */
export const SetlistManager = memo(function SetlistManager({
  isActive = true,
  createRequestToken = 0,
  songLibrary,
  onSongDetailChange,
  onSongActivationChange,
  onPlayInJam,
}: SetlistManagerProps) {
  const [existingSetlists, setExistingSetlists] = useState<SetlistFile[]>([]);
  const decision = useManagerDecision();

  // Local state drives reactive UI updates when values change.
  const [showSongPicker, setShowSongPicker] = useState(false);
  // Local state drives reactive UI updates when values change.
  const [managerSearchQuery, setManagerSearchQuery] = useState('');
  const [songPickerQuery, setSongPickerQuery] = useState('');
  const [songPickerSortBy, setSongPickerSortBy] = useState<SongLibrarySortBy>('createdAt');
  const [songPickerSortDirection, setSongPickerSortDirection] = useState<SongLibrarySortDirection>(
    defaultSongLibrarySortDirection('createdAt'),
  );
  const [managerSortBy, setManagerSortBy] = useState<SetlistManagerSortBy>('createdAt');
  const [managerSortDirection, setManagerSortDirection] = useState<SetlistManagerSortDirection>(
    defaultSetlistManagerSortDirection('createdAt'),
  );
  // Local state drives reactive UI updates when values change.
  const [isEditingSetlist, setIsEditingSetlist] = useState(false);
  const [currentSetlistSongs, setCurrentSetlistSongs] = useState<Song[]>([]);
  // Local state drives reactive UI updates when values change.
  const [setlistName, setSetlistName] = useState('New Setlist');
  const [currentSetlistTag, setCurrentSetlistTag] = useState('');
  const [currentSetlistColor, setCurrentSetlistColor] = useState(() => paletteColor('setlist', 0));
  const [currentSetlistId, setCurrentSetlistId] = useState<string | null>(null);
  const [selectedSongForDetail, setSelectedSongForDetail] = useState<string | null>(null);
  const [selectedSetlistSongId, setSelectedSetlistSongId] = useState<string | null>(null);
  const [activePresetIndex, setActivePresetIndex] = useState<number | null>(null);
  const [currentSetlistPath, setCurrentSetlistPath] = useState('');
  const [showCreateSetlistModal, setShowCreateSetlistModal] = useState(false);
  const [showSetlistSettings, setShowSetlistSettings] = useState(false);
  const [setlistStatus, setSetlistStatus] = useState('');
  const [hydrationAttempt, setHydrationAttempt] = useState(0);
  const [songsWithPresets, setSongsWithPresets] = useState<SongWithPresets[]>([]);
  const [songsLoaded, setSongsLoaded] = useState(false);
  const [selectedSongPickerIds, setSelectedSongPickerIds] = useState<string[]>([]);
  const [armedSongDeleteId, setArmedSongDeleteId] = useState<string | null>(null);
  const [setlistSettingsDraft, setSetlistSettingsDraft] = useState<{ name: string; tag: string; color: string }>({
    name: 'New Setlist',
    tag: '',
    color: paletteColor('setlist', 0),
  });
  const apiClientRef = useRef<HoustonApi | null>(null);
  const hasHydratedRef = useRef(false);
  // Initial loads are asynchronous. Track mutations so an older response cannot
  // put a just-deleted setlist back into the manager.
  const setlistMutationVersionRef = useRef(0);
  const pendingDeletedSetlistIdsRef = useRef<Set<string>>(new Set());
  const [deletingSetlistIds, setDeletingSetlistIds] = useState<Set<string>>(() => new Set());
  const [isHydrated, setIsHydrated] = useState(false);
  const persistenceVersionRef = useRef(0);
  const lastPersistedVersionRef = useRef(0);
  const lastPersistedPayloadRef = useRef('[]');
  const persistenceStateRef = useRef({
    existingSetlists,
    currentSetlistId,
    setlistName,
    currentSetlistTag,
    currentSetlistColor,
    currentSetlistSongs,
  });
  persistenceStateRef.current = {
    existingSetlists,
    currentSetlistId,
    setlistName,
    currentSetlistTag,
    currentSetlistColor,
    currentSetlistSongs,
  };
  const songCardRefs = useRef(new Map<number, HTMLDivElement>());
  const songDragGestureRef = useRef<SongDragGesture | null>(null);
  const songDragGhostRef = useRef<HTMLDivElement | null>(null);
  const suppressSongHandleClickRef = useRef(false);
  const [songDragVisual, setSongDragVisual] = useState<SongDragVisual | null>(null);
  const [tapSongSourceIndex, setTapSongSourceIndex] = useState<number | null>(null);

  const registerSongCard = useCallback((index: number, node: HTMLDivElement | null) => {
    if (node) {
      songCardRefs.current.set(index, node);
    } else {
      songCardRefs.current.delete(index);
    }
  }, []);

  const resetArmedSongDeleteAction = useCallback(() => {
    setArmedSongDeleteId(null);
  }, []);

  const getApiClient = useCallback(async (): Promise<HoustonApi | null> => {
    if (apiClientRef.current) {
      return apiClientRef.current;
    }

    const api = await connectHoustonApi();
    apiClientRef.current = api;
    return api;
  }, []);

  const refreshSongsFromApi = useCallback(async () => {
    if (songLibrary) {
      return;
    }
    const api = await getApiClient();
    if (!api) {
      return;
    }

    const songsResponse = await api.loadSongLibrary();
    if (!songsResponse.ok || !Array.isArray(songsResponse.songs)) {
      return;
    }

    const normalisedSongs = songsResponse.songs
      .map(normaliseSongLibraryEntry)
      .filter((song): song is SongWithPresets => song !== null);
    setSongsWithPresets(normalisedSongs);
    setSongsLoaded(true);
  }, [getApiClient, songLibrary]);

  // Side effects keep timers, subscriptions, and external data in sync.
  useEffect(() => {
    if (!isActive || hasHydratedRef.current) {
      return;
    }
    let cancelled = false;
    setSetlistStatus('');

    (async () => {
      const api = await getApiClient();
      if (!api) {
        setSetlistStatus('Cannot load setlists: backend unavailable');
        return;
      }

      const requestMutationVersion = setlistMutationVersionRef.current;
      const response = await api.loadSetlistLibrary();
      if (cancelled) {
        return;
      }

      if (!response.ok || !Array.isArray(response.setlists)) {
        setSetlistStatus(`Cannot load setlists: ${response.error ?? 'Unknown error'}`);
        return;
      }
      if (requestMutationVersion === setlistMutationVersionRef.current) {
        const setlists = response.setlists
          .map(normaliseSetlistEntry)
          .filter((entry): entry is SetlistFile => (
            entry !== null && !pendingDeletedSetlistIdsRef.current.has(entry.id)
          ));
        setExistingSetlists(setlists);
        lastPersistedPayloadRef.current = JSON.stringify(canonicaliseSetlistPaths(setlists));
      }

      await refreshSongsFromApi();
      if (cancelled) return;

      hasHydratedRef.current = true;
      setIsHydrated(true);
    })().catch((error) => {
      if (!cancelled) setSetlistStatus(`Cannot load setlists: ${String(error)}`);
    });

    // Render the UI tree for the current state and props.
    return () => {
      cancelled = true;
    };
  }, [getApiClient, hydrationAttempt, isActive, refreshSongsFromApi]);

  useEffect(() => {
    if (!isActive || !songLibrary) {
      return;
    }

    setSongsWithPresets(songLibrary.map(normaliseLiveSongLibraryEntry));
    setSongsLoaded(true);
  }, [isActive, songLibrary]);

  useEffect(() => {
    if (!isActive || !showSongPicker || songLibrary) {
      return;
    }

    void refreshSongsFromApi();
  }, [isActive, refreshSongsFromApi, showSongPicker, songLibrary]);

  // Side effects keep timers, subscriptions, and external data in sync.
  useEffect(() => {
    if (!isActive || !isHydrated) {
      return;
    }

    const requestedPayload = buildSetlistSavePayload(
      existingSetlists, currentSetlistId, setlistName,
      currentSetlistTag, currentSetlistColor, currentSetlistSongs,
    );
    if (JSON.stringify(requestedPayload) === lastPersistedPayloadRef.current) return;

    persistenceVersionRef.current += 1;
    const version = persistenceVersionRef.current;

    const timer = window.setTimeout(async () => {
      const api = await getApiClient();
      if (!api) {
        return;
      }

      const state = persistenceStateRef.current;
      const payload = buildSetlistSavePayload(
        state.existingSetlists.filter((entry) => !pendingDeletedSetlistIdsRef.current.has(entry.id)),
        state.currentSetlistId, state.setlistName, state.currentSetlistTag,
        state.currentSetlistColor, state.currentSetlistSongs,
      );

      const response = await api.saveSetlistLibrary(payload, { progressIntent: 'background' });
      if (response.ok) {
        lastPersistedVersionRef.current = Math.max(lastPersistedVersionRef.current, version);
        lastPersistedPayloadRef.current = JSON.stringify(payload);
        setSetlistStatus('Setlists saved');
      } else {
        setSetlistStatus(`Setlist save failed: ${response.error ?? 'Unknown error'}`);
      }
    }, 400);

    // Render the UI tree for the current state and props.
    return () => {
      window.clearTimeout(timer);
    };
  }, [currentSetlistColor, currentSetlistId, currentSetlistSongs, currentSetlistTag, existingSetlists, getApiClient, isActive, isHydrated, setlistName]);

  useEffect(() => () => {
    if (
      !hasHydratedRef.current
      || persistenceVersionRef.current <= lastPersistedVersionRef.current
    ) {
      return;
    }

    const api = apiClientRef.current;
    if (!api) {
      return;
    }
    const state = persistenceStateRef.current;
    const payload = buildSetlistSavePayload(
      state.existingSetlists.filter((entry) => !pendingDeletedSetlistIdsRef.current.has(entry.id)),
      state.currentSetlistId,
      state.setlistName,
      state.currentSetlistTag,
      state.currentSetlistColor,
      state.currentSetlistSongs,
    );
    void api.saveSetlistLibrary(payload, { progressIntent: 'background' }).catch(() => undefined);
  }, []);

  // Filter and sort song library
  const filteredSongs = songsWithPresets
    .filter(song => {
      const query = songPickerQuery.toLowerCase();
      return (
        song.name.toLowerCase().includes(query) ||
        song.artist.toLowerCase().includes(query) ||
        (song.tag ?? '').toLowerCase().includes(query)
      );
    })
    .sort((a, b) => compareSongLibraryEntries(a, b, songPickerSortBy, songPickerSortDirection));

  const setlistBrowserState = buildManagerEntries(
    existingSetlists.map((setlist) => ({
      ...setlist,
      path: setlist.path ?? setlist.relativePath ?? `${slugifyName(setlist.name)}.json`,
      relativePath: setlist.relativePath ?? `${slugifyName(setlist.name)}.json`,
      subtitle: `${setlist.songCount} songs`,
      badge: `${setlist.songCount}`,
    })),
    currentSetlistPath,
    managerSearchQuery,
  );
  const sortedSetlistFiles = [...setlistBrowserState.files].sort((left, right) => {
    let comparison = 0;

    if (managerSortBy === 'name') {
      comparison = left.name.localeCompare(right.name);
    } else if (managerSortBy === 'tag') {
      comparison = (left.tag ?? '').localeCompare(right.tag ?? '');
    } else if (managerSortBy === 'songCount') {
      comparison = (left.songCount ?? 0) - (right.songCount ?? 0);
    } else {
      comparison = timestampForSort(left.createdAt) - timestampForSort(right.createdAt);
    }

    const directed = managerSortDirection === 'asc' ? comparison : -comparison;
    if (directed !== 0) {
      return directed;
    }

    return left.name.localeCompare(right.name);
  });
  const setlistEntries = [...setlistBrowserState.directories, ...sortedSetlistFiles];
  const availableSetlistTags = collectUniqueTags(existingSetlists.map((setlist) => setlist.tag));
  const availableSongTags = collectUniqueTags(songsWithPresets.map((song) => song.tag));

  const closeSongPicker = useCallback(() => {
    resetArmedSongDeleteAction();
    setShowSongPicker(false);
    setSongPickerQuery('');
    setSelectedSongPickerIds([]);
  }, [resetArmedSongDeleteAction]);

  const handleToggleSongPickerSelection = useCallback((librarySong: SongWithPresets) => {
    setSelectedSongPickerIds((current) => (
      current.includes(librarySong.id)
        ? current.filter((id) => id !== librarySong.id)
        : [...current, librarySong.id]
    ));
  }, []);

  const handleConfirmAddSongs = useCallback(() => {
    if (selectedSongPickerIds.length === 0) {
      return;
    }

    const selectedSongs = selectedSongPickerIds
      .map((songId) => songsWithPresets.find((song) => song.id === songId))
      .filter((song): song is SongWithPresets => song !== undefined)
      .map((librarySong, index) => ({
        id: `song-${Date.now()}-${index}`,
        songId: librarySong.id,
        name: librarySong.name,
        path: librarySong.path,
        defaultPresetSlot: defaultPresetSlotForSong(librarySong),
      }));

    setCurrentSetlistSongs((current) => [...current, ...selectedSongs]);
    closeSongPicker();
  }, [closeSongPicker, selectedSongPickerIds, songsWithPresets]);

  const moveCurrentSong = useCallback((fromIndex: number, toIndex: number) => {
    if (fromIndex === toIndex) {
      return;
    }
    setCurrentSetlistSongs((current) => {
      if (
        fromIndex < 0
        || toIndex < 0
        || fromIndex >= current.length
        || toIndex >= current.length
      ) {
        return current;
      }
      const updated = [...current];
      const [moved] = updated.splice(fromIndex, 1);
      updated.splice(toIndex, 0, moved);
      return updated;
    });
  }, []);

  const applySongDragFrame = useCallback(() => {
    const gesture = songDragGestureRef.current;
    if (!gesture) {
      return;
    }

    if (songDragGhostRef.current) {
      songDragGhostRef.current.style.transform = `translate3d(${gesture.latestClientX + 18}px, ${gesture.latestClientY + 18}px, 0)`;
    }

    let nextTarget = gesture.targetIndex;
    let nearestDistance = Number.POSITIVE_INFINITY;
    for (const target of gesture.targets) {
      const distance = Math.abs(gesture.latestClientY - target.midpoint);
      if (distance < nearestDistance) {
        nearestDistance = distance;
        nextTarget = target.index;
      }
    }
    const currentTarget = gesture.targets.find((target) => target.index === gesture.targetIndex);
    const candidateTarget = gesture.targets.find((target) => target.index === nextTarget);
    if (currentTarget && candidateTarget && nextTarget !== gesture.targetIndex) {
      const boundary = (currentTarget.midpoint + candidateTarget.midpoint) / 2;
      const hysteresis = 6;
      if (
        (nextTarget > gesture.targetIndex && gesture.latestClientY < boundary + hysteresis)
        || (nextTarget < gesture.targetIndex && gesture.latestClientY > boundary - hysteresis)
      ) {
        nextTarget = gesture.targetIndex;
      }
    }
    if (nextTarget === gesture.targetIndex) {
      return;
    }

    gesture.targetIndex = nextTarget;
    setSongDragVisual((current) => current ? {
      ...current,
      targetIndex: nextTarget,
      clientX: gesture.latestClientX,
      clientY: gesture.latestClientY,
    } : current);
  }, []);

  const scheduleSongDragFrame = useCallback(() => {
    const gesture = songDragGestureRef.current;
    if (!gesture || gesture.frameId !== null) {
      return;
    }
    gesture.frameId = window.requestAnimationFrame(() => {
      gesture.frameId = null;
      applySongDragFrame();
    });
  }, [applySongDragFrame]);

  const clearSongDrag = useCallback((outcome: 'commit' | 'cancel' = 'cancel') => {
    const gesture = songDragGestureRef.current;
    if (!gesture) {
      return;
    }
    songDragGestureRef.current = null;
    if (gesture.frameId !== null) {
      window.cancelAnimationFrame(gesture.frameId);
    }
    suppressSongHandleClickRef.current = gesture.moved;
    setSongDragVisual(null);
    try {
      if (gesture.handle.hasPointerCapture(gesture.pointerId)) {
        gesture.handle.releasePointerCapture(gesture.pointerId);
      }
    } catch {
      // The browser can release capture before blur/navigation cleanup runs.
    }
    markBrowserInteractionEnd(gesture.interactionId, outcome);
  }, []);

  const handleSongDragPointerDown = useCallback((
    index: number,
    song: Song,
    event: ReactPointerEvent<HTMLButtonElement>,
  ) => {
    if (
      songDragGestureRef.current
      || !event.isPrimary
      || (event.pointerType === 'mouse' && event.button !== 0)
    ) {
      return;
    }
    event.stopPropagation();
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      return;
    }
    const targets = [...songCardRefs.current.entries()]
      .map(([targetIndex, node]) => {
        const rect = node.getBoundingClientRect();
        return { index: targetIndex, midpoint: rect.top + (rect.height / 2) };
      })
      .sort((left, right) => left.index - right.index);
    songDragGestureRef.current = {
      interactionId: nextSetlistPointerInteractionId(),
      pointerId: event.pointerId,
      handle: event.currentTarget,
      fromIndex: index,
      targetIndex: index,
      latestClientX: event.clientX,
      latestClientY: event.clientY,
      startClientX: event.clientX,
      startClientY: event.clientY,
      moved: false,
      frameId: null,
      targets,
    };
    markBrowserInteractionStart(
      songDragGestureRef.current.interactionId,
      'setlist-dnd',
    );
    setSongDragVisual({
      fromIndex: index,
      targetIndex: index,
      songName: song.name,
      clientX: event.clientX,
      clientY: event.clientY,
    });
  }, []);

  const handleSongDragPointerMove = useCallback((event: ReactPointerEvent<HTMLButtonElement>) => {
    const gesture = songDragGestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) {
      return;
    }
    event.preventDefault();
    gesture.latestClientX = event.clientX;
    gesture.latestClientY = event.clientY;
    if (!gesture.moved) {
      gesture.moved = Math.hypot(
        event.clientX - gesture.startClientX,
        event.clientY - gesture.startClientY,
      ) >= 4;
    }
    scheduleSongDragFrame();
  }, [scheduleSongDragFrame]);

  const finishSongDrag = useCallback((
    event: ReactPointerEvent<HTMLButtonElement>,
    cancelled: boolean,
  ) => {
    const gesture = songDragGestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) {
      return;
    }
    gesture.latestClientX = event.clientX;
    gesture.latestClientY = event.clientY;
    if (gesture.frameId !== null) {
      window.cancelAnimationFrame(gesture.frameId);
      gesture.frameId = null;
    }
    applySongDragFrame();
    const moved = gesture.moved;
    suppressSongHandleClickRef.current = moved;
    if (!cancelled && moved && gesture.fromIndex !== gesture.targetIndex) {
      setTapSongSourceIndex(null);
      moveCurrentSong(gesture.fromIndex, gesture.targetIndex);
      clearSongDrag('commit');
      return;
    }
    clearSongDrag('cancel');
  }, [applySongDragFrame, clearSongDrag, moveCurrentSong]);

  const handleSongDragPointerUp = useCallback((event: ReactPointerEvent<HTMLButtonElement>) => {
    finishSongDrag(event, false);
  }, [finishSongDrag]);

  const handleSongDragPointerCancel = useCallback((event: ReactPointerEvent<HTMLButtonElement>) => {
    finishSongDrag(event, true);
  }, [finishSongDrag]);

  const handleSongDragHandleClick = useCallback((
    index: number,
    event: React.MouseEvent<HTMLButtonElement>,
  ) => {
    if (suppressSongHandleClickRef.current) {
      suppressSongHandleClickRef.current = false;
      event.preventDefault();
      return;
    }
    if (tapSongSourceIndex === null) {
      setTapSongSourceIndex(index);
      return;
    }
    if (tapSongSourceIndex === index) {
      setTapSongSourceIndex(null);
      return;
    }
    moveCurrentSong(tapSongSourceIndex, index);
    setTapSongSourceIndex(null);
  }, [moveCurrentSong, tapSongSourceIndex]);

  const handleSongDragHandleKeyDown = useCallback((
    index: number,
    event: ReactKeyboardEvent<HTMLButtonElement>,
  ) => {
    let targetIndex: number | null = null;
    if (event.key === 'ArrowUp') {
      targetIndex = Math.max(0, index - 1);
    } else if (event.key === 'ArrowDown') {
      targetIndex = Math.min(currentSetlistSongs.length - 1, index + 1);
    } else if (event.key === 'Home') {
      targetIndex = 0;
    } else if (event.key === 'End') {
      targetIndex = currentSetlistSongs.length - 1;
    }
    if (targetIndex === null) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (targetIndex !== index) {
      moveCurrentSong(index, targetIndex);
    }
    setTapSongSourceIndex(null);
  }, [currentSetlistSongs.length, moveCurrentSong]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        clearSongDrag();
      }
    };
    const handleBlur = () => clearSongDrag('cancel');
    if (!isActive) {
      clearSongDrag();
      setTapSongSourceIndex(null);
      return;
    }
    window.addEventListener('blur', handleBlur);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('blur', handleBlur);
      window.removeEventListener('keydown', handleKeyDown);
      clearSongDrag();
    };
  }, [clearSongDrag, isActive]);

  const handleRemoveSong = useCallback((songId: string) => {
    setTapSongSourceIndex(null);
    setArmedSongDeleteId((current) => (current === songId ? null : current));
    setCurrentSetlistSongs((current) => current.filter((song) => song.id !== songId));
    if (selectedSetlistSongId === songId) {
      setSelectedSetlistSongId(null);
      setSelectedSongForDetail(null);
      setActivePresetIndex(null);
      onSongDetailChange(false);
      onSongActivationChange?.(null);
    }
  }, [onSongActivationChange, onSongDetailChange, selectedSetlistSongId]);

  const handleSongDeleteActionTap = useCallback((songId: string) => {
    if (armedSongDeleteId === songId) {
      handleRemoveSong(songId);
      return;
    }
    setArmedSongDeleteId(songId);
  }, [armedSongDeleteId, handleRemoveSong]);

  useEffect(() => {
    if (!isActive || !armedSongDeleteId) {
      return;
    }
    const timerId = window.setTimeout(() => {
      setArmedSongDeleteId(null);
    }, SETLIST_SONG_DELETE_CONFIRM_TIMEOUT_MS);
    return () => window.clearTimeout(timerId);
  }, [armedSongDeleteId, isActive]);

  useEffect(() => {
    if (!isActive || !armedSongDeleteId) {
      return;
    }
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Element && target.closest('[data-setlist-confirm-action="true"]')) {
        return;
      }
      setArmedSongDeleteId(null);
    };
    window.addEventListener('pointerdown', handlePointerDown, true);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown, true);
    };
  }, [armedSongDeleteId, isActive]);

  const handleCreateSetlist = () => {
    setShowCreateSetlistModal(true);
  };

  const startSetlistEditor = useCallback((name: string, tag: string, color?: string, forceUniqueFileName = false) => {
    const newId = `setlist-${Date.now()}`;
    const relativeDirectory = currentSetlistPath ? `${currentSetlistPath}/` : '';
    const preferredStem = setlistFileStem(name);
    const preferredRelativePath = `${relativeDirectory}${preferredStem}.json`;
    const hasPathCollision = existingSetlists.some((setlist) => (
      (setlist.relativePath ?? '').replace(/\\/g, '/').toLowerCase() === preferredRelativePath.toLowerCase()
    ));
    const fileStem = forceUniqueFileName || hasPathCollision
      ? `${preferredStem}-${newId}`
      : preferredStem;
    const nextSetlist: SetlistFile = {
      id: newId,
      path: undefined,
      relativePath: `${relativeDirectory}${fileStem}.json`,
      tag: tag || undefined,
      color: color || paletteColor('setlist', existingSetlists.length),
      name,
      currentSetlistSongs: [],
      songCount: 0,
      createdAt: new Date().toISOString(),
    };
    setCurrentSetlistId(newId);
    setExistingSetlists((prev) => [...prev, nextSetlist]);
    setIsEditingSetlist(true);
    setCurrentSetlistSongs([]);
    setSetlistName(name);
    setCurrentSetlistTag(tag);
    setCurrentSetlistColor(color || paletteColor('setlist', existingSetlists.length));
  }, [currentSetlistPath, existingSetlists]);

  const handleConfirmCreateSetlist = ({ name, tag, color }: { name: string; tag: string; color?: string }) => {
    startSetlistEditor(name, tag, color);
    setShowCreateSetlistModal(false);
  };

  useEffect(() => {
    if (
      !isHydrated
      || !createRequestToken
      || createRequestToken <= lastHandledSetlistCreateRequestToken
    ) {
      return;
    }

    lastHandledSetlistCreateRequestToken = createRequestToken;
    startSetlistEditor('New Setlist', '', paletteColor('setlist', existingSetlists.length), true);
  }, [createRequestToken, isHydrated, startSetlistEditor]);

  const runWithSetlistWarning = (setlist: SetlistFile, action: () => void) => {
    const missing = songsLoaded ? setlist.currentSetlistSongs.filter((song) => !resolveSetlistSong(song, songsWithPresets)) : [];
    if (!missing.length) { action(); return; }
    decision.warn(setlist.name, 'This Setlist Needs A Song That This Device No Longer Has',
      missing.map((song) => `Song: ${displayManagerName(song.name)}`), action);
  };

  const openSetlistNow = (setlist: SetlistFile) => {
    setCurrentSetlistId(setlist.id);
    setSetlistName(setlist.name);
    setCurrentSetlistTag(setlist.tag || '');
    setCurrentSetlistColor(setlist.color || paletteColor('setlist', 0));
    setCurrentSetlistSongs(setlist.currentSetlistSongs);
    setIsEditingSetlist(true);
  };


  const handleOpenSetlist = (setlist: SetlistFile) => {
    runWithSetlistWarning(setlist, () => openSetlistNow(setlist));
  };

  const handleDuplicateSetlist = (setlist: SetlistFile, event?: React.MouseEvent) => {
    event?.stopPropagation();
    if (deletingSetlistIds.has(setlist.id)) {
      return;
    }

    const duplicateId = `setlist-${Date.now()}`;
    const sourcePath = (setlist.relativePath ?? '').replace(/\\/g, '/');
    const sourceDirectoryEnd = sourcePath.lastIndexOf('/');
    const sourceDirectory = sourceDirectoryEnd >= 0 ? sourcePath.slice(0, sourceDirectoryEnd + 1) : '';
    const duplicateName = nextDuplicateName(
      setlist.name,
      existingSetlists
        .filter((entry) => {
          const entryPath = (entry.relativePath ?? '').replace(/\\/g, '/');
          const entryDirectoryEnd = entryPath.lastIndexOf('/');
          return (entryDirectoryEnd >= 0 ? entryPath.slice(0, entryDirectoryEnd + 1) : '') === sourceDirectory;
        })
        .map((entry) => entry.name),
    );
    const preferredStem = setlistFileStem(duplicateName);
    const preferredRelativePath = `${sourceDirectory}${preferredStem}.json`;
    const hasPathCollision = existingSetlists.some((entry) => (
      (entry.relativePath ?? '').replace(/\\/g, '/').toLowerCase() === preferredRelativePath.toLowerCase()
    ));
    const duplicate: SetlistFile = {
      ...setlist,
      id: duplicateId,
      path: undefined,
      relativePath: `${sourceDirectory}${hasPathCollision ? `${preferredStem}-${duplicateId}` : preferredStem}.json`,
      name: duplicateName,
      currentSetlistSongs: setlist.currentSetlistSongs.map((song) => ({ ...song })),
      createdAt: new Date().toISOString(),
    };

    setExistingSetlists((current) => [...current, duplicate]);
    setSetlistStatus(`Setlist duplicated: ${duplicateName}`);
  };

  const handleDeleteSetlist = (setlistId: string, event?: React.MouseEvent) => {
    event?.stopPropagation();
    if (deletingSetlistIds.has(setlistId) || pendingDeletedSetlistIdsRef.current.has(setlistId)) {
      return;
    }

    pendingDeletedSetlistIdsRef.current.add(setlistId);
    setlistMutationVersionRef.current += 1;
    setDeletingSetlistIds((current) => new Set(current).add(setlistId));

    void (async () => {
      const api = await getApiClient();
      if (!api) {
        throw new Error('Backend unavailable');
      }

      const state = persistenceStateRef.current;
      const payload = buildSetlistSavePayload(
        state.existingSetlists.filter((entry) => !pendingDeletedSetlistIdsRef.current.has(entry.id)),
        state.currentSetlistId, state.setlistName, state.currentSetlistTag,
        state.currentSetlistColor, state.currentSetlistSongs,
      );
      const response = await api.saveSetlistLibrary(payload);
      if (!response.ok) {
        throw new Error(response.error ?? 'Unknown error');
      }

      setExistingSetlists((current) => current.filter((entry) => entry.id !== setlistId));
      if (currentSetlistId === setlistId) {
        setIsEditingSetlist(false);
        setCurrentSetlistId(null);
        setCurrentSetlistSongs([]);
        setCurrentSetlistTag('');
        setCurrentSetlistColor(paletteColor('setlist', 0));
        setSetlistName('New Setlist');
      }
      setSetlistStatus('Setlist deleted');
    })().catch((error) => {
      pendingDeletedSetlistIdsRef.current.delete(setlistId);
      setSetlistStatus(`Cannot delete setlist: ${error instanceof Error ? error.message : String(error)}`);
    }).finally(() => {
      setDeletingSetlistIds((current) => {
        const next = new Set(current);
        next.delete(setlistId);
        return next;
      });
    });
  };

  const requestDeleteSetlist = (setlist: SetlistFile, event: React.MouseEvent) => {
    event.stopPropagation();
    if (deletingSetlistIds.has(setlist.id) || pendingDeletedSetlistIdsRef.current.has(setlist.id)) return;
    decision.remove(setlist.name, 'Items', () => handleDeleteSetlist(setlist.id));
  };

  const handleBackToList = () => {
    resetArmedSongDeleteAction();
    if (currentSetlistId) {
      setExistingSetlists((prev) =>
        prev.map((setlist) =>
          setlist.id === currentSetlistId
            ? {
                ...setlist,
                name: setlistName.trim() || 'New Setlist',
                tag: currentSetlistTag.trim() || undefined,
                color: currentSetlistColor,
                currentSetlistSongs,
                songCount: currentSetlistSongs.length,
              }
            : setlist,
        ),
      );
    }
    setIsEditingSetlist(false);
    setCurrentSetlistSongs([]);
    setCurrentSetlistTag('');
    setCurrentSetlistColor(paletteColor('setlist', 0));
    setCurrentSetlistId(null);
  };

  const colorPalettes = useColorPaletteConfig();

  const openSetlistSettingsDialog = useCallback(() => {
    resetArmedSongDeleteAction();
    setSetlistSettingsDraft({
      name: setlistName,
      tag: currentSetlistTag,
      color: currentSetlistColor,
    });
    setShowSetlistSettings(true);
  }, [currentSetlistColor, currentSetlistTag, resetArmedSongDeleteAction, setlistName]);

  const applySetlistSettings = useCallback(() => {
    resetArmedSongDeleteAction();
    const nextName = setlistSettingsDraft.name.trim() || 'New Setlist';
    const nextTag = setlistSettingsDraft.tag.trim();
    const nextColor = setlistSettingsDraft.color;
    setSetlistName(nextName);
    setCurrentSetlistTag(nextTag);
    setCurrentSetlistColor(nextColor);
    if (currentSetlistId) {
      setExistingSetlists((prev) => prev.map((setlist) => (
        setlist.id === currentSetlistId
          ? {
              ...setlist,
              name: nextName,
              tag: nextTag || undefined,
              color: nextColor,
            }
          : setlist
      )));
    }
    setShowSetlistSettings(false);
  }, [currentSetlistId, resetArmedSongDeleteAction, setlistSettingsDraft.color, setlistSettingsDraft.name, setlistSettingsDraft.tag]);

  const fullSongForSetlistSong = useCallback((song: Song): SongWithPresets | null => {
    return resolveSetlistSong(song, songsWithPresets);
  }, [songsWithPresets]);

  const handleSetlistSongDefaultPresetSlotChange = useCallback((setlistSongId: string, requestedSlotId: number) => {
    resetArmedSongDeleteAction();
    const clampedSlotId = Math.max(1, Math.min(5, Math.trunc(requestedSlotId || 1)));
    const setlistSong = currentSetlistSongs.find((entry) => entry.id === setlistSongId);
    if (!setlistSong) {
      return;
    }

    const librarySong = fullSongForSetlistSong(setlistSong);
    const resolvedSlot = librarySong
      ? (librarySong.deletedSlots.has(clampedSlotId) ? defaultPresetSlotForSong(librarySong) : clampedSlotId)
      : clampedSlotId;

    setCurrentSetlistSongs((current) => current.map((entry) => {
      if (entry.id !== setlistSongId) {
        return entry;
      }

      return {
        ...entry,
        defaultPresetSlot: resolvedSlot,
      };
    }));
  }, [
    currentSetlistSongs,
    fullSongForSetlistSong,
    resetArmedSongDeleteAction,
  ]);

  const buildJamSongChain = useCallback((setlistSongs: Song[]): SetlistJamPlayRequestSong[] => (
    setlistSongs
      .map((song) => {
        const fullSong = fullSongForSetlistSong(song);
        if (!fullSong) {
          return null;
        }

        const preferredSlot =
          typeof song.defaultPresetSlot === 'number' && song.defaultPresetSlot >= 1 && song.defaultPresetSlot <= 5
            ? song.defaultPresetSlot
            : typeof fullSong.defaultPresetSlot === 'number' && fullSong.defaultPresetSlot >= 1 && fullSong.defaultPresetSlot <= 5
              ? fullSong.defaultPresetSlot
              : defaultPresetSlotForSong(fullSong);

        return {
          id: fullSong.id,
          name: fullSong.name,
          artist: fullSong.artist,
          tag: fullSong.tag,
          color: fullSong.color,
          presets: fullSong.presets,
          deletedSlots: new Set(fullSong.deletedSlots),
          defaultPresetSlot: fullSong.deletedSlots.has(preferredSlot)
            ? defaultPresetSlotForSong(fullSong)
            : preferredSlot,
          tape: fullSong.tape,
          tempo: fullSong.tempo,
          tempoSource: fullSong.tempoSource,
          timeSignatureNumerator: fullSong.timeSignatureNumerator,
          timeSignatureDenominator: fullSong.timeSignatureDenominator,
          countInBars: fullSong.countInBars,
        };
      })
      .filter((song): song is SetlistJamPlayRequestSong => song !== null)
  ), [fullSongForSetlistSong]);

  const playSetlistSongsInJam = useCallback((
    setlistSongs: Song[],
    startIndex: number,
    setlistMetadata?: { id: string; name: string; tag?: string; color?: string },
  ) => {
    const jamSongs = buildJamSongChain(setlistSongs);
    if (jamSongs.length !== setlistSongs.length) {
      const missingSongs = setlistSongs.filter((song) => !fullSongForSetlistSong(song));
      setSetlistStatus(missingSetlistSongsMessage(missingSongs));
      return;
    }
    if (jamSongs.length === 0) {
      setSetlistStatus('Cannot play setlist: no valid songs');
      return;
    }

    setSetlistStatus('');
    const clampedStartIndex = Math.max(0, Math.min(startIndex, jamSongs.length - 1));
    onPlayInJam?.({
      source: 'setlist',
      setlistId: setlistMetadata?.id ?? currentSetlistId ?? undefined,
      setlistName: setlistMetadata?.name.trim() || setlistName.trim() || undefined,
      setlistTag: setlistMetadata?.tag?.trim() || currentSetlistTag.trim() || undefined,
      setlistColor: setlistMetadata?.color ?? currentSetlistColor,
      startIndex: clampedStartIndex,
      songs: jamSongs,
    });
    onSongDetailChange(false);
  }, [
    buildJamSongChain,
    currentSetlistColor,
    currentSetlistId,
    currentSetlistTag,
    onPlayInJam,
    onSongDetailChange,
    fullSongForSetlistSong,
    setlistName,
  ]);

  const handleSongClick = useCallback((song: Song) => {
    resetArmedSongDeleteAction();
    const songIndex = currentSetlistSongs.findIndex((entry) => entry.id === song.id);
    if (songIndex < 0) {
      return;
    }
    playSetlistSongsInJam(currentSetlistSongs, songIndex);
  }, [currentSetlistSongs, playSetlistSongsInJam, resetArmedSongDeleteAction]);

  const handlePlayFirstSongFromNavbar = useCallback(() => {
    resetArmedSongDeleteAction();
    if (currentSetlistSongs.length === 0) {
      setSetlistStatus('Cannot play setlist: no songs');
      return;
    }
    handleSongClick(currentSetlistSongs[0]);
  }, [currentSetlistSongs, handleSongClick, resetArmedSongDeleteAction]);

  const handleAddSongFromNavbar = useCallback(() => {
    resetArmedSongDeleteAction();
    setShowSongPicker(true);
  }, [resetArmedSongDeleteAction]);

  useEffect(() => {
    if (!isActive) {
      return;
    }
    (window as any).__setlistNavbarPlayFirstSongHandler = handlePlayFirstSongFromNavbar;
    (window as any).__setlistNavbarAddSongHandler = handleAddSongFromNavbar;
    (window as any).__setlistNavbarSetTitleHandler = (value: string) => {
      setSetlistName(value);
    };
    (window as any).__setlistOpenSettingsHandler = () => {
      if (isEditingSetlist && !selectedSongForDetail) {
        openSetlistSettingsDialog();
        return true;
      }
      return false;
    };

    return () => {
      delete (window as any).__setlistNavbarPlayFirstSongHandler;
      delete (window as any).__setlistNavbarAddSongHandler;
      delete (window as any).__setlistNavbarSetTitleHandler;
      delete (window as any).__setlistOpenSettingsHandler;
    };
  }, [handleAddSongFromNavbar, handlePlayFirstSongFromNavbar, isActive, isEditingSetlist, openSetlistSettingsDialog, selectedSongForDetail]);

  useEffect(() => {
    if (!isActive) {
      return;
    }
    const navbarState = {
      isEditorActive: isEditingSetlist && !selectedSongForDetail,
      title: setlistName,
      canPlayFirstSong: currentSetlistSongs.length > 0,
    };
    (window as any).__setlistNavbarState = navbarState;
    window.dispatchEvent(new CustomEvent('setlist-navbar-state-change', { detail: navbarState }));

    return () => {
      if ((window as any).__setlistNavbarState === navbarState) {
        delete (window as any).__setlistNavbarState;
      }
    };
  }, [currentSetlistSongs.length, isActive, isEditingSetlist, selectedSongForDetail, setlistName]);

  const playSetlistFromFirstSongNow = (setlist: SetlistFile) => {
    if (setlist.currentSetlistSongs.length === 0) {
      setSetlistStatus('Cannot play setlist: no songs');
      return;
    }

    setCurrentSetlistId(setlist.id);
    setSetlistName(setlist.name);
    setCurrentSetlistTag(setlist.tag || '');
    setCurrentSetlistColor(setlist.color || paletteColor('setlist', 0));
    setCurrentSetlistSongs(setlist.currentSetlistSongs);
    setIsEditingSetlist(true);
    playSetlistSongsInJam(setlist.currentSetlistSongs, 0, {
      id: setlist.id,
      name: setlist.name,
      tag: setlist.tag,
      color: setlist.color,
    });
  };

  const handlePlaySetlistFromFirstSong = (setlist: SetlistFile, event?: React.MouseEvent) => {
    event?.stopPropagation();
    runWithSetlistWarning(setlist, () => playSetlistFromFirstSongNow(setlist));
  };

  const setlistFootswitchTiles = useMemo<ManagerFootswitchTile[]>(() => (
    setlistEntries.map((entry) => (
      entry.kind === 'directory'
        ? {
          id: `setlist-manager-${entry.id}`,
          label: entry.name,
          onSelect: () => setCurrentSetlistPath(entry.relativePath),
        }
        : {
          id: `setlist-manager-${entry.id}`,
          label: entry.name,
          onSelect: () => handlePlaySetlistFromFirstSong(entry),
          onAction1: () => handleOpenSetlist(entry),
          onAction2: () => handleDuplicateSetlist(entry),
        }
    ))
  ), [handleDuplicateSetlist, handleOpenSetlist, handlePlaySetlistFromFirstSong, setlistEntries]);
  const setlistFootswitchNav = useManagerFootswitchNavigation({
    active: isActive &&
      !isEditingSetlist &&
      !showCreateSetlistModal &&
      !showSongPicker &&
      !showSetlistSettings &&
      !decision.decision,
    scope: `setlist-manager-${currentSetlistPath}-${managerSearchQuery}-${managerSortBy}-${managerSortDirection}`,
    tiles: setlistFootswitchTiles,
    labels: ['Edit', 'Duplicate', 'Left', 'Duplicate', 'Right'],
  });

  const handleBackFromSongDetail = () => {
    resetArmedSongDeleteAction();
    setSelectedSetlistSongId(null);
    setSelectedSongForDetail(null);
    setActivePresetIndex(null);
    onSongDetailChange(false);
    // Keep isEditingSetlist true so we stay in the setlist editing view
    // Don't call setIsEditingSetlist(false) here
  };

  useEffect(() => {
    if (!isActive) {
      return;
    }
    (window as any).__setlistOpenManagerHandler = () => {
      if (selectedSongForDetail) {
        handleBackFromSongDetail();
      }
      if (isEditingSetlist) {
        handleBackToList();
      }
    };

    return () => {
      delete (window as any).__setlistOpenManagerHandler;
    };
  }, [handleBackFromSongDetail, handleBackToList, isActive, isEditingSetlist, selectedSongForDetail]);

  // Make the back handler accessible to parent via callback
  useEffect(() => {
    if (isActive && selectedSongForDetail) {
      // Register the back handler when viewing a song
      (window as any).__setlistBackHandler = handleBackFromSongDetail;
    } else {
      // Clean up when not viewing a song
      delete (window as any).__setlistBackHandler;
    }
    // Render the UI tree for the current state and props.
    return () => {
      delete (window as any).__setlistBackHandler;
    };
  }, [isActive, selectedSongForDetail]);

  const selectedSongDetail = songsWithPresets.find(s => s.id === selectedSongForDetail);

  const handleAdvanceToNextPreset = useCallback(() => {
    if (!selectedSongDetail) {
      return;
    }

    const availableSlots = getAvailablePresetSlots(selectedSongDetail);
    if (availableSlots.length === 0) {
      return;
    }

    const currentSlot = activePresetIndex !== null ? activePresetIndex + 1 : null;
    const currentIndex = currentSlot !== null ? availableSlots.indexOf(currentSlot) : -1;
    const nextSlot = currentIndex >= 0
      ? availableSlots[(currentIndex + 1) % availableSlots.length]
      : availableSlots[0];
    setActivePresetIndex(nextSlot - 1);
  }, [activePresetIndex, selectedSongDetail]);

  const handleAdvanceToPreviousPreset = useCallback(() => {
    if (!selectedSongDetail) {
      return;
    }

    const availableSlots = getAvailablePresetSlots(selectedSongDetail);
    if (availableSlots.length === 0) {
      return;
    }

    const currentSlot = activePresetIndex !== null ? activePresetIndex + 1 : null;
    const currentIndex = currentSlot !== null ? availableSlots.indexOf(currentSlot) : -1;
    const previousSlot = currentIndex >= 0
      ? availableSlots[(currentIndex - 1 + availableSlots.length) % availableSlots.length]
      : availableSlots[availableSlots.length - 1];
    setActivePresetIndex(previousSlot - 1);
  }, [activePresetIndex, selectedSongDetail]);

  const handleAdvanceToNextSong = useCallback(() => {
    if (!selectedSetlistSongId) {
      return;
    }

    const currentSongIndex = currentSetlistSongs.findIndex((song) => song.id === selectedSetlistSongId);
    const nextSong = currentSongIndex >= 0 && currentSongIndex < currentSetlistSongs.length - 1
      ? currentSetlistSongs[currentSongIndex + 1]
      : null;

    if (!nextSong) {
      return;
    }

    handleSongClick(nextSong);
  }, [currentSetlistSongs, handleSongClick, selectedSetlistSongId]);

  const handleAdvanceToPreviousSong = useCallback(() => {
    if (!selectedSetlistSongId) {
      return;
    }

    const currentSongIndex = currentSetlistSongs.findIndex((song) => song.id === selectedSetlistSongId);
    const previousSong = currentSongIndex > 0
      ? currentSetlistSongs[currentSongIndex - 1]
      : null;

    if (!previousSong) {
      return;
    }

    handleSongClick(previousSong);
  }, [currentSetlistSongs, handleSongClick, selectedSetlistSongId]);

  useEffect(() => {
    if (!isActive || !selectedSongDetail) {
      delete (window as any).__setlistNextPresetHandler;
      delete (window as any).__setlistPreviousPresetHandler;
      delete (window as any).__setlistPreviousSongHandler;
      delete (window as any).__setlistNextSongHandler;
      return;
    }

    (window as any).__setlistNextPresetHandler = handleAdvanceToNextPreset;
    (window as any).__setlistPreviousPresetHandler = handleAdvanceToPreviousPreset;
    (window as any).__setlistPreviousSongHandler = handleAdvanceToPreviousSong;
    (window as any).__setlistNextSongHandler = handleAdvanceToNextSong;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'ArrowRight') {
        event.preventDefault();
        handleAdvanceToNextPreset();
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        handleAdvanceToPreviousPreset();
      } else if (event.key === 'ArrowDown') {
        event.preventDefault();
        handleAdvanceToNextSong();
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        handleAdvanceToPreviousSong();
      }
    };

    window.addEventListener('keydown', handleKeyDown);

    return () => {
      delete (window as any).__setlistNextPresetHandler;
      delete (window as any).__setlistPreviousPresetHandler;
      delete (window as any).__setlistPreviousSongHandler;
      delete (window as any).__setlistNextSongHandler;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [handleAdvanceToNextPreset, handleAdvanceToNextSong, handleAdvanceToPreviousPreset, handleAdvanceToPreviousSong, isActive, selectedSongDetail]);

  useEffect(() => {
    if (!onSongActivationChange) {
      return;
    }

    if (!isActive || !selectedSongDetail) {
      onSongActivationChange(null);
      return;
    }

    const activePreset =
      activePresetIndex !== null && !selectedSongDetail.deletedSlots.has(activePresetIndex + 1)
        ? selectedSongDetail.presets[activePresetIndex]
        : null;
    const presetPath = typeof activePreset?.path === 'string' && activePreset.path.trim() ? activePreset.path : null;
    onSongActivationChange({
      songId: selectedSongDetail.id,
      songName: selectedSongDetail.name,
      presetPath,
      presetSlot: activePreset ? activePresetIndex! + 1 : null,
      presetPaths: Array.from({ length: 5 }, (_, index) => {
        const path = selectedSongDetail.presets[index]?.path;
        return !selectedSongDetail.deletedSlots.has(index + 1)
          && typeof path === 'string'
          && path.trim()
          ? path
          : null;
      }),
      deletedSlots: Array.from(selectedSongDetail.deletedSlots).sort((left, right) => left - right),
      tape: selectedSongDetail.tape,
      tempo: selectedSongDetail.tempo,
      tempoSource: selectedSongDetail.tempoSource,
      timeSignatureNumerator: selectedSongDetail.timeSignatureNumerator,
      timeSignatureDenominator: selectedSongDetail.timeSignatureDenominator,
      countInBars: selectedSongDetail.countInBars,
    });
  }, [activePresetIndex, isActive, onSongActivationChange, selectedSongDetail]);

  if (!isActive) {
    return null;
  }

  if (!isHydrated) {
    return (
      <div className="h-full flex flex-col items-center justify-center gap-4">
        <p role="status">{setlistStatus || 'Loading setlists…'}</p>
        {setlistStatus ? (
          <button type="button" onClick={() => setHydrationAttempt((current) => current + 1)}>Retry</button>
        ) : null}
      </div>
    );
  }

  const saveError = /failed|Cannot/.test(setlistStatus)
    ? <p role="alert" className="text-red-300">{setlistStatus}</p>
    : null;

  // Song detail view (showing 5 presets)
  if (selectedSongDetail) {
    const activePreset = activePresetIndex !== null && !selectedSongDetail.deletedSlots.has(activePresetIndex + 1)
      ? selectedSongDetail.presets[activePresetIndex]
      : null;
    const songSlotItems = selectedSongDetail.presets.map((preset) => ({
      id: preset.id,
      name: preset.name,
      description: preset.description,
      color: preset.color,
    }));

    const currentSongIndex = currentSetlistSongs.findIndex((song) => song.id === selectedSetlistSongId);
    const previousSong = currentSongIndex > 0
      ? currentSetlistSongs[currentSongIndex - 1]
      : null;
    const nextSong = currentSongIndex >= 0 && currentSongIndex < currentSetlistSongs.length - 1
      ? currentSetlistSongs[currentSongIndex + 1]
      : null;

    // Render the UI tree for the current state and props.
    return (
      <div className="h-full flex flex-col p-4 gap-3 overflow-hidden">
        <PresetSlotBoard
          slots={songSlotItems}
          deletedSlots={selectedSongDetail.deletedSlots}
          activeSlotId={activePresetIndex !== null ? activePresetIndex + 1 : null}
          onSelectSlot={(slotId) => setActivePresetIndex(slotId - 1)}
          inactiveEmptyLabel="Unavailable"
          renderActivePanel={() => (
            activePreset ? (
              <div className="bg-black/40 backdrop-blur-xl rounded-2xl border border-white/10 h-full relative overflow-hidden">
                <div className="h-full flex flex-col justify-between px-8 py-8">
                  <div className="flex-1 flex items-center justify-center text-center">
                    <div className="max-w-[86%] text-[clamp(2.1rem,4.2vw,3.35rem)] font-bold leading-[0.92] break-words">
                      {selectedSongDetail.name}
                    </div>
                  </div>
                  <div className="border-t border-white/10 pt-6 pl-14">
                    <div className="flex items-center justify-between gap-6">
                      <div className="min-w-0">
                        <div className="text-xs font-semibold uppercase tracking-[0.18em] text-white/30">
                          {previousSong ? `Previous: ${previousSong.name}` : 'Start of setlist'}
                        </div>
                        <div className="text-[clamp(1.5rem,2.4vw,2.15rem)] font-semibold leading-tight break-words text-white">
                          {nextSong ? nextSong.name : 'End of setlist'}
                        </div>
                      </div>
                      <div className="flex items-center gap-3">
                        {previousSong ? (
                          <button
                            type="button"
                            onClick={handleAdvanceToPreviousSong}
                            className="h-16 w-16 shrink-0 rounded-2xl border border-white/10 bg-white/5 text-white transition-all hover:border-[#ff9500]/40 hover:bg-white/10 flex items-center justify-center"
                          >
                            <SkipBack className="w-6 h-6" />
                          </button>
                        ) : null}
                        {nextSong ? (
                          <button
                            type="button"
                            onClick={handleAdvanceToNextSong}
                            className="h-16 w-16 shrink-0 rounded-2xl border border-white/10 bg-white/5 text-white transition-all hover:border-[#ff9500]/40 hover:bg-white/10 flex items-center justify-center"
                          >
                            <SkipForward className="w-6 h-6" />
                          </button>
                        ) : null}
                      </div>
                    </div>
                  </div>
                </div>

                <div className="absolute bottom-[5.75rem] left-4">
                  <div className="w-14 h-14 rounded-full text-white font-bold text-xl leading-none flex items-center justify-center" style={presetSurfaceStyle(activePreset.color)}>
                    {activePresetIndex! + 1}
                  </div>
                </div>
              </div>
            ) : (
              <div className="bg-black/40 backdrop-blur-xl rounded-2xl border border-white/10 h-full flex flex-col justify-between px-8 py-8">
                <div className="flex-1 flex items-center justify-center text-center">
                  <div>
                    <div className="max-w-[86%] mx-auto text-[clamp(1.95rem,3.8vw,2.85rem)] font-bold leading-[0.95] break-words text-white/55">
                      {selectedSongDetail.name}
                    </div>
                    <p className="text-white/30 text-sm mt-4">Click a preset to activate</p>
                  </div>
                </div>
                <div className="border-t border-white/10 pt-6">
                  <div className="flex items-center justify-between gap-6">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold uppercase tracking-[0.18em] text-white/30">
                        {previousSong ? `Previous: ${previousSong.name}` : 'Start of setlist'}
                      </div>
                      <div className="text-[clamp(1.5rem,2.4vw,2.15rem)] font-semibold leading-tight break-words text-white">
                        {nextSong ? nextSong.name : 'End of setlist'}
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      {previousSong ? (
                        <button
                          type="button"
                          onClick={handleAdvanceToPreviousSong}
                          className="h-16 w-16 shrink-0 rounded-2xl border border-white/10 bg-white/5 text-white transition-all hover:border-[#ff9500]/40 hover:bg-white/10 flex items-center justify-center"
                        >
                          <SkipBack className="w-6 h-6" />
                        </button>
                      ) : null}
                      {nextSong ? (
                        <button
                          type="button"
                          onClick={handleAdvanceToNextSong}
                          className="h-16 w-16 shrink-0 rounded-2xl border border-white/10 bg-white/5 text-white transition-all hover:border-[#ff9500]/40 hover:bg-white/10 flex items-center justify-center"
                        >
                          <SkipForward className="w-6 h-6" />
                        </button>
                      ) : null}
                    </div>
                  </div>
                </div>
              </div>
            )
          )}
        />
      </div>
    );
  }

  // Main setlist list view
  if (!isEditingSetlist) {
    return (
      <div
        className="h-full p-3 flex flex-col gap-4"
        data-footswitch-manager-scope={isActive ? 'setlist' : undefined}
      >
        <ManagerDecisionDialog state={decision} />
        {saveError}
        {setlistEntries.length === 0 ? (
          <div className="flex-1 rounded-3xl border border-dashed border-white/10 bg-black/20 flex items-center justify-center">
            <div className="text-center">
              {managerSearchQuery ? (
                <Search className="w-14 h-14 text-white/20 mx-auto mb-4" />
              ) : (
                <Folder className="w-14 h-14 text-white/20 mx-auto mb-4" />
              )}
              <h3 className="text-2xl font-bold text-white/60 mb-2">
                {managerSearchQuery ? 'No Matching Setlists' : 'This Folder Is Empty'}
              </h3>
              <p className="text-sm text-white/35">
                {managerSearchQuery ? 'Try a different search term.' : 'Create a setlist or open another folder.'}
              </p>
            </div>
          </div>
        ) : (
          <div className="flex-1 min-h-0">
            <SwipeScrollViewport direction="horizontal" nativeTouchScroll className="h-full min-w-0">
              <div className="flex h-full items-stretch gap-4 pr-1">
              {setlistEntries.map((entry) =>
                entry.kind === 'directory' ? (
                  <ManagerFootswitchTileFrame
                    key={entry.id}
                    id={`setlist-manager-${entry.id}`}
                    nav={setlistFootswitchNav}
                    className="aspect-square h-full shrink-0"
                  >
                    <button
                      onClick={() => setCurrentSetlistPath(entry.relativePath)}
                      data-footswitch-primary-action="true"
                      className="h-full w-full rounded-3xl border border-white/10 bg-black/40 backdrop-blur-xl p-6 text-left hover:border-[#ff9500]/40 hover:bg-white/5 transition-all flex flex-col justify-between"
                    >
                      <div className="w-14 h-14 rounded-2xl bg-[#ff9500]/15 text-[#ff9500] flex items-center justify-center mb-6">
                        <Folder className="w-7 h-7" />
                      </div>
                      <div>
                        <h3 className="text-xl font-bold text-white">{entry.name}</h3>
                        <p className="text-sm text-white/45 mt-1">{entry.badge} setlists</p>
                      </div>
                    </button>
                  </ManagerFootswitchTileFrame>
                ) : (
                  <ManagerFootswitchTileFrame
                    key={entry.id}
                    id={`setlist-manager-${entry.id}`}
                    nav={setlistFootswitchNav}
                    className="aspect-square h-full shrink-0"
                  >
                    <div
                      className="h-full rounded-3xl border border-white/10 bg-black/40 backdrop-blur-xl overflow-hidden text-left hover:border-[#ff9500]/40 transition-all flex flex-col"
                    >
                      <button
                        onClick={(event) => handlePlaySetlistFromFirstSong(entry, event)}
                        data-footswitch-primary-action="true"
                        disabled={deletingSetlistIds.has(entry.id)}
                        className="flex-[2_1_0] min-h-0 text-left flex flex-col items-stretch disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <div className="flex min-h-0 flex-1 items-center px-6 py-3"><h3 className="line-clamp-2 text-[2.625rem] font-semibold leading-tight text-white/90">{entry.name}</h3></div>

                      </button>
                      {(() => {
                        const missing = songsLoaded ? entry.currentSetlistSongs.filter((song) => !fullSongForSetlistSong(song)) : [];
                        return <ManagerInfoSwitcher
                          key={missing.map((song) => song.id).join('\n')}
                          name={entry.name}
                          warning={missing.length ? <ManagerWarningBand label="Missing Song" name={missing[0].name} more={missing.length > 1} /> : undefined}
                          onInfoClick={(event) => handlePlaySetlistFromFirstSong(entry, event)}
                          disabled={deletingSetlistIds.has(entry.id)}
                          infoStyle={{ backgroundColor: entry.color ?? paletteColor('setlist', 0) }}
                          info={<ManagerInfoGrid cells={[
                          { label: `Songs: ${entry.currentSetlistSongs.length}`, content: <span>{entry.currentSetlistSongs.length} {entry.currentSetlistSongs.length === 1 ? 'Song' : 'Songs'}</span> },
                          { label: `Tag: ${entry.tag?.trim() || 'None'}`, content: <span className="max-h-full overflow-y-auto break-words">{entry.tag?.trim() ? `Tag: ${entry.tag}` : 'No Tag'}</span> },
                          { label: `First Song: ${entry.currentSetlistSongs[0]?.name ?? 'None'}`, content: <span className="max-h-full overflow-y-auto break-words">First: {entry.currentSetlistSongs[0]?.name ?? '—'}</span> },
                          { label: `Last Song: ${entry.currentSetlistSongs.at(-1)?.name ?? 'None'}`, content: <span className="max-h-full overflow-y-auto break-words">Last: {entry.currentSetlistSongs.at(-1)?.name ?? '—'}</span> },
                        ]} />}
                        />;
                      })()}
                      <div className="mt-auto flex min-h-0 flex-1 border-t border-white/10">
                        <button
                          data-no-swipe="true"
                          onClick={() => handleOpenSetlist(entry)}
                          disabled={deletingSetlistIds.has(entry.id)}
                          className="h-full min-w-0 flex-1 rounded-none rounded-bl-3xl bg-white/5 text-[1.75rem] font-semibold leading-none text-white/80 transition-all hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          Edit
                        </button>
                        <button
                          data-no-swipe="true"
                          onClick={(event) => requestDeleteSetlist(entry, event)}
                          disabled={deletingSetlistIds.has(entry.id)}
                          aria-label={deletingSetlistIds.has(entry.id) ? `Deleting ${entry.name}` : `Delete ${entry.name}`}
                          className="flex h-full aspect-square shrink-0 items-center justify-center rounded-none bg-[#b91c1c] text-white transition-all hover:brightness-110 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          <Trash2 aria-hidden="true" className="h-9 w-9" />
                        </button>
                        <button
                          data-no-swipe="true"
                          onClick={(event) => handleDuplicateSetlist(entry, event)}
                          disabled={deletingSetlistIds.has(entry.id)}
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
          id="setlist-manager"
          searchQuery={managerSearchQuery}
          onSearchQueryChange={setManagerSearchQuery}
          sortBy={managerSortBy}
          sortDirection={managerSortDirection}
          sortDirectionLabel={setlistManagerSortDirectionLabel(managerSortBy, managerSortDirection)}
          sortOptions={[
            { value: 'name', label: 'Sort: Name' },
            { value: 'tag', label: 'Sort: Tag' },
            { value: 'songCount', label: 'Sort: Song Count' },
            { value: 'createdAt', label: 'Sort: Date Added' },
          ]}
          onSortByChange={(value) => {
            const nextSortBy = value as SetlistManagerSortBy;
            setManagerSortBy(nextSortBy);
            setManagerSortDirection(defaultSetlistManagerSortDirection(nextSortBy));
          }}
          onToggleSortDirection={() => setManagerSortDirection((current) => (current === 'asc' ? 'desc' : 'asc'))}
          onCreate={handleCreateSetlist}
          createLabel="Create setlist"
          searchPlaceholder="Search setlists by name or tag..."
        />
        <ManagerFootswitchHintOverlay nav={setlistFootswitchNav} />

      <NameEntryModal
          open={showCreateSetlistModal}
          title="Create Setlist"
          subtitle="Add a new setlist file to the current folder."
          confirmLabel="Create Setlist"
          nameLabel="Setlist name"
          tagLabel="Tag"
        showColorPicker
        colorContext="setlist"
        colorDefaultIndex={existingSetlists.length}
          initialName="New Setlist"
          onConfirm={handleConfirmCreateSetlist}
          onClose={() => setShowCreateSetlistModal(false)}
          tagSuggestions={availableSetlistTags}
        />

      </div>
    );
  }

  // Setlist editing view
  return (
    <div className="h-full p-3 flex flex-col">
      {saveError}
      {currentSetlistSongs.length === 0 ? (
        <div className="flex-1 flex items-center justify-center min-h-[500px]">
          <div className="text-center px-8">
            <div className="w-44 h-44 rounded-full bg-white/5 border-2 border-dashed border-white/20 flex items-center justify-center mx-auto mb-10">
              <Music className="w-24 h-24 text-gray-600" />
            </div>
            <h3 className="text-5xl font-bold text-gray-400 mb-10">No Songs in This Setlist</h3>
            <button
              onClick={() => setShowSongPicker(true)}
              className="px-12 py-6 rounded-2xl bg-[#ff9500] hover:bg-[#ff9500]/90 transition-all text-3xl font-semibold flex items-center gap-4 shadow-lg shadow-[#ff9500]/20 mx-auto"
            >
              <Plus className="w-8 h-8" />
              Add Songs
            </button>
          </div>
        </div>
      ) : (
        <div className="flex-1 min-h-0">
          <SwipeScrollViewport
            direction="vertical"
            nativeTouchScroll
            className="h-full rounded-2xl border border-white/10 bg-black/40 backdrop-blur-xl p-6"
          >
            <div className="space-y-3">
              {currentSetlistSongs.map((song, index) => {
                const fullSong = fullSongForSetlistSong(song);
                const requestedDefaultSlot =
                  typeof song.defaultPresetSlot === 'number' && song.defaultPresetSlot >= 1 && song.defaultPresetSlot <= 5
                    ? song.defaultPresetSlot
                    : undefined;
                const resolvedDefaultSlot = fullSong
                  ? (requestedDefaultSlot && !fullSong.deletedSlots.has(requestedDefaultSlot)
                    ? requestedDefaultSlot
                    : defaultPresetSlotForSong(fullSong))
                  : requestedDefaultSlot ?? 1;
                const presetButtons = Array.from({ length: 5 }, (_, slotIndex) => {
                  const slotId = slotIndex + 1;
                  const presetColor = normaliseHexColor(fullSong?.presets[slotIndex]?.color, EMPTY_COLOR);
                  const disabled = fullSong ? fullSong.deletedSlots.has(slotId) : true;
                  return {
                    slotId,
                    color: presetColor,
                    disabled,
                  };
                });

                return (
                  <SetlistSongRow
                    key={song.id}
                    song={song}
                    index={index}
                    defaultPresetSlot={resolvedDefaultSlot}
                    presetButtons={presetButtons}
                    onSongClick={handleSongClick}
                    onPresetActionTap={handleSetlistSongDefaultPresetSlotChange}
                    isMissing={!fullSong}
                    isDeleteArmed={armedSongDeleteId === song.id}
                    onDeleteActionTap={handleSongDeleteActionTap}
                    isDragging={songDragVisual?.fromIndex === index}
                    isDropTarget={songDragVisual?.targetIndex === index}
                    isTapSource={tapSongSourceIndex === index}
                    registerNode={registerSongCard}
                    onDragPointerDown={handleSongDragPointerDown}
                    onDragPointerMove={handleSongDragPointerMove}
                    onDragPointerUp={handleSongDragPointerUp}
                    onDragPointerCancel={handleSongDragPointerCancel}
                    onDragHandleClick={handleSongDragHandleClick}
                    onDragHandleKeyDown={handleSongDragHandleKeyDown}
                  />
                );
              })}
            </div>
          </SwipeScrollViewport>
          {songDragVisual ? (
            <div
              ref={songDragGhostRef}
              className="pointer-events-none fixed left-0 top-0 z-[100] max-w-[22rem] truncate rounded-lg border border-[#ff9500]/70 bg-black/90 px-4 py-3 text-lg font-semibold text-white shadow-xl"
              style={{
                transform: `translate3d(${songDragVisual.clientX + 18}px, ${songDragVisual.clientY + 18}px, 0)`,
              }}
            >
              {songDragVisual.songName}
            </div>
          ) : null}
        </div>
      )}

      <LibrarySelectionDialog
        open={showSongPicker}
        title="Add Song to Setlist"
        subtitle="Choose multiple songs and keep the order you tap them"
        items={filteredSongs}
        searchValue={songPickerQuery}
        onSearchChange={setSongPickerQuery}
        searchPlaceholder="Search by song name or artist..."
        searchSuggestions={availableSongTags}
        onClose={closeSongPicker}
        onSelect={handleToggleSongPickerSelection}
        getItemKey={(song) => song.id}
        headerActions={(
          <button
            type="button"
            onClick={handleConfirmAddSongs}
            disabled={selectedSongPickerIds.length === 0}
            className="app-dialog-control app-dialog-control--nav app-dialog-control--primary min-w-[11rem]"
          >
            {selectedSongPickerIds.length === 0
              ? 'Select Songs'
              : `Add ${selectedSongPickerIds.length} Song${selectedSongPickerIds.length === 1 ? '' : 's'}`}
          </button>
        )}
        renderCard={(song) => (
          <SongLibraryCard
            song={song}
            selected={selectedSongPickerIds.includes(song.id)}
            topRightAdornment={selectedSongPickerIds.includes(song.id) ? (
              <div className="absolute right-4 top-4 h-10 w-10 rounded-xl border border-[#ff9500]/50 bg-[#ff9500]/20 text-[#ff9500] text-sm font-bold flex items-center justify-center">
                {selectedSongPickerIds.indexOf(song.id) + 1}
              </div>
            ) : (
              <div className="absolute right-4 top-4 h-10 w-10 rounded-xl border border-[#ff9500]/35 bg-[#ff9500]/15 text-[#ff9500] flex items-center justify-center">
                <Plus className="h-5 w-5" />
              </div>
            )}
          />
        )}
        emptyTitle="No Songs Found"
        emptySubtitle="Try a different search term."
        emptyIcon={<Search className="w-16 h-16 mb-4" style={{ color: 'var(--app-text-muted)' }} />}
        controls={(
          <LibrarySortChips
            value={songPickerSortBy}
            options={SONG_LIBRARY_SORT_OPTIONS}
            onChange={(nextSortBy) => {
              setSongPickerSortBy(nextSortBy);
              setSongPickerSortDirection(defaultSongLibrarySortDirection(nextSortBy));
            }}
            directionLabel={songLibrarySortDirectionLabel(songPickerSortBy, songPickerSortDirection)}
            onToggleDirection={() => setSongPickerSortDirection((current) => (
              current === 'asc' ? 'desc' : 'asc'
            ))}
          />
        )}
      />

      <PaletteSettingsDialog
        open={showSetlistSettings}
        itemLabel="Setlist"
        name={setlistSettingsDraft.name}
        tag={setlistSettingsDraft.tag}
        color={setlistSettingsDraft.color}
        colors={colorPalettes.setlist}
        onClose={() => setShowSetlistSettings(false)}
        onDone={applySetlistSettings}
        onNameChange={(name) => setSetlistSettingsDraft((current) => ({ ...current, name }))}
        onTagChange={(tag) => setSetlistSettingsDraft((current) => ({ ...current, tag }))}
        onColorChange={(color) => setSetlistSettingsDraft((current) => ({ ...current, color }))}
      />
    </div>
  );
});
