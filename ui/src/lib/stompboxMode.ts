import type { FirmwareRouteState } from './houstonApi';
import type { StoredPedal } from './myPedalboardStorage';
import {
  firmwareRouteStateFromEditorState, pairedPhysicalBypassBitsFromSlots, routeSlotsFromStateCode,
  serialiseHardwareSlots, toStoredPedal, ROUTE_MISC_L6_BYPASS, ROUTE_MISC_L7_BYPASS, type InputChannel,
} from './presetEditorState';
import { mixerPayloadFromState, updateVirtualLoopMuteInMixerChannels, type MixerStateSnapshot } from './runtimeMixerState';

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

/** Build the physical Bus A route in the order shown by the five Jam tiles. */
export function stompboxRoute({ enabled, input, order, previousRoute }: {
  enabled: readonly boolean[];
  input: InputChannel;
  order: readonly number[];
  previousRoute: FirmwareRouteState | null;
}): FirmwareRouteState {
  const busASlots = normaliseStompboxOrder(order)
    .filter((loopId) => enabled[loopId - 1] === true);
  return {
    inputRouting: { A: input, B: input },
    outputRouting: { A: 'MIX', B: 'MIX' },
    outputBasePair: 'BUSA/BUSB',
    stateCode: `${busASlots.join('').padEnd(5, '0')}000`,
    virtualLoop1Enabled: false,
    virtualLoop2Enabled: false,
    virtualRoute: { v1: 0, v2: 0 },
    busASlots,
    busBSlots: [],
    globalMute: previousRoute?.globalMute ?? false,
    busBPhaseInvert: previousRoute?.busBPhaseInvert ?? false,
    fixedLoop6Bypassed: previousRoute?.fixedLoop6Bypassed ?? true,
    fixedLoop7Bypassed: previousRoute?.fixedLoop7Bypassed ?? true,
  };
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
  mode: Parameters<typeof stompboxRoute>[0] & { pedals: readonly (StoredPedal | null)[] },
  details: { name: string; color: string; tag: string },
  mixer?: MixerStateSnapshot,
) {
  const live = stompboxRoute(mode);
  const slots = normaliseStompboxOrder(mode.order).map(loop => {
    const loopId = `L${loop}`;
    const pedal = toStoredPedal(mode.pedals[loop - 1], `loop-${loop}`, loopId) ?? {
      id: `loop-${loop}`, name: `Loop ${loop}`, type: 'hardware-loop',
      color: '#475569', shape: 'rounded' as const, loopId,
    };
    return { ...pedal, active: mode.enabled[loop - 1] };
  });
  const virtualPositions = { 1: null, 2: null };
  const route = firmwareRouteStateFromEditorState({
    ...live, slotsA: slots, slotsB: [], virtualPositions,
    fixedLoopActive: [live.fixedLoop6Bypassed ?? true, live.fixedLoop7Bypassed ?? true],
  });
  return {
    ...details, schema_version: '2.0', is_dual_input: false,
    bus_a: serialiseHardwareSlots(slots, 'A'), bus_b: [],
    bus_state: route.stateCode, route_slots: routeSlotsFromStateCode(route.stateCode!),
    route_iov: route.routeIov, virtual_route: route.virtualRoute, physical_order: route.physicalOrder,
    route_misc: pairedPhysicalBypassBitsFromSlots(slots)
      | (live.fixedLoop6Bypassed ? ROUTE_MISC_L6_BYPASS : 0)
      | (live.fixedLoop7Bypassed ? ROUTE_MISC_L7_BYPASS : 0)
      | (live.globalMute ? 1 : 0) | (live.busBPhaseInvert ? 2 : 0),
    mixer: mixerPayloadFromState({
      ...mixer, globalMuteEnabled: live.globalMute, busBPhaseInvertEnabled: live.busBPhaseInvert,
      channels: updateVirtualLoopMuteInMixerChannels(
        updateVirtualLoopMuteInMixerChannels(mixer?.channels, 1, false), 2, false,
      ),
    }),
    metadata: {
      tag: details.tag, recorder_enabled: false,
      ui_state: {
        editor_variant: 'standard', path_b_mode: 'choose', bus_inputs_enabled: { A: true, B: false },
        bus_input_routing: live.inputRouting, bus_output_routing: live.outputRouting,
        iov_output_base_pair: live.outputBasePair, virtual_loop_positions: virtualPositions,
        virtual_loop_1_enabled: false, virtual_loop_2_enabled: false,
      },
    },
  };
}
