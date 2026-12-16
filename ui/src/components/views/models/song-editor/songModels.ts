import { type JamFootswitchMode } from '../../../../lib/jamFootswitchMode';
import type { SongTapeAttachment } from '../../../../lib/songPluginState';
import { timestampForSort } from '../../../../lib/sortTimestamps';
import { EMPTY_COLOR } from '../../../../lib/colorPalettes';
import type { JamUtilityAction } from '../../../../lib/jamUtilities';

export interface SongPreset {
  id: number;
  name: string;
  description: string;
  tag?: string;
  color: string;
  path?: string;
  footswitchMode?: JamFootswitchMode;
  utilityAction?: JamUtilityAction;
  pedals?: number;
  createdAt?: string;
}

export interface Song {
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
  deletedSlots: Set<number>;
  tape?: SongTapeAttachment;
  tempo?: number | null;
  tempoSource?: 'unset' | 'auto' | 'manual';
  timeSignatureNumerator?: number;
  timeSignatureDenominator?: number;
  countInBars?: number;
}

export type SongLibrarySortBy = 'name' | 'artist' | 'presets' | 'createdAt';
export type SongLibrarySortDirection = 'asc' | 'desc';

export const SONG_LIBRARY_SORT_OPTIONS = [
  { value: 'createdAt', label: 'Recent' },
  { value: 'name', label: 'Name' },
  { value: 'artist', label: 'Artist' },
  { value: 'presets', label: 'Presets' },
] as const satisfies readonly { value: SongLibrarySortBy; label: string }[];

interface SongLibrarySortable {
  name: string;
  artist?: string;
  presetCount: number;
  createdAt?: string;
}

export function defaultSongLibrarySortDirection(sortBy: SongLibrarySortBy): SongLibrarySortDirection {
  return sortBy === 'presets' || sortBy === 'createdAt' ? 'desc' : 'asc';
}

export function songLibrarySortDirectionLabel(
  sortBy: SongLibrarySortBy,
  sortDirection: SongLibrarySortDirection,
): string {
  if (sortBy === 'createdAt') {
    return sortDirection === 'desc' ? 'Newest' : 'Oldest';
  }

  if (sortBy === 'presets') {
    return sortDirection === 'desc' ? 'High-Low' : 'Low-High';
  }

  return sortDirection === 'desc' ? 'Z-A' : 'A-Z';
}

export function compareSongLibraryEntries<T extends SongLibrarySortable>(
  left: T,
  right: T,
  sortBy: SongLibrarySortBy,
  sortDirection: SongLibrarySortDirection,
): number {
  let comparison = 0;

  if (sortBy === 'name') {
    comparison = left.name.localeCompare(right.name);
  } else if (sortBy === 'artist') {
    comparison = (left.artist ?? '').localeCompare(right.artist ?? '');
  } else if (sortBy === 'presets') {
    comparison = left.presetCount - right.presetCount;
  } else {
    comparison = timestampForSort(left.createdAt) - timestampForSort(right.createdAt);
  }

  const directedComparison = sortDirection === 'asc' ? comparison : -comparison;
  if (directedComparison !== 0) {
    return directedComparison;
  }

  return (
    left.name.localeCompare(right.name) ||
    (left.artist ?? '').localeCompare(right.artist ?? '') ||
    (right.presetCount - left.presetCount)
  );
}

export function createEmptySongPreset(slotId: number): SongPreset {
  return {
    id: slotId,
    name: `Preset ${slotId}`,
    description: 'Empty preset',
    color: EMPTY_COLOR,
  };
}

export function createEmptySongPresets(): SongPreset[] {
  return Array.from({ length: 5 }, (_, index) => createEmptySongPreset(index + 1));
}

export function defaultPresetSlotForSong(deletedSlots: Set<number>, preferredSlot?: number): number {
  if (typeof preferredSlot === 'number' && preferredSlot >= 1 && preferredSlot <= 5 && !deletedSlots.has(preferredSlot)) {
    return preferredSlot;
  }

  for (let slot = 1; slot <= 5; slot += 1) {
    if (!deletedSlots.has(slot)) {
      return slot;
    }
  }

  return 1;
}

const SONG_PRESET_SLOT_COUNT = 5;

export function remapSongPresetSlotAfterMove(
  deletedSlots: Set<number>,
  sourceSlotId: number,
  targetSlotId: number,
  trackedSlotId: number,
): number {
  if (trackedSlotId === sourceSlotId) {
    return targetSlotId;
  }
  if (deletedSlots.has(targetSlotId)) {
    return trackedSlotId;
  }
  if (sourceSlotId < targetSlotId && trackedSlotId > sourceSlotId && trackedSlotId <= targetSlotId) {
    return trackedSlotId - 1;
  }
  if (sourceSlotId > targetSlotId && trackedSlotId >= targetSlotId && trackedSlotId < sourceSlotId) {
    return trackedSlotId + 1;
  }
  return trackedSlotId;
}

export interface PresetSlotMoveResult<T extends { id: number }> {
  slots: T[];
  deletedSlots: Set<number>;
  defaultSlotId: number;
  didMove: boolean;
}

export function movePresetSlots<T extends { id: number }>(
  slots: T[],
  deletedSlots: Set<number>,
  defaultSlotId: number | undefined,
  sourceSlotId: number,
  targetSlotId: number,
  createEmptySlot: (slotId: number) => T,
): PresetSlotMoveResult<T> {
  if (
    sourceSlotId === targetSlotId
    || sourceSlotId < 1
    || sourceSlotId > SONG_PRESET_SLOT_COUNT
    || targetSlotId < 1
    || targetSlotId > SONG_PRESET_SLOT_COUNT
    || deletedSlots.has(sourceSlotId)
  ) {
    return {
      slots,
      deletedSlots,
      defaultSlotId: defaultPresetSlotForSong(deletedSlots, defaultSlotId),
      didMove: false,
    };
  }

  const positions = Array.from({ length: SONG_PRESET_SLOT_COUNT }, (_, index) => {
    const slotId = index + 1;
    if (deletedSlots.has(slotId)) {
      return null;
    }
    return {
      preset: slots[index] ?? createEmptySlot(slotId),
    };
  });
  const sourceIndex = sourceSlotId - 1;
  const targetIndex = targetSlotId - 1;
  const movingEntry = positions[sourceIndex];
  if (!movingEntry) {
    return {
      slots,
      deletedSlots,
      defaultSlotId: defaultPresetSlotForSong(deletedSlots, defaultSlotId),
      didMove: false,
    };
  }

  const nextPositions = [...positions];
  if (deletedSlots.has(targetSlotId)) {
    nextPositions[sourceIndex] = null;
    nextPositions[targetIndex] = movingEntry;
  } else {
    nextPositions.splice(sourceIndex, 1);
    nextPositions.splice(targetIndex, 0, movingEntry);
  }

  const nextDeletedSlots = new Set<number>();
  const nextPresets = nextPositions.map((entry, index) => {
    const slotId = index + 1;
    if (!entry) {
      nextDeletedSlots.add(slotId);
      return createEmptySlot(slotId);
    }
    return {
      ...entry.preset,
      id: slotId,
    };
  });
  const remappedDefaultSlot = typeof defaultSlotId === 'number'
    ? remapSongPresetSlotAfterMove(
        deletedSlots,
        sourceSlotId,
        targetSlotId,
        defaultSlotId,
      )
    : undefined;

  return {
    slots: nextPresets,
    deletedSlots: nextDeletedSlots,
    defaultSlotId: defaultPresetSlotForSong(nextDeletedSlots, remappedDefaultSlot),
    didMove: true,
  };
}

export function moveSongPresetSlot(song: Song, sourceSlotId: number, targetSlotId: number): Song {
  const moved = movePresetSlots(
    song.presets,
    song.deletedSlots,
    song.defaultPresetSlot,
    sourceSlotId,
    targetSlotId,
    createEmptySongPreset,
  );
  if (!moved.didMove) {
    return song;
  }

  return {
    ...song,
    presets: moved.slots,
    deletedSlots: moved.deletedSlots,
    presetCount: SONG_PRESET_SLOT_COUNT - moved.deletedSlots.size,
    defaultPresetSlot: moved.defaultSlotId,
  };
}
