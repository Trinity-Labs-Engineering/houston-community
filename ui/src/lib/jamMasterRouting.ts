import type { FirmwareRouteState } from './houstonApi';
import { encodeRouteIov, isRecord, routingFromOutputSources, type BusId, type InputChannel, type OutputSource, type OutputSourceRouting } from './presetEditorState';

// Boolean values retain the original all-stages setting in saved preferences and RPCs.
export type JamStageBypass = boolean | 'amp' | 'cab';

export function stageBypassed(mode: JamStageBypass, stage: 'head' | 'nam' | 'ir') {
  return mode === true || mode === (stage === 'ir' ? 'cab' : 'amp');
}

export function bypassNotice(mode: JamStageBypass) {
  if (mode === 'amp') return 'Amp stage bypassed for this song';
  if (mode === 'cab') return 'Cab stage bypassed for this song';
  return 'Amp stacks bypassed for this song';
}

export interface JamMasterRoutingModes {
  enabled: boolean;
  inputRouting: Record<BusId, InputChannel>;
  outputSources: OutputSourceRouting;
  bypassAmpStacks: JamStageBypass;
}

const JAM_MASTER_ROUTING_KEY = 'houston.jam-master-routing.v1';

export const DEFAULT_JAM_MASTER_ROUTING: JamMasterRoutingModes = {
  enabled: false,
  inputRouting: { A: 1, B: 2 },
  outputSources: { 1: 'BUSA', 2: 'BUSB' },
  bypassAmpStacks: false,
};

export function normaliseJamMasterRouting(value: unknown): JamMasterRoutingModes {
  const source = isRecord(value) ? value : {};
  const input = isRecord(source.inputRouting) ? source.inputRouting : {};
  const output = isRecord(source.outputSources) ? source.outputSources : {};
  const isOutput = (choice: unknown): choice is OutputSource => choice === 'BUSA' || choice === 'BUSB' || choice === 'MIX';
  const left = output[1];
  const right = output[2];
  const legacyInputB = source.input === 'single' ? 1 : 2;
  const legacyOutputs = source.output === 'mono' ? { 1: 'MIX', 2: 'MIX' } as const : DEFAULT_JAM_MASTER_ROUTING.outputSources;
  return {
    enabled: source.enabled === true,
    inputRouting: {
      A: input.A === 2 ? 2 : 1,
      B: input.B === 1 || input.B === 2 ? input.B : legacyInputB,
    },
    outputSources: isOutput(left) && isOutput(right) && (left === 'MIX' || left !== right)
      ? { 1: left, 2: right } : legacyOutputs,
    bypassAmpStacks: source.bypassAmpStacks === 'amp' || source.bypassAmpStacks === 'cab'
      ? source.bypassAmpStacks : source.bypassAmpStacks === true,
  };
}

export function loadJamMasterRouting(): JamMasterRoutingModes {
  if (typeof window === 'undefined') return DEFAULT_JAM_MASTER_ROUTING;
  try {
    const stored = window.localStorage?.getItem(JAM_MASTER_ROUTING_KEY);
    return normaliseJamMasterRouting(stored ? JSON.parse(stored) : null);
  } catch {
    return DEFAULT_JAM_MASTER_ROUTING;
  }
}

export function saveJamMasterRouting(modes: JamMasterRoutingModes): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage?.setItem(
      JAM_MASTER_ROUTING_KEY,
      JSON.stringify(normaliseJamMasterRouting(modes)),
    );
  } catch {
    // Jam routing remains usable for this session when storage is unavailable.
  }
}

/** Apply the global Jam I/O choices while preserving the preset's loop topology. */
export function withJamMasterRouting(
  route: FirmwareRouteState,
  modes: JamMasterRoutingModes,
): FirmwareRouteState {
  const normalised = normaliseJamMasterRouting(modes);
  if (!normalised.enabled) return route;
  const { inputRouting } = normalised;
  const { outputRouting, outputBasePair } = routingFromOutputSources(normalised.outputSources);

  return {
    ...route,
    inputRouting,
    outputRouting,
    outputBasePair,
    routeIov: encodeRouteIov({
      inputRouting,
      outputRouting,
      outputBasePair,
      virtualLoop1Enabled: route.virtualLoop1Enabled,
      virtualLoop2Enabled: route.virtualLoop2Enabled,
    }),
  };
}
