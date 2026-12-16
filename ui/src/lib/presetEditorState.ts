import { INPUT_GATE } from './loopInputGate';
import { migrateArtemisEq } from './artemisEqMigration';
import { getGTXCabModel, FLAT_CAB_TONE, GTX_CAB_CONTROLS, migrateCabControls } from '../components/views/models/virtual-stack/gtxCabModels';
import { repairDigitalDelayDefaults } from './digitalDelayDefaults';
import { migrateTempoControls } from './tempoControlMigration';
import { refreshModulationDefinitions } from './modulationControls';
import { refreshDelayDefinitions } from './delayControls';
import { loadMyPedalboardState } from './myPedalboardStorage';
import type { FirmwareRouteState, PresetFirmwareSettings } from './houstonApi';
import { loadPresetVirtualPositions, type PresetVirtualPositions } from './presetVirtualLayout';
import { loadVirtualSplits, storedVirtualSplits } from './virtualSplits';
import {
  PEDAL_BY_ID,
  PEDAL_BY_NAME,
  AMP_PARAMETER_DEFS,
  AMP_UTILITY_PEDAL_TEMPLATE,
  organiseVirtualPedalLibrary,
  virtualPedalDisplayName,
} from './presetPedalCatalog';
import { loadColorPaletteConfig, normaliseHexColor } from './colorPalettes';
import {
  buildAmpUtilityInstanceId,
  buildAmpUtilityMetadata,
  composeVirtualStack,
  isAmpUtilityPedal,
  splitVirtualStack,
} from './ampUtilityPedal';
import { mixerPayloadFromState } from './runtimeMixerState';
import type { Pedal, PedalParameterDefinition } from '../components/views/models/virtual-stack/types';
import { isShippableVirtualPedalCategory } from './virtualPedalCategories';
import routeSlotMapping from '../../../models/objects/base/lib/fw_states/mapping.json';

const routeSlotsByStateCode = new Map(
  Object.entries(routeSlotMapping).map(([index, code]) => [code, parseInt(index, 2) + 1]),
);

export function routeSlotsFromStateCode(stateCode: string): number {
  const slots = routeSlotsByStateCode.get(stateCode);
  if (slots === undefined) throw new Error(`Unsupported firmware slot state: ${stateCode}`);
  return slots;
}

export type BusId = 'A' | 'B';
export type InputChannel = 1 | 2;
export type OutputChannel = InputChannel | 'MIX';
export type OutputBasePair = 'BUSA/BUSB' | 'BUSB/BUSA';
export type OutputSource = 'BUSA' | 'BUSB' | 'MIX';
export type OutputSourceRouting = Record<InputChannel, OutputSource>;
export type ControlOutputId = 1 | 2;
export type ControlOutputStates = Record<ControlOutputId, boolean>;

const OUTPUT_CHANNEL_CYCLE: readonly OutputChannel[] = [1, 2, 'MIX'];
const OUTPUT_SOURCE_CYCLE: readonly OutputSource[] = ['BUSA', 'BUSB', 'MIX'];

/**
 * Cycle one physical output through Path A, Path B, and MIX. An occupied direct
 * path is skipped so only BUS SWAP exchanges the two direct output sources.
 */
export function nextOutputSourceRouting(
  routing: OutputSourceRouting,
  output: InputChannel,
): OutputSourceRouting {
  const otherOutput: InputChannel = output === 1 ? 2 : 1;
  const currentIndex = OUTPUT_SOURCE_CYCLE.indexOf(routing[output]);

  for (let offset = 1; offset <= OUTPUT_SOURCE_CYCLE.length; offset += 1) {
    const nextSource = OUTPUT_SOURCE_CYCLE[
      (currentIndex + offset + OUTPUT_SOURCE_CYCLE.length) % OUTPUT_SOURCE_CYCLE.length
    ];
    if (nextSource === 'MIX' || routing[otherOutput] === 'MIX' || nextSource !== routing[otherOutput]) {
      return {
        ...routing,
        [output]: nextSource,
      };
    }
  }

  return routing;
}

/** Swap the complete left/right physical-output selections. */
export function swapOutputSourceRouting(routing: OutputSourceRouting): OutputSourceRouting {
  return {
    1: routing[2],
    2: routing[1],
  };
}

/**
 * The hardware cannot send both buses exclusively to the same physical output.
 * MIX is legal on either (or both) buses because it represents both outputs.
 */
export function isLegalBusOutputRouting(routing: Record<BusId, OutputChannel>): boolean {
  return routing.A === 'MIX' || routing.B === 'MIX' || routing.A !== routing.B;
}

/**
 * Older preset metadata could contain L/L or R/R. Keep the first bus stable and
 * move the second bus to the complementary output before exposing it in the UI.
 */
export function normaliseBusOutputRouting(
  routing: Record<BusId, OutputChannel>,
): Record<BusId, OutputChannel> {
  if (isLegalBusOutputRouting(routing)) {
    return routing;
  }
  return {
    A: routing.A,
    B: routing.A === 1 ? 2 : 1,
  };
}

/** Cycle one bus only through choices that keep the two-bus pair legal. */
export function nextBusOutputRouting(
  routing: Record<BusId, OutputChannel>,
  bus: BusId,
): Record<BusId, OutputChannel> {
  const current = routing[bus];
  const otherBus: BusId = bus === 'A' ? 'B' : 'A';
  const currentIndex = OUTPUT_CHANNEL_CYCLE.indexOf(current);

  for (let offset = 1; offset <= OUTPUT_CHANNEL_CYCLE.length; offset += 1) {
    const candidate = OUTPUT_CHANNEL_CYCLE[
      (currentIndex + offset + OUTPUT_CHANNEL_CYCLE.length) % OUTPUT_CHANNEL_CYCLE.length
    ];
    if (candidate === 'MIX' || routing[otherBus] === 'MIX' || candidate !== routing[otherBus]) {
      return { ...routing, [bus]: candidate };
    }
  }

  return routing;
}

/** Swap the complete Bus A/Bus B output configuration without changing it. */
export function swapBusOutputRouting(
  routing: Record<BusId, OutputChannel>,
): Record<BusId, OutputChannel> {
  return {
    A: routing.B,
    B: routing.A,
  };
}

export interface SlotDragItem extends Pedal {
  sourceBus: BusId;
  sourceIndex: number;
}

export interface LoopDrawerItem {
  loopId: string;
  pedal: Pedal | null;
}

export interface LoopDrawerDragItem {
  loopId: string;
  pedal: Pedal | null;
}

export const LOOP_IDS = ['L1', 'L2', 'L3', 'L4', 'L5'] as const;
export const FIXED_LOOP_IDS = ['L6', 'L7'] as const;
export const MAX_MOVABLE_VIRTUAL_PEDALS = 5;
export const MAX_MOVABLE_STACK_SIZE = 12;

export const PRESET_COLOR_OPTIONS = Array.from(new Set(loadColorPaletteConfig().preset));

export const DEFAULT_PRESET_NAME = 'New Preset';
export const DEFAULT_ROUTE_IOV = 0x5A;
const VIRTUAL_PEDAL_DERIVED_METADATA_KEYS = new Set([
  'category_source',
  'family',
  'image_aspect_ratio',
  'image_knob_positions',
  'image_knob_size',
  'image_trim_color',
  'model_name',
]);
export const ROUTE_IOV_VL1_BYPASS = 0x08;
export const ROUTE_IOV_VL2_BYPASS = 0x02;
export const ROUTE_MISC_L6_BYPASS = 0x10;
export const ROUTE_MISC_L7_BYPASS = 0x20;
export const ROUTE_MISC_L1_PHYSICAL_BYPASS = 0x40;
export const ROUTE_MISC_L2_PHYSICAL_BYPASS = 0x80;
export const ROUTE_MISC_VALID_MASK = 0xF3;
export const DEFAULT_OUTPUT_BASE_PAIR: OutputBasePair = 'BUSA/BUSB';

export function normaliseControlOutputStates(value: unknown): ControlOutputStates {
  if (Array.isArray(value)) {
    return {
      1: value[0] === true,
      2: value[1] === true,
    };
  }

  const source = typeof value === 'object' && value !== null
    ? value as Record<string, unknown>
    : {};
  return {
    1: source['1'] === true,
    2: source['2'] === true,
  };
}

/** Resolve the saved relay state for a preset; missing legacy values default open. */
export function controlOutputStatesFromPresetPayload(source: Record<string, unknown>): ControlOutputStates {
  const metadata = isRecord(source.metadata) ? source.metadata : {};
  const uiState = isRecord(metadata.ui_state) ? metadata.ui_state : {};
  return normaliseControlOutputStates(uiState.control_outputs ?? metadata.control_outputs);
}

/**
 * Return the preset's input-buffer setting.  ``null`` deliberately means the
 * field was absent: old presets predate per-preset buffers and must retain the
 * currently selected hardware state when recalled.
 */
export function inputBuffersDisabledFromPresetPayload(source: Record<string, unknown>): boolean | null {
  const metadata = isRecord(source.metadata) ? source.metadata : {};
  const uiState = isRecord(metadata.ui_state) ? metadata.ui_state : {};
  const value = uiState.input_buffers_disabled ?? metadata.input_buffers_disabled;
  return typeof value === 'boolean' ? value : null;
}

export function presetFirmwareSettingsFromPayload(source: Record<string, unknown>): PresetFirmwareSettings {
  const disabled = inputBuffersDisabledFromPresetPayload(source);
  return disabled === null ? {} : { inputBuffersDisabled: disabled };
}

export function fixedLoopActiveToHoustonBypassState(pedal: Pedal | null | undefined): boolean {
  // Houston's L6/L7 route bits are active-low relative to the editor's
  // `active` flag: true keeps the fixed loop engaged.
  return Boolean(pedal) && pedal.active !== false;
}

export function fixedLoopActiveFromHoustonBypassState(value: boolean | undefined): boolean | undefined {
  return typeof value === 'boolean' ? value : undefined;
}

export const createDefaultMixerState = () => mixerPayloadFromState();

export const createDefaultMidiState = () => ({
  input_port: '',
  output_port: '',
  listen_channel: 1,
  program_change: null,
  bindings: [],
  metadata: {},
});

export function isDefaultPresetName(name: string): boolean {
  return name.trim().toLowerCase() === DEFAULT_PRESET_NAME.toLowerCase();
}

export function isPlaceholderPresetPath(path: string | null | undefined): boolean {
  if (!path) {
    return false;
  }

  const normalised = path.replace(/\\/g, '/').toLowerCase();
  const fileName = normalised.split('/').pop() ?? normalised;
  return /^new-preset(?:-\d+)?\.json$/.test(fileName);
}

export function nextPresetColor(currentColor: string): string {
  const index = PRESET_COLOR_OPTIONS.indexOf(normaliseHexColor(currentColor));
  if (index === -1) {
    return PRESET_COLOR_OPTIONS[0];
  }
  return PRESET_COLOR_OPTIONS[(index + 1) % PRESET_COLOR_OPTIONS.length];
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function normaliseShape(shape: unknown): Pedal['shape'] {
  if (shape === 'square' || shape === 'circle' || shape === 'rectangle' || shape === 'rounded') {
    return shape;
  }
  return 'rounded';
}

function normaliseParameters(value: unknown): { [key: string]: number } | undefined {
  if (!isRecord(value)) {
    return undefined;
  }

  const normalised = Object.entries(value).reduce((acc, [key, rawValue]) => {
    const parsed = Number(rawValue);
    if (Number.isFinite(parsed)) {
      acc[key] = parsed;
    }
    return acc;
  }, {} as { [key: string]: number });

  return Object.keys(normalised).length > 0 ? normalised : undefined;
}

function normaliseParameterDefinitions(value: unknown): PedalParameterDefinition[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }

  const normalised: PedalParameterDefinition[] = [];
  const seen = new Set<string>();

  value.forEach((entry, index) => {
    if (!isRecord(entry)) {
      return;
    }

    const rawKey =
      typeof entry.key === 'string' && entry.key.trim()
        ? entry.key.trim()
        : typeof entry.display_name === 'string' && entry.display_name.trim()
          ? entry.display_name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_')
          : `param_${index + 1}`;

    let key = rawKey;
    let suffix = 2;
    while (seen.has(key)) {
      key = `${rawKey}_${suffix}`;
      suffix += 1;
    }
    seen.add(key);

    const minRaw = Number(entry.min ?? entry.min_val ?? 0);
    const maxRaw = Number(entry.max ?? entry.max_val ?? 1);
    const min = Number.isFinite(minRaw) ? minRaw : 0;
    const max = Number.isFinite(maxRaw) ? maxRaw : 1;
    const label =
      typeof entry.display_name === 'string' && entry.display_name.trim()
        ? entry.display_name.trim()
        : typeof entry.label === 'string' && entry.label.trim()
          ? entry.label.trim()
          : key;

    normalised.push({
      key,
      label,
      display_name: label,
      gtx_name: typeof entry.gtx_name === 'string' ? entry.gtx_name : undefined,
      min,
      max,
      pot_type: typeof entry.pot_type === 'string' ? entry.pot_type : undefined,
      step: (() => {
        const parsed = Number(entry.step);
        if (typeof entry.pot_type !== 'string') {
          return undefined;
        }
        const normalisedType = entry.pot_type.trim().toLowerCase();
        if (normalisedType !== 'stepped pot' && normalisedType !== 'integer pot') {
          return undefined;
        }
        return Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
      })(),
    });
  });

  return normalised.length > 0 ? normalised : undefined;
}

export function clampParameterValue(value: number, min: number, max: number): number {
  const low = Math.min(min, max);
  const high = Math.max(min, max);
  return Math.max(low, Math.min(high, value));
}

function isTogglePotType(potType?: string): boolean {
  return String(potType || '').trim().toLowerCase() === 'toggle';
}

function isSteppedPotType(potType?: string): boolean {
  const normalised = String(potType || '').trim().toLowerCase();
  return normalised === 'stepped pot' || normalised === 'integer pot';
}

function defaultStepValue(potType?: string, step?: number): number | undefined {
  if (!isSteppedPotType(potType)) {
    return undefined;
  }
  const parsed = Math.abs(Number(step));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
}

function normaliseParameterValue(value: number, min: number, max: number, potType?: string, step?: number): number {
  const bounded = clampParameterValue(value, min, max);
  if (!isTogglePotType(potType)) {
    const stepSize = defaultStepValue(potType, step);
    if (!stepSize) {
      return bounded;
    }

    const low = Math.min(min, max);
    const steppedIndex = Math.round((bounded - low) / stepSize);
    return clampParameterValue(low + (steppedIndex * stepSize), min, max);
  }

  const low = Math.min(min, max);
  const high = Math.max(min, max);
  const threshold = low + ((high - low) / 2);
  return bounded >= threshold ? high : low;
}

function defaultParameterValue(min: number, max: number, potType?: string, step?: number): number {
  const fallback = isTogglePotType(potType) ? Math.min(min, max) : min + ((max - min) / 2);
  return normaliseParameterValue(fallback, min, max, potType, step);
}

function ensureParameterDefinitions(
  parameters: { [key: string]: number } | undefined,
  definitions: PedalParameterDefinition[] | undefined,
): PedalParameterDefinition[] | undefined {
  if (definitions && definitions.length > 0) {
    return definitions;
  }
  if (!parameters) {
    return undefined;
  }

  const fallback = Object.keys(parameters).map((key) => ({
    key,
    label: key,
    display_name: key,
    min: 0,
    max: 1,
  }));
  return fallback.length > 0 ? fallback : undefined;
}

function applyParameterDefinitions(
  parameters: { [key: string]: number } | undefined,
  definitions: PedalParameterDefinition[] | undefined,
  splitAmp = false,
): { [key: string]: number } | undefined {
  const source = parameters ? { ...parameters } : {};
  if (!definitions || definitions.length === 0) {
    return Object.keys(source).length > 0 ? source : undefined;
  }

  const normalised: { [key: string]: number } = {};
  const tokenise = (value: string | undefined) => String(value ?? '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '');
  const tokenValues = Object.entries(source).reduce((values, [key, value]) => {
    const token = tokenise(key);
    if (token) {
      values.set(token, value);
    }
    return values;
  }, new Map<string, number>());
  const stageKeys = splitAmp ? new Set(definitions.map(definition => tokenise(definition.key))) : undefined;
  definitions.forEach((definition) => {
    const key = tokenise(definition.key);
    const candidates = [
      definition.gtx_name,
      definition.gtx_name?.split('.').pop(),
      definition.key,
      definition.label,
      definition.display_name,
    ];
    let exact: number | undefined;
    let alias: number | undefined;
    for (const name of candidates) {
      if (!name) continue;
      const token = tokenise(name);
      // In a split amp, "gain" belongs to the head even when ir_gain is absent.
      if (stageKeys?.has(token) && token !== key) continue;
      if (typeof source[name] === 'number') {
        exact = source[name];
        break;
      }
      alias ??= tokenValues.get(token);
    }
    const rawValue = exact ?? alias ?? defaultParameterValue(
      definition.min,
      definition.max,
      definition.pot_type,
      definition.step,
    );
    normalised[definition.key] = normaliseParameterValue(
      rawValue,
      definition.min,
      definition.max,
      definition.pot_type,
      definition.step,
    );
  });
  return normalised;
}

function cloneAmpUtilityPedalTemplate(amp?: Pedal | null): Pedal | null {
  if (!AMP_UTILITY_PEDAL_TEMPLATE) {
    return null;
  }

  return {
    ...AMP_UTILITY_PEDAL_TEMPLATE,
    enabled: true,
    parameters: AMP_UTILITY_PEDAL_TEMPLATE.parameters ? { ...AMP_UTILITY_PEDAL_TEMPLATE.parameters } : undefined,
    parameterDefs: AMP_UTILITY_PEDAL_TEMPLATE.parameterDefs
      ? AMP_UTILITY_PEDAL_TEMPLATE.parameterDefs.map((definition) => ({ ...definition }))
      : undefined,
    instanceId: buildAmpUtilityInstanceId(amp),
    metadata: buildAmpUtilityMetadata(
      isRecord(AMP_UTILITY_PEDAL_TEMPLATE.metadata) ? { ...AMP_UTILITY_PEDAL_TEMPLATE.metadata } : undefined,
    ),
  };
}

function mergeAmpUtilityPedals(candidates: Pedal[], amp: Pedal | null): Pedal | null {
  if (!amp) {
    return null;
  }

  const template = cloneAmpUtilityPedalTemplate(amp);
  if (!template && candidates.length === 0) {
    return null;
  }

  const fallback = candidates[0];
  const parameterDefs = template?.parameterDefs
    ?? fallback?.parameterDefs?.map((definition) => ({ ...definition }))
    ?? undefined;
  const parameters = {
    ...(template?.parameters ?? {}),
    ...candidates.reduce<Record<string, number>>((acc, pedal) => {
      Object.assign(acc, pedal.parameters ?? {});
      return acc;
    }, {}),
  };
  const metadata = buildAmpUtilityMetadata({
    ...(template?.metadata && isRecord(template.metadata) ? template.metadata : {}),
    ...candidates.reduce<Record<string, unknown>>((acc, pedal) => {
      if (isRecord(pedal.metadata)) {
        Object.assign(acc, pedal.metadata);
      }
      return acc;
    }, {}),
  });

  return {
    ...(template ?? fallback),
    id: template?.id ?? fallback?.id ?? 'rig-amp-controls',
    name: template?.name ?? fallback?.name ?? 'Amp Controls',
    type: template?.type ?? fallback?.type ?? 'rig',
    color: template?.color ?? fallback?.color ?? 'from-stone-500 to-stone-700',
    shape: template?.shape ?? fallback?.shape ?? 'rounded',
    enabled: true,
    parameters: Object.keys(parameters).length > 0 ? parameters : undefined,
    parameterDefs,
    instanceId: candidates.find((pedal) => typeof pedal.instanceId === 'string' && pedal.instanceId.trim())?.instanceId
      ?? template?.instanceId
      ?? buildAmpUtilityInstanceId(amp),
    metadata,
  };
}

function normalisePrimaryVirtualStack(stack: Pedal[]): Pedal[] {
  const { pedalStack, ampInStack, inputGate } = splitVirtualStack(stack);
  const utilityCandidates = stack.filter((pedal) => pedal.type !== 'amp' && isAmpUtilityPedal(pedal));
  const ampUtilityPedal = mergeAmpUtilityPedals(utilityCandidates, ampInStack);
  return composeVirtualStack(pedalStack, ampInStack, ampUtilityPedal, inputGate);
}

function normaliseKnobArray(value: unknown): { [key: string]: number } | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }

  const normalised = value.reduce((acc, entry) => {
    if (!isRecord(entry) || typeof entry.label !== 'string') {
      return acc;
    }

    const raw = Number(entry.value);
    if (!Number.isFinite(raw)) {
      return acc;
    }

    acc[entry.label.toLowerCase()] = Math.max(0, Math.min(1, raw / 100));
    return acc;
  }, {} as { [key: string]: number });

  return Object.keys(normalised).length > 0 ? normalised : undefined;
}

function resolvePedalTemplate(id: unknown, name: unknown): Pedal | undefined {
  if (typeof id === 'string') {
    const byId = PEDAL_BY_ID.get(id);
    if (byId) {
      return byId;
    }
  }

  if (typeof name === 'string') {
    return PEDAL_BY_NAME.get(name.toLowerCase());
  }

  return undefined;
}

function compactVirtualPedalMetadata(pedal: Pedal): Record<string, unknown> | undefined {
  const metadata = isRecord(pedal.metadata) ? pedal.metadata : {};
  const compact = Object.entries(metadata).reduce<Record<string, unknown>>((acc, [key, value]) => {
    if (
      key === 'color' ||
      key === 'enabled' ||
      key === 'parameter_defs' ||
      VIRTUAL_PEDAL_DERIVED_METADATA_KEYS.has(key)
    ) {
      return acc;
    }
    if (key === 'source_id' && typeof value === 'string' && value.trim() === pedal.id) {
      return acc;
    }
    acc[key] = value;
    return acc;
  }, {});

  return Object.keys(compact).length > 0 ? compact : undefined;
}

function resolveHardwarePedalActive(
  source: Record<string, unknown>,
  metadata: Record<string, unknown>,
  defaultActive = true,
  includeLegacyActive = true,
): boolean {
  const rawBypassed = source.bypassed ?? metadata.bypassed;
  if (typeof rawBypassed === 'boolean') {
    return !rawBypassed;
  }

  const rawEnabled = source.enabled ?? metadata.enabled;
  if (typeof rawEnabled === 'boolean') {
    return rawEnabled;
  }

  if (includeLegacyActive) {
    const rawActive = source.active ?? metadata.active;
    if (typeof rawActive === 'boolean') {
      return rawActive;
    }
  }

  return defaultActive;
}

export function toStoredPedal(source: unknown, fallbackId: string, loopId?: string): Pedal | null {
  if (!isRecord(source)) {
    return null;
  }

  const metadata = isRecord(source.metadata) ? source.metadata : {};
  const name = typeof source.name === 'string' && source.name.trim() ? source.name : fallbackId;
  const sourceId = typeof metadata.source_id === 'string' && metadata.source_id.trim()
    ? metadata.source_id.trim()
    : typeof source.id === 'string' && source.id.trim()
      ? source.id.trim()
      : fallbackId;
  const template = resolvePedalTemplate(source.id, name);
  const parameterDefs = ensureParameterDefinitions(
    undefined,
    normaliseParameterDefinitions(source.parameter_defs) ??
    normaliseParameterDefinitions(source.parameterDefs) ??
    template?.parameterDefs,
  );
  const parameters = applyParameterDefinitions(
    normaliseParameters(source.parameters) ??
    normaliseKnobArray(source.knobs) ??
    (template?.parameters ? { ...template.parameters } : undefined),
    parameterDefs,
  );

  return {
    // Physical pedal identity belongs to the shared real-pedal library. Loop
    // placement is carried separately and must not leak into the library id.
    id: sourceId,
    name,
    type: typeof source.type === 'string' && source.type.trim() ? source.type : template?.type ?? 'effect',
    color: normaliseHexColor(source.color, template?.color ?? '#52525B'),
    shape: normaliseShape(source.shape ?? template?.shape),
    active: resolveHardwarePedalActive(source, metadata, true, false),
    parameters,
    parameterDefs,
    loopId,
  };
}

export function loadLoopDrawerItemsFromStorage(): LoopDrawerItem[] {
  const loops = LOOP_IDS.map((loopId) => ({ loopId, pedal: null as Pedal | null }));
  const assignPedal = (loopIndex: number, source: unknown, fallbackId: string) => {
    const loopId = LOOP_IDS[loopIndex];
    const pedal = toStoredPedal(source, fallbackId, loopId);
    if (!pedal || pedal.type === 'amp') {
      return;
    }
    loops[loopIndex] = { loopId, pedal };
  };

  const stored = loadMyPedalboardState();
  if (!stored) {
    return loops;
  }

  if (Array.isArray(stored.slots)) {
    stored.slots.slice(0, 5).forEach((entry, index) => {
      assignPedal(index, entry, `slot-${index + 1}`);
    });
  }

  return loops;
}

export function loadFixedLoopSlotsFromStorage(): (Pedal | null)[] {
  const fixedSlots = Array.from({ length: FIXED_LOOP_IDS.length }, () => null as Pedal | null);
  const assignPedal = (slotIndex: number, source: unknown, fallbackId: string) => {
    const loopId = FIXED_LOOP_IDS[slotIndex];
    const pedal = toStoredPedal(source, fallbackId, loopId);
    if (!pedal || pedal.type === 'amp') {
      return;
    }
    fixedSlots[slotIndex] = pedal;
  };

  const stored = loadMyPedalboardState();
  if (!stored) {
    return fixedSlots;
  }

  if (Array.isArray(stored.fixedSlots)) {
    stored.fixedSlots.slice(0, FIXED_LOOP_IDS.length).forEach((entry, index) => {
      assignPedal(index, entry, `fixed-slot-${index + 1}`);
    });
  }

  return fixedSlots;
}

function extractPedalEntries(source: unknown): Record<string, unknown>[] {
  if (Array.isArray(source)) {
    return source.filter(isRecord);
  }

  if (isRecord(source) && Array.isArray(source.pedals)) {
    return source.pedals.filter(isRecord);
  }

  return [];
}

function hydrateVirtualPedal(source: unknown, index: number): Pedal | null {
  if (!isRecord(source)) {
    return null;
  }
  source = migrateArtemisEq(source);
  if (!isRecord(source)) return null;

  let metadata = isRecord(source.metadata) ? source.metadata : {};
  // Compact stacks omit source_id when it matches id. Resolve both identities
  // before the display name, which may be a NAM capture (or another effect's name).
  const template = source.id === INPUT_GATE.id ? INPUT_GATE : resolvePedalTemplate(metadata.source_id, undefined)
    ?? resolvePedalTemplate(source.id, source.name);
  const savedType = typeof source.type === 'string' ? source.type : undefined;
  const genericType = !savedType || ['virtual', 'virtualpedal', 'houstonobject'].includes(savedType.toLowerCase());
  const inferredType = genericType && template?.type === 'wah' ? 'wah' : savedType ?? template?.type;
  let parameterDefs = ensureParameterDefinitions(
    undefined,
    normaliseParameterDefinitions(source.parameter_defs) ??
    normaliseParameterDefinitions(metadata.parameter_defs) ??
    normaliseParameterDefinitions(source.parameterDefs) ??
    template?.parameterDefs ??
    (inferredType === 'amp' ? AMP_PARAMETER_DEFS : undefined),
  );
  let parameters = normaliseParameters(source.parameters) ??
    normaliseParameters(source.params) ??
    (template?.parameters ? { ...template.parameters } : undefined);

  const stages = metadata.amp_stage_config;
  const ir = isRecord(stages) && isRecord(stages.ir) ? stages.ir : undefined;
  if (inferredType === 'amp' && ir && getGTXCabModel(ir.modelId)) {
    // Compact stacks omit model-specific definitions. Restore them before
    // reducing the saved values to the controls the editor will send back.
    parameterDefs = [
      ...(parameterDefs ?? []).filter(definition => !definition.gtx_name?.startsWith('cab.')),
      ...GTX_CAB_CONTROLS,
    ];
    const controls = migrateCabControls(normaliseParameters(ir.controls));
    parameters = migrateCabControls(parameters);
    for (const { key, default: defaultValue } of GTX_CAB_CONTROLS) {
      parameters[key] ??= controls[key] ?? defaultValue;
    }
  }

  ({ parameterDefs, parameters, metadata } = migrateTempoControls(parameterDefs, parameters, metadata));
  // Earlier Percolator presets stored the fixed variant as a hidden control.
  if (parameterDefs?.some(def => def.gtx_name === 'audition_percolator.version' && def.hidden)) {
    parameterDefs = parameterDefs.map(def => def.gtx_name === 'audition_percolator.version'
      ? { ...def, label: 'Mode', display_name: 'Mode', hidden: false } : def);
  }
  parameterDefs = refreshModulationDefinitions(parameterDefs);
  parameterDefs = refreshDelayDefinitions(parameterDefs);
  parameters = repairDigitalDelayDefaults(parameterDefs, parameters);
  parameters = applyParameterDefinitions(parameters, parameterDefs, inferredType === 'amp');
  if (inferredType === 'amp' && getGTXCabModel(ir?.modelId)) parameters = { ...parameters, ...FLAT_CAB_TONE };

  const savedName = typeof source.name === 'string' ? source.name : undefined;
  return {
    id: typeof source.id === 'string' ? source.id : template?.id ?? `virtual-${index + 1}`,
    name: (inferredType === 'wah'
      ? virtualPedalDisplayName(template, savedName) : savedName ?? template?.name)
      ?? `Virtual ${index + 1}`,
    type: inferredType ?? 'virtual',
    color: normaliseHexColor(
      typeof source.color === 'string' ? source.color : metadata.color,
      template?.color ?? '#7C3AED',
    ),
    shape: normaliseShape(source.shape ?? template?.shape ?? (inferredType === 'amp' ? 'rectangle' : undefined)),
    isVirtual: true,
    enabled:
      typeof source.enabled === 'boolean'
        ? source.enabled
        : typeof metadata.enabled === 'boolean'
          ? metadata.enabled
          : true,
    parameters,
    parameterDefs,
    instanceId:
      typeof source.instanceId === 'string'
        ? source.instanceId
        : typeof source.instance_id === 'string'
          ? source.instance_id
          : `virtual-${index + 1}`,
    metadata: { ...metadata },
  };
}

export function hydrateVirtualStack(source: unknown): Pedal[] {
  const hydrated = extractPedalEntries(source)
    .map((entry, index) => hydrateVirtualPedal(entry, index))
    .filter((pedal): pedal is Pedal => Boolean(pedal));
  return normalisePrimaryVirtualStack(hydrated);
}

export function clampPrimaryVirtualStack(stack: Pedal[]): Pedal[] {
  const normalised = normalisePrimaryVirtualStack(stack);
  const { pedalStack, ampInStack, ampUtilityPedal, inputGate } = splitVirtualStack(normalised);
  return composeVirtualStack(
    pedalStack.slice(0, MAX_MOVABLE_VIRTUAL_PEDALS),
    ampInStack,
    ampUtilityPedal,
    inputGate,
  ).slice(0, MAX_MOVABLE_STACK_SIZE);
}

export function mergeLegacyVirtualStacks(primarySource: unknown, fixedSource: unknown): Pedal[] {
  const primary = hydrateVirtualStack(primarySource);
  const fixed = hydrateVirtualStack(fixedSource);
  const amp = splitVirtualStack(primary).ampInStack ?? splitVirtualStack(fixed).ampInStack ?? null;
  const pedals = [
    ...fixed.filter((pedal) => pedal.type !== 'amp'),
    ...primary.filter((pedal) => pedal.type !== 'amp'),
  ];
  return clampPrimaryVirtualStack(amp ? [...pedals, amp] : pedals);
}

export function hydrateVirtualLibrary(source: unknown): Pedal[] {
  const hydrated = extractPedalEntries(source)
    .map((entry, index) => {
      const hydrated = hydrateVirtualPedal(
        {
          ...entry,
          instance_id: `library-${index + 1}`,
        },
        index,
      );
      if (!hydrated) {
        return null;
      }
      return {
        ...hydrated,
        instanceId: undefined,
        isVirtual: true,
      };
    })
    .filter((pedal): pedal is Pedal => Boolean(pedal))
    .filter((pedal) => !isAmpUtilityPedal(pedal) && isShippableVirtualPedalCategory(pedal.type));
  return organiseVirtualPedalLibrary(hydrated);
}

function resolveSlotIndex(
  entry: Record<string, unknown>,
  fallbackIndex: number,
  slotCount: number,
): number {
  const metadata = isRecord(entry.metadata) ? entry.metadata : {};
  const rawSlot = metadata.slot_index;
  const parsedSlot =
    typeof rawSlot === 'number'
      ? rawSlot
      : typeof rawSlot === 'string'
        ? Number.parseInt(rawSlot, 10)
        : fallbackIndex;

  if (Number.isInteger(parsedSlot) && parsedSlot >= 0 && parsedSlot < slotCount) {
    return parsedSlot;
  }
  return fallbackIndex;
}

function hydrateHardwarePedal(
  entry: Record<string, unknown>,
  bus: BusId,
  index: number,
): Pedal {
  const metadata = isRecord(entry.metadata) ? entry.metadata : {};
  const template = resolvePedalTemplate(metadata.source_id ?? metadata.id, entry.name);
  const parameterDefs = ensureParameterDefinitions(
    undefined,
    normaliseParameterDefinitions(entry.parameter_defs) ??
    normaliseParameterDefinitions(metadata.parameter_defs) ??
    normaliseParameterDefinitions(entry.parameterDefs) ??
    template?.parameterDefs,
  );
  const parameters = applyParameterDefinitions(
    normaliseParameters(entry.parameters) ??
    normaliseParameters(metadata.parameters) ??
    (template?.parameters ? { ...template.parameters } : undefined),
    parameterDefs,
  );

  return {
    id:
      typeof metadata.source_id === 'string'
        ? metadata.source_id
        : typeof entry.id === 'string'
          ? entry.id
          : template?.id ?? `${bus.toLowerCase()}-${index + 1}`,
    name: typeof entry.name === 'string' ? entry.name : template?.name ?? `Pedal ${index + 1}`,
    type: typeof entry.category === 'string' ? entry.category : template?.type ?? 'effect',
    color: normaliseHexColor(metadata.color, template?.color ?? '#475569'),
    shape: normaliseShape(entry.shape ?? template?.shape),
    isVirtual: false,
    ...(metadata.virtualOnlyRouteAnchor === true ? { metadata: { virtualOnlyRouteAnchor: true } } : {}),
    active: resolveHardwarePedalActive(entry, metadata, true),
    parameters,
    parameterDefs,
    loopId:
      typeof entry.loop_id === 'string'
        ? entry.loop_id
        : typeof metadata.loop_id === 'string'
          ? metadata.loop_id
          : template?.loopId ?? `${bus}${index + 1}`,
  };
}

export function hydrateBusSlots(
  source: unknown,
  bus: BusId,
  slotCount: number,
  routeMisc: number | null = null,
  routeStateCode: string | null = null,
  physicalOrder?: number[],
): (Pedal | null)[] {
  const slots = Array.from({ length: slotCount }, () => null as Pedal | null);
  const entries = extractPedalEntries(source);

  entries.forEach((entry, fallbackIndex) => {
    const fallbackSlot = resolveSlotIndex(entry, fallbackIndex, slotCount);
    const pedal = hydrateHardwarePedal(entry, bus, fallbackSlot);
    const position = physicalOrder?.indexOf(loopNumberFromPedal(pedal) ?? 0) ?? -1;
    const slotIndex = position >= 0 ? position : fallbackSlot;
    const pairedLoopId = loopNumberFromPedal(pedal);
    const pairedBypassMask = pairedLoopId === 1
      ? ROUTE_MISC_L1_PHYSICAL_BYPASS
      : pairedLoopId === 2
        ? ROUTE_MISC_L2_PHYSICAL_BYPASS
        : 0;
    const hydratedPedal = routeMisc !== null && pairedBypassMask !== 0
      ? { ...pedal, active: (routeMisc & pairedBypassMask) === 0 }
      : pedal;

    if (slots[slotIndex] === null) {
      slots[slotIndex] = hydratedPedal;
      return;
    }

    const firstEmpty = slots.findIndex((item) => item === null);
    if (firstEmpty >= 0) {
      slots[firstEmpty] = hydratedPedal;
    }
  });

  const stateSegment = routeStateCode === null
    ? ''
    : bus === 'A'
      ? routeStateCode.slice(0, 5)
      : routeStateCode.slice(5, 8);
  [...stateSegment].filter((digit) => digit !== '0').forEach((digit, stateIndex) => {
    const loopNumber = Number(digit);
    if (slots.some((pedal) => loopNumberFromPedal(pedal) === loopNumber)) {
      return;
    }
    const position = physicalOrder?.indexOf(loopNumber) ?? -1;
    const preferredIndex = position >= 0 ? position : stateIndex;
    const slotIndex = slots[preferredIndex] === null ? preferredIndex : slots.findIndex((pedal) => pedal === null);
    if (slotIndex < 0 || slotIndex >= slotCount) {
      return;
    }
    const pairedBypassMask = loopNumber === 1
      ? ROUTE_MISC_L1_PHYSICAL_BYPASS
      : loopNumber === 2
        ? ROUTE_MISC_L2_PHYSICAL_BYPASS
        : 0;
    slots[slotIndex] = {
      id: `route-loop-${loopNumber}`,
      name: `Loop ${loopNumber}`,
      type: 'hardware-loop',
      color: '#52525B',
      shape: 'rounded',
      isVirtual: false,
      active: pairedBypassMask === 0 || routeMisc === null || (routeMisc & pairedBypassMask) === 0,
      loopId: `L${loopNumber}`,
      metadata: { routePlaceholder: true },
    };
  });

  return slots;
}

export function serialiseHardwareSlots(slots: (Pedal | null)[], bus: BusId): Record<string, unknown>[] {
  return slots.flatMap((pedal, index) => {
    if (!pedal || pedal.isVirtual) {
      return [];
    }
    const isActive = pedal.active !== false;

    return [
      {
        name: pedal.name,
        category: pedal.type,
        is_fixed: false,
        color: normaliseHexColor(pedal.color, '#2563EB'),
        shape: pedal.shape,
        loop_id: pedal.loopId ?? `${bus}${index + 1}`,
        enabled: isActive,
        metadata: {
          ...(pedal.metadata?.virtualOnlyRouteAnchor === true ? { virtualOnlyRouteAnchor: true } : {}),
          source_id: pedal.id,
          slot_index: index,
          loop_id: pedal.loopId ?? `${bus}${index + 1}`,
          bus,
          color: normaliseHexColor(pedal.color, '#2563EB'),
          active: isActive,
          enabled: isActive,
          bypassed: !isActive,
          parameters: pedal.parameters ?? {},
        },
      },
    ];
  });
}

export function serialiseVirtualStack(stack: Pedal[]): Record<string, unknown>[] {
  return stack.filter((pedal) => !isAmpUtilityPedal(pedal)).map((pedal, index) => {
    const payload: Record<string, unknown> = {
      id: pedal.id,
      name: pedal.name,
      type: pedal.type,
      color: normaliseHexColor(pedal.color),
      enabled: pedal.enabled !== false,
      instance_id: pedal.instanceId ?? `virtual-${index + 1}`,
    };

    if (pedal.parameters && Object.keys(pedal.parameters).length > 0) {
      payload.parameters = pedal.parameters;
    }

    const metadata = compactVirtualPedalMetadata(pedal);
    if (metadata) {
      payload.metadata = metadata;
    }

    return payload;
  });
}

function parseInputChannel(value: unknown, fallback: InputChannel): InputChannel {
  const parsed = Number(value);
  return parsed === 1 || parsed === 2 ? parsed : fallback;
}

function parseOutputChannel(value: unknown, fallback: OutputChannel): OutputChannel {
  if (typeof value === 'string' && value.trim().toUpperCase() === 'MIX') {
    return 'MIX';
  }
  const parsed = Number(value);
  return parsed === 1 || parsed === 2 ? parsed : fallback;
}

function parseBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function isValidRouteIov(routeIov: number): boolean {
  const base = routeIov & 0x30;
  return base === 0x10 || base === 0x20;
}

export function normaliseOutputBasePair(
  value: unknown,
  fallback: OutputBasePair = DEFAULT_OUTPUT_BASE_PAIR,
): OutputBasePair {
  if (typeof value === 'string') {
    const normalised = value.trim().toUpperCase().replace(/\s+/g, '');
    if (normalised === 'BUSB/BUSA' || normalised === 'B/A' || normalised === 'BA' || normalised === '2/1') {
      return 'BUSB/BUSA';
    }
    if (normalised === 'BUSA/BUSB' || normalised === 'A/B' || normalised === 'AB' || normalised === '1/2') {
      return 'BUSA/BUSB';
    }
  }
  return fallback;
}

function routeIovSourcePair(routeIov: number): [OutputSource, OutputSource] | null {
  if (!isValidRouteIov(routeIov)) {
    return null;
  }
  let left: OutputSource = 'BUSA';
  let right: OutputSource = 'BUSB';
  const base = routeIov & 0x30;
  if (base === 0x20) {
    left = 'BUSB';
    right = 'BUSA';
  }
  if (routeIov & 0x04) {
    left = 'MIX';
  }
  if (routeIov & 0x01) {
    right = 'MIX';
  }
  return [left, right];
}

function outputSelections(value: OutputChannel): InputChannel[] {
  return value === 'MIX' ? [1, 2] : [value];
}

function sourceForSelection(buses: BusId[]): OutputSource | null {
  const unique = new Set(buses);
  if (unique.has('A') && unique.has('B')) {
    return 'MIX';
  }
  if (unique.has('A')) {
    return 'BUSA';
  }
  if (unique.has('B')) {
    return 'BUSB';
  }
  return null;
}

function outputSourcePairFromRouting(
  outputRouting: Record<BusId, OutputChannel>,
  outputBasePair: OutputBasePair,
): [OutputSource, OutputSource] {
  const selected: Record<InputChannel, BusId[]> = { 1: [], 2: [] };
  (['A', 'B'] as BusId[]).forEach((bus) => {
    outputSelections(outputRouting[bus]).forEach((outputId) => {
      selected[outputId].push(bus);
    });
  });

  let left = sourceForSelection(selected[1]);
  let right = sourceForSelection(selected[2]);
  if (left === null && right === null) {
    return outputBasePair === 'BUSB/BUSA' ? ['BUSB', 'BUSA'] : ['BUSA', 'BUSB'];
  }
  if (left === null) {
    left = right === 'BUSA' ? 'BUSB' : right === 'BUSB' ? 'BUSA' : 'MIX';
  }
  if (right === null) {
    right = left === 'BUSA' ? 'BUSB' : left === 'BUSB' ? 'BUSA' : 'MIX';
  }
  return [left, right];
}

/**
 * Exposes the physical output view of the IOV route for the preset-editor UI.
 * Output 1 is the left physical output and output 2 is the right output.
 */
export function outputSourcesForRouting(
  outputRouting: Record<BusId, OutputChannel>,
  outputBasePair: OutputBasePair = DEFAULT_OUTPUT_BASE_PAIR,
): OutputSourceRouting {
  const [left, right] = outputSourcePairFromRouting(outputRouting, outputBasePair);
  return { 1: left, 2: right };
}

function outputBasePairFromSources(
  left: OutputSource,
  right: OutputSource,
  fallback: OutputBasePair,
): OutputBasePair {
  if (left === 'MIX' && right === 'MIX') {
    return fallback;
  }
  if (left === 'MIX') {
    return right === 'BUSA' ? 'BUSB/BUSA' : 'BUSA/BUSB';
  }
  if (right === 'MIX') {
    return left === 'BUSB' ? 'BUSB/BUSA' : 'BUSA/BUSB';
  }
  if (left === 'BUSB' && right === 'BUSA') {
    return 'BUSB/BUSA';
  }
  return 'BUSA/BUSB';
}

/**
 * Converts the physical-output representation used by the selector back into
 * the existing per-bus route state consumed by the IOV encoder.
 */
export function routingFromOutputSources(
  outputSources: OutputSourceRouting,
  currentBasePair: OutputBasePair = DEFAULT_OUTPUT_BASE_PAIR,
): { outputRouting: Record<BusId, OutputChannel>; outputBasePair: OutputBasePair } {
  const left = outputSources[1];
  const right = outputSources[2];

  if (left === right && left !== 'MIX') {
    throw new Error('outputs cannot route the same physical bus to both jacks');
  }

  const selections: Record<BusId, InputChannel[]> = { A: [], B: [] };
  ([
    [1, left],
    [2, right],
  ] as const).forEach(([outputId, source]) => {
    if (source === 'BUSA' || source === 'MIX') {
      selections.A.push(outputId);
    }
    if (source === 'BUSB' || source === 'MIX') {
      selections.B.push(outputId);
    }
  });

  const outputFor = (bus: BusId): OutputChannel => {
    const outputs = selections[bus];
    if (outputs.length === 2) {
      return 'MIX';
    }
    if (outputs.length === 1) {
      return outputs[0];
    }
    throw new Error(`Bus ${bus} must feed at least one physical output`);
  };

  return {
    outputRouting: {
      A: outputFor('A'),
      B: outputFor('B'),
    },
    outputBasePair: outputBasePairFromSources(left, right, currentBasePair),
  };
}

export function outputBasePairForRouting(
  outputRouting: Record<BusId, OutputChannel>,
  currentBasePair: OutputBasePair = DEFAULT_OUTPUT_BASE_PAIR,
): OutputBasePair {
  const [left, right] = outputSourcePairFromRouting(outputRouting, currentBasePair);
  return outputBasePairFromSources(left, right, currentBasePair);
}

function routeIovOutputBits(
  left: OutputSource,
  right: OutputSource,
  outputBasePair: OutputBasePair,
): number {
  let base: number;
  if (left === 'MIX' && right === 'MIX') {
    base = outputBasePair === 'BUSB/BUSA' ? 0x20 : 0x10;
  } else if (left === 'MIX') {
    if (right !== 'BUSA' && right !== 'BUSB') {
      throw new Error('right output must be BUSA, BUSB, or MIX');
    }
    base = right === 'BUSA' ? 0x20 : 0x10;
  } else if (right === 'MIX') {
    if (left !== 'BUSA' && left !== 'BUSB') {
      throw new Error('left output must be BUSA, BUSB, or MIX');
    }
    base = left === 'BUSB' ? 0x20 : 0x10;
  } else if (left === 'BUSA' && right === 'BUSB') {
    base = 0x10;
  } else if (left === 'BUSB' && right === 'BUSA') {
    base = 0x20;
  } else {
    throw new Error('outputs cannot route the same physical bus to both jacks');
  }

  return base | (left === 'MIX' ? 0x04 : 0) | (right === 'MIX' ? 0x01 : 0);
}

export function encodeRouteIov({
  inputRouting,
  outputRouting,
  virtualLoop1Enabled,
  virtualLoop2Enabled,
  outputBasePair,
}: {
  inputRouting: Record<BusId, InputChannel>;
  outputRouting: Record<BusId, OutputChannel>;
  virtualLoop1Enabled: boolean;
  virtualLoop2Enabled: boolean;
  outputBasePair: OutputBasePair;
}): number {
  const [left, right] = outputSourcePairFromRouting(outputRouting, outputBasePair);
  return (
    (inputRouting.A === 2 ? 0x80 : 0) |
    (inputRouting.B === 2 ? 0x40 : 0) |
    routeIovOutputBits(left, right, outputBasePair) |
    (virtualLoop1Enabled ? 0 : ROUTE_IOV_VL1_BYPASS) |
    (virtualLoop2Enabled ? 0 : ROUTE_IOV_VL2_BYPASS)
  );
}

export function decodeRouteIov(routeIov: number): {
  inputRouting: Record<BusId, InputChannel>;
  outputRouting: Record<BusId, OutputChannel>;
  virtualLoop1Enabled: boolean;
  virtualLoop2Enabled: boolean;
  outputBasePair: OutputBasePair;
} | null {
  if (!Number.isInteger(routeIov) || routeIov < 0 || routeIov > 255 || !isValidRouteIov(routeIov)) {
    return null;
  }
  return {
    inputRouting: {
      A: routeIov & 0x80 ? 2 : 1,
      B: routeIov & 0x40 ? 2 : 1,
    },
    outputRouting: outputRoutingFromRouteIov(routeIov),
    virtualLoop1Enabled: !(routeIov & ROUTE_IOV_VL1_BYPASS),
    virtualLoop2Enabled: !(routeIov & ROUTE_IOV_VL2_BYPASS),
    outputBasePair: (routeIov & 0x30) === 0x20 ? 'BUSB/BUSA' : 'BUSA/BUSB',
  };
}

function outputRoutingFromRouteIov(routeIov: number): Record<BusId, OutputChannel> {
  const pair = routeIovSourcePair(routeIov);
  if (!pair) {
    return { A: 1, B: 2 };
  }
  const [left, right] = pair;
  const selections: Record<BusId, number[]> = { A: [], B: [] };
  ([
    [1, left],
    [2, right],
  ] as const).forEach(([outputId, source]) => {
    if (source === 'BUSA' || source === 'MIX') {
      selections.A.push(outputId);
    }
    if (source === 'BUSB' || source === 'MIX') {
      selections.B.push(outputId);
    }
  });

  const outputFor = (bus: BusId, fallback: OutputChannel): OutputChannel => {
    const unique = Array.from(new Set(selections[bus])).sort();
    if (unique.length >= 2) {
      return 'MIX';
    }
    return unique[0] === 1 || unique[0] === 2 ? unique[0] : fallback;
  };
  return {
    A: outputFor('A', 1),
    B: outputFor('B', 2),
  };
}

export function routeIovFromPresetPayload(source: Record<string, unknown>): number | null {
  const parseRouteIov = (value: unknown): number | null => {
    const parsed = Number(value);
    return Number.isInteger(parsed) && parsed >= 0 && parsed <= 255 && isValidRouteIov(parsed)
      ? parsed
      : null;
  };

  const direct = parseRouteIov(source.route_iov ?? source.routeIov);
  if (direct !== null) {
    return direct;
  }
  const routeState = isRecord(source.route_state) ? source.route_state : {};
  const nested = parseRouteIov(routeState.route_iov ?? routeState.routeIov);
  if (nested !== null) {
    return nested;
  }
  const routeBytes = Array.isArray(source.route_bytes) ? source.route_bytes : null;
  return routeBytes && routeBytes.length > 0 ? parseRouteIov(routeBytes[0]) : null;
}

export function routeMiscFromPresetPayload(source: Record<string, unknown>): number | null {
  const parseRouteMisc = (value: unknown): number | null => {
    const parsed = Number(value);
    return Number.isInteger(parsed) && parsed >= 0 && parsed <= 255
      ? parsed & ROUTE_MISC_VALID_MASK
      : null;
  };

  const direct = parseRouteMisc(source.route_misc ?? source.routeMisc);
  if (direct !== null) {
    return direct;
  }
  const routeState = isRecord(source.route_state) ? source.route_state : {};
  const nested = parseRouteMisc(routeState.route_misc ?? routeState.routeMisc);
  if (nested !== null) {
    return nested;
  }
  const routeBytes = Array.isArray(source.route_bytes) ? source.route_bytes : null;
  return routeBytes?.length === 3 ? parseRouteMisc(routeBytes[2]) : null;
}

export function routeStateCodeFromPresetPayload(source: Record<string, unknown>): string | null {
  const parseStateCode = (value: unknown): string | null => {
    if (typeof value !== 'string') {
      return null;
    }
    const text = value.trim();
    if (!/^[0-5]{8}$/.test(text)) {
      return null;
    }
    const busA = [...text.slice(0, 5)].filter((digit) => digit !== '0');
    const busB = [...text.slice(5, 8)].filter((digit) => digit !== '0');
    const assigned = [...busA, ...busB];
    if (
      assigned.length > 5
      || new Set(assigned).size !== assigned.length
      || busB.some((digit) => Number(digit) > 3)
    ) {
      return null;
    }
    return `${busA.join('').padEnd(5, '0')}${busB.join('').padEnd(3, '0')}`;
  };

  const routeState = isRecord(source.route_state) ? source.route_state : {};
  const candidates = [
    source.state_code,
    source.stateCode,
    source.bus_state,
    routeState.state_code,
    routeState.stateCode,
    routeState.bus_state,
  ];
  for (const candidate of candidates) {
    const parsed = parseStateCode(candidate);
    if (parsed !== null) {
      return parsed;
    }
  }
  const completeRoute = completeRouteFromPresetPayload(source);
  if (completeRoute && completeRoute.routeSlots > 0) {
    const tableKey = (completeRoute.routeSlots - 1).toString(2).padStart(8, '0');
    return parseStateCode((routeSlotMapping as Record<string, string>)[tableKey]);
  }
  return null;
}

export function completeRouteFromPresetPayload(source: Record<string, unknown>): {
  routeIov: number;
  routeSlots: number;
  routeMisc: number;
} | null {
  const parseByte = (value: unknown): number | null => {
    const parsed = Number(value);
    return Number.isInteger(parsed) && parsed >= 0 && parsed <= 255 ? parsed : null;
  };
  const parseRouteSlot = (value: unknown): number | null => {
    const parsed = Number(value);
    return Number.isInteger(parsed) && parsed >= 0 && parsed <= 647 ? parsed : null;
  };
  const parseRouteIov = (value: unknown): number | null => {
    const parsed = parseByte(value);
    return parsed !== null && isValidRouteIov(parsed) ? parsed : null;
  };
  const candidates = [source, isRecord(source.route_state) ? source.route_state : {}];
  for (const candidate of candidates) {
    const routeIov = parseRouteIov(candidate.route_iov ?? candidate.routeIov);
    const routeSlots = parseRouteSlot(candidate.route_slots ?? candidate.routeSlots);
    const routeMiscByte = parseByte(candidate.route_misc ?? candidate.routeMisc);
    const routeMisc = routeMiscByte === null ? null : routeMiscByte & ROUTE_MISC_VALID_MASK;
    if (routeIov !== null && routeSlots !== null && routeMisc !== null) {
      return { routeIov, routeSlots, routeMisc };
    }
  }
  const routeBytes = Array.isArray(source.route_bytes) ? source.route_bytes : null;
  if (routeBytes?.length === 3) {
    const routeIov = parseRouteIov(routeBytes[0]);
    const routeSlotByte = parseByte(routeBytes[1]);
    const routeMiscByte = parseByte(routeBytes[2]);
    if (routeIov !== null && routeSlotByte !== null && routeMiscByte !== null) {
      return {
        routeIov,
        routeSlots: routeSlotByte | ((routeMiscByte & 0x0c) << 6),
        routeMisc: routeMiscByte & ROUTE_MISC_VALID_MASK,
      };
    }
  }
  return null;
}

function loopNumberFromPedal(pedal: Pedal | null): number | null {
  const digits = String(pedal?.loopId ?? '').replace(/\D/g, '');
  if (!digits) {
    return null;
  }
  const parsed = Number(digits);
  return parsed >= 1 && parsed <= 5 ? parsed : null;
}

function assignedLoopIds(slots: (Pedal | null)[], capacity: number): number[] {
  const ids: number[] = [];
  const seen = new Set<number>();
  slots.forEach((pedal) => {
    if (!pedal) {
      return;
    }
    const loopId = loopNumberFromPedal(pedal);
    if (loopId === null || seen.has(loopId)) {
      return;
    }
    seen.add(loopId);
    ids.push(loopId);
  });
  return ids.slice(0, capacity);
}

function loopBypassFromSlots(...slotGroups: (Pedal | null)[][]): Record<string, boolean> {
  const bypass: Record<string, boolean> = {};
  slotGroups.forEach((slots) => {
    slots.forEach((pedal) => {
      const loopId = loopNumberFromPedal(pedal);
      if (loopId === null) {
        return;
      }
      bypass[String(loopId)] = pedal?.active === false;
    });
  });
  return bypass;
}

export function pairedPhysicalBypassBitsFromSlots(
  ...slotGroups: (Pedal | null)[][]
): number {
  const assignedPedals = slotGroups.flat().filter((pedal): pedal is Pedal => Boolean(pedal));
  const loop1Pedal = assignedPedals.find((pedal) => loopNumberFromPedal(pedal) === 1);
  const loop2Pedal = assignedPedals.find((pedal) => loopNumberFromPedal(pedal) === 2);
  return (
    (!loop1Pedal || loop1Pedal.active === false ? ROUTE_MISC_L1_PHYSICAL_BYPASS : 0) |
    (!loop2Pedal || loop2Pedal.active === false ? ROUTE_MISC_L2_PHYSICAL_BYPASS : 0)
  );
}

function physicalPermutation(slots: (Pedal | null)[], capacity: number): number[] {
  const positions = Array.from({ length: capacity }, (_, i) => loopNumberFromPedal(slots[i] ?? null));
  const unused = Array.from({ length: capacity }, (_, i) => i + 1).filter((id) => !positions.includes(id));
  return positions.map((id) => id ?? unused.shift()!);
}

function busStateDigits(slots: (Pedal | null)[], capacity: number): string {
  const digits = Array.from({ length: capacity }, (_, index) => {
    const pedal = slots[index] ?? null;
    const loopId = loopNumberFromPedal(pedal);
    const isPairedAnchor = loopId === 1 || loopId === 2;
    return pedal && loopId !== null && (isPairedAnchor || pedal.active !== false)
      ? String(loopId)
      : '0';
  });
  const routedDigits = digits.filter((digit) => digit !== '0');
  return routedDigits.join('').padEnd(capacity, '0');
}

function loopStateCode(slotsA: (Pedal | null)[], slotsB: (Pedal | null)[]): string {
  return `${busStateDigits(slotsA, 5)}${busStateDigits(slotsB, 3)}`;
}

export function firmwareRouteStateFromEditorState({
  inputRouting,
  outputRouting,
  virtualLoop1Enabled,
  virtualLoop2Enabled,
  virtualPositions,
  slotsA,
  slotsB,
  fixedSlots = [],
  fixedLoopActive,
  outputBasePair = DEFAULT_OUTPUT_BASE_PAIR,
  globalMute = false,
  busBPhaseInvert = false,
}: {
  inputRouting: Record<BusId, InputChannel>;
  outputRouting: Record<BusId, OutputChannel>;
  virtualLoop1Enabled: boolean;
  virtualLoop2Enabled: boolean;
  virtualPositions?: PresetVirtualPositions;
  slotsA: (Pedal | null)[];
  slotsB: (Pedal | null)[];
  fixedSlots?: (Pedal | null)[];
  fixedLoopActive?: readonly [boolean, boolean];
  outputBasePair?: OutputBasePair;
  globalMute?: boolean;
  busBPhaseInvert?: boolean;
}): FirmwareRouteState {
  const busASlots = assignedLoopIds(slotsA, 5);
  const busASet = new Set(busASlots);
  const busBSlots = assignedLoopIds(slotsB, 3).filter((loopId) => !busASet.has(loopId));
  const hasLoop1Anchor = busASet.has(1) || busBSlots.includes(1);
  const hasLoop2Anchor = busASet.has(2) || busBSlots.includes(2);
  const virtualRoute = virtualPositions ? {
    v1: VIRTUAL_ROUTE_POSITIONS.indexOf(virtualPositions[1]),
    v2: VIRTUAL_ROUTE_POSITIONS.indexOf(virtualPositions[2]),
  } : undefined;
  const resolvedVirtualLoop1Enabled = virtualLoop1Enabled && (virtualRoute ? virtualRoute.v1 > 0 : hasLoop1Anchor);
  const resolvedVirtualLoop2Enabled = virtualLoop2Enabled && (virtualRoute ? virtualRoute.v2 > 0 : hasLoop2Anchor);
  const loopBypass = loopBypassFromSlots(slotsA, slotsB);
  const fixedLoop6Bypassed = fixedLoopActive?.[0] ?? fixedLoopActiveToHoustonBypassState(fixedSlots[0]);
  const fixedLoop7Bypassed = fixedLoopActive?.[1] ?? fixedLoopActiveToHoustonBypassState(fixedSlots[1]);
  const resolvedOutputBasePair = outputBasePairForRouting(outputRouting, outputBasePair);
  const routeIov = encodeRouteIov({
    inputRouting,
    outputRouting,
    virtualLoop1Enabled: resolvedVirtualLoop1Enabled,
    virtualLoop2Enabled: resolvedVirtualLoop2Enabled,
    outputBasePair: resolvedOutputBasePair,
  });
  return {
    inputRouting: {
      A: inputRouting.A,
      B: inputRouting.B,
    },
    outputRouting: {
      A: outputRouting.A,
      B: outputRouting.B,
    },
    outputBasePair: resolvedOutputBasePair,
    stateCode: loopStateCode(slotsA, slotsB),
    ...(virtualRoute ? {
      virtualRoute,
      // Mid is a fixed physical boundary, even across bypassed/empty slots.
      physicalOrder: { A: physicalPermutation(slotsA, 5), B: physicalPermutation(slotsB, 3) },
    } : {}),
    routeIov,
    virtualLoop1Enabled: resolvedVirtualLoop1Enabled,
    virtualLoop2Enabled: resolvedVirtualLoop2Enabled,
    busASlots,
    busBSlots,
    loopBypass,
    globalMute,
    busBPhaseInvert,
    fixedLoop6Bypassed,
    fixedLoop7Bypassed,
  };
}

// ACP 1.4 / rev-e virtual route positions. These are independent of L1/L2.
const VIRTUAL_ROUTE_POSITIONS = [null, 'A-pre', 'A-mid', 'A-post', 'B-pre', 'B-mid', 'B-post'] as const;

export function virtualPositionsFromPresetPayload(source: Record<string, unknown>): PresetVirtualPositions {
  const metadata = isRecord(source.metadata) ? source.metadata : {};
  const uiState = isRecord(metadata.ui_state) ? metadata.ui_state : {};
  const routeState = isRecord(source.route_state) ? source.route_state : {};
  const virtualRoute = source.virtual_route ?? source.virtualRoute ?? routeState.virtualRoute ?? routeState.virtual_route;
  if (isRecord(virtualRoute)) {
    const position = (value: unknown) => (
      typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 6
        ? VIRTUAL_ROUTE_POSITIONS[value] : null
    );
    return { 1: position(virtualRoute.v1), 2: position(virtualRoute.v2) };
  }
  return loadPresetVirtualPositions(uiState.virtual_loop_positions);
}

function hasIndependentVirtualRoute(source: Record<string, unknown>): boolean {
  const metadata = isRecord(source.metadata) ? source.metadata : {};
  const uiState = isRecord(metadata.ui_state) ? metadata.ui_state : {};
  const routeState = isRecord(source.route_state) ? source.route_state : {};
  return source.virtual_route !== undefined || source.virtualRoute !== undefined
    || routeState.virtualRoute !== undefined || routeState.virtual_route !== undefined
    || uiState.virtual_loop_positions !== undefined;
}

export function physicalOrderFromPresetPayload(source: Record<string, unknown>): FirmwareRouteState['physicalOrder'] {
  const routeState = isRecord(source.route_state) ? source.route_state : {};
  const order = source.physical_order ?? source.physicalOrder ?? routeState.physical_order ?? routeState.physicalOrder;
  const valid = (value: unknown, capacity: number): value is number[] => Array.isArray(value)
    && value.length === capacity && new Set(value).size === capacity
    && value.every((id) => Number.isInteger(id) && id >= 1 && id <= capacity);
  return isRecord(order) && valid(order.A, 5) && valid(order.B, 3)
    ? { A: [...order.A], B: [...order.B] } : undefined;
}

export function firmwareRouteStateFromPresetPayload(source: Record<string, unknown>): FirmwareRouteState | null {
  const metadata = isRecord(source.metadata) ? source.metadata : {};
  const uiState = isRecord(metadata.ui_state) ? metadata.ui_state : {};
  const completeRoute = completeRouteFromPresetPayload(source);
  const routeIov = completeRoute?.routeIov ?? routeIovFromPresetPayload(source);
  const storedRouteMisc = completeRoute?.routeMisc ?? routeMiscFromPresetPayload(source);
  const storedStateCode = routeStateCodeFromPresetPayload(source);
  const decodedRoute = routeIov === null ? null : decodeRouteIov(routeIov);
  const decodedInputRouting = decodedRoute?.inputRouting ?? null;
  const decodedOutputRouting = decodedRoute?.outputRouting ?? null;

  const storedInputRouting = isRecord(uiState.bus_input_routing)
    ? uiState.bus_input_routing
    : isRecord(uiState.bus_input_assignments)
      ? uiState.bus_input_assignments
      : isRecord(metadata.bus_input_routing)
        ? metadata.bus_input_routing
        : isRecord(metadata.bus_input_assignments)
          ? metadata.bus_input_assignments
          : {};
  const storedOutputRouting = isRecord(uiState.bus_output_routing)
    ? uiState.bus_output_routing
    : isRecord(metadata.bus_output_routing)
      ? metadata.bus_output_routing
      : {};

  const inputRouting: Record<BusId, InputChannel> = decodedInputRouting ?? {
    A: parseInputChannel(storedInputRouting.A, 1),
    B: parseInputChannel(storedInputRouting.B, 2),
  };
  const pathBMode = uiState.path_b_mode ?? metadata.path_b_mode;
  const isSinglePath = pathBMode === 'choose';
  const outputRouting: Record<BusId, OutputChannel> = isSinglePath ? { A: 'MIX', B: 'MIX' } : decodedOutputRouting ?? normaliseBusOutputRouting({
    A: parseOutputChannel(storedOutputRouting.A, 1),
    B: parseOutputChannel(storedOutputRouting.B, 2),
  });
  const outputBasePair = decodedRoute?.outputBasePair ?? normaliseOutputBasePair(
    uiState.iov_output_base_pair ??
      uiState.output_base_pair ??
      metadata.iov_output_base_pair ??
      metadata.output_base_pair,
    DEFAULT_OUTPUT_BASE_PAIR,
  );

  const physicalOrder = physicalOrderFromPresetPayload(source);
  const slotsA = hydrateBusSlots(source.bus_a, 'A', 5, storedRouteMisc, storedStateCode, physicalOrder?.A);
  const slotsB = hydrateBusSlots(source.bus_b, 'B', 3, storedRouteMisc, storedStateCode, physicalOrder?.B);
  const virtualPositions = hasIndependentVirtualRoute(source) ? virtualPositionsFromPresetPayload(source) : undefined;
  const hasLoop1Anchor = [...slotsA, ...slotsB].some((pedal) => pedal?.loopId === 'L1');
  const hasLoop2Anchor = [...slotsA, ...slotsB].some((pedal) => pedal?.loopId === 'L2');
  const positionAvailable = (loop: 1 | 2) => Boolean(virtualPositions?.[loop]
    && (!virtualPositions[loop]?.startsWith('B-') || !['choose', 'dry'].includes(String(pathBMode))));
  const virtualLoop1Enabled = (virtualPositions ? positionAvailable(1) : hasLoop1Anchor) && (decodedRoute?.virtualLoop1Enabled ?? parseBoolean(
    uiState.virtual_loop_1_enabled,
    virtualPositions !== undefined,
  ));
  const virtualLoop2Enabled = (virtualPositions ? positionAvailable(2) : hasLoop2Anchor) && (decodedRoute?.virtualLoop2Enabled ?? parseBoolean(
    uiState.virtual_loop_2_enabled,
    virtualPositions !== undefined,
  ));

  const fixedLoop6Active = Boolean(storedRouteMisc !== null && (storedRouteMisc & ROUTE_MISC_L6_BYPASS));
  const fixedLoop7Active = Boolean(storedRouteMisc !== null && (storedRouteMisc & ROUTE_MISC_L7_BYPASS));

  const route = firmwareRouteStateFromEditorState({
    inputRouting,
    outputRouting,
    outputBasePair,
    virtualLoop1Enabled,
    virtualLoop2Enabled,
    virtualPositions,
    slotsA,
    slotsB,
    fixedLoopActive: [
      fixedLoop6Active,
      fixedLoop7Active,
    ],
    globalMute: Boolean(storedRouteMisc !== null && (storedRouteMisc & 0x01)),
    busBPhaseInvert: Boolean(storedRouteMisc !== null && (storedRouteMisc & 0x02)),
  });
  if (virtualPositions && physicalOrder) route.physicalOrder = physicalOrder;
  const splits = storedVirtualSplits(loadVirtualSplits(metadata.virtual_splits, virtualPositions));
  if (splits) route.virtualSplits = splits;
  if (storedRouteMisc === null) {
    return route;
  }
  // The physical state code is authoritative. Older preset files may carry a
  // stale route-slot index from an earlier table, so the backend resolves the
  // current logical index from `stateCode` at activation time.
  return {
    ...route,
    globalMute: Boolean(storedRouteMisc & 0x01),
    busBPhaseInvert: Boolean(storedRouteMisc & 0x02),
    fixedLoop6Bypassed: fixedLoop6Active,
    fixedLoop7Bypassed: fixedLoop7Active,
  };
}

export function virtualLoopAvailabilityFromPresetPayload(
  source: Record<string, unknown> | undefined,
): Record<1 | 2, boolean> {
  if (!source) return { 1: false, 2: false };
  const route = firmwareRouteStateFromPresetPayload(source);
  if (route?.virtualRoute) {
    const metadata = isRecord(source.metadata) ? source.metadata : {};
    const uiState = isRecord(metadata.ui_state) ? metadata.ui_state : {};
    const available = (position: number) => position > 0 && (position < 4 || !['choose', 'dry'].includes(String(uiState.path_b_mode ?? metadata.path_b_mode)));
    return { 1: available(route.virtualRoute.v1), 2: available(route.virtualRoute.v2) };
  }
  const routedLoops = route ? [...route.busASlots, ...route.busBSlots] : [];
  const metadata = isRecord(source.metadata) ? source.metadata : {};
  const uiState = isRecord(metadata.ui_state) ? metadata.ui_state : {};
  const variant = uiState.editor_variant ?? metadata.editor_variant;
  const stacks = isRecord(source.virtual_stacks) ? source.virtual_stacks : {};
  const primary = Array.isArray(stacks.primary)
    ? stacks.primary
    : mergeLegacyVirtualStacks(source.virtual_stack, source.virtual_stack_fixed);
  const secondary = Array.isArray(stacks.secondary)
    ? stacks.secondary
    : Array.isArray(uiState.virtual_loop_2_stack) ? uiState.virtual_loop_2_stack : [];
  return {
    1: routedLoops.includes(1) && (variant === 'virtual-only' || variant === 'ampsim-only' || primary.length > 0),
    2: routedLoops.includes(2) && (variant === 'virtual-only' || secondary.length > 0),
  };
}

export function routeWithVirtualLoopOccupancy(
  route: FirmwareRouteState,
  virtualStacks: { primary: unknown[]; secondary: unknown[] },
  source: Record<string, unknown>,
): FirmwareRouteState {
  // Independent virtual routes may be empty pass-through chains. Their assigned
  // insertion sites, rather than physical anchors or pedal count, define occupancy.
  if (route.virtualRoute) return route;
  const routedLoops = [...route.busASlots, ...route.busBSlots];
  const metadata = isRecord(source.metadata) ? source.metadata : {};
  const uiState = isRecord(metadata.ui_state) ? metadata.ui_state : {};
  const editorVariant = uiState.editor_variant ?? metadata.editor_variant;
  const hasEncodedRouteIov = routeIovFromPresetPayload(source) !== null;
  const requestedVirtualLoop1Enabled = hasEncodedRouteIov
    ? route.virtualLoop1Enabled
    : typeof uiState.virtual_loop_1_enabled === 'boolean'
      ? uiState.virtual_loop_1_enabled
      : true;
  const requestedVirtualLoop2Enabled = hasEncodedRouteIov
    ? route.virtualLoop2Enabled
    : typeof uiState.virtual_loop_2_enabled === 'boolean'
      ? uiState.virtual_loop_2_enabled
      : true;
  const virtualLoop1Available = routedLoops.includes(1) && (
    editorVariant === 'virtual-only'
    || editorVariant === 'ampsim-only'
    || virtualStacks.primary.length > 0
  );
  const virtualLoop2Available = routedLoops.includes(2) && (
    editorVariant === 'virtual-only'
    || virtualStacks.secondary.length > 0
  );
  const virtualLoop1Enabled = requestedVirtualLoop1Enabled && virtualLoop1Available;
  const virtualLoop2Enabled = requestedVirtualLoop2Enabled && virtualLoop2Available;
  let routeIov = (route.routeIov ?? 0) | ROUTE_IOV_VL1_BYPASS | ROUTE_IOV_VL2_BYPASS;
  if (virtualLoop1Enabled) {
    routeIov &= ~ROUTE_IOV_VL1_BYPASS;
  }
  if (virtualLoop2Enabled) {
    routeIov &= ~ROUTE_IOV_VL2_BYPASS;
  }
  return {
    ...route,
    routeIov,
    virtualLoop1Enabled,
    virtualLoop2Enabled,
  };
}

export function normaliseVirtualSlotPosition(source: unknown): { bus: BusId; index: number } | null {
  if (!isRecord(source)) {
    return null;
  }

  const bus = source.bus;
  const index = source.index;
  if ((bus === 'A' || bus === 'B') && typeof index === 'number' && Number.isInteger(index)) {
    const maxIndex = bus === 'A' ? 4 : 2;
    if (index >= 0 && index <= maxIndex) {
      return { bus, index };
    }
  }

  return null;
}

/** Match My Pedalboard placement semantics by swapping two fixed slot positions. */
export function swapPresetSlots<T>(
  slots: ReadonlyArray<T | null>,
  sourceIndex: number,
  targetIndex: number,
): Array<T | null> {
  const nextSlots = [...slots];
  if (
    sourceIndex < 0
    || targetIndex < 0
    || sourceIndex >= nextSlots.length
    || targetIndex >= nextSlots.length
    || sourceIndex === targetIndex
  ) {
    return nextSlots;
  }
  [nextSlots[sourceIndex], nextSlots[targetIndex]] = [nextSlots[targetIndex], nextSlots[sourceIndex]];
  return nextSlots;
}

export interface PresetDrawerLoopPlacement<T> {
  slotsA: Array<T | null>;
  slotsB: Array<T | null>;
  source: { bus: BusId; index: number } | null;
  displaced: T | null;
}

/**
 * Place one unique physical loop from the persistent drawer into a preset.
 * If that loop is already on the canvas, an occupied destination is swapped
 * back into its previous position so neither pedal can be silently discarded.
 */
export function placePresetDrawerLoop<T extends { loopId?: string | null }>(
  slotsA: ReadonlyArray<T | null>,
  slotsB: ReadonlyArray<T | null>,
  loopId: string,
  pedal: T,
  targetBus: BusId,
  targetIndex: number,
): PresetDrawerLoopPlacement<T> {
  const sourceAIndex = slotsA.findIndex((entry) => entry?.loopId === loopId);
  const sourceBIndex = slotsB.findIndex((entry) => entry?.loopId === loopId);
  const source = sourceAIndex >= 0
    ? { bus: 'A' as const, index: sourceAIndex }
    : sourceBIndex >= 0
      ? { bus: 'B' as const, index: sourceBIndex }
      : null;
  const targetSlots = targetBus === 'A' ? slotsA : slotsB;
  if (targetIndex < 0 || targetIndex >= targetSlots.length) {
    return { slotsA: [...slotsA], slotsB: [...slotsB], source, displaced: null };
  }
  const displaced = targetSlots[targetIndex] ?? null;
  const nextA = slotsA.map((entry) => entry?.loopId === loopId ? null : entry);
  const nextB = slotsB.map((entry) => entry?.loopId === loopId ? null : entry);

  if (source && (source.bus !== targetBus || source.index !== targetIndex)) {
    if (source.bus === 'A') {
      nextA[source.index] = displaced;
    } else {
      nextB[source.index] = displaced;
    }
  }
  if (targetBus === 'A') {
    nextA[targetIndex] = pedal;
  } else {
    nextB[targetIndex] = pedal;
  }

  return { slotsA: nextA, slotsB: nextB, source, displaced };
}

/** Prevent drawer placement from evicting a loop that has nowhere valid to go. */
export function canCommitPresetDrawerLoopPlacement<T extends { loopId?: string | null }>(
  placement: PresetDrawerLoopPlacement<T>,
  draggedLoopId: string,
  targetBus: BusId,
  targetIndex: number,
  isAllowedInBus: (loopId: string | null | undefined, bus: BusId) => boolean,
): boolean {
  if (!placement.displaced || placement.displaced.loopId === draggedLoopId) {
    return true;
  }
  if (
    !placement.source
    || (placement.source.bus === targetBus && placement.source.index === targetIndex)
  ) {
    return false;
  }
  return isAllowedInBus(placement.displaced.loopId, placement.source.bus);
}

export function buildPedalRuntimeSignatureFromSource(source: Record<string, unknown>): string {
  const routeMisc = routeMiscFromPresetPayload(source);
  const stateCode = routeStateCodeFromPresetPayload(source);
  const physicalOrder = physicalOrderFromPresetPayload(source);
  return JSON.stringify({
    bus_a: serialiseHardwareSlots(hydrateBusSlots(source.bus_a, 'A', 5, routeMisc, stateCode, physicalOrder?.A), 'A'),
    bus_b: serialiseHardwareSlots(hydrateBusSlots(source.bus_b, 'B', 3, routeMisc, stateCode, physicalOrder?.B), 'B'),
    virtual_stack: serialiseVirtualStack(mergeLegacyVirtualStacks(source.virtual_stack, source.virtual_stack_fixed)),
  });
}

export function buildPedalRuntimeSignatureFromPayload(payload: Record<string, unknown>): string {
  return JSON.stringify({
    bus_a: Array.isArray(payload.bus_a) ? payload.bus_a : [],
    bus_b: Array.isArray(payload.bus_b) ? payload.bus_b : [],
    virtual_stack: Array.isArray(payload.virtual_stack) ? payload.virtual_stack : [],
  });
}
