import { PROTOTYPE_POSITIONS, type PrototypeLoopId } from './prototypePresetState';
import type { PresetVirtualPositions } from './presetVirtualLayout';

export type SplitTap = 'pre' | 'post';
export interface SplitInput { taps: SplitTap[]; blend: number }
export type VirtualSplits = Record<PrototypeLoopId, SplitInput>;
export interface SplitControls {
  inputs: VirtualSplits;
  onChange: (inputs: VirtualSplits) => void | Promise<void>;
  busy: boolean;
}
export const splitTaps = ['pre', 'post'] as const;
export const loopIds = [1, 2] as const;
export const otherLoop = (id: PrototypeLoopId) => id === 1 ? 2 : 1;

export function canSplit(source: PrototypeLoopId, tap: SplitTap, positions: PresetVirtualPositions, splits: VirtualSplits) {
  const target = otherLoop(source);
  const from = PROTOTYPE_POSITIONS.findIndex(site => site.id === positions[source]);
  const to = PROTOTYPE_POSITIONS.findIndex(site => site.id === positions[target]);
  if (from < 0 || to < 0) return false;
  if (PROTOTYPE_POSITIONS[from].bus === PROTOTYPE_POSITIONS[to].bus && from >= to) return false;
  return tap !== 'post' || !splits[source].taps.includes('post');
}

export function loadVirtualSplits(value?: unknown, positions?: PresetVirtualPositions): VirtualSplits {
  const splits: VirtualSplits = { 1: { taps: [], blend: 50 }, 2: { taps: [], blend: 50 } };
  for (const id of loopIds) {
    const entry = (value as Partial<VirtualSplits> | undefined)?.[id];
    if (!entry) continue;
    if (Number.isInteger(entry.blend) && entry.blend >= 0 && entry.blend <= 100) splits[id].blend = entry.blend;
    if (positions && Array.isArray(entry.taps)) {
      splits[id].taps = splitTaps.filter(tap => entry.taps.includes(tap) && canSplit(otherLoop(id), tap, positions, splits));
    }
  }
  return splits;
}

export function storedVirtualSplits(splits: VirtualSplits) {
  return loopIds.some(id => splits[id].taps.length || splits[id].blend !== 50) ? splits : undefined;
}
