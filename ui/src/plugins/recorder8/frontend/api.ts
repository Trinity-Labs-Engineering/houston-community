import { connectHoustonApi } from '@project/lib/houstonApi';

export type WaveformEnvelopePoint = [number, number];

export interface Recorder8ServiceInfo {
  recordingsDir?: string;
  stateFile?: string;
  health?: Record<string, unknown>;
}

export interface Recorder8TrackState {
  id: string;
  index: number;
  name: string;
  frames: number;
  duration_seconds: number;
  selected: boolean;
  has_audio: boolean;
  playing: boolean;
  recording: boolean;
  overdubbing: boolean;
  muted?: boolean;
  looping: boolean;
  record_source?: 'pre' | 'post';
  playhead_frame: number;
  playhead_ratio: number;
  trim_start: number;
  trim_end: number;
  estimated_memory_bytes: number;
  waveform_left: WaveformEnvelopePoint[];
  waveform_right: WaveformEnvelopePoint[];
  waveform_preview?: number[];
}

export interface Recorder8RecordingSummary {
  id: string;
  name: string;
  created_at: string;
  updated_at: string;
  sample_rate: number;
  session_frames: number;
  session_seconds: number;
  track_count: number;
  nonempty_track_count: number;
  path: string;
  relative_path: string;
}

export interface Recorder8ImportFile {
  id: string;
  name: string;
  extension: '.mp3' | '.wav' | '.flac' | string;
  source: 'Imports' | 'Recordings' | string;
  relative_path: string;
  size: number;
  modified: number;
}

export interface Recorder8State {
  service: {
    ready: boolean;
    backend: 'recorder8' | string;
    snapshot_ms?: number;
    pid?: number;
    recordings_dir: string;
  };
  jack: {
    client_name: string;
    sample_rate: number;
    ports: Record<string, string>;
  };
  transport: {
    playing: boolean;
    recording: boolean;
    loop_enabled: boolean;
    record_source: 'pre' | 'post';
    input_mode: 'mono' | 'stereo';
    input_virtual_loop: 1 | 2 | null;
    playhead_frame: number;
    playhead_seconds: number;
    session_frames: number;
    session_seconds: number;
    max_session_seconds: number;
    selected_track_id: string;
    selected_track_index: number;
    tempo_bpm: number;
    tempo_display: number | null;
    tempo_source: 'unset' | 'auto' | 'manual';
    beat_index: number;
    beat_phase: number;
    beat_sequence: number;
    count_in_enabled: boolean;
    click_enabled?: boolean;
    count_in_remaining_beats: number;
    signature_numerator: number;
    signature_denominator: number;
    count_in_bars: number;
  };
  tracks: Recorder8TrackState[];
  limits: {
    max_tracks: number;
    can_add_track: boolean;
    estimated_memory_bytes: number;
    estimated_memory_mib: number;
    storage_free_bytes: number;
    recording_seconds_remaining: number;
  };
}

export interface Recorder8ActionEnvelope<Result = Record<string, unknown>> {
  ok: boolean;
  action?: string;
  result?: Result;
  state?: Recorder8State;
  error?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function stateFromResponse(value: unknown): Recorder8State | null {
  if (!isRecord(value) || !isRecord(value.state)) {
    return null;
  }
  return value.state as unknown as Recorder8State;
}

let ensurePromise: Promise<Recorder8ServiceInfo> | null = null;

export async function ensureRecorder8ServiceInfo(forceRefresh = false): Promise<Recorder8ServiceInfo> {
  if (!forceRefresh && ensurePromise) {
    return ensurePromise;
  }
  const request = (async () => {
    const api = await connectHoustonApi();
    if (!api) {
      throw new Error('The Houston backend is unavailable, so recorder8 could not be started.');
    }
    const response = await api.ensureRecorder8Service();
    if (!response.ok || !isRecord(response.recorder8)) {
      throw new Error(response.error ?? 'recorder8 did not return a usable service response.');
    }
    return {
      recordingsDir: typeof response.recorder8.recordingsDir === 'string' ? response.recorder8.recordingsDir : undefined,
      stateFile: typeof response.recorder8.stateFile === 'string' ? response.recorder8.stateFile : undefined,
      health: isRecord(response.recorder8.health) ? response.recorder8.health : undefined,
    };
  })();
  ensurePromise = request;
  try {
    return await request;
  } catch (error) {
    if (ensurePromise === request) {
      ensurePromise = null;
    }
    throw error;
  }
}

export async function inspectRunningRecorder(): Promise<Recorder8State | null> {
  const api = await connectHoustonApi();
  const response = await api?.getRecorder8State({ ifRunning: true });
  if (response?.ok && response.recorder8?.running === false) return null;
  const state = stateFromResponse(response?.recorder8);
  if (!response?.ok || !state) throw new Error(response?.error || 'Recorder inspection failed.');
  return state;
}

export async function fetchRecorder8State(retry = true): Promise<Recorder8State> {
  const api = await connectHoustonApi();
  if (!api) {
    throw new Error('The Houston backend is unavailable.');
  }
  const response = await api.getRecorder8State();
  const state = stateFromResponse(response.recorder8);
  if (response.ok && state) {
    return state;
  }
  if (retry) {
    // Background song saves/overwrite checks need the state stream only.
    // Keep this separate from the cached, routed startup used by the recorder
    // controls so inspection cannot claim capture or suppress a later open.
    const started = await api.ensureRecorder8Service({ configureRouting: false });
    if (!started.ok) {
      throw new Error(started.error ?? 'recorder8 could not be started.');
    }
    return fetchRecorder8State(false);
  }
  throw new Error(response.error ?? 'recorder8 state is unavailable.');
}

export async function runRecorder8Action<Result = Record<string, unknown>>(
  action: string,
  params: Record<string, unknown> = {},
): Promise<Recorder8ActionEnvelope<Result>> {
  const api = await connectHoustonApi();
  if (!api) {
    return { ok: false, action, error: 'The Houston backend is unavailable.' };
  }
  const response = await api.runRecorder8Action(action, params);
  if (!response.ok || !isRecord(response.recorder8)) {
    return { ok: false, action, error: response.error ?? `recorder8 action '${action}' failed.` };
  }
  const envelope = response.recorder8;
  if (envelope.ok !== false && isRecord(envelope.state)) {
    window.dispatchEvent(new CustomEvent('houston:recorder8-state', { detail: envelope.state }));
  }
  return {
    ok: envelope.ok !== false,
    action: typeof envelope.action === 'string' ? envelope.action : action,
    result: isRecord(envelope.result) ? envelope.result as Result : undefined,
    state: isRecord(envelope.state) ? envelope.state as unknown as Recorder8State : undefined,
    error: typeof envelope.error === 'string' ? envelope.error : undefined,
  };
}

export async function configureRecorder8Routing(source: 'pre' | 'post'): Promise<Recorder8State | null> {
  const api = await connectHoustonApi();
  if (!api) {
    throw new Error('The Houston backend is unavailable, so recorder8 routing could not be changed.');
  }
  const response = await api.configureRecorder8Routing(source);
  if (!response.ok) {
    throw new Error(response.error ?? `Failed to place recorder8 ${source}-FX.`);
  }
  return stateFromResponse(response.recorder8);
}

export async function listRecorder8Recordings(): Promise<Recorder8RecordingSummary[]> {
  const response = await runRecorder8Action<{ recordings?: Recorder8RecordingSummary[] }>('recordings.list');
  if (!response.ok) {
    throw new Error(response.error ?? 'Failed to list recorder8 sessions.');
  }
  return Array.isArray(response.result?.recordings) ? response.result.recordings : [];
}

export async function listRecorder8ImportFiles(): Promise<Recorder8ImportFile[]> {
  const response = await runRecorder8Action<{ files?: Recorder8ImportFile[] }>('imports.list');
  if (!response.ok) {
    throw new Error(response.error ?? 'Failed to scan Imports and Recordings.');
  }
  return Array.isArray(response.result?.files) ? response.result.files : [];
}
