import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  loadSetlistLibrary: vi.fn(),
  loadSongLibrary: vi.fn(),
  saveSetlistLibrary: vi.fn(),
  subscribeFootswitchEvents: vi.fn(() => () => {}),
}));

vi.mock('../../src/lib/houstonApi', () => ({ connectHoustonApi: async () => api }));
vi.mock('../../src/components/views/models/ui/label', () => ({
  Label: (props: any) => <label {...props} />,
}));

import { SetlistManager } from '../../src/components/views/SetlistManager';

const song = {
  id: 'song', name: 'Song', path: '/data/songs/song.json',
  presets: [
    { id: 1, name: 'Clean', description: '', color: '#826AED', path: '/data/presets/clean.json' },
    { id: 2, name: 'Tuner', description: '', color: '#FF6B6B', utilityAction: 'Toggle Tuner' as const },
  ],
  deletedSlots: new Set([3, 4, 5]), defaultPresetSlot: 1,
};

function setlist() {
  return {
    id: 'show', name: 'Show', path: '/data/setlists/show.json', relativePath: 'show.json',
    color: '#E63946', createdAt: '2026-09-13T10:00:00.000Z', songCount: 2,
    currentSetlistSongs: [
      { id: 'first', songId: 'song', name: 'Song', path: song.path, defaultPresetSlot: 1 },
      { id: 'repeat', songId: 'song', name: 'Song', path: song.path, defaultPresetSlot: 2 },
    ],
  };
}

beforeEach(() => {
  api.loadSetlistLibrary.mockResolvedValue({ ok: true, setlists: [setlist()] });
  api.loadSongLibrary.mockResolvedValue({ ok: true, songs: [] });
  api.saveSetlistLibrary.mockResolvedValue({ ok: true });
});

describe('Setlist persistence and duplication', () => {
  it('keeps repeated-song defaults local and flushes an edit when leaving immediately', async () => {
    const onSongDefaultPresetChange = vi.fn();
    const view = render(<SetlistManager songLibrary={[song]} onSongDetailChange={vi.fn()} onSongDefaultPresetChange={onSongDefaultPresetChange} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    fireEvent.click(screen.getAllByRole('button', { name: 'Set Song default preset to 2' })[0]);
    view.unmount();
    await waitFor(() => expect(api.saveSetlistLibrary).toHaveBeenCalled());
    const payload = api.saveSetlistLibrary.mock.calls.at(-1)![0];
    expect(payload[0].currentSetlistSongs.map((entry: any) => entry.defaultPresetSlot)).toEqual([2, 2]);
    expect(payload[0].currentSetlistSongs[0].path).toBe(song.path);
    expect(onSongDefaultPresetChange).not.toHaveBeenCalled();
    expect(song.defaultPresetSlot).toBe(1);
  });

  it('duplicates a setlist with its songs and metadata', async () => {
    const onPlayInJam = vi.fn();
    render(<SetlistManager songLibrary={[song]} onSongDetailChange={vi.fn()} onPlayInJam={onPlayInJam} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Duplicate' }));
    await waitFor(() => expect(api.saveSetlistLibrary).toHaveBeenCalled());
    expect(api.loadSongLibrary).not.toHaveBeenCalled();
    expect(onPlayInJam).not.toHaveBeenCalled();
    const payload = api.saveSetlistLibrary.mock.calls.at(-1)![0];
    expect(payload).toHaveLength(2);
    expect(payload[1]).toEqual(expect.objectContaining({
      name: 'Show Copy',
      color: '#E63946',
      currentSetlistSongs: setlist().currentSetlistSongs,
    }));
    expect(payload[1].id).not.toBe('show');
    expect(payload[1].relativePath).toMatch(/^show-copy(?:-setlist-\d+)?\.json$/);
  });

  it('duplicates a setlist without requiring its songs to be available', async () => {
    const source = setlist();
    source.currentSetlistSongs[0].songId = 'deleted';
    api.loadSetlistLibrary.mockResolvedValue({ ok: true, setlists: [source] });
    const onPlayInJam = vi.fn();
    render(<SetlistManager songLibrary={[song]} onSongDetailChange={vi.fn()} onPlayInJam={onPlayInJam} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Duplicate' }));
    await waitFor(() => expect(api.saveSetlistLibrary).toHaveBeenCalled());
    expect(onPlayInJam).not.toHaveBeenCalled();
    expect(api.saveSetlistLibrary.mock.calls.at(-1)![0][1].currentSetlistSongs[0].songId).toBe('deleted');
  });

  it('plays a restored setlist when its stale id and old root resolve by unique song name', async () => {
    const source = setlist();
    source.currentSetlistSongs = [{
      id: 'archived-entry',
      songId: 'old-song-id',
      name: song.name,
      path: '/old/archive/data/songs/renamed-song.json',
      defaultPresetSlot: 1,
    }];
    source.songCount = 1;
    api.loadSetlistLibrary.mockResolvedValue({ ok: true, setlists: [source] });
    const onPlayInJam = vi.fn();

    render(<SetlistManager songLibrary={[song]} onSongDetailChange={vi.fn()} onPlayInJam={onPlayInJam} />);
    fireEvent.click((await screen.findAllByRole('button', { name: 'Show' }))[0]);

    expect(onPlayInJam).toHaveBeenCalledOnce();
    expect(onPlayInJam.mock.calls[0][0].songs[0].id).toBe(song.id);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('names missing songs in the play error and highlights their rows', async () => {
    const source = setlist();
    source.currentSetlistSongs = [{
      id: 'missing-entry', songId: 'missing-id', name: 'Missing Ballad',
      path: '/data/songs/missing-ballad.json', defaultPresetSlot: 1,
    }];
    source.songCount = 1;
    api.loadSetlistLibrary.mockResolvedValue({ ok: true, setlists: [source] });

    render(<SetlistManager songLibrary={[]} onSongDetailChange={vi.fn()} onPlayInJam={vi.fn()} />);
    fireEvent.click((await screen.findAllByRole('button', { name: 'Show' }))[0]);

    expect((await screen.findByRole('alert')).textContent).toContain(
      'Cannot play setlist: missing 1 song entry: Missing Ballad. Restore the songs or remove the red entries.',
    );
    expect(screen.getByText('Missing Ballad').closest('[data-setlist-song-missing="true"]')).not.toBeNull();
  });

  it('does not save an empty library after a failed load and allows retry', async () => {
    api.loadSetlistLibrary.mockResolvedValueOnce({ ok: false, error: 'Offline' });
    const view = render(<SetlistManager songLibrary={[song]} onSongDetailChange={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Retry' }));
    await screen.findByRole('button', { name: 'Edit' });
    view.unmount();
    expect(api.saveSetlistLibrary).not.toHaveBeenCalled();
  });

  it('does not write a library just from opening the manager', async () => {
    const view = render(<SetlistManager songLibrary={[song]} onSongDetailChange={vi.fn()} />);
    await screen.findByRole('button', { name: 'Edit' });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 450)); });
    view.unmount();
    expect(api.saveSetlistLibrary).not.toHaveBeenCalled();
  });

  it('does not resurrect a setlist when overlapping deletes finish out of order', async () => {
    const second = { ...setlist(), id: 'second-show', name: 'Second', path: '/data/setlists/second.json', relativePath: 'second.json' };
    api.loadSetlistLibrary.mockResolvedValue({ ok: true, setlists: [setlist(), second] });
    const finish: Array<(result: { ok: boolean }) => void> = [];
    api.saveSetlistLibrary.mockImplementation(() => new Promise((resolve) => { finish.push(resolve); }));
    const view = render(<SetlistManager songLibrary={[song]} onSongDetailChange={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete Show' }));
    await waitFor(() => expect(finish).toHaveLength(1));
    fireEvent.click(screen.getByRole('button', { name: 'Delete Second' }));
    await waitFor(() => expect(finish).toHaveLength(2));
    expect(api.saveSetlistLibrary.mock.calls[1][0]).toEqual([]);
    await act(async () => { finish[1]({ ok: true }); });
    await act(async () => { finish[0]({ ok: true }); });
    expect(screen.queryByRole('button', { name: 'Delete Show' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Delete Second' })).toBeNull();
    view.unmount();
    expect(api.saveSetlistLibrary.mock.calls.at(-1)![0]).toEqual([]);
  });
});
