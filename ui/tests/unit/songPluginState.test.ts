import { beforeEach, describe, expect, it, vi } from 'vitest';
import { saveCurrentTapeSessionForSong, collectSongPluginOverwriteSummary, applySongTapeAttachment } from '../../src/lib/songPluginState';
import { ensureRecorder8ServiceInfo, fetchRecorder8State } from '../../src/plugins/recorder8/frontend/api';

const api = vi.hoisted(() => ({
  getRecorder8State: vi.fn(),
  ensureRecorder8Service: vi.fn(),
  runRecorder8Action: vi.fn(),
}));
vi.mock('../../src/lib/houstonApi', () => ({ connectHoustonApi: async () => api }));

describe('song recorder inspection', () => {
  let running: boolean;
  let captureConnected: boolean;
  let frames: number;

  beforeEach(() => {
    running = false;
    captureConnected = false;
    frames = 0;
    api.getRecorder8State.mockImplementation(async (options = {}) => running
      ? { ok: true, recorder8: { state: {
        transport: { session_frames: frames, loop_enabled: true, record_source: 'post', selected_track_id: 'track-1' },
        tracks: [],
      } } }
      : options.ifRunning ? { ok: true, recorder8: { running: false } } : { ok: false, error: 'recorder8 is not running or its state stream is stale.' });
    api.ensureRecorder8Service.mockImplementation(async (options = {}) => {
      running = true;
      if (options.configureRouting !== false) captureConnected = true;
      return { ok: true, recorder8: { health: { ok: true } } };
    });
    api.runRecorder8Action.mockResolvedValue({ ok: true, recorder8: { ok: true } });
  });

  it('keeps capture disconnected through the first song save and later song changes', async () => {
    expect(await saveCurrentTapeSessionForSong('first', 'First Song')).toBeNull();
    expect(running).toBe(false);
    expect(captureConnected).toBe(false);
    expect(api.runRecorder8Action).not.toHaveBeenCalled();
    await applySongTapeAttachment(null);
    expect(await collectSongPluginOverwriteSummary({})).toEqual({ tape: false });
    expect(await saveCurrentTapeSessionForSong('second', 'Second Song')).toBeNull();
    expect(captureConnected).toBe(false);
    expect(api.ensureRecorder8Service).not.toHaveBeenCalled();

    // Inspecting a song must not populate the routed-startup cache: opening
    // the recorder afterwards still needs to connect its capture inputs.
    await ensureRecorder8ServiceInfo();
    expect(captureConnected).toBe(true);
    expect(api.ensureRecorder8Service).toHaveBeenCalledOnce();
  });

  it('preserves recording audio and routing when saving an already active recorder', async () => {
    await ensureRecorder8ServiceInfo(true);
    frames = 48000;
    const tape = await saveCurrentTapeSessionForSong('first', 'First Song');
    expect(tape?.recordingId).toBe('song-first-tape');
    expect(api.runRecorder8Action).toHaveBeenCalledWith('recordings.save', {
      recording_id: 'song-first-tape', name: 'First Song Backing Track',
    });
    expect(captureConnected).toBe(true);
    expect(api.ensureRecorder8Service).toHaveBeenCalledOnce();
  });

  it('reports failed background startup without activating capture or retrying forever', async () => {
    api.ensureRecorder8Service.mockResolvedValue({ ok: false, error: 'Recorder unavailable' });
    await expect(fetchRecorder8State()).rejects.toThrow('Recorder unavailable');
    expect(api.getRecorder8State).toHaveBeenCalledOnce();
    expect(api.ensureRecorder8Service).toHaveBeenCalledOnce();
    expect(captureConnected).toBe(false);
  });
});
