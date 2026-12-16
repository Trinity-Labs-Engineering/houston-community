import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchRecorder8State, runRecorder8Action, type Recorder8State } from '../../src/plugins/recorder8/frontend/api';
import { RECORDER_CLEAR_REQUEST, runRecorderTrackCommand } from '../../src/plugins/recorder8/frontend/trackControls';

vi.mock('../../src/plugins/recorder8/frontend/api', () => ({
  fetchRecorder8State: vi.fn(),
  runRecorder8Action: vi.fn(),
}));

describe('Houston recorder track controls', () => {
  let state: Recorder8State;
  beforeEach(() => {
    state = {
      transport: { selected_track_index: 0 },
      tracks: Array.from({ length: 8 }, (_, index) => ({
        index, has_audio: index === 0 || index === 7, recording: false, overdubbing: false,
      })),
    } as Recorder8State;
    vi.mocked(fetchRecorder8State).mockImplementation(async () => state);
    vi.mocked(runRecorder8Action).mockImplementation(async (action, params) => {
      if (action === 'track.select') state.transport.selected_track_index = Number(params?.track);
      if (action === 'capture.toggle') state.tracks[state.transport.selected_track_index].recording = true;
      return { ok: true, state };
    });
  });

  it('orders selection and the following Record and stops the take after switching away', async () => {
    await Promise.all([runRecorderTrackCommand({ selectAndMute: 3 }), runRecorderTrackCommand('record')]);
    expect(state.tracks[3].recording).toBe(true);
    await runRecorderTrackCommand({ selectAndMute: 0 });
    await runRecorderTrackCommand('record');
    expect(runRecorder8Action).toHaveBeenLastCalledWith('record.stop', { track: 3 });
  });

  it('wraps across eight tracks and finds the first empty track on the next page', async () => {
    await runRecorderTrackCommand('previous');
    expect(state.transport.selected_track_index).toBe(7);
    await runRecorderTrackCommand('next');
    expect(state.transport.selected_track_index).toBe(0);
    state.tracks.slice(0, 4).forEach(track => { track.has_audio = true; });
    await runRecorderTrackCommand('next-empty');
    expect(state.transport.selected_track_index).toBe(4);
    await runRecorderTrackCommand({ selectAndMute: 7 });
    expect(runRecorder8Action).toHaveBeenLastCalledWith('track.mute.toggle', { track: 7 });
    state.tracks.forEach(track => { track.has_audio = true; });
    await runRecorderTrackCommand('next-empty');
    expect(state.transport.selected_track_index).toBe(7);
  });

  it('keeps an upper-track take intact and requests confirmation for the visible selection', async () => {
    state.transport.selected_track_index = 7;
    await runRecorderTrackCommand('ensure-visible');
    const clear = vi.fn();
    window.addEventListener(RECORDER_CLEAR_REQUEST, clear);
    try {
      await runRecorderTrackCommand('clear-request');
      expect(clear).toHaveBeenCalledTimes(1);
      expect(clear.mock.calls[0][0].detail.index).toBe(7);
      await runRecorderTrackCommand({ selectAndMute: 2 });
      await runRecorderTrackCommand('clear-request');
      expect(clear).toHaveBeenCalledTimes(1);
      expect(state.tracks[7].has_audio).toBe(true);
      expect(runRecorder8Action).not.toHaveBeenCalledWith('tracks.clear', expect.anything());
    } finally {
      window.removeEventListener(RECORDER_CLEAR_REQUEST, clear);
    }
  });
});
