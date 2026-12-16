import { isInputGate } from './loopInputGate';
import type { Pedal } from '../components/views/models/virtual-stack/types';

export const AMP_UTILITY_PEDAL_ID = 'rig-amp-controls';
export const AMP_UTILITY_PEDAL_ROLE = 'amp_utility';
export const AMP_UTILITY_PEDAL_LEGACY_IDS = ['rig1', 'rig2'] as const;
export const AMP_UTILITY_PEDAL_LEGACY_NAMES = ['additional', 'pre'] as const;
export const AMP_SETTING_UTILITY_METADATA_KEY = 'amp_utility_pedal';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function hasRoleMetadata(value: unknown): boolean {
  if (!isRecord(value)) {
    return false;
  }

  return value.special_role === AMP_UTILITY_PEDAL_ROLE || value.role === AMP_UTILITY_PEDAL_ROLE;
}

export function isAmpUtilityPedal(pedal: Pick<Pedal, 'id' | 'name' | 'metadata'> | null | undefined): boolean {
  if (!pedal) {
    return false;
  }

  if (pedal.id === AMP_UTILITY_PEDAL_ID || AMP_UTILITY_PEDAL_LEGACY_IDS.includes(pedal.id as typeof AMP_UTILITY_PEDAL_LEGACY_IDS[number])) {
    return true;
  }

  const normalisedName = pedal.name.trim().toLowerCase();
  if (AMP_UTILITY_PEDAL_LEGACY_NAMES.includes(normalisedName as typeof AMP_UTILITY_PEDAL_LEGACY_NAMES[number])) {
    return true;
  }

  const metadata = isRecord(pedal.metadata) ? pedal.metadata : {};
  return hasRoleMetadata(metadata)
    || hasRoleMetadata(metadata.source_metadata)
    || metadata.source_id === AMP_UTILITY_PEDAL_ID
    || AMP_UTILITY_PEDAL_LEGACY_IDS.includes(String(metadata.source_id) as typeof AMP_UTILITY_PEDAL_LEGACY_IDS[number]);
}

export function buildAmpUtilityMetadata(existingMetadata?: Record<string, unknown>): Record<string, unknown> {
  return {
    ...(existingMetadata ?? {}),
    source_id: AMP_UTILITY_PEDAL_ID,
    special_role: AMP_UTILITY_PEDAL_ROLE,
  };
}

export function splitVirtualStack(stack: Pedal[]): {
  inputGate: Pedal | null;
  pedalStack: Pedal[];
  ampInStack: Pedal | null;
  ampUtilityPedal: Pedal | null;
} {
  const ampInStack = stack.find((pedal) => pedal.type === 'amp') ?? null;
  const ampUtilityPedal = stack.find((pedal) => isAmpUtilityPedal(pedal)) ?? null;
  const inputGate = stack.find(isInputGate) ?? null;
  const pedalStack = stack.filter((pedal) => pedal.type !== 'amp' && !isAmpUtilityPedal(pedal) && !isInputGate(pedal));

  return {
    inputGate,
    pedalStack,
    ampInStack,
    ampUtilityPedal,
  };
}

export function composeVirtualStack(
  pedalStack: Pedal[],
  ampInStack: Pedal | null,
  ampUtilityPedal: Pedal | null,
  inputGate: Pedal | null = null,
): Pedal[] {
  const visiblePedals = pedalStack.filter((pedal) => pedal.type !== 'amp' && !isAmpUtilityPedal(pedal) && !isInputGate(pedal));
  // The native gate is fixed at the input. Preserve the rack indices of the movable pedals.
  if (inputGate) visiblePedals.push(inputGate);
  if (!ampInStack) {
    return visiblePedals;
  }

  return ampUtilityPedal
    ? [...visiblePedals, ampUtilityPedal, ampInStack]
    : [...visiblePedals, ampInStack];
}

export function buildAmpUtilityInstanceId(amp: Pedal | null | undefined): string {
  const ampInstance = typeof amp?.instanceId === 'string' && amp.instanceId.trim()
    ? amp.instanceId.trim()
    : 'default';
  return `${AMP_UTILITY_PEDAL_ID}-${ampInstance}`;
}
