/** Activation belongs to a song slot, never to the referenced preset. */
export type JamFootswitchMode = 'press' | 'release' | 'momentary';

export function normaliseJamFootswitchMode(value: unknown): JamFootswitchMode {
  return value === 'release' || value === 'momentary' ? value : 'press';
}

export function nextJamFootswitchMode(value: unknown): JamFootswitchMode {
  const mode = normaliseJamFootswitchMode(value);
  return mode === 'press' ? 'release' : mode === 'release' ? 'momentary' : 'press';
}

export type JamFootswitchRelease = (held: boolean) => void;
