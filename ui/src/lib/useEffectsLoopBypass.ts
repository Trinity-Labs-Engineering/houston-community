import { useRef, useState, type MutableRefObject } from 'react';
import { splitVirtualStack } from './ampUtilityPedal';
import type { Pedal } from '../components/views/models/virtual-stack/types';

type LoopId = 'loop1' | 'loop2';
export interface EffectsLoopBypassMemory {
  contextKey?: string;
  loops?: Partial<Record<LoopId, Record<string, boolean>>>;
}

/** Editor-only restore memory; never adds work to preset loading or audio topology. */
export function useEffectsLoopBypass(
  contextKey: string | undefined,
  sharedMemory: MutableRefObject<EffectsLoopBypassMemory> | undefined,
  stacks: Record<LoopId, Pedal[]>,
  toggles: Record<LoopId, (instanceId: string, enabled: boolean) => void>,
) {
  const localMemory = useRef<EffectsLoopBypassMemory>({});
  const memory = sharedMemory ?? localMemory;
  const [, refresh] = useState(0);
  if (memory.current.contextKey !== contextKey) memory.current = { contextKey };
  const loops = memory.current.loops ?? {};
  const bypassed = { loop1: Boolean(loops.loop1), loop2: Boolean(loops.loop2) };

  const toggle = (loopId: LoopId) => {
    const { pedalStack, inputGate } = splitVirtualStack(stacks[loopId]);
    const pedals = (inputGate ? [inputGate, ...pedalStack] : pedalStack).filter(pedal => pedal.instanceId);
    const restore = memory.current.loops?.[loopId];
    const next = { ...memory.current.loops };
    if (restore) delete next[loopId];
    else next[loopId] = Object.fromEntries(pedals.map(pedal => [pedal.instanceId!, pedal.enabled !== false]));
    memory.current = { contextKey, loops: next };
    refresh(value => value + 1);
    for (const pedal of pedals) {
      const enabled = restore ? restore[pedal.instanceId!] : false;
      // Removed/replaced pedals and originally bypassed effects stay untouched.
      if (enabled !== undefined && enabled !== (pedal.enabled !== false)) toggles[loopId](pedal.instanceId!, enabled);
    }
  };
  return { bypassed, toggle };
}
