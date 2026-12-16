import { splitVirtualStack } from './ampUtilityPedal';
import { normaliseStageConfig, virtualAmpStagePresent, type AmpStageId } from '../components/views/models/virtual-stack/ampStageConfig';
import type { Pedal } from '../components/views/models/virtual-stack/types';

export type VirtualLoopFocusTarget =
  | { kind: 'pedal'; instanceId: string }
  | { kind: 'amp-stage'; stage: AmpStageId };

export interface VirtualLoopFocusEntry {
  target: VirtualLoopFocusTarget;
  label: string;
}

/** The editor's signal order: effects, modelled head, NAM, then cabinet. */
export function virtualLoopFocusChain(stack: Pedal[], pedalCapacity = Number.POSITIVE_INFINITY): VirtualLoopFocusEntry[] {
  const { pedalStack, ampInStack } = splitVirtualStack(stack);
  const entries: VirtualLoopFocusEntry[] = pedalStack.slice(0, pedalCapacity).map((pedal) => ({
    target: { kind: 'pedal', instanceId: pedal.instanceId ?? pedal.id },
    label: pedal.name,
  }));
  const config = normaliseStageConfig(ampInStack?.metadata);
  for (const stage of ['head', 'nam', 'ir'] as const) {
    if (virtualAmpStagePresent(stage, config, Boolean(ampInStack))) {
      entries.push({ target: { kind: 'amp-stage', stage }, label: stage === 'head' ? 'Amp' : stage === 'nam' ? 'NAM Amp' : 'Cab' });
    }
  }
  return entries;
}

export function sameFocusTarget(left: VirtualLoopFocusTarget, right: VirtualLoopFocusTarget): boolean {
  return left.kind === 'pedal'
    ? right.kind === 'pedal' && left.instanceId === right.instanceId
    : right.kind === 'amp-stage' && left.stage === right.stage;
}
