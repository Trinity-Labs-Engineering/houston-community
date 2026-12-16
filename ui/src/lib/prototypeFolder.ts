import { builtinCabPath, cabSelectionName } from '../components/views/models/virtual-stack/gtxCabModels';
import { splitVirtualStack } from './ampUtilityPedal';
import type { PrototypeCab, PrototypeLoop } from './prototypePresetState';
import type { AmpAssetFile, AmpStageConfig, Pedal } from '../components/views/models/virtual-stack/types';

export const PROTOTYPE_CABS: AmpAssetFile[] = [
  ['1x12-open', '1×12 Open Back'], ['2x12-open', '2×12 Open Back'], ['4x12-closed', '4×12 Closed Back'],
].map(([id, name]) => ({ id, name, kind: 'ir', path: `prototype://cabs/${id}`, source: 'prototype',
  collectionId: 'prototype-cabs', collectionName: 'Prototype cabinets', loadable: true }));

export function prototypeCab(loop: PrototypeLoop): PrototypeCab | null {
  if (loop.cab !== undefined) return loop.cab;
  const amp = splitVirtualStack(loop.pedals).ampInStack;
  const config = amp?.metadata?.amp_stage_config as AmpStageConfig | undefined;
  const path = config?.ir?.modelId ? builtinCabPath(config.ir.modelId) : config?.ir?.cabFile || config?.ir?.micFile;
  return path ? { path, modelId: config?.ir?.modelId, name: cabSelectionName(config!.ir) || 'Cab', enabled: config?.ir?.enabled !== false,
    parameters: amp?.parameters } : null;
}

/** An amp stack can contain only a cab; don't draw an amp until one is selected. */
export function prototypeAmp(loop: PrototypeLoop): Pedal | null {
  const amp = splitVirtualStack(loop.pedals).ampInStack;
  const config = amp?.metadata?.amp_stage_config as AmpStageConfig | undefined;
  if (!amp || !config) return amp;
  const hasHead = Boolean(config.head?.modelId || amp.metadata?.prototypeAmpModelId
    || typeof config.head?.tubeIndex === 'number' && config.head.tubeIndex !== 18);
  const hasNam = Boolean(config.nam?.fileA || config.nam?.fileB);
  if (!hasHead && !hasNam) return null;
  return { ...amp, enabled: amp.enabled !== false
    && (hasHead && config.head?.enabled !== false || hasNam && config.nam?.enabled !== false) };
}

export function prototypeStageConfig(amp: Pedal | null, cab: PrototypeCab | null): AmpStageConfig {
  const stored = amp?.metadata?.amp_stage_config as AmpStageConfig | undefined;
  return {
    head: { enabled: true, tubeIndex: 18, ...stored?.head,
      modelId: String(amp?.metadata?.prototypeAmpModelId ?? stored?.head?.modelId ?? '') },
    nam: { enabled: false, dualMode: false, ...stored?.nam },
    ir: { ...stored?.ir, modelId: cab?.modelId ?? '', enabled: cab?.enabled ?? false, cabFile: cab?.modelId ? '' : cab?.path ?? '', micFile: '' },
  };
}
