import { useSyncExternalStore } from 'react';
import { connectHoustonApi, type MidiRuntimeEvent } from './houstonApi';

export const MIDI_CLOCK_STATUS = 0xF8;
export const MIDI_START_STATUS = 0xFA;
export const MIDI_CONTINUE_STATUS = 0xFB;
export const MIDI_STOP_STATUS = 0xFC;
export const MIDI_CLOCK_PPQN = 24;
export const MIDI_CLOCK_SAMPLE_INTERVALS = 24;
export const MIDI_CLOCK_RENDER_DIVISOR = 6;
export const MIDI_CLOCK_LOST_TIMEOUT_MS = 600;

export interface MidiClockState {
  bpm: number | null;
  locked: boolean;
  running: boolean;
  beat: number;
}

const EMPTY_CLOCK_STATE: MidiClockState = { bpm: null, locked: false, running: false, beat: 0 };
let clockState = EMPTY_CLOCK_STATE;
let timestamps: number[] = [];
let tickCount = 0;
let lastTickAt = 0;
let apiUnsubscribe: (() => void) | null = null;
let subscriptionGeneration = 0;
let timeoutTimer: number | null = null;
const listeners = new Set<() => void>();

export function midiClockStatus(event: MidiRuntimeEvent): number | null {
  if (typeof event.status === 'number' && Number.isInteger(event.status)) return event.status & 0xFF;
  return Number.isInteger(event.bytes[0]) ? event.bytes[0] & 0xFF : null;
}

export function midiClockTimestampSeconds(event: MidiRuntimeEvent): number {
  return typeof event.timestamp === 'number' && Number.isFinite(event.timestamp) && event.timestamp > 0
    ? event.timestamp
    : performance.now() / 1000;
}

export function estimateMidiClockBpm(clockTimestamps: readonly number[]): number | null {
  if (clockTimestamps.length < 2) return null;
  const elapsed = clockTimestamps[clockTimestamps.length - 1] - clockTimestamps[0];
  if (!Number.isFinite(elapsed) || elapsed <= 0) return null;
  return (60 * (clockTimestamps.length - 1)) / (MIDI_CLOCK_PPQN * elapsed);
}

function publish(next: MidiClockState): void {
  clockState = next;
  listeners.forEach((listener) => listener());
}

function resetMeasurement(nextRunning = false): void {
  timestamps = [];
  tickCount = 0;
  lastTickAt = 0;
  publish({ ...EMPTY_CLOCK_STATE, running: nextRunning });
}

function handleMidiClockEvent(event: MidiRuntimeEvent): void {
  const status = midiClockStatus(event);
  const kind = event.kind.trim().toLowerCase();
  if (status === MIDI_START_STATUS || kind === 'start') {
    resetMeasurement(true);
    return;
  }
  if (status === MIDI_CONTINUE_STATUS || kind === 'continue') {
    publish({ ...clockState, running: true });
    return;
  }
  if (status === MIDI_STOP_STATUS || kind === 'stop') {
    resetMeasurement(false);
    return;
  }
  if (status !== MIDI_CLOCK_STATUS && kind !== 'clock' && kind !== 'timingclock') return;

  // The local scheduler knows its tempo; UART/browser jitter must not modulate it.
  const systemBpm = event.source === 'system-clock' ? Number(event.fields?.bpm) : NaN;
  if (Number.isFinite(systemBpm) && systemBpm > 0) {
    lastTickAt = performance.now();
    tickCount += 1;
    if (!clockState.locked || clockState.bpm !== systemBpm || tickCount % MIDI_CLOCK_RENDER_DIVISOR === 0) {
      publish({ bpm: systemBpm, locked: true, running: true, beat: Math.floor(tickCount / MIDI_CLOCK_PPQN) });
    }
    return;
  }

  const timestamp = midiClockTimestampSeconds(event);
  const previous = timestamps[timestamps.length - 1];
  if (typeof previous === 'number' && (timestamp <= previous || timestamp - previous > MIDI_CLOCK_LOST_TIMEOUT_MS / 1000)) {
    timestamps = [];
    tickCount = 0;
  }
  timestamps.push(timestamp);
  if (timestamps.length > MIDI_CLOCK_SAMPLE_INTERVALS + 1) timestamps.shift();
  lastTickAt = performance.now();
  tickCount += 1;

  const firstLock = timestamps.length === MIDI_CLOCK_RENDER_DIVISOR + 1;
  if (firstLock || tickCount % MIDI_CLOCK_RENDER_DIVISOR === 0) {
    const measured = estimateMidiClockBpm(timestamps);
    const locked = timestamps.length >= MIDI_CLOCK_RENDER_DIVISOR + 1 && measured !== null;
    publish({
      bpm: locked && measured !== null ? measured : null,
      locked,
      running: clockState.running,
      beat: Math.floor(tickCount / MIDI_CLOCK_PPQN),
    });
  }
}

function stopSharedSubscription(): void {
  subscriptionGeneration += 1;
  apiUnsubscribe?.();
  apiUnsubscribe = null;
  if (timeoutTimer !== null) window.clearInterval(timeoutTimer);
  timeoutTimer = null;
  timestamps = [];
  tickCount = 0;
  lastTickAt = 0;
  clockState = EMPTY_CLOCK_STATE;
}

function ensureSharedSubscription(): void {
  if (apiUnsubscribe || timeoutTimer !== null) return;
  const generation = ++subscriptionGeneration;
  timeoutTimer = window.setInterval(() => {
    if (lastTickAt && performance.now() - lastTickAt > MIDI_CLOCK_LOST_TIMEOUT_MS) resetMeasurement(false);
  }, 100);
  void connectHoustonApi().then((api) => {
    if (!api || generation !== subscriptionGeneration || listeners.size === 0) return;
    apiUnsubscribe = api.subscribeMidiEvents(handleMidiClockEvent);
  });
}

function subscribeMidiClock(listener: () => void): () => void {
  listeners.add(listener);
  ensureSharedSubscription();
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) stopSharedSubscription();
  };
}

const subscribeInactive = () => () => undefined;
const getClockSnapshot = () => clockState;

/** One shared clock decoder and one Houston MIDI subscription for every UI consumer. */
export function useMidiClock(active = true): MidiClockState {
  return useSyncExternalStore(active ? subscribeMidiClock : subscribeInactive, getClockSnapshot, getClockSnapshot);
}

export function useMidiClockBpm(active: boolean): number | null {
  const state = useMidiClock(active);
  return active ? state.bpm : null;
}
