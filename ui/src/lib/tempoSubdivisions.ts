import { MIDI_CLOCK_SUBDIVISIONS, type MidiClockSubdivision } from './presetExpressionAssignments';

export function availableTempoSubdivisions(bpm: number | null, min: number, max: number): MidiClockSubdivision[] {
  // A clock that has not arrived yet can be configured in advance.
  if (bpm === null) return [...MIDI_CLOCK_SUBDIVISIONS];
  const low = Math.min(min, max);
  const high = Math.max(min, max);
  if (!Number.isFinite(bpm) || bpm <= 0 || bpm > Math.max(360, high)) return [];
  return MIDI_CLOCK_SUBDIVISIONS.filter((division) => bpm * division >= low && bpm * division <= high);
}

export function effectiveTempoSubdivision(bpm: number | null, requested: number, min: number, max: number): MidiClockSubdivision | null {
  const available = availableTempoSubdivisions(bpm, min, max);
  return available.filter((division) => division <= requested).at(-1) ?? available[0] ?? null;
}

/** Slow modulation can have twenty seconds between taps. Expire by the last
 * interval, so earlier taps still contribute to the six-tap average. */
export function tempoTapHistory(previous: number[], now: number, minimumBpm: number): number[] {
  const timeout = Math.max(4000, 1.5 * 60000 / Math.max(1, minimumBpm));
  const recent = previous.length && now - previous[previous.length - 1] <= timeout ? previous : [];
  return [...recent, now].slice(-6);
}
