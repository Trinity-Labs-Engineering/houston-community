import {
  EXPRESSION_ASSIGNMENTS_METADATA_KEY,
  normaliseExpressionAssignments,
  type MixerExpressionAssignments,
} from './presetExpressionAssignments';

export type MixerBusId = 'BUSA' | 'BUSB';
export type MixerChannelType = 'input' | 'loop' | 'master' | 'aux' | 'bus';
export type VirtualLoopId = 1 | 2;

export interface MixerChannel {
  id: number;
  strip_id?: string;
  name: string;
  level: number;
  db?: number;
  pan: number;
  mute: boolean;
  solo: boolean;
  phase?: boolean;
  type: MixerChannelType;
  bus?: MixerBusId;
}

export interface MixerStripDefinition {
  id: string;
  title: string;
  sourceIndex: number;
  type: MixerChannelType;
  bus?: MixerBusId;
  virtualLoop?: VirtualLoopId;
  kind: 'vl_input' | 'vl_output' | 'bus';
  minDb: number;
  maxDb: number;
  baselineDb: number;
}

export interface MixerStateSnapshot {
  channels: MixerChannel[];
  globalMuteEnabled: boolean;
  busBPhaseInvertEnabled: boolean;
  expressionAssignments: MixerExpressionAssignments;
}

export interface MixerAmpHeadChange {
  loop: VirtualLoopId;
  outputDb?: number;
  masterDb?: number;
}

export const MIXER_OBJECT_PATH = 'runtime-mixer.json';

export const MIXER_STRIPS: MixerStripDefinition[] = [
  {
    id: 'virtual-loop-in-1',
    title: 'VL-1 Input',
    sourceIndex: 0,
    type: 'loop',
    virtualLoop: 1,
    kind: 'vl_input',
    minDb: -32,
    maxDb: 0,
    baselineDb: 0,
  },
  {
    id: 'virtual-loop-in-2',
    title: 'VL-2 Input',
    sourceIndex: 1,
    type: 'loop',
    virtualLoop: 2,
    kind: 'vl_input',
    minDb: -32,
    maxDb: 0,
    baselineDb: 0,
  },
  {
    id: 'bus-a-gain',
    title: 'Bus A',
    sourceIndex: 2,
    type: 'bus',
    bus: 'BUSA',
    kind: 'bus',
    minDb: -60,
    maxDb: 0,
    baselineDb: 0,
  },
  {
    id: 'bus-b-gain',
    title: 'Bus B',
    sourceIndex: 3,
    type: 'bus',
    bus: 'BUSB',
    kind: 'bus',
    minDb: -60,
    maxDb: 0,
    baselineDb: 0,
  },
  {
    id: 'virtual-loop-out-1',
    title: 'VL-1 Master',
    sourceIndex: 4,
    type: 'loop',
    virtualLoop: 1,
    kind: 'vl_output',
    minDb: -10,
    maxDb: 0,
    baselineDb: 0,
  },
  {
    id: 'virtual-loop-out-2',
    title: 'VL-2 Master',
    sourceIndex: 5,
    type: 'loop',
    virtualLoop: 2,
    kind: 'vl_output',
    minDb: -10,
    maxDb: 0,
    baselineDb: 0,
  },
];

export const AMP_HEAD_MASTER_KEYS = ['master', 'amp.out_master'] as const;

export const VIRTUAL_LOOP_LINKED_INDICES = new Map<VirtualLoopId, number[]>([
  [1, [0, 4]],
  [2, [1, 5]],
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function clampMixerLevel(level: unknown): number {
  const parsed = Number(level);
  if (!Number.isFinite(parsed)) {
    return 0;
  }
  return Math.max(0, Math.min(100, Math.round(parsed)));
}

export function stripDbToLevel(strip: MixerStripDefinition, dbValue: unknown): number {
  const minDb = Math.min(strip.minDb, strip.maxDb);
  const maxDb = Math.max(strip.minDb, strip.maxDb);
  const parsed = Number(dbValue);
  const bounded = Math.max(minDb, Math.min(maxDb, Number.isFinite(parsed) ? parsed : strip.baselineDb));
  const span = maxDb - minDb;
  return span <= 0 ? 100 : Math.round(((bounded - minDb) / span) * 100);
}

export function levelToStripDb(strip: MixerStripDefinition, level: unknown): number {
  const clamped = clampMixerLevel(level);
  const value = strip.minDb + (clamped / 100) * (strip.maxDb - strip.minDb);
  return Math.round(value * 100) / 100;
}

export const ZERO_MIXER_FALLBACK_LEVELS = MIXER_STRIPS.map((strip) => stripDbToLevel(strip, strip.baselineDb));

export const DEFAULT_MIXER_CHANNELS: MixerChannel[] = MIXER_STRIPS.map((strip, index) => ({
  id: index + 1,
  strip_id: strip.id,
  name: strip.title,
  level: stripDbToLevel(strip, strip.baselineDb),
  db: strip.baselineDb,
  pan: 0,
  mute: false,
  solo: false,
  phase: false,
  type: strip.type,
  bus: strip.bus,
}));

export function createDefaultMixerChannels(): MixerChannel[] {
  return DEFAULT_MIXER_CHANNELS.map((channel) => ({ ...channel }));
}

function sourceChannelsFromMixerPayload(source: unknown): unknown[] | null {
  if (Array.isArray(source)) {
    return source;
  }
  if (!isRecord(source)) {
    return null;
  }
  if (Array.isArray(source.channels)) {
    return source.channels;
  }
  if (Array.isArray(source.mixerChannels)) {
    return source.mixerChannels;
  }
  if (Array.isArray(source.mixerSettings)) {
    return source.mixerSettings;
  }
  return null;
}

function compactMixerDataFromPayload(source: unknown): { levels: unknown[]; flags: number } | null {
  if (!isRecord(source) || !Array.isArray(source.data) || !Array.isArray(source.data[0])) {
    return null;
  }
  const flags = Number(source.data[1]);
  if (!Number.isInteger(flags) || flags < 0) {
    return null;
  }
  return {
    levels: source.data[0],
    flags,
  };
}

/**
 * Return the first actual mixer snapshot from a merged preset payload.
 *
 * Schema-2 preset merges expose a compact `mixer` dependency as well as
 * hydrated `mixerSettings`/`mixerChannels` compatibility projections.  The
 * compact dependency is still a record, but it does not have a `channels`
 * property, so callers must not select it solely with an object check.
 */
export function mixerPayloadFromPreset(source: unknown): unknown | undefined {
  if (Array.isArray(source)) {
    return source;
  }
  if (!isRecord(source)) {
    return undefined;
  }

  const candidates = [
    source.mixerState,
    source.mixer,
    source.mixerSettings,
    source.mixerChannels,
  ];
  return candidates.find(hasMixerStatePayload)
    ?? (hasDirectMixerStatePayload(source) ? source : undefined);
}

function hasDirectMixerStatePayload(source: unknown): boolean {
  if (Array.isArray(source)) {
    return true;
  }
  if (!isRecord(source)) {
    return false;
  }
  const metadata = isRecord(source.metadata) ? source.metadata : {};
  return (
    Array.isArray(source.channels) ||
    Array.isArray(source.mixerSettings) ||
    Array.isArray(source.mixerChannels) ||
    compactMixerDataFromPayload(source) !== null ||
    typeof source.global_mute === 'boolean' ||
    typeof source.globalMute === 'boolean' ||
    typeof source.globalMuteEnabled === 'boolean' ||
    typeof metadata.bus_b_phase_invert === 'boolean' ||
    typeof source.busBPhaseInvert === 'boolean' ||
    typeof source.busBPhaseInvertEnabled === 'boolean'
  );
}

export function hasMixerStatePayload(source: unknown): boolean {
  return mixerPayloadFromPreset(source) !== undefined;
}

export function normaliseMixerChannels(source?: unknown): MixerChannel[] {
  const isCurrentSchema = isRecord(source) && (
    source.schema_version === '2.0'
    || typeof source.globalMuteEnabled === 'boolean'
    || typeof source.busBPhaseInvertEnabled === 'boolean'
  );
  const sourceChannels = sourceChannelsFromMixerPayload(source);
  const sourceByStripId = new Map<string, Record<string, unknown>>();
  if (sourceChannels) {
    for (const channel of sourceChannels) {
      if (isRecord(channel) && typeof channel.strip_id === 'string') {
        sourceByStripId.set(channel.strip_id, channel);
      }
    }
  }

  return MIXER_STRIPS.map((strip, index) => {
    const fallback = DEFAULT_MIXER_CHANNELS[index];
    const rawCandidate = sourceByStripId.get(strip.id) ?? sourceChannels?.[strip.sourceIndex] ?? fallback;
    const raw = isRecord(rawCandidate) ? rawCandidate : {};
    const rawDb = Number(raw.db);
    // Legacy presets stored VL input levels on the former -10..+10 dB
    // Guitarix scale (0 dB was level 50). Prefer their explicit dB value so
    // the same preset becomes 0 dB/full-scale on the ALSA codec control.
    const level = !isCurrentSchema && strip.kind === 'vl_input' && Number.isFinite(rawDb)
      ? stripDbToLevel(strip, rawDb)
      : clampMixerLevel(raw.level ?? fallback.level);
    const db = isCurrentSchema
      ? levelToStripDb(strip, level)
      : Number.isFinite(rawDb)
      ? strip.kind === 'vl_input'
        ? Math.max(strip.minDb, Math.min(strip.maxDb, rawDb))
        : rawDb
      : levelToStripDb(strip, level);
    return {
      ...fallback,
      ...raw,
      id: index + 1,
      strip_id: strip.id,
      name: strip.title,
      level,
      db,
      pan: Number.isFinite(Number(raw.pan)) ? Number(raw.pan) : 0,
      mute: Boolean(raw.mute),
      solo: Boolean(raw.solo),
      phase: Boolean(raw.phase),
      type: strip.type,
      bus: strip.bus,
    };
  });
}

export function hasBusBPhaseInvert(channels: MixerChannel[]): boolean {
  return channels.some((channel) => channel.bus === 'BUSB' && Boolean(channel.phase));
}

export function mixerStateFromPayload(source?: unknown): MixerStateSnapshot {
  const compact = compactMixerDataFromPayload(source);
  const compactChannels = compact
    ? MIXER_STRIPS.map((strip, index) => {
        const level = clampMixerLevel(compact.levels[index] ?? DEFAULT_MIXER_CHANNELS[index]?.level);
        return {
          ...DEFAULT_MIXER_CHANNELS[index],
          level,
          db: levelToStripDb(strip, level),
          mute: Boolean(compact.flags & (1 << index)),
          solo: Boolean(compact.flags & (1 << (index + MIXER_STRIPS.length))),
          phase: strip.bus === 'BUSB' && Boolean(compact.flags & (1 << 13)),
        };
      })
    : null;
  const channels = compactChannels ?? normaliseMixerChannels(source);
  const sourceRecord = isRecord(source) ? source : {};
  const metadata = isRecord(sourceRecord.metadata) ? sourceRecord.metadata : {};
  const globalMuteEnabled =
    typeof sourceRecord.global_mute === 'boolean'
      ? sourceRecord.global_mute
      : typeof sourceRecord.globalMuteEnabled === 'boolean'
        ? sourceRecord.globalMuteEnabled
        : typeof sourceRecord.globalMute === 'boolean'
          ? sourceRecord.globalMute
          : compact
            ? Boolean(compact.flags & (1 << 12))
            : false;
  const busBPhaseInvertEnabled =
    typeof metadata.bus_b_phase_invert === 'boolean'
      ? metadata.bus_b_phase_invert
      : typeof sourceRecord.busBPhaseInvertEnabled === 'boolean'
        ? sourceRecord.busBPhaseInvertEnabled
        : typeof sourceRecord.busBPhaseInvert === 'boolean'
          ? sourceRecord.busBPhaseInvert
          : compact
            ? Boolean(compact.flags & (1 << 13))
            : hasBusBPhaseInvert(channels);
  const expressionAssignments = normaliseExpressionAssignments(
    metadata[EXPRESSION_ASSIGNMENTS_METADATA_KEY] ?? sourceRecord.expressionAssignments,
    new Set(MIXER_STRIPS.map((strip) => strip.id)),
  );

  return {
    channels,
    globalMuteEnabled,
    busBPhaseInvertEnabled,
    expressionAssignments,
  };
}

export function mixerStateFromPresetPayload(
  source: unknown,
  fallback?: unknown,
): MixerStateSnapshot {
  const mixerSource = mixerPayloadFromPreset(source);
  if (mixerSource !== undefined) {
    const sourceRecord = isRecord(source) ? source : {};
    const compactMixer = isRecord(sourceRecord.mixer) ? sourceRecord.mixer : {};
    if (Array.isArray(mixerSource) && compactMixer.schema_version === '2.0') {
      return mixerStateFromPayload({ ...compactMixer, channels: mixerSource });
    }
    return mixerStateFromPayload(mixerSource);
  }
  if (isRecord(fallback) && Array.isArray(fallback.channels)) {
    return mixerStateFromPayload({ ...fallback, schema_version: '2.0' });
  }
  return mixerStateFromPayload(fallback);
}

export function mixerPayloadFromState(
  state: Partial<MixerStateSnapshot> = {},
  options?: { name?: string; metadata?: Record<string, unknown> },
): Record<string, unknown> {
  // State produced by MixerPage already uses schema-2 levels. Mark the rich
  // wrapper accordingly so legacy dB migration cannot reinterpret a current
  // fader value while constructing the save payload.
  const channels = normaliseMixerChannels({
    schema_version: '2.0',
    channels: state.channels,
  });
  const busBPhaseInvertEnabled =
    typeof state.busBPhaseInvertEnabled === 'boolean'
      ? state.busBPhaseInvertEnabled
      : hasBusBPhaseInvert(channels);
  const metadata: Record<string, unknown> = {
    ...(options?.metadata ?? {}),
    bus_b_phase_invert: busBPhaseInvertEnabled,
  };
  const expressionAssignments = normaliseExpressionAssignments(
    state.expressionAssignments,
    new Set(MIXER_STRIPS.map((strip) => strip.id)),
  );
  if (Object.keys(expressionAssignments).length > 0) {
    metadata[EXPRESSION_ASSIGNMENTS_METADATA_KEY] = expressionAssignments;
  } else {
    delete metadata[EXPRESSION_ASSIGNMENTS_METADATA_KEY];
  }
  return {
    name: options?.name ?? 'Runtime Mixer',
    type: 'Mixer',
    schema_version: '2.0',
    channels,
    global_mute: Boolean(state.globalMuteEnabled),
    metadata,
  };
}

export function mixerChannelsFromZeroFallback(previous?: MixerChannel[]): MixerChannel[] {
  const normalisedPrevious = normaliseMixerChannels(previous);
  return MIXER_STRIPS.map((strip, index) => {
    const level = ZERO_MIXER_FALLBACK_LEVELS[index] ?? 0;
    return {
      ...normalisedPrevious[index],
      id: index + 1,
      strip_id: strip.id,
      name: strip.title,
      level,
      db: levelToStripDb(strip, level),
      pan: 0,
      mute: false,
      solo: false,
      phase: false,
      type: strip.type,
      bus: strip.bus,
    };
  });
}

export function updateVirtualLoopMuteInMixerChannels(
  source: unknown,
  loop: VirtualLoopId,
  enabled: boolean,
): MixerChannel[] {
  const targetIndices = VIRTUAL_LOOP_LINKED_INDICES.get(loop) ?? [];
  return normaliseMixerChannels(source).map((channel, index) => (
    targetIndices.includes(index)
      ? { ...channel, mute: !enabled, solo: enabled ? channel.solo : false }
      : channel
  ));
}

export function virtualLoopEnabledFromMixerChannels(source: unknown, loop: VirtualLoopId): boolean {
  const targetIndices = VIRTUAL_LOOP_LINKED_INDICES.get(loop) ?? [];
  const channels = normaliseMixerChannels(source);
  if (!targetIndices.length) {
    return true;
  }
  return !targetIndices.some((index) => Boolean(channels[index]?.mute));
}

export function virtualLoopEnabledFromFirmwarePayload(
  source: unknown,
  loop: VirtualLoopId,
): boolean | null {
  if (!isRecord(source)) {
    return null;
  }
  const applied = isRecord(source.applied) ? source.applied : null;
  const routeState = isRecord(source.routeState) ? source.routeState : null;
  const routeStateApplied = routeState && isRecord(routeState.applied) ? routeState.applied : null;
  for (const candidate of [applied?.effectiveVirtualRoute, source.effectiveVirtualRoute, routeStateApplied?.effectiveVirtualRoute]) {
    if (isRecord(candidate)) {
      const position = candidate[loop === 1 ? 'v1' : 'v2'];
      if (typeof position === 'number' && Number.isInteger(position) && position >= 0 && position <= 6) {
        return position !== 0;
      }
    }
  }
  const routeIovCandidates = [
    applied?.routeIov,
    source.routeIov,
    routeStateApplied?.routeIov,
  ];
  const routeIov = routeIovCandidates
    .filter((value) => value !== null && value !== undefined)
    .map((value) => Number(value))
    .find((value) => Number.isInteger(value));
  if (routeIov === undefined) {
    return null;
  }
  const bypassMask = loop === 1 ? 0x08 : 0x02;
  return (routeIov & bypassMask) === 0;
}

export function targetIndicesForMixerStrip(strip: MixerStripDefinition): number[] {
  if (strip.virtualLoop) {
    return VIRTUAL_LOOP_LINKED_INDICES.get(strip.virtualLoop) ?? [strip.sourceIndex];
  }
  return [strip.sourceIndex];
}

function readNumericParam(parameters: Record<string, unknown> | undefined, keys: readonly string[]): number | null {
  if (!parameters) {
    return null;
  }
  for (const key of keys) {
    const value = Number(parameters[key]);
    if (Number.isFinite(value)) {
      return value;
    }
  }
  return null;
}

export function ampHeadMixerMasterDbFromParameters(parameters: Record<string, unknown> | undefined): number | null {
  return readNumericParam(parameters, AMP_HEAD_MASTER_KEYS);
}

export function updateMixerChannelsFromAmpHead(
  source: unknown,
  loop: VirtualLoopId,
  values: { masterDb?: number | null },
): MixerChannel[] {
  const channels = normaliseMixerChannels(source);
  const outputStrip = MIXER_STRIPS.find((strip) => strip.virtualLoop === loop && strip.kind === 'vl_output');

  return channels.map((channel, index) => {
    const strip = MIXER_STRIPS[index];
    if (!strip) {
      return channel;
    }
    if (outputStrip && strip.id === outputStrip.id && typeof values.masterDb === 'number' && Number.isFinite(values.masterDb)) {
      return {
        ...channel,
        level: stripDbToLevel(strip, values.masterDb),
        db: Math.round(values.masterDb * 100) / 100,
      };
    }
    return channel;
  });
}

export function isAmpHeadMasterParamKey(paramName: string): boolean {
  return AMP_HEAD_MASTER_KEYS.includes(paramName as typeof AMP_HEAD_MASTER_KEYS[number]);
}

export function mixerRouteTargetsFromState(mixerState: MixerStateSnapshot, busBForcedMuted = false): {
  bus: 'a' | 'b';
  attenuationDb: number;
  mute: boolean;
}[] {
  return MIXER_STRIPS
    .filter((strip) => strip.type === 'bus' && (strip.bus === 'BUSA' || strip.bus === 'BUSB'))
    .map((strip) => {
      const channel = mixerState.channels[strip.sourceIndex];
      const channelDb = Number(channel?.db);
      const db = Number.isFinite(channelDb) ? channelDb : levelToStripDb(strip, channel?.level ?? 0);
      return {
        bus: strip.bus === 'BUSA' ? 'a' : 'b',
        attenuationDb: Math.round(Math.max(0, -db) * 100) / 100,
        mute: Boolean(channel?.mute) || (busBForcedMuted && strip.bus === 'BUSB'),
      };
    });
}

export function virtualMixerLevelsFromState(mixerState: MixerStateSnapshot): {
  stripId: string;
  level: number;
}[] {
  return MIXER_STRIPS
    .filter((strip) => strip.type !== 'bus')
    .map((strip) => ({
      stripId: strip.id,
      level: mixerState.channels[strip.sourceIndex]?.level ?? 0,
    }));
}
