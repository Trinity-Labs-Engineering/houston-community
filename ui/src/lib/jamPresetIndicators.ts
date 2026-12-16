import type { HoustonApiResponse } from './houstonApi';
import { firmwareRouteStateFromPresetPayload } from './presetEditorState';
import {
  expressionAssignmentPedal,
  parameterExpressionAssignments,
  type PresetExpressionPedal,
} from './presetExpressionAssignments';
import { compactMidiMessages, midiMessagesFromPreset } from './midiMessages';
import { mixerStateFromPresetPayload } from './runtimeMixerState';
import { recorderAccessWarnings, recorderEnabledFromPreset, recorderVirtualOnly } from './recorderPresetReadiness';
import { virtualStacksFromPresetPayload } from './virtualStackRuntime';

export type JamPresetType = 'analog' | 'virtual' | 'combo';

export interface JamPresetIndicatorFacts {
  usesVirtualLoops: boolean;
  usesMidi: boolean;
  recorderCapable: boolean;
  expressionPedals: PresetExpressionPedal[];
  ampStackSignature: string | null;
  presetType: JamPresetType;
}

interface GuitarixPerformanceSample {
  name?: unknown;
  available?: unknown;
  cpuLoad?: unknown;
  sampleRate?: unknown;
  bufferSize?: unknown;
  callbackP999Usecs?: unknown;
  callbackDeadlineUsecs?: unknown;
  serialP999UpperBoundUsecs?: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function stableValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableValue);
  if (!isRecord(value)) return value;
  return Object.fromEntries(
    Object.keys(value).sort().map((key) => [key, stableValue(value[key])]),
  );
}

function ampIdentity(pedal: Record<string, unknown>): unknown {
  const metadata = isRecord(pedal.metadata) ? pedal.metadata : {};
  const stageConfig = isRecord(metadata.amp_stage_config) ? metadata.amp_stage_config : {};
  const head = isRecord(stageConfig.head) ? stageConfig.head : {};
  const nam = isRecord(stageConfig.nam) ? stageConfig.nam : {};
  const ir = isRecord(stageConfig.ir) ? stageConfig.ir : {};
  return stableValue({
    head: {
      enabled: head.enabled !== false,
      modelId: head.modelId ?? head.model_id ?? null,
      tubeIndex: head.tubeIndex ?? head.tube_index ?? null,
    },
    nam: {
      enabled: nam.enabled === true,
      dualMode: nam.dualMode === true,
      fileA: nam.fileA ?? nam.file_a ?? null,
      fileB: nam.fileB ?? nam.file_b ?? null,
    },
    ir: {
      enabled: ir.enabled === true,
      modelId: ir.modelId ?? ir.model_id ?? null,
      cabFile: ir.cabFile ?? ir.cab_file ?? null,
      micFile: ir.micFile ?? ir.mic_file ?? null,
    },
  });
}

function expressionPedalsFromStack(stack: unknown[]): PresetExpressionPedal[] {
  return stack.flatMap((rawPedal) => {
    if (!isRecord(rawPedal)) return [];
    const metadata = isRecord(rawPedal.metadata) ? rawPedal.metadata : undefined;
    return Object.values(parameterExpressionAssignments(metadata)).flatMap((assignment) => {
      const pedal = expressionAssignmentPedal(assignment);
      return pedal === null ? [] : [pedal];
    });
  });
}

export function jamPresetIndicatorFacts(
  presetName: string,
  payload: Record<string, unknown> | null | undefined,
): JamPresetIndicatorFacts {
  if (!payload) {
    return {
      usesVirtualLoops: false,
      usesMidi: false,
      recorderCapable: false,
      expressionPedals: [],
      ampStackSignature: null,
      presetType: 'analog',
    };
  }

  const route = firmwareRouteStateFromPresetPayload(payload);
  const stacks = virtualStacksFromPresetPayload(payload);
  const allStackEntries = [...stacks.primary, ...stacks.secondary];
  const ampIdentities = allStackEntries.flatMap((entry) => (
    isRecord(entry) && entry.type === 'amp' ? [ampIdentity(entry)] : []
  ));
  const mixerAssignments = Object.values(mixerStateFromPresetPayload(payload).expressionAssignments ?? {});
  const expressionPedals = Array.from(new Set([
    ...mixerAssignments,
    ...expressionPedalsFromStack(allStackEntries),
  ])).filter((pedal): pedal is PresetExpressionPedal => pedal === 1 || pedal === 2).sort();
  const usesVirtualLoops = route?.virtualLoop1Enabled === true || route?.virtualLoop2Enabled === true;
  const hasVirtualStack = allStackEntries.length > 0;
  const metadata = isRecord(payload.metadata) ? payload.metadata : {};
  const uiState = isRecord(metadata.ui_state) ? metadata.ui_state : {};
  const editorVariant = uiState.editor_variant;

  return {
    usesVirtualLoops,
    usesMidi: compactMidiMessages(midiMessagesFromPreset(payload)).length > 0,
    recorderCapable: Boolean(route) && recorderAccessWarnings(presetName, route, recorderEnabledFromPreset(payload), recorderVirtualOnly(payload)).length === 0,
    expressionPedals,
    ampStackSignature: ampIdentities.length > 0 ? JSON.stringify(ampIdentities) : null,
    presetType: editorVariant === 'virtual-only'
      ? 'virtual'
      : hasVirtualStack || usesVirtualLoops
        ? 'combo'
        : 'analog',
  };
}

function finiteNonNegativeNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

/** Estimate how much of one JACK callback deadline this Guitarix lane consumes. */
export function guitarixDspUsagePercent(sample: GuitarixPerformanceSample): number | null {
  if (sample.available !== true) return null;
  const callbackUsecs = finiteNonNegativeNumber(sample.serialP999UpperBoundUsecs)
    ?? finiteNonNegativeNumber(sample.callbackP999Usecs);
  const explicitDeadlineUsecs = finiteNonNegativeNumber(sample.callbackDeadlineUsecs);
  const sampleRate = finiteNonNegativeNumber(sample.sampleRate);
  const bufferSize = finiteNonNegativeNumber(sample.bufferSize);
  const deadlineUsecs = explicitDeadlineUsecs && explicitDeadlineUsecs > 0
    ? explicitDeadlineUsecs
    : sampleRate && sampleRate > 0 && bufferSize
      ? (bufferSize * 1_000_000) / sampleRate
      : null;
  if (callbackUsecs !== null && deadlineUsecs !== null && deadlineUsecs > 0) {
    return (callbackUsecs / deadlineUsecs) * 100;
  }
  return finiteNonNegativeNumber(sample.cpuLoad);
}

export function guitarixPerformanceRows(
  response: HoustonApiResponse | null | undefined,
): GuitarixPerformanceSample[] {
  if (!response?.ok || !response.performance) return [];
  const outer = response.performance;
  const nested = outer.performance;
  const performance = isRecord(nested) ? nested : outer;
  return Array.isArray(performance.guitarixPerformance)
    ? performance.guitarixPerformance.filter((row): row is GuitarixPerformanceSample => isRecord(row))
    : [];
}

/** Return one static Jam estimate from the same two lane values shown in the VLE. */
export function averageGuitarixDspUsagePercent(
  response: HoustonApiResponse | null | undefined,
): number | null {
  const byName = new Map(
    guitarixPerformanceRows(response).map((row) => [String(row.name ?? '').trim().toUpperCase(), row]),
  );
  const values = ['VL1', 'VL2'].flatMap((name) => {
    const row = byName.get(name);
    const usage = row ? guitarixDspUsagePercent(row) : null;
    return usage === null ? [] : [usage];
  });
  return values.length > 0
    ? values.reduce((total, value) => total + value, 0) / values.length
    : null;
}
