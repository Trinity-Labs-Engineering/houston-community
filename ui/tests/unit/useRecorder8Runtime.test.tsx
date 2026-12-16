import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useRecorder8Runtime } from '../../src/plugins/recorder8/frontend/useRecorder8Runtime';

const recorderApi = vi.hoisted(() => ({
  runRecorder8Action: vi.fn(),
  ensureRecorder8ServiceInfo: vi.fn(async () => ({ health: { ok: true } })),
  fetchRecorder8State: vi.fn(async () => ({
    transport: { selected_track_id: 'track-1', record_source: 'pre' },
    tracks: [],
  })),
}));

const appProgress = vi.hoisted(() => ({
  showAppProgress: vi.fn(() => 1),
  hideAppProgress: vi.fn(),
}));

vi.mock('../../src/plugins/recorder8/frontend/api', () => ({
  ensureRecorder8ServiceInfo: recorderApi.ensureRecorder8ServiceInfo,
  fetchRecorder8State: recorderApi.fetchRecorder8State,
  runRecorder8Action: recorderApi.runRecorder8Action,
}));

vi.mock('../../src/lib/appProgress', () => appProgress);

describe('useRecorder8Runtime', () => {
  beforeEach(() => {
    recorderApi.ensureRecorder8ServiceInfo.mockClear();
    recorderApi.fetchRecorder8State.mockClear();
    appProgress.showAppProgress.mockClear();
    appProgress.hideAppProgress.mockClear();
  });

  it('reapplies recorder routing whenever the recorder surface mounts', async () => {
    renderHook(() => useRecorder8Runtime());

    await waitFor(() => expect(recorderApi.ensureRecorder8ServiceInfo).toHaveBeenCalledWith(true));
  });

  it('shows Recorder Syncing in the navbar while the recorder starts', async () => {
    renderHook(() => useRecorder8Runtime());

    await waitFor(() => expect(appProgress.showAppProgress).toHaveBeenCalledWith(expect.objectContaining({
      label: 'Recorder Syncing',
      detail: 'Starting the recorder and loading its tracks...',
      tone: 'loading',
    })));
    await waitFor(() => expect(appProgress.hideAppProgress).toHaveBeenCalledWith(1));
  });
  it('ignores a delayed poll when a track action returns a newer snapshot', async () => {
    const initial = { transport: { selected_track_id: 'track-1', record_source: 'pre' }, tracks: [] };
    const changed = { ...initial, transport: { ...initial.transport, selected_track_id: 'track-4' } };
    let finishPoll: ((value: typeof initial) => void) | undefined;
    recorderApi.fetchRecorder8State.mockResolvedValueOnce(initial).mockImplementationOnce(
      () => new Promise(resolve => { finishPoll = resolve; }),
    );
    recorderApi.runRecorder8Action.mockResolvedValue({ ok: true, state: changed });
    const { result } = renderHook(() => useRecorder8Runtime());
    await waitFor(() => expect(finishPoll).toBeTypeOf('function'));
    await act(async () => { await result.current.runActionAndSync('track.select', { track: 3 }); });
    await act(async () => { finishPoll!(initial); });
    expect(result.current.recorderState?.transport.selected_track_id).toBe('track-4');
    expect(recorderApi.ensureRecorder8ServiceInfo).toHaveBeenCalledTimes(1);
    expect(appProgress.showAppProgress).toHaveBeenCalledTimes(1);
  });
});
