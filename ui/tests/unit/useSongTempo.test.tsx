import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RuntimeTempo } from '../../src/lib/houstonApi';

const api = vi.hoisted(() => ({ getRuntimeTempo: vi.fn(), setRuntimeTempo: vi.fn() }));
vi.mock('../../src/lib/houstonApi', () => ({ connectHoustonApi: async () => api }));
import { useSongTempo, type SongTempoSession } from '../../src/lib/useSongTempo';

let runtime: RuntimeTempo;
const session: SongTempoSession = { songId: 'one', bpm: 95, source: 'manual', resume: false };
beforeEach(() => {
  runtime = { songId: null, bpm: null, effectiveBpm: 120, source: 'unset' };
  api.getRuntimeTempo.mockImplementation(async () => ({ ok: true, tempo: { ...runtime } }));
  api.setRuntimeTempo.mockImplementation(async (bpm, source, songId) => {
    runtime = { bpm, effectiveBpm: bpm ?? 120, source, songId };
    return { ok: true, tempo: { ...runtime } };
  });
});

describe('song tempo synchronisation', () => {
  it('loads each song and applies edits to that song', async () => {
    const onChange = vi.fn();
    const { result, rerender } = renderHook(({ song }) => useSongTempo(song, onChange), { initialProps: { song: session } });
    await waitFor(() => expect(api.setRuntimeTempo).toHaveBeenCalledWith(95, 'manual', 'one'));
    await act(async () => { expect(await result.current.setTempo(132)).toBe(true); });
    expect(onChange).toHaveBeenLastCalledWith({ bpm: 132, effectiveBpm: 132, source: 'manual', songId: 'one' });
    rerender({ song: { ...session, songId: 'two', bpm: 80 } });
    await waitFor(() => expect(api.setRuntimeTempo).toHaveBeenLastCalledWith(80, 'manual', 'two'));
  });

  it('resumes MIDI-page changes and polls recorder discovery', async () => {
    runtime = { songId: 'one', bpm: 140, effectiveBpm: 140, source: 'manual' };
    const onChange = vi.fn();
    renderHook(() => useSongTempo(resumed, onChange));
    await waitFor(() => expect(onChange).toHaveBeenCalledWith(runtime));
    expect(api.setRuntimeTempo).not.toHaveBeenCalled();
    runtime = { ...runtime, bpm: 127.4, effectiveBpm: 127.4, source: 'auto' };
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith(runtime), { timeout: 1500 });
  });

  it('clears the previous song association for a new blank session', async () => {
    runtime = { songId: 'one', bpm: 140, effectiveBpm: 140, source: 'manual' };
    const blank: SongTempoSession = { songId: null, bpm: null, source: 'unset', resume: false };
    const onChange = vi.fn();
    renderHook(() => useSongTempo(blank, onChange));
    await waitFor(() => expect(api.setRuntimeTempo).toHaveBeenCalledWith(null, 'unset', null));
    expect(onChange).toHaveBeenLastCalledWith({ songId: null, bpm: null, effectiveBpm: 120, source: 'unset' });
  });

  it('retries song initialisation after a temporary backend failure', async () => {
    api.getRuntimeTempo.mockResolvedValueOnce({ ok: false, error: 'Disconnected' });
    const onChange = vi.fn();
    renderHook(() => useSongTempo(session, onChange));
    await waitFor(() => expect(onChange).toHaveBeenCalledWith({ songId: 'one', bpm: 95, effectiveBpm: 95, source: 'manual' }), { timeout: 1500 });
  });

  it('ignores a pending tempo read after switching songs', async () => {
    let finishRead: (value: unknown) => void = () => undefined;
    api.getRuntimeTempo.mockImplementationOnce(() => new Promise((resolve) => { finishRead = resolve; }));
    const onChange = vi.fn();
    const { rerender } = renderHook(({ song }) => useSongTempo(song, onChange), { initialProps: { song: session } });
    await waitFor(() => expect(api.getRuntimeTempo).toHaveBeenCalled());
    rerender({ song: { ...session, songId: 'two', bpm: 80 } });
    await waitFor(() => expect(api.setRuntimeTempo).toHaveBeenCalledWith(80, 'manual', 'two'));
    await act(async () => { finishRead({ ok: true, tempo: { songId: null, bpm: null, effectiveBpm: 120, source: 'unset' } }); });
    expect(api.setRuntimeTempo).not.toHaveBeenCalledWith(95, 'manual', 'one');
    expect(onChange).toHaveBeenLastCalledWith({ songId: 'two', bpm: 80, effectiveBpm: 80, source: 'manual' });
  });

  it('does not publish a failed edit into the song draft', async () => {
    const onChange = vi.fn();
    const { result } = renderHook(() => useSongTempo(session, onChange));
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    onChange.mockClear();
    api.setRuntimeTempo.mockResolvedValueOnce({ ok: false, error: 'Tempo unavailable' });
    await act(async () => { expect(await result.current.setTempo(120)).toBe(false); });
    expect(onChange).not.toHaveBeenCalled();
    expect(result.current.error).toBe('Tempo unavailable');
  });
});
const resumed = { ...session, resume: true };
