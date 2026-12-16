import { fetchRecorder8State, runRecorder8Action, type Recorder8State } from './api';

export const RECORDER_TRACKS_PER_PAGE = 4;
export const HOUSTON_RECORDER_TRACKS = 8;
export const RECORDER_CLEAR_REQUEST = 'houston:recorder-clear-request';

type TrackCommand = 'next' | 'previous' | 'next-empty' | 'ensure-visible' | 'record' | 'clear-request'
  | { selectAndMute: number };

// A Record press immediately after a track switch must reach the selected track,
// even if the switch is still waiting for its selection/mute acknowledgement.
let pending: Promise<void> = Promise.resolve();

export function runRecorderTrackCommand(command: TrackCommand) {
  const action = pending.then(() => applyTrackCommand(command));
  pending = action.then(() => undefined, () => undefined);
  return action;
}

async function send(action: string, params: Record<string, unknown> = {}): Promise<Recorder8State> {
  const response = await runRecorder8Action(action, params);
  if (!response.ok || !response.state) throw new Error(response.error ?? 'Recorder state unavailable.');
  return response.state;
}

async function applyTrackCommand(command: TrackCommand) {
  if (typeof command === 'object') {
    const index = command.selectAndMute;
    if (!Number.isInteger(index) || index < 0 || index >= HOUSTON_RECORDER_TRACKS) return;
    const state = await send('track.select', { track: index });
    if (state.tracks.find(track => track.index === index)?.has_audio) {
      await send('track.mute.toggle', { track: index });
    }
    return;
  }

  let state = await fetchRecorder8State(false);
  const tracks = state.tracks.filter(track => track.index < HOUSTON_RECORDER_TRACKS);
  if (!tracks.length) return;
  let selected = tracks.findIndex(track => track.index === state.transport.selected_track_index);
  if (selected < 0) {
    state = await send('track.select', { track: tracks[0].index });
    selected = 0;
  }
  if (command === 'ensure-visible') return;
  if (command === 'clear-request') {
    const track = state.tracks.find(track => track.index === tracks[selected].index);
    if (track?.has_audio) window.dispatchEvent(new CustomEvent(RECORDER_CLEAR_REQUEST, { detail: track }));
    return;
  }
  if (command === 'record') {
    const capturing = tracks.find(track => track.recording || track.overdubbing);
    if (capturing) await send('record.stop', { track: capturing.index });
    else await send('capture.toggle');
    return;
  }

  const direction = command === 'previous' ? -1 : 1;
  for (let step = 1; step <= tracks.length; step++) {
    const target = tracks[(selected + step * direction + tracks.length) % tracks.length];
    if (command === 'next-empty' && (target.has_audio || target.recording || target.overdubbing)) continue;
    if (target.index !== tracks[selected].index) await send('track.select', { track: target.index });
    return;
  }
}
