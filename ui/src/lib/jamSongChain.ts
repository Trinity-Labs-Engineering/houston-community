export type JamSongChainDirection = 'previous' | 'next';

export interface JamSongChainPositionSong {
  id: string;
  name: string;
}

export interface JamSongChainPosition<TSong extends JamSongChainPositionSong> {
  activeIndex: number;
  activeSong: TSong | null;
  previousSong: TSong | null;
  nextSong: TSong | null;
}

export function resolveJamSongChainPosition<TSong extends JamSongChainPositionSong>(
  chain: { songs: TSong[]; activeIndex: number } | null | undefined,
): JamSongChainPosition<TSong> {
  if (
    !chain
    || !Number.isInteger(chain.activeIndex)
    || chain.activeIndex < 0
    || chain.activeIndex >= chain.songs.length
  ) {
    return {
      activeIndex: -1,
      activeSong: null,
      previousSong: null,
      nextSong: null,
    };
  }

  return {
    activeIndex: chain.activeIndex,
    activeSong: chain.songs[chain.activeIndex] ?? null,
    previousSong: chain.activeIndex > 0 ? chain.songs[chain.activeIndex - 1] ?? null : null,
    nextSong:
      chain.activeIndex < chain.songs.length - 1
        ? chain.songs[chain.activeIndex + 1] ?? null
        : null,
  };
}

export function moveJamSongChain<
  TSong extends JamSongChainPositionSong,
  TChain extends { songs: TSong[]; activeIndex: number },
>(
  chain: TChain | null | undefined,
  direction: JamSongChainDirection,
): { chain: TChain; activeSong: TSong } | null {
  if (!chain) {
    return null;
  }

  const delta = direction === 'previous' ? -1 : 1;
  const activeIndex = chain.activeIndex + delta;
  const activeSong = chain.songs[activeIndex];
  if (!activeSong) {
    return null;
  }

  return {
    chain: {
      ...chain,
      activeIndex,
    },
    activeSong,
  };
}
