import { act, fireEvent, render, waitFor, within } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  loadSongLibrary: vi.fn(),
  listPresets: vi.fn(),
  saveSongLibrary: vi.fn(),
  subscribeFootswitchEvents: vi.fn(() => () => undefined),
}));

vi.mock('../../src/lib/houstonApi', () => ({
  connectHoustonApi: vi.fn(async () => api),
}));

vi.mock('../../src/components/views/models/ui/label', () => ({
  Label: ({ children, ...props }: ComponentProps<'label'>) => <label {...props}>{children}</label>,
}));

import {
  SongManager,
  type SongManagerLibrarySong,
} from '../../src/components/views/SongManager';

function librarySong(overrides: Partial<SongManagerLibrarySong> = {}): SongManagerLibrarySong {
  return {
    id: 'song-1',
    name: 'Copied Song',
    artist: 'Houston',
    notes: '',
    tag: 'Draft',
    color: '#E63946',
    path: '/data/songs/copied-song.json',
    relativePath: 'copied-song.json',
    createdAt: '2026-09-13T10:00:00.000Z',
    presetCount: 2,
    presets: [
      { id: 1, name: 'Clean', description: '', color: '#826AED', path: '/data/presets/clean.json' },
      { id: 2, name: 'Lead', description: '', color: '#FF6B6B', path: '/data/presets/lead.json' },
      { id: 3, name: 'Preset 3', description: 'Empty preset', color: '#4B5563' },
      { id: 4, name: 'Preset 4', description: 'Empty preset', color: '#4B5563' },
      { id: 5, name: 'Preset 5', description: 'Empty preset', color: '#4B5563' },
    ],
    deletedSlots: new Set([3, 4, 5]),
    defaultPresetSlot: 1,
    ...overrides,
  };
}

beforeEach(() => {
  api.loadSongLibrary.mockResolvedValue({ ok: true, songs: [] });
  api.listPresets.mockResolvedValue({ ok: true, presets: [] });
  api.saveSongLibrary.mockResolvedValue({ ok: true, songs: [] });
});

describe('SongManager song properties', () => {
  it('edits metadata in the canonical dialog and persists before updating the tile', async () => {
    const original = librarySong();
    const onSongActivate = vi.fn();
    const onPersistSongLibrary = vi.fn(async (songs: SongManagerLibrarySong[]) => songs);
    const { getByRole, getByText } = render(
      <SongManager
        savedSongs={[original]}
        onSongActivate={onSongActivate}
        onPersistSongLibrary={onPersistSongLibrary}
      />,
    );

    const editButton = await waitFor(() => getByRole('button', { name: 'Edit' }));
    fireEvent.click(editButton);
    expect(onSongActivate).not.toHaveBeenCalled();

    const dialog = getByRole('dialog', { name: 'Edit song' });
    fireEvent.change(within(dialog).getByLabelText('Song Name'), { target: { value: 'Setlist Song' } });
    fireEvent.change(within(dialog).getByLabelText('Tag'), { target: { value: 'Show One' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Select song colour 2' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Done' }));

    await waitFor(() => expect(onPersistSongLibrary).toHaveBeenCalledOnce());
    const persistedSong = onPersistSongLibrary.mock.calls[0][0][0];
    expect(persistedSong).toEqual(expect.objectContaining({
      id: original.id,
      name: 'Setlist Song',
      tag: 'Show One',
      color: '#F15025',
      path: undefined,
      relativePath: 'setlist-song.json',
    }));
    expect(getByText('Setlist Song')).toBeTruthy();
  });

  it('does not restore a deleted song from an initial library load that finishes late', async () => {
    let resolveInitialLoad: ((value: unknown) => void) | undefined;
    api.loadSongLibrary.mockImplementationOnce(() => new Promise((resolve) => {
      resolveInitialLoad = resolve;
    }));
    const onPersistSongLibrary = vi.fn(async () => [] as SongManagerLibrarySong[]);
    const original = librarySong();
    const { getByRole, queryByText } = render(
      <SongManager
        savedSongs={[original]}
        onPersistSongLibrary={onPersistSongLibrary}
      />,
    );

    const deleteButton = await waitFor(() => getByRole('button', { name: 'Delete Copied Song' }));
    fireEvent.click(deleteButton);
    await waitFor(() => expect(onPersistSongLibrary).toHaveBeenCalledWith([]));

    await act(async () => {
      resolveInitialLoad?.({
        ok: true,
        songs: [{
          ...original,
          deletedSlots: [3, 4, 5],
        }],
      });
    });

    await waitFor(() => expect(queryByText('Copied Song')).toBeNull());
  });
});
