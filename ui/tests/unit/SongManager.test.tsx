import { act, fireEvent, render, waitFor, within } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  loadSongLibrary: vi.fn(),
  loadSetlistLibrary: vi.fn(),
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
  vi.clearAllMocks();
  api.loadSongLibrary.mockResolvedValue({ ok: true, songs: [] });
  api.listPresets.mockResolvedValue({ ok: true, presets: [] });
  api.loadSetlistLibrary.mockResolvedValue({ ok: true, setlists: [] });
  api.saveSongLibrary.mockResolvedValue({ ok: true, songs: [] });
});

describe('SongManager song properties', () => {
  it('warns before opening or editing a song with missing presets', async () => {
    const activate = vi.fn();
    const view = render(<SongManager savedSongs={[librarySong()]} onSongActivate={activate} />);
    await view.findByText('Missing Preset');
    fireEvent.click(view.getByRole('button', { name: 'Copied Song' }));
    expect(view.getByText('This Song Needs A Preset That This Device No Longer Has')).toBeTruthy();
    expect(view.getByText(/Preset 1: Clean/)).toBeTruthy();
    expect(within(view.getByRole('dialog', { name: 'Missing Items' })).queryByText(/\/data\//)).toBeNull();
    fireEvent.click(view.getByRole('button', { name: 'Go Back' }));
    expect(activate).not.toHaveBeenCalled();
    fireEvent.click(view.getByRole('button', { name: 'Edit' }));
    fireEvent.click(view.getByRole('button', { name: 'Open Anyway' }));
    expect(view.getByRole('dialog', { name: 'Edit song' })).toBeTruthy();
  });

  it('allows continuing to activate a song after acknowledging its missing presets', async () => {
    const activate = vi.fn();
    const view = render(<SongManager savedSongs={[librarySong()]} onSongActivate={activate} />);
    await view.findByText('Missing Preset');
    fireEvent.click(view.getByRole('button', { name: 'Copied Song' }));
    expect(activate).not.toHaveBeenCalled();
    fireEvent.click(view.getByRole('button', { name: 'Open Anyway' }));
    expect(activate).toHaveBeenCalledWith(expect.objectContaining({ id: 'song-1' }));
  });

  it('discloses when setlist usage could not be checked before deleting', async () => {
    api.loadSetlistLibrary.mockResolvedValue({ ok: false });
    const save = vi.fn(async (songs: SongManagerLibrarySong[]) => songs);
    const view = render(<SongManager savedSongs={[librarySong()]} onPersistSongLibrary={save} />);
    fireEvent.click(await view.findByRole('button', { name: 'Delete Copied Song' }));
    expect(await view.findByText('Could Not Check Which Setlists Use This Item.')).toBeTruthy();
    expect(save).not.toHaveBeenCalled();
    fireEvent.click(view.getByRole('button', { name: 'Go Back' }));
    expect(save).not.toHaveBeenCalled();
  });

  it('shows setlists using a song before deletion and respects Go Back', async () => {
    api.loadSetlistLibrary.mockResolvedValue({ ok: true, setlists: [
      { name: 'Friday Show', currentSetlistSongs: [{ songId: 'song-1', name: 'Copied Song' }] },
      { name: 'Other', currentSetlistSongs: [{ songId: 'another', name: 'Other Song' }] },
    ] });
    const save = vi.fn(async (songs: SongManagerLibrarySong[]) => songs);
    const view = render(<SongManager savedSongs={[librarySong()]} onPersistSongLibrary={save} />);
    fireEvent.click(await view.findByRole('button', { name: 'Delete Copied Song' }));
    expect(await view.findByText('Friday Show')).toBeTruthy();
    expect(view.queryByText('Other')).toBeNull();
    fireEvent.click(view.getByRole('button', { name: 'Go Back' }));
    expect(save).not.toHaveBeenCalled();
    fireEvent.click(view.getByRole('button', { name: 'Delete Copied Song' }));
    await view.findByText('Friday Show');
    fireEvent.click(view.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(save).toHaveBeenCalledWith([]));
  });


  it('shows preset count, tempo, time signature and tag in the song tile', async () => {
    const view = render(<SongManager savedSongs={[librarySong({ tempo: 123, tempoSource: 'manual', timeSignatureNumerator: 7, timeSignatureDenominator: 8 })]} />);
    fireEvent.click(await view.findByText('Show Details for Copied Song'));
    expect(await view.findByLabelText('Presets: 2')).toBeTruthy();
    fireEvent.click(view.getByText('Show Warning for Copied Song'));
    expect(view.getByText('Missing Preset')).toBeTruthy();
    fireEvent.click(view.getByText('Show Details for Copied Song'));
    expect(view.getByLabelText('Tempo: 123 BPM')).toBeTruthy();
    expect(view.getByLabelText('Time Signature: 7 / 8')).toBeTruthy();
    expect(view.getByLabelText('Tag: Draft')).toBeTruthy();
  });

  it('shows unset tempo and artist when the song has no tag', async () => {
    const view = render(<SongManager savedSongs={[librarySong({ tag: undefined, tempo: null })]} />);
    fireEvent.click(await view.findByText('Show Details for Copied Song'));
    expect(await view.findByLabelText('Tempo: Not Set')).toBeTruthy();
    expect(view.getByLabelText('Artist: Houston')).toBeTruthy();
  });
  it('warns only for missing presets in active slots after the preset library loads', async () => {
    api.listPresets.mockResolvedValue({ ok: true, presets: [{ name: 'Clean', path: '/data/presets/clean.json' }] });
    const view = render(<SongManager savedSongs={[librarySong()]} />);
    expect(await view.findByText('Missing Preset')).toBeTruthy();
    expect(view.getByText('Lead')).toBeTruthy();
    view.unmount();

    api.listPresets.mockResolvedValue({ ok: true, presets: [{ name: 'Clean', path: '/data/presets/clean.json' }] });
    const complete = render(<SongManager savedSongs={[librarySong({ deletedSlots: new Set([2, 3, 4, 5]) })]} />);
    await waitFor(() => expect(api.listPresets).toHaveBeenCalledTimes(2));
    expect(complete.queryByText('Missing Preset')).toBeNull();
  });

  it('names the first missing preset and indicates when more are missing', async () => {
    const view = render(<SongManager savedSongs={[librarySong()]} />);
    expect(await view.findByText('Clean ...')).toBeTruthy();
  });

  it('does not claim presets are missing when their library fails to load', async () => {
    api.listPresets.mockResolvedValue({ ok: false });
    const view = render(<SongManager savedSongs={[librarySong()]} />);
    await waitFor(() => expect(api.listPresets).toHaveBeenCalled());
    expect(view.queryByText('Missing Preset')).toBeNull();
  });
  it('edits metadata in the canonical dialog and persists before updating the tile', async () => {
    const original = librarySong();
    api.listPresets.mockResolvedValue({ ok: true, presets: [{ name: 'Clean', path: '/data/presets/clean.json' }, { name: 'Lead', path: '/data/presets/lead.json' }] });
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
    await waitFor(() => expect((getByRole('button', { name: 'Delete' }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(getByRole('button', { name: 'Delete' }));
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
