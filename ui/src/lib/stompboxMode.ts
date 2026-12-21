import type { Pedal } from '../components/views/models/virtual-stack/types';
import type { PresetVirtualPositions } from './presetVirtualLayout';
import type { FirmwareRouteState } from './houstonApi';
import type { StoredPedal } from './myPedalboardStorage';
import {
  firmwareRouteStateFromEditorState, pairedPhysicalBypassBitsFromSlots, routeSlotsFromStateCode,
  serialiseHardwareSlots, toStoredPedal, ROUTE_MISC_L6_BYPASS, ROUTE_MISC_L7_BYPASS, type InputChannel, type OutputSourceRouting, routingFromOutputSources, serialiseVirtualStack,
} from './presetEditorState';
import { mixerRouteTargetsFromState, mixerPayloadFromState, updateVirtualLoopMuteInMixerChannels, type MixerStateSnapshot } from './runtimeMixerState';

export interface StompboxDisplayState {
  slots: Array<{ name: string; color: string; active: boolean; loopId: number }>;
}

export const DEFAULT_STOMPBOX_ORDER = [1, 2, 3, 4, 5] as const;

function normaliseStompboxOrder(order?: readonly number[]): number[] {
  if (
    !order
    || order.length !== DEFAULT_STOMPBOX_ORDER.length
    || new Set(order).size !== DEFAULT_STOMPBOX_ORDER.length
    || order.some((loopId) => !DEFAULT_STOMPBOX_ORDER.includes(loopId as 1 | 2 | 3 | 4 | 5))
  ) {
    return [...DEFAULT_STOMPBOX_ORDER];
  }
  return [...order];
}

export function swapStompboxOrder(
  order: readonly number[],
  sourceSlotId: number,
  targetSlotId: number,
): number[] {
  const nextOrder = normaliseStompboxOrder(order);
  if (
    !Number.isInteger(sourceSlotId)
    || !Number.isInteger(targetSlotId)
    || sourceSlotId < 1
    || sourceSlotId > nextOrder.length
    || targetSlotId < 1
    || targetSlotId > nextOrder.length
    || sourceSlotId === targetSlotId
  ) {
    return nextOrder;
  }
  [nextOrder[sourceSlotId - 1], nextOrder[targetSlotId - 1]] = [
    nextOrder[targetSlotId - 1],
    nextOrder[sourceSlotId - 1],
  ];
  return nextOrder;
}

export type LoopNumber = 1 | 2;
export interface StompboxSettings {
  enabled: boolean[];
  input: InputChannel;
  inputB?: InputChannel;
  outputs?: OutputSourceRouting;
  order: number[];
  busB?: (number | null)[];
  positions?: PresetVirtualPositions;
  loops?: Record<LoopNumber, boolean>;
  stacks?: Record<LoopNumber, Pedal[]>;
}

export type StompboxMode = StompboxSettings & {
  mixer?: MixerStateSnapshot;
  previousRoute: FirmwareRouteState | null;
  pedals: (StoredPedal | null)[];
};

export const mixedOutputs: OutputSourceRouting = { 1: 'MIX', 2: 'MIX' };

export function stompboxSlots(mode: StompboxMode) {
  function physical(loop: number | null) {
    if (!loop) return null;
    const loopId = `L${loop}`;
    const pedal = toStoredPedal(mode.pedals[loop - 1], `loop-${loop}`, loopId) ?? {
      id: `loop-${loop}`, name: `Loop ${loop}`, type: 'hardware-loop',
      color: '#475569', shape: 'rounded' as const, loopId,
    };
    return { ...pedal, active: mode.enabled[loop - 1] };
  }
  return {
    slotsA: normaliseStompboxOrder(mode.order).map(id => mode.busB?.includes(id) ? null : physical(id)),
    slotsB: (mode.busB ?? []).map(physical),
  };
}

function usesBusB(mode: StompboxSettings) {
  return (mode.inputB ?? mode.input) !== mode.input || mode.busB?.some(Boolean)
    || Object.values(mode.positions ?? {}).some(position => position?.startsWith('B'))
    || Object.values(mode.outputs ?? mixedOutputs).some(source => source !== 'MIX');
}

export function stompboxRoute(mode: StompboxSettings & {
  previousRoute: FirmwareRouteState | null;
  mixer?: MixerStateSnapshot;
  pedals?: StompboxMode['pedals'];
}): FirmwareRouteState {
  const { enabled, input, order, previousRoute } = mode;
  const busASlots = normaliseStompboxOrder(order).filter(id => enabled[id - 1]);
  const route: FirmwareRouteState = {
    inputRouting: { A: input, B: mode.inputB ?? input },
    ...routingFromOutputSources(mode.outputs ?? mixedOutputs),
    stateCode: `${busASlots.join('').padEnd(5, '0')}000`,
    virtualLoop1Enabled: mode.loops?.[1] ?? false,
    virtualLoop2Enabled: mode.loops?.[2] ?? false,
    virtualRoute: { v1: 0, v2: 0 },
    busASlots,
    busBSlots: [],
    globalMute: previousRoute?.globalMute ?? false,
    busBPhaseInvert: previousRoute?.busBPhaseInvert ?? false,
    fixedLoop6Bypassed: previousRoute?.fixedLoop6Bypassed ?? true,
    fixedLoop7Bypassed: previousRoute?.fixedLoop7Bypassed ?? true,
  };
  // Keep the original compact route until a second bus or insert needs the editor grid.
  const live = mode.busB?.some(Boolean) || mode.positions
    ? editorRoute({ ...mode, pedals: mode.pedals ?? [] }, route)
    : route;
  // The editor builder returns topology only. Commit the mixer alongside it
  // so adding a parallel path releases the mute applied on entry.
  if (mode.mixer) live.mixerTargets = mixerRouteTargetsFromState(mode.mixer, !usesBusB(mode));
  return live;
}

function editorRoute(mode: StompboxMode, route: FirmwareRouteState) {
  return firmwareRouteStateFromEditorState({
    ...route, ...stompboxSlots(mode), virtualPositions: mode.positions ?? { 1: null, 2: null },
    fixedLoopActive: [route.fixedLoop6Bypassed ?? true, route.fixedLoop7Bypassed ?? true],
  });
}

export function stompboxDisplayState(
  pedals: readonly (StoredPedal | null)[],
  enabled: readonly boolean[],
  order?: readonly number[],
): StompboxDisplayState {
  return {
    slots: normaliseStompboxOrder(order).map((loopId) => ({
      name: pedals[loopId - 1]?.name || `Loop ${loopId}`,
      color: pedals[loopId - 1]?.color || '#475569',
      active: enabled[loopId - 1] === true,
      loopId,
    })),
  };
}

export function stompboxPresetPayload(
  mode: StompboxMode,
  details: { name: string; color: string; tag: string },
  mixer?: MixerStateSnapshot,
) {
  const live = stompboxRoute(mode);
  const { slotsA, slotsB } = stompboxSlots(mode);
  const virtualPositions = mode.positions ?? { 1: null, 2: null };
  const route = editorRoute(mode, live);
  const dual = live.inputRouting.A !== live.inputRouting.B;
  const parallel = usesBusB(mode);
  return {
    ...details, schema_version: '2.0', is_dual_input: dual,
    virtual_stack: serialiseVirtualStack(mode.stacks?.[1] ?? []),
    virtual_stacks: { secondary: serialiseVirtualStack(mode.stacks?.[2] ?? []) },
    bus_a: serialiseHardwareSlots(slotsA, 'A'), bus_b: serialiseHardwareSlots(slotsB, 'B'),
    bus_state: route.stateCode, route_slots: routeSlotsFromStateCode(route.stateCode!),
    route_iov: route.routeIov, virtual_route: route.virtualRoute, physical_order: route.physicalOrder,
    route_misc: pairedPhysicalBypassBitsFromSlots(slotsA, slotsB)
      | (live.fixedLoop6Bypassed ? ROUTE_MISC_L6_BYPASS : 0)
      | (live.fixedLoop7Bypassed ? ROUTE_MISC_L7_BYPASS : 0)
      | (live.globalMute ? 1 : 0) | (live.busBPhaseInvert ? 2 : 0),
    mixer: mixerPayloadFromState({
      ...mixer, globalMuteEnabled: live.globalMute, busBPhaseInvertEnabled: live.busBPhaseInvert,
      channels: updateVirtualLoopMuteInMixerChannels(
        updateVirtualLoopMuteInMixerChannels(mixer?.channels, 1, route.virtualLoop1Enabled), 2, route.virtualLoop2Enabled,
      ),
    }),
    metadata: {
      tag: details.tag, recorder_enabled: false,
      ui_state: {
        editor_variant: 'standard', path_b_mode: parallel ? 'parallel' : 'choose', bus_inputs_enabled: { A: true, B: parallel },
        bus_input_routing: live.inputRouting, bus_output_routing: live.outputRouting,
        iov_output_base_pair: live.outputBasePair, virtual_loop_positions: virtualPositions,
        virtual_loop_1_enabled: route.virtualLoop1Enabled, virtual_loop_2_enabled: route.virtualLoop2Enabled,
      },
    },
  };
}
