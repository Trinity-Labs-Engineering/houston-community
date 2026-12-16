import { describe, expect, it } from 'vitest';
import {
  createEmptySongPreset,
  moveSongPresetSlot,
  remapSongPresetSlotAfterMove,
  type Song,
} from '../../src/components/views/models/song-editor/songModels';

function createSong(deletedSlots = new Set<number>()): Song {
  return {
    id: 'song-1',
    name: 'Song',
    presetCount: 5 - deletedSlots.size,
    defaultPresetSlot: 2,
    deletedSlots,
    presets: Array.from({ length: 5 }, (_, index) => ({
      ...createEmptySongPreset(index + 1),
      name: String.fromCharCode(65 + index),
    })),
  };
}

describe('song preset slot reordering', () => {
  it('tracks the active preset itself as occupied slots shift around it', () => {
    const fullSlots = new Set<number>();

    expect(remapSongPresetSlotAfterMove(fullSlots, 1, 3, 3)).toBe(2);
    expect(remapSongPresetSlotAfterMove(fullSlots, 1, 3, 1)).toBe(3);
  });

  it('moves a preset directly into an empty slot', () => {
    const song = createSong(new Set([4]));
    const moved = moveSongPresetSlot(song, 2, 4);

    expect(moved.presets.map((preset) => preset.name)).toEqual(['A', 'Preset 2', 'C', 'B', 'E']);
    expect(moved.presets.map((preset) => preset.id)).toEqual([1, 2, 3, 4, 5]);
    expect(moved.deletedSlots).toEqual(new Set([2]));
    expect(moved.defaultPresetSlot).toBe(4);
    expect(moved.presetCount).toBe(4);
  });

  it('inserts a dragged preset and shifts occupied slots when the song is full', () => {
    const song = createSong();
    const moved = moveSongPresetSlot(song, 1, 3);

    expect(moved.presets.map((preset) => preset.name)).toEqual(['B', 'C', 'A', 'D', 'E']);
    expect(moved.presets.map((preset) => preset.id)).toEqual([1, 2, 3, 4, 5]);
    expect(moved.deletedSlots.size).toBe(0);
    expect(moved.defaultPresetSlot).toBe(1);
    expect(moved.presetCount).toBe(5);
  });
});
