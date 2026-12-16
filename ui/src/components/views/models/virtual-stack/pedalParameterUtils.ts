export const normalisePotType = (potType?: string) => String(potType || '').trim().toLowerCase();

export const isFaderPot = (potType?: string) => normalisePotType(potType) === 'fader';

export const isTapPot = (potType?: string) => normalisePotType(potType) === 'tap pot';

export const isTogglePot = (potType?: string) => normalisePotType(potType) === 'toggle';

export const isSteppedPot = (potType?: string) => {
  const normalised = normalisePotType(potType);
  return normalised === 'stepped pot' || normalised === 'integer pot';
};

export const clampValue = (value: number, min: number, max: number) => {
  const low = Math.min(min, max);
  const high = Math.max(min, max);
  return Math.max(low, Math.min(high, value));
};

export const getPotStep = (potType?: string, step?: number) => {
  if (!isSteppedPot(potType)) {
    return undefined;
  }
  const parsed = Math.abs(Number(step));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
};

/** Distance between positions for tap-operated two- and three-way pedal switches. */
export function pedalSwitchStep(min: number, max: number, potType?: string, step?: number) {
  const span = Math.abs(max - min);
  if (isTogglePot(potType)) return span || undefined;
  const increment = getPotStep(potType, step);
  return increment && (span === increment || span === 2 * increment) ? increment : undefined;
}

export const getDefaultPotValue = (min: number, max: number, potType?: string, step?: number) => {
  const fallback = isTogglePot(potType) ? Math.min(min, max) : min + ((max - min) / 2);
  return normalisePotValue(fallback, min, max, potType, step);
};

export const normalisePotValue = (value: number, min: number, max: number, potType?: string, step?: number) => {
  const bounded = clampValue(value, min, max);
  if (!isTogglePot(potType)) {
    const stepSize = getPotStep(potType, step);
    if (!stepSize) {
      return bounded;
    }

    const low = Math.min(min, max);
    const steppedIndex = Math.round((bounded - low) / stepSize);
    return clampValue(low + (steppedIndex * stepSize), min, max);
  }

  const low = Math.min(min, max);
  const high = Math.max(min, max);
  const threshold = low + ((high - low) / 2);
  return bounded >= threshold ? high : low;
};

export function bpmFromRelTimes(relTimes: number[]) {
  if (relTimes.length < 2) {
    return null;
  }

  const beatApproximations: number[] = [];
  for (let index = 1; index < relTimes.length; index += 1) {
    const beatLength = relTimes[index] - relTimes[index - 1];
    if (beatLength <= 0) {
      continue;
    }
    beatApproximations.push(60000 / beatLength);
  }

  const durationMs = relTimes[relTimes.length - 1] - relTimes[0];
  if (beatApproximations.length === 0 || durationMs <= 0) {
    return null;
  }

  beatApproximations.sort((left, right) => left - right);
  const naiveApproximation = ((relTimes.length - 1) * 60000) / durationMs;
  return {
    minimum: beatApproximations[0],
    median: beatApproximations[Math.floor(beatApproximations.length / 2)],
    naive: naiveApproximation,
    maximum: beatApproximations[beatApproximations.length - 1],
  };
}
