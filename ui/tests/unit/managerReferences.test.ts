import { describe, expect, it } from 'vitest';
import { displayManagerName, presetPathKey, songsUsingPreset, setlistsUsingSong } from '../../src/components/views/models/manager/managerReferences';
import type { Song } from '../../src/components/views/models/song-editor/songModels';

describe('manager dependency references', () => {
  it('shortens file paths while preserving player name capitalisation', () => {
    expect(displayManagerName('/data/presets/My Sound.json')).toBe('My Sound');
    expect(displayManagerName('C:\\captures\\my tone.nam')).toBe('my tone');
    expect(displayManagerName('Dr. Feelgood')).toBe('Dr. Feelgood');
    expect(displayManagerName('AC/DC')).toBe('AC/DC');
  });
  it('matches legacy and bundled preset paths without relying on names or deleted slots', () => {
    expect(presetPathKey('/data/presets/Lead/preset.json')).toBe('/data/presets/lead');
    expect(songsUsingPreset([
      { name: 'Uses It', path: '/data/songs/uses-it.json', presets: [{ id: 1, path: '/data/presets/lead.json' }], deletedSlots: [] },
      { name: 'Removed Slot', presets: [{ id: 1, path: '/data/presets/lead.json' }], deletedSlots: [1] },
      { name: 'Same Name', presets: [{ id: 1, path: '/data/presets/other/preset.json' }], deletedSlots: [] },
    ], '/data/presets/lead/preset.json')).toEqual(['Uses It']);
  });

  it('honours song IDs and only uses unique fallback names', () => {
    const song = { id: 'one', name: 'Shared', path: '/data/songs/one.json' } as Song;
    const other = { id: 'two', name: 'Shared', path: '/data/songs/two.json' } as Song;
    expect(setlistsUsingSong([
      { name: 'Uses One', path: '/data/setlists/uses-one.json', currentSetlistSongs: [{ songId: 'one', name: 'Shared' }] },
      { name: 'Uses Two', currentSetlistSongs: [{ songId: 'two', name: 'Shared' }] },
      { name: 'Ambiguous', currentSetlistSongs: [{ name: 'Shared' }] },
    ], song, [song, other])).toEqual(['Uses One']);
  });
});
