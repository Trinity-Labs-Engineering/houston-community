import { PROTOTYPE_POSITIONS, type PrototypeLoopId, type PrototypePosition } from './prototypePresetState';

/** Virtual-loop insertion points in the preset signal route. */
export type PresetVirtualPositions = Record<PrototypeLoopId, PrototypePosition | null>;

export function loadPresetVirtualPositions(value?: unknown): PresetVirtualPositions {
  const stored = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  const positions: PresetVirtualPositions = { 1: null, 2: null };
  for (const id of [1, 2] as const) {
    if (stored[id] === null || PROTOTYPE_POSITIONS.some((position) => position.id === stored[id])) {
      positions[id] = stored[id] as PrototypePosition | null;
    }
  }
  if (positions[1] !== null && positions[1] === positions[2]) positions[2] = null;
  return positions;
}
