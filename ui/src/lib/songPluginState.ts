import {
  inspectRunningRecorder,
  runRecorder8Action,
  type Recorder8RecordingSummary,
  type Recorder8State,
} from '@plugins/recorder8/frontend/api';

export interface SongTapeAttachment {
  recordingId: string;
  recordingName?: string;
  relativePath?: string;
  signature: string;
  updatedAt?: string;
}

export interface SongPluginOverwriteSummary {
  tape: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function roundNumber(value: number, places = 6): number {
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
}

function sanitiseSongRecordingToken(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'song';
}

export function buildSongTapeRecordingId(songId: string): string {
  return `song-${sanitiseSongRecordingToken(songId)}-tape`;
}

export function buildTapeSongSignature(state: Recorder8State): string {
  return JSON.stringify({
    sessionFrames: state.transport.session_frames,
    loopEnabled: state.transport.loop_enabled,
    recordSource: state.transport.record_source,
    selectedTrackId: state.transport.selected_track_id,
    tracks: state.tracks.map((track) => ({
      id: track.id,
      name: track.name,
      frames: track.frames,
      looping: track.looping,
      waveformPreview: Array.isArray(track.waveform_preview)
        ? track.waveform_preview.map((value) => roundNumber(value, 4))
        : [],
    })),
  });
}

export function isMeaningfulTapeState(state: Recorder8State): boolean {
  return state.transport.session_frames > 0;
}

export function normaliseSongTapeAttachment(source: unknown): SongTapeAttachment | undefined {
  if (!isRecord(source) || typeof source.recordingId !== 'string' || !source.recordingId.trim()) {
    return undefined;
  }

  return {
    recordingId: source.recordingId,
    recordingName: typeof source.recordingName === 'string' ? source.recordingName : undefined,
    relativePath:
      typeof source.relativePath === 'string'
        ? source.relativePath
        : typeof source.relative_path === 'string'
          ? source.relative_path
          : undefined,
    signature: typeof source.signature === 'string' ? source.signature : source.recordingId,
    updatedAt: typeof source.updatedAt === 'string' ? source.updatedAt : undefined,
  };
}

export async function saveCurrentTapeSessionForSong(songId: string, songName: string): Promise<SongTapeAttachment | null> {
  const state = await inspectRunningRecorder();
  if (!state || !isMeaningfulTapeState(state)) {
    return null;
  }

  const recordingId = buildSongTapeRecordingId(songId);
  const response = await runRecorder8Action<{ recording?: Recorder8RecordingSummary }>('recordings.save', {
    recording_id: recordingId,
    name: `${songName.trim() || 'Song'} Backing Track`,
  });

  if (!response.ok) {
    throw new Error(response.error ?? 'Unable to save the current tape session for this song.');
  }

  const recording = response.result?.recording;
  return {
    recordingId,
    recordingName: recording?.name,
    relativePath: recording?.relative_path,
    signature: buildTapeSongSignature(state),
    updatedAt: recording?.updated_at ?? new Date().toISOString(),
  };
}

export async function applySongTapeAttachment(attachment: SongTapeAttachment | null | undefined): Promise<void> {
  if (!attachment) {
    const state = await inspectRunningRecorder();
    if (!state || (state.transport.click_enabled && !isMeaningfulTapeState(state) && !state.transport.recording
      && !state.transport.count_in_remaining_beats)) return;
    const resetResponse = await runRecorder8Action('session.reset');
    if (!resetResponse.ok) {
      throw new Error(resetResponse.error ?? 'Unable to reset the tape recorder session.');
    }
    return;
  }

  const response = await runRecorder8Action('recordings.load', { recording_id: attachment.recordingId });
  if (!response.ok) {
    throw new Error(response.error ?? `Unable to load recording '${attachment.recordingId}'.`);
  }
}

export async function collectSongPluginOverwriteSummary(target: {
  tape?: SongTapeAttachment | null;
}): Promise<SongPluginOverwriteSummary> {
  try {
    const tapeState = await inspectRunningRecorder();
    if (!tapeState || !isMeaningfulTapeState(tapeState)) {
      return { tape: false };
    }
    return { tape: buildTapeSongSignature(tapeState) !== (target.tape?.signature ?? '') };
  } catch (error) {
    console.warn('Tape overwrite comparison failed', error);
    return { tape: false };
  }
}
