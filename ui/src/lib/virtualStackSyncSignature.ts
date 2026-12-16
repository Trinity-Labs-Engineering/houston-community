import type { Pedal } from '../components/views/models/virtual-stack/types';

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function structuralAmpStages(value: unknown): unknown {
  if (!isRecord(value) || !isRecord(value.head)) return value;
  const head = { ...value.head };
  // Macro values already travel through parameter preview/commit RPCs. Their
  // saved values and derived recipe snapshot must not schedule a stack reload
  // after every pot movement. Identity, topology and other stages still do.
  delete head.controls;
  delete head.recipe;
  return { ...value, head };
}

export function virtualStackSyncSignature(stack: Pedal[]): string {
  return JSON.stringify(stack.map((pedal, index) => ({
    id: pedal.id,
    type: pedal.type,
    instanceId: pedal.instanceId ?? `${pedal.id}-${index}`,
    enabled: pedal.enabled !== false,
    slotIndex: pedal.metadata?.virtual_slot_index ?? null,
    ampStageConfig: pedal.type === 'amp'
      ? structuralAmpStages(pedal.metadata?.amp_stage_config ?? null)
      : null,
    namPath: pedal.metadata?.nam_path ?? null,
  })));
}
