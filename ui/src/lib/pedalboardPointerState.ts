export type PedalboardPlacement = {
  kind: 'slot' | 'fixed';
  index: number;
};

export interface PedalboardPlacementState<T> {
  slots: Array<T | null>;
  fixedSlots: Array<T | null>;
  changed: boolean;
}

/**
 * Move a placed pedal without discarding an occupied destination. Moving to an
 * occupied destination is a swap, including across the reorderable/fixed pools.
 */
export function swapPedalboardPlacement<T>(
  slots: ReadonlyArray<T | null>,
  fixedSlots: ReadonlyArray<T | null>,
  source: PedalboardPlacement,
  target: PedalboardPlacement,
): PedalboardPlacementState<T> {
  if (source.kind === target.kind && source.index === target.index) {
    return { slots: slots as Array<T | null>, fixedSlots: fixedSlots as Array<T | null>, changed: false };
  }

  const sourceValues = source.kind === 'slot' ? slots : fixedSlots;
  const targetValues = target.kind === 'slot' ? slots : fixedSlots;
  if (
    source.index < 0
    || source.index >= sourceValues.length
    || target.index < 0
    || target.index >= targetValues.length
  ) {
    return { slots: slots as Array<T | null>, fixedSlots: fixedSlots as Array<T | null>, changed: false };
  }

  const sourceValue = sourceValues[source.index];
  if (sourceValue === null || sourceValue === undefined) {
    return { slots: slots as Array<T | null>, fixedSlots: fixedSlots as Array<T | null>, changed: false };
  }

  const nextSlots = [...slots];
  const nextFixedSlots = [...fixedSlots];
  const sourcePool = source.kind === 'slot' ? nextSlots : nextFixedSlots;
  const targetPool = target.kind === 'slot' ? nextSlots : nextFixedSlots;
  const targetValue = targetPool[target.index];
  sourcePool[source.index] = targetValue;
  targetPool[target.index] = sourceValue;

  return { slots: nextSlots, fixedSlots: nextFixedSlots, changed: true };
}
