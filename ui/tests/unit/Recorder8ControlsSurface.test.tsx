import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { Recorder8ControlsSurface } from '../../src/plugins/recorder8/frontend/Recorder8ControlsSurface';
import { FOOTSWITCH_UI_MODE_EVENT, type FootswitchUiModeDetail } from '../../src/lib/footswitchNavigation';

const runActionAndSync = vi.fn(async () => null);
const toggleRecordSource = vi.fn(async () => undefined);
const trackAudio = vi.hoisted(() => ({ present: true }));
const tempoState = vi.hoisted(() => ({
  display: null as number | null,
  source: 'unset' as 'unset' | 'auto' | 'manual',
  playing: false,
  beatIndex: 0,
  beatSequence: 0,
  countInRemainingBeats: 0,
  recording: false,
  overdubbing: false,
}));

vi.mock('../../src/plugins/recorder8/frontend/useRecorder8Runtime', () => ({
  useRecorder8Runtime: () => ({
    recorderState: {
      service: { ready: true, backend: 'recorder8', recordings_dir: '/files/Recordings' },
      jack: { client_name: 'recorder8', sample_rate: 48000, ports: {} },
      transport: {
        playing: tempoState.playing,
        recording: tempoState.recording,
        loop_enabled: false,
        record_source: 'post',
        playhead_frame: 25,
        playhead_seconds: 0.25,
        session_frames: 100,
        session_seconds: 1,
        max_session_seconds: 300,
        selected_track_id: 'track-2',
        selected_track_index: 1,
        tempo_bpm: tempoState.display ?? 120,
        tempo_display: tempoState.display,
        tempo_source: tempoState.source,
        beat_index: tempoState.beatIndex,
        beat_phase: 0,
        beat_sequence: tempoState.beatSequence,
        count_in_enabled: false,
        count_in_remaining_beats: tempoState.countInRemainingBeats,
        signature_numerator: 4,
        signature_denominator: 4,
        count_in_bars: 1,
      },
      tracks: Array.from({ length: 8 }, (_, index) => ({
        id: `track-${index + 1}`,
        index,
        name: `Track ${index + 1}`,
        frames: index === 1 && trackAudio.present ? 100 : 0,
        duration_seconds: index === 1 && trackAudio.present ? 1 : 0,
        selected: index === 1,
        has_audio: index === 1 && trackAudio.present,
        playing: false,
        recording: index === 1 && tempoState.recording,
        overdubbing: index === 1 && tempoState.overdubbing,
        looping: false,
        record_source: index === 1 ? 'post' : undefined,
        playhead_frame: index === 1 ? 25 : 0,
        playhead_ratio: index === 1 ? 0.25 : 0,
        trim_start: 0,
        trim_end: index === 1 ? 100 : 0,
        estimated_memory_bytes: index === 1 ? 800 : 0,
        waveform_left: index === 1 ? [[-0.5, 0.7]] : [],
        waveform_right: index === 1 ? [[-0.4, 0.8]] : [],
      })),
      limits: { max_tracks: 8, can_add_track: false, estimated_memory_bytes: 800, estimated_memory_mib: 0.001 },
    },
    selectedTrack: {
      id: 'track-2', index: 1, name: 'Track 2', frames: 100, duration_seconds: 1,
      selected: true, has_audio: trackAudio.present, playing: false,
      recording: tempoState.recording, overdubbing: tempoState.overdubbing,
      looping: false, record_source: 'post', playhead_frame: 25, playhead_ratio: 0.25, trim_start: 0, trim_end: 100,
      estimated_memory_bytes: 800, waveform_left: [[-0.5, 0.7]], waveform_right: [[-0.4, 0.8]],
    },
    isInitialising: false,
    busyAction: null,
    error: null,
    runActionAndSync,
    toggleRecordSource,
  }),
}));

vi.mock('../../src/plugins/recorder8/frontend/api', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../src/plugins/recorder8/frontend/api')>();
  return {
    ...original,
    listRecorder8ImportFiles: vi.fn(async () => [
      {
        id: 'Imports:Loops/song.flac',
        name: 'song',
        extension: '.flac',
        source: 'Imports',
        relative_path: 'Loops/song.flac',
        size: 123,
        modified: 1,
      },
      {
        id: 'Recordings:track-02-export.wav',
        name: 'track-02-export',
        extension: '.wav',
        source: 'Recordings',
        relative_path: 'track-02-export.wav',
        size: 123,
        modified: 2,
      },
    ]),
  };
});

describe('Recorder8 Houston controls', () => {
  beforeEach(() => {
    runActionAndSync.mockClear();
    toggleRecordSource.mockClear();
    trackAudio.present = true;
    tempoState.display = null;
    tempoState.source = 'unset';
    tempoState.playing = false;
    tempoState.beatIndex = 0;
    tempoState.beatSequence = 0;
    tempoState.countInRemainingBeats = 0;
    tempoState.recording = false;
    tempoState.overdubbing = false;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('preserves the shared tempo when reopened without a song synchronisation request', () => {
    render(<Recorder8ControlsSurface />);
    expect(runActionAndSync).not.toHaveBeenCalledWith('tempo.set', expect.anything());
  });

  it('shows a real white border on the displayed track and clears it', () => {
    render(<Recorder8ControlsSurface />);

    const selected = screen.getByRole('button', { name: /Track 2, .*Select Next Empty Track/ });
    expect(selected.className).toContain('border-2');
    expect(selected.className).toContain('border-white');
    expect(selected.getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(screen.getByRole('button', { name: 'Clear selected track' }));
    expect(runActionAndSync).not.toHaveBeenCalledWith('tracks.clear', expect.anything());
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(runActionAndSync).not.toHaveBeenCalledWith('tracks.clear', expect.anything());
    fireEvent.click(screen.getByRole('button', { name: 'Clear selected track' }));
    fireEvent.click(screen.getByRole('button', { name: 'Clear Track' }));
    expect(runActionAndSync).toHaveBeenCalledWith('tracks.clear', { track: 1 });
  });

  it('lists catalogued audio and imports the chosen file into the displayed track', async () => {
    trackAudio.present = false;
    render(<Recorder8ControlsSurface />);
    fireEvent.click(screen.getByRole('button', { name: 'Import audio into selected track' }));
    fireEvent.click(await screen.findByRole('button', { name: /song.*Imports.*Loops\/song\.flac/i }));

    await waitFor(() => expect(runActionAndSync).toHaveBeenCalledWith('tracks.import', {
      track: 1,
      file_id: 'Imports:Loops/song.flac',
    }));
  });

  it('exports the song and offers saved audio for import after clearing', async () => {
    const { rerender } = render(<Recorder8ControlsSurface songName="My Song" />);

    fireEvent.click(screen.getByRole('button', { name: 'Export Stereo Bounce and Stems' }));
    await waitFor(() => expect(runActionAndSync).toHaveBeenCalledWith('recordings.export', {
      song_name: 'My Song',
    }));
    expect((await screen.findByRole('status')).textContent).toContain('Stereo bounce and stems saved to Recordings.');

    fireEvent.click(screen.getByRole('button', { name: 'Clear selected track' }));
    fireEvent.click(screen.getByRole('button', { name: 'Clear Track' }));
    trackAudio.present = false;
    rerender(<Recorder8ControlsSurface songName="My Song" />);
    fireEvent.click(screen.getByRole('button', { name: 'Import audio into selected track' }));
    fireEvent.click(await screen.findByRole('button', { name: /track-02-export.*Recordings.*track-02-export\.wav/i }));

    await waitFor(() => expect(runActionAndSync).toHaveBeenCalledWith('tracks.import', {
      track: 1,
      file_id: 'Recordings:track-02-export.wav',
    }));
  });

  it('keeps an export failure visible', async () => {
    runActionAndSync.mockRejectedValueOnce(new Error('Recordings is not writable.'));
    render(<Recorder8ControlsSurface />);

    fireEvent.click(screen.getByRole('button', { name: 'Export Stereo Bounce and Stems' }));

    expect((await screen.findByRole('alert')).textContent).toContain('Recordings is not writable.');
  });

  it('blocks changing a recorded Post FX track to Pre FX', () => {
    render(<Recorder8ControlsSurface />);

    fireEvent.click(screen.getByRole('button', { name: 'Toggle recorder before or after effects' }));

    expect(screen.getByRole('alertdialog').textContent).toContain('This track was recorded after your virtual effects.');
    expect(toggleRecordSource).not.toHaveBeenCalled();
  });

  it('does not restore a stale automatic tempo after the user clears it', async () => {
    tempoState.display = 127.4;
    tempoState.source = 'auto';
    const onSongTempoChange = vi.fn();
    const { rerender } = render(
      <Recorder8ControlsSurface songTempo={127.4} songTempoSource="auto" onSongTempoChange={onSongTempoChange} />,
    );
    runActionAndSync.mockClear();
    onSongTempoChange.mockClear();

    const input = screen.getByRole('textbox', { name: 'Song tempo in BPM' });
    fireEvent.change(input, { target: { value: '' } });
    fireEvent.blur(input);

    expect(runActionAndSync).toHaveBeenCalledWith('tempo.set', { bpm: null, manual: false });
    expect(onSongTempoChange).toHaveBeenCalledWith(null, 'unset');

    rerender(<Recorder8ControlsSurface songTempo={null} songTempoSource="unset" onSongTempoChange={onSongTempoChange} />);
    expect(onSongTempoChange).not.toHaveBeenCalledWith(127.4, 'auto');

    tempoState.display = null;
    tempoState.source = 'unset';
    rerender(<Recorder8ControlsSurface songTempo={null} songTempoSource="unset" onSongTempoChange={onSongTempoChange} />);
    expect((input as HTMLInputElement).value).toBe('');
  });

  it('does not restore a stale automatic tempo over a manual edit', () => {
    tempoState.display = 127.4;
    tempoState.source = 'auto';
    const onSongTempoChange = vi.fn();
    const { rerender } = render(
      <Recorder8ControlsSurface songTempo={127.4} songTempoSource="auto" onSongTempoChange={onSongTempoChange} />,
    );
    runActionAndSync.mockClear();
    onSongTempoChange.mockClear();

    const input = screen.getByRole('textbox', { name: 'Song tempo in BPM' });
    fireEvent.change(input, { target: { value: '130' } });
    fireEvent.blur(input);

    expect(runActionAndSync).toHaveBeenCalledWith('tempo.set', { bpm: 130, manual: true });
    expect(onSongTempoChange).toHaveBeenCalledWith(130, 'manual');

    rerender(<Recorder8ControlsSurface songTempo={130} songTempoSource="manual" onSongTempoChange={onSongTempoChange} />);
    expect(onSongTempoChange).not.toHaveBeenCalledWith(127.4, 'auto');
    expect((input as HTMLInputElement).value).toBe('130');
  });

  it('keeps beat flashing off by default and enables it by double tapping Tempo', async () => {
    const { container, rerender } = render(<Recorder8ControlsSurface />);
    expect(container.querySelector('[data-recorder8-beat]')).toBeNull();
    const tempo = screen.getByRole('button', { name: 'Tempo' });
    const bpm = screen.getByRole('textbox', { name: 'Song tempo in BPM' });
    const tap = screen.getByRole('button', { name: 'Tap' });
    const count = screen.getByRole('button', { name: 'Count' });
    expect(tempo.getAttribute('data-beat-flash-enabled')).toBe('false');
    expect(bpm.getAttribute('data-beat-flash-enabled')).toBe('false');
    expect(tap.getAttribute('data-beat-flash-enabled')).toBe('false');
    expect(count.getAttribute('data-beat-flash-enabled')).toBe('false');
    expect(tempo.style.color).toBe('rgba(255, 255, 255, 0.3)');
    expect(bpm.style.color).toBe('rgba(255, 255, 255, 0.3)');
    expect(tap.style.color).toBe('rgba(255, 255, 255, 0.3)');
    expect(count.getAttribute('aria-pressed')).toBe('false');

    fireEvent.click(screen.getByRole('button', { name: 'Count' }));
    expect(runActionAndSync).toHaveBeenCalledWith('click.set', { enabled: true });

    tempoState.countInRemainingBeats = 4;
    tempoState.beatSequence = 1;
    rerender(<Recorder8ControlsSurface />);
    expect(container.querySelector('[data-recorder8-beat]')).toBeNull();

    fireEvent.click(tempo, { detail: 1 });
    fireEvent.click(tempo, { detail: 2 });
    expect(tempo.getAttribute('data-beat-flash-enabled')).toBe('true');
    expect(container.querySelector('[data-recorder8-timing-editor="true"]')).toBeNull();

    tempoState.beatSequence = 2;
    rerender(<Recorder8ControlsSurface />);
    await waitFor(() => {
      const border = container.querySelector('[data-recorder8-beat="strong"]') as HTMLElement | null;
      expect(border).not.toBeNull();
      expect(border?.style.borderColor).toBe('rgb(241, 80, 37)');
    });

    tempoState.countInRemainingBeats = 3;
    tempoState.beatIndex = 1;
    tempoState.beatSequence = 3;
    rerender(<Recorder8ControlsSurface />);
    await waitFor(() => {
      const border = container.querySelector('[data-recorder8-beat="regular"]') as HTMLElement | null;
      expect(border).not.toBeNull();
      expect(border?.style.borderColor).toBe('rgb(255, 255, 255)');
    });

    fireEvent.click(tempo, { detail: 1 });
    fireEvent.click(tempo, { detail: 2 });
    expect(tempo.getAttribute('data-beat-flash-enabled')).toBe('false');
    expect(container.querySelector('[data-recorder8-beat]')).toBeNull();

    tempoState.beatSequence = 4;
    rerender(<Recorder8ControlsSurface />);
    expect(container.querySelector('[data-recorder8-beat]')).toBeNull();
  });

  it('keeps a single pointer tap on Tempo available for the timing editor', () => {
    vi.useFakeTimers();
    const { container } = render(<Recorder8ControlsSurface />);

    fireEvent.click(screen.getByRole('button', { name: 'Tempo' }), { detail: 1 });
    expect(container.querySelector('[data-recorder8-timing-editor="true"]')).toBeNull();
    act(() => vi.advanceTimersByTime(320));
    expect(container.querySelector('[data-recorder8-timing-editor="true"]')).not.toBeNull();
  });

  it('opens the timing editor from Tempo and commits validated song timing', () => {
    const onSongTimingChange = vi.fn();
    const { container } = render(<Recorder8ControlsSurface onSongTimingChange={onSongTimingChange} />);
    runActionAndSync.mockClear();

    fireEvent.click(screen.getByRole('button', { name: 'Tempo' }));
    expect(container.querySelector('[data-recorder8-timing-editor="true"]')).not.toBeNull();
    expect(container.querySelector('[data-recorder8-surface="true"]')?.getAttribute('data-osk-layout')).toBe('overlay');

    fireEvent.change(screen.getByRole('textbox', { name: 'Time-signature numerator' }), { target: { value: '7' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Time-signature denominator' }), { target: { value: '8' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Count-in Bars' }), { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Tempo' }));

    expect(runActionAndSync).toHaveBeenCalledWith('timing.set', {
      numerator: 7,
      denominator: 8,
      count_in_bars: 3,
    });
    expect(onSongTimingChange).toHaveBeenCalledWith(7, 8, 3);
    expect(container.querySelector('[data-recorder8-timing-editor="true"]')).toBeNull();
  });

  it('publishes the same Back, Clear Track and Tracks slots across transport states', () => {
    let detail: FootswitchUiModeDetail | null = null;
    const listener = (event: Event) => {
      detail = (event as CustomEvent<FootswitchUiModeDetail>).detail;
    };
    window.addEventListener(FOOTSWITCH_UI_MODE_EVENT, listener);
    const { rerender } = render(<Recorder8ControlsSurface />);
    expect(detail?.labels).toEqual(['Back', 'Record', 'Clear Track', 'Play', 'Tracks']);

    tempoState.playing = true;
    tempoState.recording = true;
    rerender(<Recorder8ControlsSurface />);
    expect(detail?.labels).toEqual(['Back', 'Stop Recording', 'Clear Track', 'Pause', 'Tracks']);

    trackAudio.present = false;
    rerender(<Recorder8ControlsSurface />);
    expect(detail?.labels).toEqual(['Back', 'Stop Recording', 'Clear Track', 'Pause', 'Tracks']);
    window.removeEventListener(FOOTSWITCH_UI_MODE_EVENT, listener);
  });

  it('commits tap tempo once after tapping stops', () => {
    vi.useFakeTimers();
    const onSongTempoChange = vi.fn();
    render(<Recorder8ControlsSurface onSongTempoChange={onSongTempoChange} />);
    runActionAndSync.mockClear();

    const tap = screen.getByRole('button', { name: 'Tap' });
    fireEvent.click(tap);
    expect(tap.querySelector('[data-tap-tempo-sync-fill]')).toBeNull();
    act(() => vi.advanceTimersByTime(500));
    fireEvent.click(tap);
    const firstFill = tap.querySelector('[data-tap-tempo-sync-fill]') as HTMLElement | null;
    expect(firstFill?.style.animation).toContain('1100ms');
    const firstSequence = firstFill?.getAttribute('data-tap-tempo-sync-fill');
    act(() => vi.advanceTimersByTime(500));
    fireEvent.click(tap);
    const restartedFill = tap.querySelector('[data-tap-tempo-sync-fill]');
    expect(restartedFill?.getAttribute('data-tap-tempo-sync-fill')).not.toBe(firstSequence);

    expect((screen.getByRole('textbox', { name: 'Song tempo in BPM' }) as HTMLInputElement).value).toBe('120');
    expect(runActionAndSync).not.toHaveBeenCalledWith('tempo.set', expect.anything());
    expect(onSongTempoChange).not.toHaveBeenCalled();

    act(() => vi.advanceTimersByTime(1099));
    expect(runActionAndSync).not.toHaveBeenCalledWith('tempo.set', expect.anything());
    expect(tap.getAttribute('data-tap-tempo-sync-pending')).toBe('true');

    act(() => vi.advanceTimersByTime(1));
    expect(runActionAndSync).toHaveBeenCalledTimes(1);
    expect(runActionAndSync).toHaveBeenCalledWith('tempo.set', { bpm: 120, manual: true });
    expect(onSongTempoChange).toHaveBeenCalledOnce();
    expect(onSongTempoChange).toHaveBeenCalledWith(120, 'manual');
    expect(tap.querySelector('[data-tap-tempo-sync-fill]')).toBeNull();
  });

  it('seeks the selected track by tapping, dragging, and keyboard', () => {
    render(<Recorder8ControlsSurface />);
    const playhead = screen.getByRole('slider', { name: 'Recorder playhead' });
    vi.spyOn(playhead, 'getBoundingClientRect').mockReturnValue({
      x: 10, y: 0, left: 10, top: 0, width: 200, height: 100, right: 210, bottom: 100,
      toJSON: () => ({}),
    });

    fireEvent.pointerDown(playhead, { pointerId: 7, clientX: 60 });
    fireEvent.pointerMove(playhead, { pointerId: 7, clientX: 110 });
    expect(playhead.getAttribute('aria-valuenow')).toBe('50');
    fireEvent.pointerUp(playhead, { pointerId: 7, clientX: 160 });
    expect(runActionAndSync).toHaveBeenCalledWith('transport.seek', { track: 1, position: 0.75 });

    fireEvent.keyDown(playhead, { key: 'Home' });
    expect(runActionAndSync).toHaveBeenCalledWith('transport.seek', { track: 1, position: 0 });
  });

  it('opens explicit zoom controls, changes scale, and traverses the clip window', () => {
    render(<Recorder8ControlsSurface />);
    runActionAndSync.mockClear();
    const playhead = screen.getByRole('slider', { name: 'Recorder playhead' });
    fireEvent.click(screen.getByRole('button', { name: 'Zoom' }));

    expect(screen.queryByRole('button', { name: 'Toggle recorder before or after effects' })).toBeNull();
    const zoom = screen.getByRole('slider', { name: 'Waveform zoom level' });
    fireEvent.change(zoom, { target: { value: '1000' } });
    expect(playhead.getAttribute('data-waveform-zoom')).toBe('2.000');

    const location = screen.getByRole('slider', { name: 'Zoomed clip location' });
    vi.spyOn(location, 'getBoundingClientRect').mockReturnValue({
      x: 0, y: 0, left: 0, top: 0, width: 200, height: 100, right: 200, bottom: 100,
      toJSON: () => ({}),
    });
    fireEvent.pointerDown(location, { pointerId: 1, clientX: 150 });
    fireEvent.pointerUp(location, { pointerId: 1, clientX: 150 });
    expect(playhead.getAttribute('data-waveform-start')).toBe('0.500000');

    fireEvent.click(screen.getByRole('button', { name: 'Zoom' }));
    expect(screen.getByRole('button', { name: 'Toggle recorder before or after effects' })).not.toBeNull();
  });

  it('drags a strong-beat handle and commits a non-destructive grid alignment', () => {
    render(<Recorder8ControlsSurface />);
    runActionAndSync.mockClear();
    const handle = screen.getByRole('button', { name: 'Adjust strong beat 1' });
    vi.spyOn(handle.parentElement as HTMLElement, 'getBoundingClientRect').mockReturnValue({
      x: 0, y: 0, left: 0, top: 0, width: 200, height: 100, right: 200, bottom: 100,
      toJSON: () => ({}),
    });

    fireEvent.pointerDown(handle, { pointerId: 9, clientX: 20 });
    fireEvent.pointerMove(handle, { pointerId: 9, clientX: 70 });
    fireEvent.pointerUp(handle, { pointerId: 9, clientX: 70 });

    expect(runActionAndSync).toHaveBeenCalledWith('grid.align', {
      track: 1,
      offset_seconds: 0.25,
    });
  });
});
