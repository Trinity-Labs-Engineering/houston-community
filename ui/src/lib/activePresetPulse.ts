/** A clear white on/off indicator for the active preset. */
export const ACTIVE_PRESET_PULSE_PERIOD_MS = 1600;
export const ACTIVE_PRESET_PULSE_MIN_INTERVAL_MS = 25;

export function activePresetPulseRgb(elapsedMs: number): [number, number, number] {
  const phase = (Math.max(0, elapsedMs) % ACTIVE_PRESET_PULSE_PERIOD_MS) / ACTIVE_PRESET_PULSE_PERIOD_MS;
  return phase < 0.5 ? [255, 255, 255] : [0, 0, 0];
}

export function activePresetPulseLed(activeSlot: number | null, allMode: boolean, inverted: boolean, overridden: boolean, animationsEnabled: boolean): number | null {
  return allMode && !inverted && !overridden && animationsEnabled && activeSlot !== null && activeSlot >= 1 && activeSlot <= 5 ? activeSlot : null;
}

export function activePresetPulseFrame(now: number, startedAt: number) {
  const elapsedMs = now - startedAt;
  const phaseMs = Math.max(0, elapsedMs) % ACTIVE_PRESET_PULSE_PERIOD_MS;
  const untilTransitionMs = phaseMs < ACTIVE_PRESET_PULSE_PERIOD_MS / 2
    ? ACTIVE_PRESET_PULSE_PERIOD_MS / 2 - phaseMs
    : ACTIVE_PRESET_PULSE_PERIOD_MS - phaseMs;
  return {
    rgb: activePresetPulseRgb(elapsedMs),
    // AppShell only sends a firmware command when RGB actually changes, so
    // wake at the next on/off boundary rather than streaming animation frames.
    intervalMs: Math.max(ACTIVE_PRESET_PULSE_MIN_INTERVAL_MS, Math.ceil(untilTransitionMs)),
  };
}
