import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react';
import { ChevronLeft, ChevronRight, Download, Eraser, FolderOpen, Loader2, Repeat, Route, TimerReset, X, ZoomIn } from 'lucide-react';

import { FOOTSWITCH_UI_MODE_EVENT, type FootswitchUiModeDetail } from '@project/lib/footswitchNavigation';
import { FLAME_THEME_COLOR } from '@project/lib/themeColorChoices';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@project/components/views/models/ui/alert-dialog';
import { RECORDER_TRACKS_PER_PAGE, RECORDER_CLEAR_REQUEST, runRecorderTrackCommand } from './trackControls';
import { StereoWaveform } from './StereoWaveform';
import { useRecorder8Runtime } from './useRecorder8Runtime';
import { listRecorder8ImportFiles, type Recorder8ImportFile, type Recorder8TrackState } from './api';

const RECORDER_FOOTSWITCH_LEDS: FootswitchUiModeDetail['leds'] = [
  { led: 1, rgb: [241, 80, 37] },
  { led: 2, rgb: [255, 32, 32] },
  { led: 3, rgb: [239, 51, 64] },
  { led: 4, rgb: [42, 220, 112] },
  { led: 5, rgb: [40, 126, 255] },
];

// Keep the recorder quiet during a normal tap sequence, while making the
// eventual sync feel prompt once the performer stops.
const TAP_TEMPO_IDLE_MS = 1100;
const TEMPO_DOUBLE_TAP_MS = 320;
const DISABLED_BEAT_FLASH_COLOR = 'rgba(255,255,255,0.3)';

function trackStatus(track: Recorder8TrackState): { color: string; label: string; full: boolean } {
  if (track.recording || track.overdubbing) {
    return { color: '#ef3340', label: track.overdubbing ? 'Overdubbing' : 'Recording', full: true };
  }
  if (track.looping && track.has_audio) {
    return { color: '#f4c430', label: 'Looping', full: true };
  }
  if (track.playing) {
    return { color: '#24cf72', label: 'Playing', full: true };
  }
  if (track.has_audio) {
    return { color: '#2f86ff', label: 'Contains Audio', full: false };
  }
  return { color: 'rgba(255,255,255,0.13)', label: 'Empty', full: false };
}

function TrackChip({ track, disabled, onSelect }: { track: Recorder8TrackState; disabled: boolean; onSelect: () => void }) {
  const status = trackStatus(track);
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onSelect}
      className={`relative flex min-w-0 flex-col items-center justify-center gap-2 transition-[filter,opacity] hover:brightness-110 disabled:opacity-45 ${track.selected ? 'border-2 border-white' : 'border-r border-white/10 last:border-r-0'}`}
      style={{
        backgroundColor: status.full ? `${status.color}25` : 'rgba(255,255,255,0.025)',
      }}
      aria-label={`${track.name}, ${status.label}. Select Next Empty Track`}
      aria-pressed={track.selected}
    >
      <div className="grid grid-cols-2 gap-[3px]" aria-hidden="true">
        {[0, 1, 2, 3].map((index) => (
          <span
            key={index}
            className="h-2.5 w-2.5 rounded-[2px]"
            style={{ backgroundColor: status.full || (track.has_audio && index === 0) ? status.color : 'rgba(255,255,255,0.1)' }}
          />
        ))}
      </div>
      <span className="text-[0.72rem] font-black tabular-nums tracking-[0.12em] text-white/82">{track.index + 1}</span>
    </button>
  );
}

export interface Recorder8ControlsSurfaceProps {
  embedded?: boolean;
  switchesActive?: boolean;
  tracksOpen?: boolean;
  trackPage?: number;
  songName?: string;
  /** Visual-only output gains for the recorded left and right channels. */
  waveformGains?: { left: number; right: number };
  onPlaybackChange?: (playing: boolean) => void;
  songTempo?: number | null;
  syncSongTempo?: boolean;
  songTempoSource?: 'unset' | 'auto' | 'manual';
  onSongTempoChange?: (tempo: number | null, source: 'unset' | 'auto' | 'manual') => void;
  songTimeSignatureNumerator?: number;
  songTimeSignatureDenominator?: number;
  songCountInBars?: number;
  onSongTimingChange?: (numerator: number, denominator: number, countInBars: number) => void;
}

export function Recorder8ControlsSurface({
  embedded = false,
  switchesActive = true,
  tracksOpen = false,
  trackPage = 0,
  songName,
  waveformGains,
  onPlaybackChange,
  songTempo,
  syncSongTempo = true,
  songTempoSource = songTempo == null ? 'unset' : 'manual',
  onSongTempoChange,
  songTimeSignatureNumerator = 4,
  songTimeSignatureDenominator = 4,
  songCountInBars = 1,
  onSongTimingChange,
}: Recorder8ControlsSurfaceProps) {
  const {
    recorderState,
    selectedTrack,
    isInitialising,
    busyAction,
    error,
    runActionAndSync,
    toggleRecordSource,
  } = useRecorder8Runtime();
  const isBusy = Boolean(busyAction);
  const recorderIsPlaying = recorderState?.transport.playing;
  const recorderIsCapturing = Boolean(recorderState?.transport.recording);
  const [clearTarget, setClearTarget] = useState<Recorder8TrackState | null>(null);
  useEffect(() => {
    if (!switchesActive) return;
    const openClear = (event: Event) => setClearTarget((event as CustomEvent<Recorder8TrackState>).detail);
    window.addEventListener(RECORDER_CLEAR_REQUEST, openClear);
    return () => window.removeEventListener(RECORDER_CLEAR_REQUEST, openClear);
  }, [switchesActive]);

  const [importOpen, setImportOpen] = useState(false);
  const [importFiles, setImportFiles] = useState<Recorder8ImportFile[]>([]);
  const [importsLoading, setImportsLoading] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [exportFeedback, setExportFeedback] = useState<{ message: string; failed: boolean } | null>(null);
  const [seekPreview, setSeekPreview] = useState<number | null>(null);
  const [postFxSafetyWarningOpen, setPostFxSafetyWarningOpen] = useState(false);
  const [tempoText, setTempoText] = useState('');
  const [timingEditorOpen, setTimingEditorOpen] = useState(false);
  const [numeratorText, setNumeratorText] = useState(String(songTimeSignatureNumerator));
  const [denominatorText, setDenominatorText] = useState(String(songTimeSignatureDenominator));
  const [countInBarsText, setCountInBarsText] = useState(String(songCountInBars));
  const [zoomControlsOpen, setZoomControlsOpen] = useState(false);
  const [waveformViewport, setWaveformViewport] = useState({ zoom: 1, start: 0 });
  const [gridOffsetPreviewSeconds, setGridOffsetPreviewSeconds] = useState<number | null>(null);
  const [trimPreview, setTrimPreview] = useState<{ start: number; end: number } | null>(null);
  const [beatFlashEnabled, setBeatFlashEnabled] = useState(false);
  const [beatFlash, setBeatFlash] = useState<{ sequence: number; strong: boolean } | null>(null);
  const [tapTempoSyncSequence, setTapTempoSyncSequence] = useState<number | null>(null);
  const tempoInputRef = useRef<HTMLInputElement>(null);
  const tempoInitialisationRef = useRef('');
  const timingInitialisationRef = useRef('');
  const pendingTempoRef = useRef<{ tempo: number | null; source: 'unset' | 'auto' | 'manual' } | null>(null);
  const tapTimesRef = useRef<number[]>([]);
  const tapTempoCommitTimerRef = useRef<number | null>(null);
  const tempoSingleTapTimerRef = useRef<number | null>(null);
  const lastTempoTapRef = useRef<number | null>(null);
  const lastBeatSequenceRef = useRef<number | null>(null);
  const gridDragRef = useRef<{
    pointerId: number;
    startX: number;
    width: number;
    visibleDuration: number;
    frameId: number | null;
    latestOffset: number;
  } | null>(null);

  useEffect(() => setSeekPreview(null), [selectedTrack?.id]);
  useEffect(() => setExportFeedback(null), [selectedTrack?.id]);
  useEffect(() => {
    if (!exportFeedback || exportFeedback.failed) return;
    const timer = window.setTimeout(() => setExportFeedback(null), 6000);
    return () => window.clearTimeout(timer);
  }, [exportFeedback]);
  useEffect(() => setTrimPreview(null), [selectedTrack?.id]);
  useEffect(() => {
    setWaveformViewport({ zoom: 1, start: 0 });
    setGridOffsetPreviewSeconds(null);
  }, [selectedTrack?.id]);
  useEffect(() => () => {
    const gridDrag = gridDragRef.current;
    if (gridDrag?.frameId != null) window.cancelAnimationFrame(gridDrag.frameId);
    gridDragRef.current = null;
  }, []);
  useEffect(() => () => {
    if (tempoSingleTapTimerRef.current !== null) {
      window.clearTimeout(tempoSingleTapTimerRef.current);
      tempoSingleTapTimerRef.current = null;
    }
  }, []);
  useEffect(() => () => {
    if (tapTempoCommitTimerRef.current !== null) {
      window.clearTimeout(tapTempoCommitTimerRef.current);
      tapTempoCommitTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    const transport = recorderState?.transport;
    const pending = pendingTempoRef.current;
    if (pending) {
      const matches = transport?.tempo_source === pending.source
        && (pending.tempo == null
          ? transport.tempo_display == null
          : transport.tempo_display === pending.tempo);
      if (!matches) return;
      pendingTempoRef.current = null;
    }
    if (document.activeElement === tempoInputRef.current) return;
    const display = transport?.tempo_display;
    setTempoText(display == null ? '' : String(Math.round(display * 10) / 10));
  }, [recorderState?.transport.tempo_display, recorderState?.transport.tempo_source]);

  useEffect(() => {
    if (!recorderState || !syncSongTempo || songTempo === undefined) return;
    const signature = `${songTempo ?? '-'}:${songTempoSource}`;
    if (tempoInitialisationRef.current === signature) return;
    tempoInitialisationRef.current = signature;
    const transport = recorderState.transport;
    const alreadyMatches = transport.tempo_source === songTempoSource
      && (songTempo == null ? transport.tempo_display == null : transport.tempo_display === songTempo);
    if (alreadyMatches) return;
    pendingTempoRef.current = { tempo: songTempo ?? null, source: songTempoSource };
    void runActionAndSync('tempo.set', {
      bpm: songTempo ?? null,
      manual: songTempoSource === 'manual',
    }).catch(() => {
      if (tempoInitialisationRef.current === signature) pendingTempoRef.current = null;
    });
  }, [recorderState !== null, runActionAndSync, songTempo, songTempoSource, syncSongTempo]);

  useEffect(() => {
    const transport = recorderState?.transport;
    if (pendingTempoRef.current) return;
    if (transport?.tempo_source !== 'auto' || transport.tempo_display == null) return;
    if (songTempo === transport.tempo_display && songTempoSource === 'auto') return;
    tempoInitialisationRef.current = `${transport.tempo_display}:auto`;
    onSongTempoChange?.(transport.tempo_display, 'auto');
  }, [onSongTempoChange, recorderState?.transport.tempo_display, recorderState?.transport.tempo_source, songTempo, songTempoSource]);

  useEffect(() => {
    if (!recorderState) return;
    const signature = `${songTimeSignatureNumerator}/${songTimeSignatureDenominator}:${songCountInBars}`;
    if (timingInitialisationRef.current === signature) return;
    timingInitialisationRef.current = signature;
    setNumeratorText(String(songTimeSignatureNumerator));
    setDenominatorText(String(songTimeSignatureDenominator));
    setCountInBarsText(String(songCountInBars));
    const transport = recorderState.transport;
    if (transport.signature_numerator === songTimeSignatureNumerator
      && transport.signature_denominator === songTimeSignatureDenominator
      && transport.count_in_bars === songCountInBars) return;
    void runActionAndSync('timing.set', {
      numerator: songTimeSignatureNumerator,
      denominator: songTimeSignatureDenominator,
      count_in_bars: songCountInBars,
    }).catch(() => undefined);
  }, [recorderState !== null, runActionAndSync, songCountInBars, songTimeSignatureDenominator, songTimeSignatureNumerator]);

  const pointerPosition = (event: PointerEvent<HTMLDivElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    const local = Math.max(0, Math.min(1, (event.clientX - bounds.left) / Math.max(1, bounds.width)));
    return waveformViewport.start + local / waveformViewport.zoom;
  };
  const commitSeek = (position: number) => {
    const next = Math.max(0, Math.min(1, position));
    setSeekPreview(next);
    void runActionAndSync('transport.seek', { track: selectedTrack?.index ?? 0, position: next })
      .catch(() => undefined)
      .finally(() => setSeekPreview(null));
  };
  const trackTrim = trimPreview ?? {
    start: selectedTrack?.frames ? selectedTrack.trim_start / selectedTrack.frames : 0,
    end: selectedTrack?.frames ? selectedTrack.trim_end / selectedTrack.frames : 1,
  };
  const snapToBeat = (ratio: number) => {
    if (!selectedTrack?.frames || !recorderState) return ratio;
    const beatFrames = recorderState.jack.sample_rate * 60 / recorderState.transport.tempo_bpm
      * 4 / recorderState.transport.signature_denominator;
    return Math.max(0, Math.min(1, Math.round(ratio * selectedTrack.frames / beatFrames) * beatFrames / selectedTrack.frames));
  };
  const commitTrim = (next: { start: number; end: number }) => {
    const start = snapToBeat(Math.min(next.start, next.end));
    const end = snapToBeat(Math.max(next.start, next.end));
    const safeEnd = Math.max(start, end);
    setTrimPreview({ start, end: safeEnd });
    void runActionAndSync('tracks.trim', { track: selectedTrack?.index ?? 0, start, end: safeEnd })
      .catch(() => undefined)
      .finally(() => setTrimPreview(null));
  };
  const commitTempo = (raw = tempoText, source: 'manual' | 'unset' = raw.trim() ? 'manual' : 'unset') => {
    if (tapTempoCommitTimerRef.current !== null) {
      window.clearTimeout(tapTempoCommitTimerRef.current);
      tapTempoCommitTimerRef.current = null;
    }
    setTapTempoSyncSequence(null);
    const parsed = raw.trim() ? Number(raw) : null;
    const tempo = parsed == null || !Number.isFinite(parsed) ? null : Math.max(20, Math.min(360, parsed));
    const nextSource = tempo == null ? 'unset' : source;
    const signature = `${tempo ?? '-'}:${nextSource}`;
    setTempoText(tempo == null ? '' : String(tempo));
    tempoInitialisationRef.current = signature;
    pendingTempoRef.current = { tempo, source: nextSource };
    void runActionAndSync('tempo.set', { bpm: tempo, manual: nextSource === 'manual' }).catch(() => {
      if (tempoInitialisationRef.current === signature) pendingTempoRef.current = null;
    });
    onSongTempoChange?.(tempo, nextSource);
  };
  const tapTempo = () => {
    const now = performance.now();
    const previous = tapTimesRef.current.at(-1);
    if (previous === undefined || now - previous > 2000) tapTimesRef.current = [now];
    else tapTimesRef.current = [...tapTimesRef.current.slice(-5), now];
    if (tapTempoCommitTimerRef.current !== null) {
      window.clearTimeout(tapTempoCommitTimerRef.current);
      tapTempoCommitTimerRef.current = null;
    }
    if (tapTimesRef.current.length < 2) {
      setTapTempoSyncSequence(null);
      return;
    }
    const intervals = tapTimesRef.current.slice(1).map((value, index) => value - tapTimesRef.current[index]).sort((a, b) => a - b);
    const interval = intervals[Math.floor(intervals.length / 2)];
    const nextTempo = String(Math.round(60000 / interval));
    setTempoText(nextTempo);
    setTapTempoSyncSequence((current) => (current ?? 0) + 1);
    tapTempoCommitTimerRef.current = window.setTimeout(() => {
      tapTempoCommitTimerRef.current = null;
      commitTempo(nextTempo, 'manual');
    }, TAP_TEMPO_IDLE_MS);
  };
  const commitTiming = () => {
    const integer = (raw: string, minimum: number, maximum: number, fallback: number) => {
      const parsed = Number.parseInt(raw, 10);
      return Number.isFinite(parsed) ? Math.max(minimum, Math.min(maximum, parsed)) : fallback;
    };
    const numerator = integer(numeratorText, 2, 128, 4);
    const requestedDenominator = integer(denominatorText, 2, 128, 4);
    const denominator = [2, 4, 8, 16, 32, 64, 128].includes(requestedDenominator) ? requestedDenominator : 4;
    const countInBars = integer(countInBarsText, 1, 4, 1);
    setNumeratorText(String(numerator));
    setDenominatorText(String(denominator));
    setCountInBarsText(String(countInBars));
    timingInitialisationRef.current = `${numerator}/${denominator}:${countInBars}`;
    void runActionAndSync('timing.set', { numerator, denominator, count_in_bars: countInBars }).catch(() => undefined);
    onSongTimingChange?.(numerator, denominator, countInBars);
  };
  const toggleTimingEditor = () => {
    if (timingEditorOpen) commitTiming();
    setTimingEditorOpen((open) => !open);
  };
  const handleTempoButtonClick = (event: MouseEvent<HTMLButtonElement>) => {
    // Keyboard activation has no click count and should remain immediate.
    if (event.detail === 0) {
      toggleTimingEditor();
      return;
    }
    const now = performance.now();
    const previous = lastTempoTapRef.current;
    if (previous !== null && now - previous <= TEMPO_DOUBLE_TAP_MS) {
      if (tempoSingleTapTimerRef.current !== null) {
        window.clearTimeout(tempoSingleTapTimerRef.current);
        tempoSingleTapTimerRef.current = null;
      }
      lastTempoTapRef.current = null;
      setBeatFlashEnabled((enabled) => !enabled);
      setBeatFlash(null);
      return;
    }
    lastTempoTapRef.current = now;
    tempoSingleTapTimerRef.current = window.setTimeout(() => {
      tempoSingleTapTimerRef.current = null;
      lastTempoTapRef.current = null;
      toggleTimingEditor();
    }, TEMPO_DOUBLE_TAP_MS);
  };
  const handleSeekKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const current = seekPreview ?? selectedTrack?.playhead_ratio ?? 0;
    let next: number | null = null;
    if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = 1;
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') next = current - 0.01;
    else if (event.key === 'ArrowRight' || event.key === 'ArrowUp') next = current + 0.01;
    if (next === null) return;
    event.preventDefault();
    commitSeek(next);
  };
  const openImport = async () => {
    setImportOpen(true);
    setImportsLoading(true);
    setImportError(null);
    try {
      setImportFiles(await listRecorder8ImportFiles());
    } catch (listError) {
      setImportFiles([]);
      setImportError(listError instanceof Error ? listError.message : 'Failed to scan Imports and Recordings.');
    } finally {
      setImportsLoading(false);
    }
  };
  const importFile = async (file: Recorder8ImportFile) => {
    setImportError(null);
    try {
      await runActionAndSync('tracks.import', { track: selectedTrack?.index ?? 0, file_id: file.id });
      setImportOpen(false);
      setExportFeedback(null);
    } catch (loadError) {
      setImportError(loadError instanceof Error ? loadError.message : 'Failed to import the selected audio file.');
    }
  };
  const exportRecording = async () => {
    setExportFeedback(null);
    try {
      await runActionAndSync('recordings.export', {
        song_name: songName?.trim() || 'Untitled Song',
      });
      setExportFeedback({ message: 'Stereo bounce and stems saved to Recordings.', failed: false });
    } catch (exportError) {
      setExportFeedback({
        message: exportError instanceof Error ? exportError.message : 'Failed to export this recording.',
        failed: true,
      });
    }
  };
  const handleRecordSourceToggle = () => {
    if (recorderState?.transport.record_source === 'post' && selectedTrack?.record_source === 'post') {
      setPostFxSafetyWarningOpen(true);
      return;
    }
    void toggleRecordSource().catch(() => undefined);
  };
  const subdivisionSeconds = recorderState
    ? 60 / recorderState.transport.tempo_bpm * 4 / recorderState.transport.signature_denominator
    : 0.5;
  const trackDuration = selectedTrack?.duration_seconds ?? 0;
  const viewportStartSeconds = trackDuration * waveformViewport.start;
  const viewportDurationSeconds = trackDuration / waveformViewport.zoom;
  const viewportEndSeconds = viewportStartSeconds + viewportDurationSeconds;
  const gridPhaseSeconds = gridOffsetPreviewSeconds ?? 0;
  const firstGridIndex = trackDuration > 0
    ? Math.floor((viewportStartSeconds - gridPhaseSeconds) / subdivisionSeconds) - 1
    : 0;
  const lastGridIndex = trackDuration > 0
    ? Math.ceil((viewportEndSeconds - gridPhaseSeconds) / subdivisionSeconds) + 1
    : -1;
  const gridIndexes = lastGridIndex >= firstGridIndex
    ? Array.from({ length: Math.min(258, lastGridIndex - firstGridIndex + 1) }, (_, index) => firstGridIndex + index)
    : [];
  const viewportRatio = (ratio: number) => (ratio - waveformViewport.start) * waveformViewport.zoom;
  const sliceWaveform = (points: [number, number][]) => {
    if (points.length < 2 || waveformViewport.zoom <= 1) return points;
    const last = points.length - 1;
    const start = Math.max(0, Math.floor(waveformViewport.start * last));
    const end = Math.min(points.length, Math.ceil((waveformViewport.start + 1 / waveformViewport.zoom) * last) + 2);
    return points.slice(start, Math.max(start + 2, end));
  };
  const visiblePlayhead = viewportRatio(seekPreview ?? selectedTrack?.playhead_ratio ?? 0);
  const barSeconds = subdivisionSeconds * (recorderState?.transport.signature_numerator ?? 4);
  const maximumWaveformZoom = trackDuration > subdivisionSeconds
    ? Math.max(1, trackDuration / subdivisionSeconds)
    : 1;
  const zoomSliderValue = maximumWaveformZoom <= 1
    ? 0
    : Math.log(waveformViewport.zoom) / Math.log(maximumWaveformZoom) * 1000;
  const setWaveformZoom = (requestedZoom: number) => {
    const zoom = Math.max(1, Math.min(maximumWaveformZoom, requestedZoom));
    setWaveformViewport((current) => {
      const centre = current.start + 1 / (2 * current.zoom);
      const start = Math.max(0, Math.min(1 - 1 / zoom, centre - 1 / (2 * zoom)));
      return { zoom, start };
    });
  };
  const setWaveformLocation = (element: HTMLElement, clientX: number) => {
    const bounds = element.getBoundingClientRect();
    const centre = Math.max(0, Math.min(1, (clientX - bounds.left) / Math.max(1, bounds.width)));
    const start = Math.max(0, Math.min(1 - 1 / waveformViewport.zoom, centre - 1 / (2 * waveformViewport.zoom)));
    setWaveformViewport((current) => ({ ...current, start }));
  };
  const storageSeconds = recorderState?.limits.recording_seconds_remaining ?? 0;
  const storageLabel = storageSeconds >= 3600
    ? `${Math.floor(storageSeconds / 3600)}h ${Math.floor((storageSeconds % 3600) / 60)}m`
    : `${Math.max(0, Math.floor(storageSeconds / 60))}m`;

  // Depend on switch states alone. Playhead polls must not republish LEDs.
  const trackStates = !tracksOpen ? '' : Array.from({ length: RECORDER_TRACKS_PER_PAGE }, (_, slot) => {
    const track = recorderState?.tracks.find(item => item.index === trackPage * RECORDER_TRACKS_PER_PAGE + slot);
    return !track?.has_audio ? 'Empty' : track.muted ? 'Muted' : 'On';
  }).join(',');
  useEffect(() => {
    if (!switchesActive) return;
    const labels: NonNullable<FootswitchUiModeDetail['labels']> = [
      'Back', recorderIsCapturing ? 'Stop Recording' : 'Record', 'Clear Track', recorderIsPlaying ? 'Pause' : 'Play', 'Tracks',
    ];
    const leds = RECORDER_FOOTSWITCH_LEDS.map(entry => ({ ...entry }));
    if (tracksOpen) {
      trackStates.split(',').forEach((status, index) => {
        labels[index + 1] = `Track ${trackPage * RECORDER_TRACKS_PER_PAGE + index + 1} ${status}`;
        leds[index + 1].rgb = status === 'Empty' ? [0, 0, 0] : status === 'Muted' ? [241, 80, 37] : [36, 207, 114];
      });
    }
    if (clearTarget) {
      labels.splice(0, 5, 'Cancel', '', 'Clear Track', '', '');
      leds.forEach(entry => { if (entry.led !== 1 && entry.led !== 3) entry.rgb = [0, 0, 0]; });
      leds[2].rgb = [239, 51, 64];
    }
    window.dispatchEvent(new CustomEvent<FootswitchUiModeDetail>(FOOTSWITCH_UI_MODE_EVENT, {
      detail: { active: true, labels, leds },
    }));
  }, [trackPage, tracksOpen, trackStates, recorderIsCapturing, recorderIsPlaying, switchesActive, clearTarget]);

  useEffect(() => {
    if (!switchesActive) return;
    return () => {
      window.dispatchEvent(new CustomEvent<FootswitchUiModeDetail>(FOOTSWITCH_UI_MODE_EVENT, { detail: { active: false } }));
    };
  }, [switchesActive]);

  useEffect(() => {
    if (recorderIsPlaying !== undefined) {
      onPlaybackChange?.(recorderIsPlaying);
    }
  }, [onPlaybackChange, recorderIsPlaying]);

  useEffect(() => {
    if (waveformViewport.zoom <= maximumWaveformZoom) return;
    setWaveformZoom(maximumWaveformZoom);
  }, [maximumWaveformZoom, waveformViewport.zoom]);

  useEffect(() => {
    const transport = recorderState?.transport;
    if (!transport) return undefined;
    if (!beatFlashEnabled) {
      lastBeatSequenceRef.current = transport.beat_sequence;
      setBeatFlash(null);
      return undefined;
    }
    const clockActive = transport.playing || transport.count_in_remaining_beats > 0;
    if (!clockActive) {
      lastBeatSequenceRef.current = transport.beat_sequence;
      setBeatFlash(null);
      return undefined;
    }
    if (lastBeatSequenceRef.current === transport.beat_sequence) return undefined;
    lastBeatSequenceRef.current = transport.beat_sequence;
    setBeatFlash({ sequence: transport.beat_sequence, strong: transport.beat_index === 0 });
    const beatMilliseconds = 60000 / Math.max(20, transport.tempo_bpm);
    const flashMilliseconds = Math.max(110, Math.min(160, beatMilliseconds * 0.3));
    const timeout = window.setTimeout(() => setBeatFlash(null), flashMilliseconds);
    return () => window.clearTimeout(timeout);
  }, [
    beatFlashEnabled,
    recorderState?.transport.beat_index,
    recorderState?.transport.beat_sequence,
    recorderState?.transport.count_in_remaining_beats,
    recorderState?.transport.playing,
    recorderState?.transport.tempo_bpm,
  ]);

  const beatColor = beatFlash?.strong ? FLAME_THEME_COLOR : '#ffffff';

  return (
    <article
      className={`relative grid h-full min-h-0 grid-rows-[1fr_2fr_1fr] overflow-hidden ${embedded ? '' : 'rounded-2xl border border-white/10 bg-black/75'}`}
      data-recorder8-surface="true"
      data-osk-layout="overlay"
    >
      {beatFlash ? (
        <div
          key={beatFlash.sequence}
          aria-hidden="true"
          data-recorder8-beat={beatFlash.strong ? 'strong' : 'regular'}
          className="pointer-events-none absolute inset-0 z-20 rounded-2xl border transition-[border-color,box-shadow] duration-150"
          style={{
            borderColor: beatColor,
            boxShadow: beatFlash.strong
              ? '0 0 18px rgba(241,80,37,0.8), 0 0 48px rgba(241,80,37,0.36)'
              : '0 0 18px rgba(255,255,255,0.8), 0 0 48px rgba(255,255,255,0.3)',
          }}
        />
      ) : null}
      <div className={`grid min-h-0 border-b border-white/10 ${zoomControlsOpen ? 'grid-cols-5' : 'grid-cols-6'}`}>
        {zoomControlsOpen ? (
          <>
            <div className="col-span-2 flex min-w-0 flex-col justify-center gap-1.5 border-r border-white/10 px-4">
              <span className="text-[0.58rem] font-black tracking-[0.13em] text-white/50">Clip Location</span>
              <div
                role="slider"
                tabIndex={selectedTrack?.has_audio ? 0 : -1}
                aria-label="Zoomed clip location"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(waveformViewport.start * 100)}
                className="relative h-5 touch-none rounded-sm border border-white/20 bg-black/55 outline-none focus:border-[#ff9500]"
                onPointerDown={(event) => {
                  if (!selectedTrack?.has_audio) return;
                  event.currentTarget.setPointerCapture(event.pointerId);
                  setWaveformLocation(event.currentTarget, event.clientX);
                }}
                onPointerMove={(event) => {
                  if (event.currentTarget.hasPointerCapture(event.pointerId)) setWaveformLocation(event.currentTarget, event.clientX);
                }}
                onPointerUp={(event) => {
                  if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
                }}
                onKeyDown={(event) => {
                  const step = 0.05 / waveformViewport.zoom;
                  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
                  event.preventDefault();
                  setWaveformViewport((current) => ({
                    ...current,
                    start: Math.max(0, Math.min(1 - 1 / current.zoom,
                      current.start + (event.key === 'ArrowLeft' ? -step : step))),
                  }));
                }}
              >
                <span
                  className="pointer-events-none absolute inset-y-0 rounded-[2px] border border-[#ff9500] bg-[#ff9500]/35 shadow-[0_0_8px_rgba(255,149,0,0.35)]"
                  style={{ left: `${waveformViewport.start * 100}%`, width: `${100 / waveformViewport.zoom}%` }}
                />
              </div>
            </div>
            <label className="col-span-2 flex min-w-0 flex-col justify-center gap-1 border-r border-white/10 px-4">
              <span className="flex items-center justify-between text-[0.58rem] font-black tracking-[0.13em] text-white/50">
                <span>Zoom</span><span className="tabular-nums text-[#ff9500]">{waveformViewport.zoom.toFixed(1)}×</span>
              </span>
              <input
                type="range"
                min={0}
                max={1000}
                step={1}
                value={zoomSliderValue}
                disabled={!selectedTrack?.has_audio || maximumWaveformZoom <= 1}
                aria-label="Waveform zoom level"
                onChange={(event) => {
                  const fraction = Number(event.target.value) / 1000;
                  setWaveformZoom(maximumWaveformZoom <= 1 ? 1 : Math.pow(maximumWaveformZoom, fraction));
                }}
                className="h-5 w-full accent-[#ff9500] disabled:opacity-40"
              />
            </label>
          </>
        ) : (
          <>
            <button
              type="button"
              disabled={!recorderState || isBusy || recorderState.transport.input_mode === 'mono'}
              onClick={handleRecordSourceToggle}
              className="flex min-h-0 items-center justify-center gap-2 rounded-tl-2xl border-r border-white/10 px-2 text-center transition-colors hover:bg-white/[0.07] disabled:opacity-45"
              aria-label={recorderState?.transport.input_mode === 'mono'
                ? `Mono input from Virtual Loop ${recorderState.transport.input_virtual_loop}`
                : 'Toggle recorder before or after effects'}
            >
              <Route className="h-5 w-5 text-cyan-300" />
              <span className="text-[clamp(0.7rem,1.15vw,0.95rem)] font-black tracking-[0.1em] text-white/88">{recorderState?.transport.input_mode === 'mono' ? 'Mono' : recorderState?.transport.record_source === 'post' ? 'Post FX' : 'Pre FX'}</span>
            </button>
            <button
              type="button"
              disabled={!recorderState || isBusy}
              onClick={() => void runActionAndSync('loop.set', { enabled: !recorderState?.transport.loop_enabled }).catch(() => undefined)}
              className="flex min-h-0 items-center justify-center gap-2 border-r border-white/10 px-2 text-center transition-colors hover:bg-white/[0.07] disabled:opacity-45"
              style={{ backgroundColor: recorderState?.transport.loop_enabled ? 'rgba(244,196,48,0.14)' : undefined }}
              aria-label="Toggle Loop or One Shot mode"
            >
              <Repeat className="h-5 w-5" style={{ color: recorderState?.transport.loop_enabled ? '#f4c430' : '#77dcec' }} />
              <span className="text-[clamp(0.7rem,1.15vw,0.95rem)] font-black tracking-[0.1em] text-white/88">{recorderState?.transport.loop_enabled ? 'Loop' : 'One Shot'}</span>
            </button>
            <button
              type="button"
              disabled={!selectedTrack || selectedTrack.has_audio || isBusy || recorderIsCapturing}
              onClick={() => void openImport()}
              className="flex min-h-0 items-center justify-center gap-2 border-r border-white/10 px-2 disabled:opacity-45"
              aria-label="Import audio into selected track"
            >
              <FolderOpen className="h-5 w-5 text-cyan-300" />
              <span className="text-[clamp(0.7rem,1.15vw,0.95rem)] font-black tracking-[0.1em] text-white/88">Import</span>
            </button>
            <button type="button"
              disabled={isBusy || recorderIsCapturing || !recorderState?.tracks.some(track => track.has_audio)}
              onClick={() => void exportRecording()}
              className="flex min-h-0 items-center justify-center gap-2 border-r border-white/10 px-2 text-center transition-colors hover:bg-white/[0.07] disabled:opacity-45"
              aria-label="Export Stereo Bounce and Stems"
            >
              <Download className="h-5 w-5 text-cyan-300" />
              <span className="text-[clamp(0.7rem,1.15vw,0.95rem)] font-black tracking-[0.1em] text-white/88">Export</span>
            </button>
            <button
              type="button"
              disabled={!recorderState || isBusy || !selectedTrack?.has_audio}
              onClick={() => {
                setExportFeedback(null);
                setClearTarget(selectedTrack);
              }}
              className="flex min-h-0 items-center justify-center gap-2 border-r border-white/10 px-2 text-center transition-colors hover:bg-white/[0.07] disabled:opacity-45"
              aria-label="Clear selected track"
            >
              <Eraser className="h-5 w-5 text-red-300" />
              <span className="text-[clamp(0.7rem,1.15vw,0.95rem)] font-black tracking-[0.1em] text-white/88">Clear</span>
            </button>
          </>
        )}
        <button
          type="button"
          disabled={!recorderState || isBusy}
          onClick={() => setZoomControlsOpen((open) => !open)}
          aria-pressed={zoomControlsOpen}
          className="flex min-h-0 items-center justify-center gap-2 px-2 text-center transition-colors hover:bg-white/[0.07] disabled:opacity-45"
          style={{ backgroundColor: zoomControlsOpen ? 'rgba(255,149,0,0.16)' : undefined }}
        >
          <ZoomIn className="h-5 w-5" style={{ color: zoomControlsOpen ? FLAME_THEME_COLOR : '#77dcec' }} />
          <span className="text-[clamp(0.7rem,1.15vw,0.95rem)] font-black tracking-[0.1em]" style={{ color: zoomControlsOpen ? FLAME_THEME_COLOR : undefined }}>Zoom</span>
        </button>
      </div>

      {timingEditorOpen ? (
        <div className="grid min-h-0 grid-cols-4 divide-x divide-white/10 bg-black/20" data-recorder8-timing-editor="true">
          <button type="button" aria-pressed={Boolean(recorderState?.transport.count_in_enabled)}
            onClick={() => void runActionAndSync('count_in.set', { enabled: !recorderState?.transport.count_in_enabled }).catch(() => undefined)}>
            Playback Count-In {recorderState?.transport.count_in_enabled ? 'On' : 'Off'}
          </button>
          {[
            { label: 'Beats per Bar', value: numeratorText, setValue: setNumeratorText, maxLength: 3, aria: 'Time-signature numerator' },
            { label: 'Beat Note', value: denominatorText, setValue: setDenominatorText, maxLength: 3, aria: 'Time-signature denominator' },
            { label: 'Count-in Bars', value: countInBarsText, setValue: setCountInBarsText, maxLength: 1, aria: 'Count-in Bars' },
          ].map((field) => (
            <label key={field.aria} className="flex min-w-0 flex-col items-center justify-center gap-3 px-4">
              <span className="text-center text-[0.68rem] font-black tracking-[0.14em] text-white/55">{field.label}</span>
              <input
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                data-osk-mode="numpad"
                value={field.value}
                maxLength={field.maxLength}
                aria-label={field.aria}
                onChange={(event) => field.setValue(event.target.value.replace(/\D/g, '').slice(0, field.maxLength))}
                className="w-full min-w-0 bg-transparent text-center text-[clamp(2rem,6vh,4rem)] font-black tabular-nums text-white outline-none focus:text-[#ff9500]"
              />
            </label>
          ))}
        </div>
      ) : (
      <div
        className="relative min-h-0 cursor-ew-resize px-4 py-2.5 touch-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-300"
        data-waveform-zoom={waveformViewport.zoom.toFixed(3)}
        data-waveform-start={waveformViewport.start.toFixed(6)}
        role="slider"
        tabIndex={selectedTrack?.has_audio ? 0 : -1}
        aria-label="Recorder playhead"
        aria-disabled={!selectedTrack?.has_audio}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round((seekPreview ?? selectedTrack?.playhead_ratio ?? 0) * 100)}
        onKeyDown={handleSeekKey}
        onPointerDown={(event) => {
          if (!selectedTrack?.has_audio) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          setSeekPreview(pointerPosition(event));
        }}
        onPointerMove={(event) => {
          if (event.currentTarget.hasPointerCapture(event.pointerId)) setSeekPreview(pointerPosition(event));
        }}
        onPointerUp={(event) => {
          if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
          const next = pointerPosition(event);
          event.currentTarget.releasePointerCapture(event.pointerId);
          commitSeek(next);
        }}
        onPointerCancel={(event) => {
          if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
          setSeekPreview(null);
        }}
      >
        <StereoWaveform
          left={sliceWaveform(selectedTrack?.waveform_left ?? [])}
          right={sliceWaveform(selectedTrack?.waveform_right ?? [])}
          playhead={visiblePlayhead}
          leftGain={waveformGains?.left}
          rightGain={waveformGains?.right}
        />
        {gridIndexes.length > 1 ? (
          <div className="pointer-events-none absolute inset-x-4 inset-y-2.5" aria-hidden="true">
            {gridIndexes.map((index) => {
              const position = ((index * subdivisionSeconds + gridPhaseSeconds - viewportStartSeconds)
                / Math.max(viewportDurationSeconds, subdivisionSeconds / 1000)) * 100;
              if (position < 0 || position > 100) return null;
              const numerator = recorderState?.transport.signature_numerator ?? 4;
              const strong = ((index % numerator) + numerator) % numerator === 0;
              return <span key={index} className="absolute inset-y-0 w-px" style={{ left: `${position}%`, backgroundColor: strong ? 'rgba(255,149,0,0.58)' : 'rgba(255,255,255,0.2)' }} />;
            })}
          </div>
        ) : null}
        {selectedTrack?.has_audio && !recorderIsPlaying && !selectedTrack.recording && !selectedTrack.overdubbing ? (
          <div className="pointer-events-none absolute inset-x-4 inset-y-2.5 z-[8]" role="group" aria-label="Strong beat grid adjustment handles">
            {gridIndexes.map((index) => {
              const numerator = recorderState?.transport.signature_numerator ?? 4;
              if (((index % numerator) + numerator) % numerator !== 0) return null;
              const position = ((index * subdivisionSeconds + gridPhaseSeconds - viewportStartSeconds)
                / Math.max(viewportDurationSeconds, subdivisionSeconds / 1000)) * 100;
              if (position < 0 || position > 100) return null;
              return (
                <button
                  key={`handle-${index}`}
                  type="button"
                  className="pointer-events-auto absolute -top-3 h-7 w-7 min-h-0 min-w-0 -translate-x-1/2 touch-none bg-transparent p-0"
                  style={{ left: `${position}%` }}
                  aria-label={`Adjust strong beat ${index / numerator + 1}`}
                  disabled={isBusy}
                  onPointerDown={(event) => {
                    event.stopPropagation();
                    event.currentTarget.setPointerCapture(event.pointerId);
                    gridDragRef.current = {
                      pointerId: event.pointerId,
                      startX: event.clientX,
                      width: Math.max(1, event.currentTarget.parentElement?.getBoundingClientRect().width ?? 1),
                      visibleDuration: viewportDurationSeconds,
                      frameId: null,
                      latestOffset: gridPhaseSeconds,
                    };
                  }}
                  onPointerMove={(event) => {
                    event.stopPropagation();
                    const drag = gridDragRef.current;
                    if (!drag || drag.pointerId !== event.pointerId) return;
                    drag.latestOffset = Math.max(-barSeconds, Math.min(barSeconds,
                      (event.clientX - drag.startX) / drag.width * drag.visibleDuration));
                    if (drag.frameId !== null) return;
                    drag.frameId = window.requestAnimationFrame(() => {
                      drag.frameId = null;
                      setGridOffsetPreviewSeconds(drag.latestOffset);
                    });
                  }}
                  onPointerUp={(event) => {
                    event.stopPropagation();
                    const drag = gridDragRef.current;
                    if (!drag || drag.pointerId !== event.pointerId) return;
                    if (drag.frameId !== null) window.cancelAnimationFrame(drag.frameId);
                    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
                    gridDragRef.current = null;
                    const offsetSeconds = drag.latestOffset;
                    setGridOffsetPreviewSeconds(null);
                    if (Math.abs(offsetSeconds) < 1 / Math.max(1, recorderState?.jack.sample_rate ?? 48000)) return;
                    void runActionAndSync('grid.align', {
                      track: selectedTrack.index,
                      offset_seconds: offsetSeconds,
                    }).catch(() => undefined);
                  }}
                  onPointerCancel={(event) => {
                    event.stopPropagation();
                    const drag = gridDragRef.current;
                    if (drag?.frameId != null) window.cancelAnimationFrame(drag.frameId);
                    gridDragRef.current = null;
                    setGridOffsetPreviewSeconds(null);
                  }}
                >
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute left-1/2 top-1 -translate-x-1/2"
                    style={{
                      width: 0,
                      height: 0,
                      borderLeft: '6px solid transparent',
                      borderRight: '6px solid transparent',
                      borderTop: `7px solid ${FLAME_THEME_COLOR}`,
                      filter: 'drop-shadow(0 0 3px rgba(241,80,37,0.7))',
                    }}
                  />
                </button>
              );
            })}
          </div>
        ) : null}
        {selectedTrack?.has_audio ? (
          <>
            <span className="pointer-events-none absolute inset-y-2.5 left-4 z-[5] bg-black/60" style={{ width: `calc((100% - 2rem) * ${Math.max(0, Math.min(1, viewportRatio(trackTrim.start)))})` }} aria-hidden="true" />
            <span className="pointer-events-none absolute inset-y-2.5 right-4 z-[5] bg-black/60" style={{ width: `calc((100% - 2rem) * ${Math.max(0, Math.min(1, 1 - viewportRatio(trackTrim.end)))})` }} aria-hidden="true" />
            {(['start', 'end'] as const).map((edge) => {
              const ratio = trackTrim[edge];
              const visibleRatio = viewportRatio(ratio);
              if (visibleRatio < 0 || visibleRatio > 1) return null;
              return (
                <button
                  key={edge}
                  type="button"
                  aria-label={`Trim ${edge}`}
                  className="absolute inset-y-2.5 z-10 w-5 -translate-x-1/2 touch-none cursor-ew-resize focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#ff9500]"
                  style={{ left: `calc(1rem + (100% - 2rem) * ${visibleRatio})` }}
                  onPointerDown={(event) => { event.stopPropagation(); event.currentTarget.setPointerCapture(event.pointerId); }}
                  onPointerMove={(event) => {
                    event.stopPropagation();
                    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
                    const bounds = event.currentTarget.parentElement?.getBoundingClientRect();
                    if (!bounds) return;
                    const local = Math.max(0, Math.min(1, (event.clientX - bounds.left - 16) / Math.max(1, bounds.width - 32)));
                    const raw = waveformViewport.start + local / waveformViewport.zoom;
                    setTrimPreview(edge === 'start'
                      ? { start: Math.min(snapToBeat(raw), trackTrim.end), end: trackTrim.end }
                      : { start: trackTrim.start, end: Math.max(snapToBeat(raw), trackTrim.start) });
                  }}
                  onPointerUp={(event) => {
                    event.stopPropagation();
                    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
                    if (trimPreview) commitTrim(trimPreview);
                  }}
                >
                  <span className="absolute inset-y-0 left-1/2 w-1 -translate-x-1/2 rounded-full bg-[#ff9500] shadow-[0_0_10px_rgba(255,149,0,0.8)]" />
                  <span className="absolute top-1/2 left-1/2 h-8 w-4 -translate-x-1/2 -translate-y-1/2 rounded border border-white/70 bg-[#ff9500]" />
                </button>
              );
            })}
          </>
        ) : null}
        {isInitialising || isBusy ? (
          <div className="pointer-events-none absolute right-6 top-4 flex items-center gap-2 rounded-full bg-black/60 px-2.5 py-1 text-[0.58rem] font-bold tracking-[0.14em] text-white/58 backdrop-blur">
            <Loader2 className="h-3 w-3 animate-spin" />
            {isInitialising ? 'Starting' : 'Syncing'}
          </div>
        ) : null}
        {exportFeedback?.failed || error ? (
          <div className="absolute inset-x-6 bottom-4 rounded-lg border border-red-300/20 bg-red-950/80 px-3 py-2 text-center text-[0.68rem] font-medium text-red-100 backdrop-blur" role="alert">
            {exportFeedback?.failed ? exportFeedback.message : error}
          </div>
        ) : exportFeedback ? (
          <div className="absolute inset-x-6 bottom-4" role="status">
            <button type="button" onClick={() => setExportFeedback(null)}
              className="w-full rounded-lg border border-green-300/20 bg-green-950 px-3 py-2 text-center text-sm font-medium text-green-100">
              {exportFeedback.message}
            </button>
          </div>
        ) : null}
      </div>
      )}

      <div className="grid min-h-0 grid-cols-8 border-t border-white/10 bg-black/30">
        <div className="col-span-2 grid min-w-0 grid-cols-[auto_1fr] items-center gap-2 border-r border-white/10 px-3">
          <button
            type="button"
            disabled={!recorderState || isBusy}
            onClick={handleTempoButtonClick}
            aria-pressed={timingEditorOpen}
            data-beat-flash-enabled={beatFlashEnabled}
            title={`Double tap to ${beatFlashEnabled ? 'disable' : 'enable'} the beat flash`}
            className="min-h-0 min-w-0 text-[0.62rem] font-black tracking-[0.12em] text-white/80 disabled:opacity-40"
            style={{ color: beatFlashEnabled ? (timingEditorOpen ? FLAME_THEME_COLOR : undefined) : DISABLED_BEAT_FLASH_COLOR }}
          >Tempo</button>
          <input
            ref={tempoInputRef}
            type="text"
            inputMode="numeric"
            pattern="[0-9]*"
            data-osk-mode="numpad"
            value={tempoText}
            placeholder={recorderState?.transport.click_enabled ? String(recorderState.transport.tempo_bpm) : '–'}
            maxLength={3}
            aria-label="Song tempo in BPM"
            onChange={(event) => setTempoText(event.target.value.replace(/\D/g, '').slice(0, 3))}
            onBlur={() => commitTempo()}
            onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }}
            data-beat-flash-enabled={beatFlashEnabled}
            className="min-w-0 bg-transparent text-center text-2xl font-black tabular-nums text-white outline-none placeholder:text-white/35 focus:text-[#ff9500]"
            style={{ color: beatFlashEnabled ? undefined : DISABLED_BEAT_FLASH_COLOR }}
          />
        </div>
        <button
          type="button"
          disabled={!recorderState || isBusy}
          onClick={tapTempo}
          data-tap-tempo-sync-pending={tapTempoSyncSequence !== null || undefined}
          data-beat-flash-enabled={beatFlashEnabled}
          className="relative overflow-hidden border-r border-white/10 text-sm font-black tracking-wider text-white/80 hover:bg-white/[0.07] disabled:opacity-40"
          style={{ color: beatFlashEnabled ? undefined : DISABLED_BEAT_FLASH_COLOR }}
        >
          {tapTempoSyncSequence !== null ? (
            <span
              key={tapTempoSyncSequence}
              data-tap-tempo-sync-fill={tapTempoSyncSequence}
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 origin-bottom"
              style={{
                animation: `recorder8-tap-sync-fill ${TAP_TEMPO_IDLE_MS}ms linear forwards`,
                backgroundColor: 'rgba(241, 80, 37, 0.38)',
              }}
            />
          ) : null}
          <span className="relative z-[1]">Tap</span>
        </button>
        <button
          type="button"
          disabled={!recorderState || isBusy}
          aria-label="Count" aria-pressed={Boolean(recorderState?.transport.click_enabled)}
          title="Toggle Audible Click"
          onClick={() => void runActionAndSync('click.set', { enabled: !recorderState?.transport.click_enabled }).catch(() => undefined)}
          data-beat-flash-enabled={beatFlashEnabled}
          className="flex flex-col items-center justify-center border-r border-white/10 text-[0.66rem] font-black tracking-wider text-white/80 hover:bg-white/[0.07] disabled:opacity-40"
          style={{ backgroundColor: recorderState?.transport.click_enabled ? 'rgba(255,149,0,0.16)' : undefined }}
        >
          <TimerReset className="mb-1 h-5 w-5" style={{ color: recorderState?.transport.click_enabled ? FLAME_THEME_COLOR : undefined }} />
          {recorderState?.transport.count_in_remaining_beats ? `${recorderState.transport.count_in_remaining_beats}` : 'Count'}
        </button>
        <button type="button" disabled={!recorderState || isBusy} onClick={() => void runRecorderTrackCommand('previous').catch(() => undefined)} className="grid place-items-center border-r border-white/10 hover:bg-white/[0.07] disabled:opacity-40" aria-label="Previous recorder track"><ChevronLeft className="h-7 w-7" /></button>
        {selectedTrack ? <TrackChip track={selectedTrack} disabled={!recorderState || isBusy} onSelect={() => void runRecorderTrackCommand('next-empty').catch(() => undefined)} /> : <div className="border-r border-white/10" />}
        <button type="button" disabled={!recorderState || isBusy} onClick={() => void runRecorderTrackCommand('next').catch(() => undefined)} className="grid place-items-center border-r border-white/10 hover:bg-white/[0.07] disabled:opacity-40" aria-label="Next recorder track"><ChevronRight className="h-7 w-7" /></button>
        <div className="flex min-w-0 flex-col items-center justify-center px-1 text-center" title={`${Math.round(storageSeconds)} seconds of conservative stereo recording capacity`}>
          <span className="text-[0.55rem] font-black tracking-[0.1em] text-white/42">Record Left</span>
          <strong className="mt-1 text-sm tabular-nums text-white/82">{storageLabel}</strong>
        </div>
      </div>
      {importOpen ? (
        <div className="absolute inset-0 z-20 grid place-items-center bg-black/80 p-5 backdrop-blur-sm" role="presentation" onPointerDown={() => setImportOpen(false)}>
          <section className="flex max-h-full w-full max-w-xl flex-col overflow-hidden rounded-xl border border-white/20 bg-[#101418] shadow-2xl" role="dialog" aria-modal="true" aria-labelledby="recorder-import-title" onPointerDown={(event) => event.stopPropagation()}>
            <header className="flex items-center justify-between border-b border-white/10 px-5 py-4">
              <div><p className="text-[0.62rem] font-black tracking-[0.18em] text-cyan-300">Imports / Recordings</p><h2 id="recorder-import-title" className="mt-1 text-xl font-black text-white">Load Track {(selectedTrack?.index ?? 0) + 1}</h2></div>
              <button type="button" className="rounded-lg p-2 text-white/60 hover:bg-white/10 hover:text-white" aria-label="Close audio import" onClick={() => setImportOpen(false)}><X className="h-5 w-5" /></button>
            </header>
            <div className="grid min-h-28 gap-2 overflow-y-auto p-4">
              {importsLoading ? <p className="self-center text-center text-sm text-white/50">Scanning for MP3, WAV, and FLAC files…</p> : importError ? <p className="self-center text-center text-sm text-red-200">{importError}</p> : importFiles.length ? importFiles.map((file) => (
                <button key={file.id} type="button" className="flex min-h-14 flex-col items-start justify-center rounded-lg border border-white/10 bg-white/[0.025] px-4 text-left hover:border-cyan-300/60 hover:bg-cyan-300/[0.07]" onClick={() => void importFile(file).catch(() => undefined)}>
                  <strong className="text-sm text-white">{file.name}</strong>
                  <small className="mt-1 text-[0.68rem] text-white/45">{file.source} / {file.relative_path} · {file.extension.slice(1).toUpperCase()}</small>
                </button>
              )) : <p className="self-center text-center text-sm text-white/50">No MP3, WAV, or FLAC files were found.</p>}
            </div>
          </section>
        </div>
      ) : null}
      <AlertDialog open={clearTarget !== null} onOpenChange={open => { if (!open) setClearTarget(null); }}>
        <AlertDialogContent data-recorder-clear-dialog={clearTarget ? true : undefined} style={{ background: 'var(--app-surface)' }}>
          <AlertDialogHeader>
            <AlertDialogTitle>Clear {clearTarget?.name}?</AlertDialogTitle>
            <AlertDialogDescription>Press switch 3 to clear this track, or switch 1 to cancel.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel data-recorder-cancel className="min-h-12" style={{ backgroundColor: 'var(--app-surface-panel)', color: 'var(--app-text-primary)' }}>Cancel</AlertDialogCancel>
            <AlertDialogAction data-recorder-confirm className="min-h-12" style={{ backgroundColor: '#ba202e', color: '#fff' }} onClick={() => {
              if (clearTarget) void runActionAndSync('tracks.clear', { track: clearTarget.index }).catch(() => undefined);
              setClearTarget(null);
            }}>Clear Track</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={postFxSafetyWarningOpen}>
        <AlertDialogContent
          className="h-auto max-h-[80dvh] w-[80vw] max-w-[80vw] border-2 p-[clamp(1.5rem,4vw,3rem)] sm:max-w-[80vw]"
          style={{
            background: 'var(--app-surface)',
            borderColor: 'var(--app-highlight)',
            color: 'var(--app-text-primary)',
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle className="text-[clamp(1.75rem,4vw,2.25rem)]" style={{ color: 'var(--app-text-primary)' }}>
              Warning
            </AlertDialogTitle>
            <AlertDialogDescription className="text-[clamp(1.125rem,2.5vw,1.5rem)]" style={{ color: 'var(--app-text-muted)' }}>
              This track was recorded after your virtual effects. Putting the recorder before them will induce harsh digital distortion. Please clear the current recording, or switch to a new track to change to a Pre FX recording.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogAction
              className="app-dialog-control app-dialog-control--nav app-dialog-control--primary text-[clamp(1.125rem,2.5vw,1.5rem)]"
              onClick={() => setPostFxSafetyWarningOpen(false)}
            >
              Okay, I understand
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </article>
  );
}
