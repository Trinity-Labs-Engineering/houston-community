import { describe, expect, it } from 'vitest';
import {
  moveJamSongChain,
  resolveJamSongChainPosition,
} from '../../src/lib/jamSongChain';

const songs = [
  { id: 'song-a', name: 'First Song' },
  { id: 'song-b', name: 'Second Song' },
  { id: 'song-c', name: 'Third Song' },
];

describe('Jam song-chain navigation', () => {
  it('advances the active song and current/next labels together', () => {
    const initial = {
      source: 'setlist' as const,
      songs,
      activeIndex: 0,
    };

    const moved = moveJamSongChain(initial, 'next');

    expect(moved?.activeSong.name).toBe('Second Song');
    expect(resolveJamSongChainPosition(moved?.chain).activeSong?.name).toBe('Second Song');
    expect(resolveJamSongChainPosition(moved?.chain).nextSong?.name).toBe('Third Song');
  });

  it('does not move beyond either end of the setlist', () => {
    expect(moveJamSongChain({ songs, activeIndex: 0 }, 'previous')).toBeNull();
    expect(moveJamSongChain({ songs, activeIndex: 2 }, 'next')).toBeNull();
  });
});
