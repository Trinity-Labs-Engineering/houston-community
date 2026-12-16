import { describe, expect, it } from 'vitest';
import {
  firmwareRouteStateFromEditorState,
  firmwareRouteStateFromPresetPayload,
  hydrateBusSlots,
  routeWithVirtualLoopOccupancy,
  virtualLoopAvailabilityFromPresetPayload,
  virtualPositionsFromPresetPayload,
} from '../../src/lib/presetEditorState';
import { virtualLoopEnabledFromFirmwarePayload } from '../../src/lib/runtimeMixerState';
import type { PresetVirtualPositions } from '../../src/lib/presetVirtualLayout';

const buildRoute = (virtualPositions: PresetVirtualPositions, enabled = true) => firmwareRouteStateFromEditorState({
  inputRouting: { A: 1, B: 2 }, outputRouting: { A: 1, B: 2 },
  slotsA: [], slotsB: [], virtualPositions,
  virtualLoop1Enabled: enabled, virtualLoop2Enabled: enabled,
});

describe('rev-e independent virtual routing', () => {
  const pedal = (id: number) => ({ id: `loop-${id}`, name: `Loop ${id}`, loopId: `L${id}`,
    type: 'drive', color: '#339966', shape: 'rounded' as const, active: id === 1 });
  const withSlots = (a: (ReturnType<typeof pedal> | null)[], b: (ReturnType<typeof pedal> | null)[] = []) => firmwareRouteStateFromEditorState({
    inputRouting: { A: 1, B: 1 }, outputRouting: { A: 1, B: 2 },
    slotsA: a, slotsB: b, virtualPositions: { 1: null, 2: 'A-mid' },
    virtualLoop1Enabled: false, virtualLoop2Enabled: true,
  });

  it('distinguishes both sides of Mid when bypassed pedals compact to identical route bytes', () => {
    const before = withSlots([1, 5, 3, 4, 2].map(pedal));
    const after = withSlots([5, 3, 1, 4, 2].map(pedal));
    expect(before.stateCode).toBe('12000000');
    expect(after.stateCode).toBe(before.stateCode);
    expect(before.physicalOrder?.A).toEqual([1, 5, 3, 4, 2]);
    expect(after.physicalOrder?.A).toEqual([5, 3, 1, 4, 2]);
    expect(after.loopBypass).toEqual({ 1: false, 2: true, 3: true, 4: true, 5: true });
  });

  it('preserves empty positions around both A and B Mid', () => {
    const route = withSlots([null, null, pedal(4)], [null, pedal(1)]);
    expect(route.physicalOrder).toEqual({ A: [1, 2, 4, 3, 5], B: [2, 1, 3] });
    expect(route.stateCode).toBe('00000100');
  });

  it('recalls full positions from embedded buses and from route-only exports', () => {
    const original = withSlots([5, 3, 1, 4, 2].map(pedal));
    const routeOnly = { virtual_route: original.virtualRoute, physical_order: original.physicalOrder,
      route_iov: original.routeIov, bus_state: original.stateCode };
    expect(firmwareRouteStateFromPresetPayload(routeOnly)?.physicalOrder).toEqual(original.physicalOrder);
    const legacy = { ...routeOnly, physical_order: undefined,
      bus_a: [5, 3, 1, 4, 2].map((id, index) => ({ name: `Loop ${id}`, loop_id: `L${id}`,
        enabled: id === 1, metadata: { slot_index: index } })), bus_b: [] };
    expect(firmwareRouteStateFromPresetPayload(legacy)?.physicalOrder).toEqual(original.physicalOrder);
    const slots = hydrateBusSlots([], 'A', 5, 0x80, '12000000', original.physicalOrder?.A);
    expect(slots.map((slot) => slot?.loopId ?? null)).toEqual([null, null, 'L1', null, 'L2']);
    expect(firmwareRouteStateFromPresetPayload({ ...routeOnly, bus_a: [], bus_b: [] })?.physicalOrder).toEqual(original.physicalOrder);
  });

  it.each(['A-pre', 'A-mid', 'A-post', 'B-pre', 'B-mid', 'B-post'] as const)('encodes %s independently of physical loop assignments', (position) => {
    const expected = ['A-pre', 'A-mid', 'A-post', 'B-pre', 'B-mid', 'B-post'].indexOf(position) + 1;
    const route = buildRoute({ 1: position, 2: null });
    expect(route.virtualRoute).toEqual({ v1: expected, v2: 0 });
    expect(route.virtualLoop1Enabled).toBe(true);
    expect(route.virtualLoop2Enabled).toBe(false);
    expect(route.stateCode).toBe('00000000');
  });

  it('starts empty and retains assigned sites while bypassed', () => {
    expect(buildRoute({ 1: null, 2: null })).toMatchObject({
      virtualRoute: { v1: 0, v2: 0 }, virtualLoop1Enabled: false, virtualLoop2Enabled: false,
    });
    expect(buildRoute({ 1: 'A-mid', 2: 'B-post' }, false)).toMatchObject({
      virtualRoute: { v1: 2, v2: 6 }, routeIov: 0x5a,
      virtualLoop1Enabled: false, virtualLoop2Enabled: false,
    });
  });

  it('recalls independent routes with empty stacks and no physical anchors', () => {
    const original = buildRoute({ 1: 'A-mid', 2: 'B-post' });
    const preset = { virtual_route: original.virtualRoute, route_iov: original.routeIov };
    const route = firmwareRouteStateFromPresetPayload(preset)!;
    expect(route).toMatchObject({ virtualRoute: { v1: 2, v2: 6 }, virtualLoop1Enabled: true, virtualLoop2Enabled: true });
    expect(virtualLoopAvailabilityFromPresetPayload(preset)).toEqual({ 1: true, 2: true });
    expect(routeWithVirtualLoopOccupancy(route, { primary: [], secondary: [] }, preset)).toBe(route);
    expect(virtualPositionsFromPresetPayload(preset)).toEqual({ 1: 'A-mid', 2: 'B-post' });
  });

  it('keeps configured Bus B sites while Bus B is dry', () => {
    const route = buildRoute({ 1: 'B-pre', 2: 'A-post' });
    const preset = { virtual_route: route.virtualRoute, route_iov: route.routeIov, metadata: { ui_state: { path_b_mode: 'dry' } } };
    expect(firmwareRouteStateFromPresetPayload(preset)).toMatchObject({
      virtualRoute: { v1: 4, v2: 3 }, virtualLoop1Enabled: false, virtualLoop2Enabled: true,
    });
    expect(virtualLoopAvailabilityFromPresetPayload(preset)).toEqual({ 1: false, 2: true });
  });

  it('defaults placed loops to enabled and respects legacy Bus B mode metadata', () => {
    const preset = { virtual_route: { v1: 2, v2: 5 }, metadata: { path_b_mode: 'dry' } };
    expect(firmwareRouteStateFromPresetPayload(preset)).toMatchObject({ virtualLoop1Enabled: true, virtualLoop2Enabled: false });
    expect(virtualLoopAvailabilityFromPresetPayload(preset)).toEqual({ 1: true, 2: false });
  });

  it('prefers confirmed effective sites to the legacy wire bypass bits', () => {
    const firmware = { applied: { routeIov: 0x5a, effectiveVirtualRoute: { v1: 2, v2: 0 } } };
    expect(virtualLoopEnabledFromFirmwarePayload(firmware, 1)).toBe(true);
    expect(virtualLoopEnabledFromFirmwarePayload(firmware, 2)).toBe(false);
  });
});
