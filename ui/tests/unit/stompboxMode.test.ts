import { firmwareRouteStateFromPresetPayload } from '../../src/lib/presetEditorState';
import { describe, expect, it } from 'vitest';
import {
  stompboxDisplayState,
  stompboxPresetPayload,
  stompboxRoute,
  swapStompboxOrder,
} from '../../src/lib/stompboxMode';

describe('stompbox mode routing', () => {
  it.each([1, 2] as const)('routes Input %s through both buses with both outputs mixed', (input) => {
    const route = stompboxRoute({ enabled: [], input, order: [1, 2, 3, 4, 5], previousRoute: null });

    expect(route.inputRouting).toEqual({ A: input, B: input });
    expect(route.outputRouting).toEqual({ A: 'MIX', B: 'MIX' });
  });

  it('swaps pedal positions and uses that order for the Bus A firmware route', () => {
    const order = swapStompboxOrder([1, 2, 3, 4, 5], 3, 1);
    const route = stompboxRoute({ enabled: [true, true, true, true, true], input: 1, order, previousRoute: null });

    expect(order).toEqual([3, 2, 1, 4, 5]);
    expect(route.busASlots).toEqual([3, 2, 1, 4, 5]);
    expect(route.stateCode).toBe('32145000');
  });

  it('reloads reordered and bypassed physical loops in a single-lane preset', () => {
    const order = [5, 2, 3, 1, 4];
    const preset = stompboxPresetPayload({
      order, enabled: [false, true, false, false, true], input: 2, previousRoute: null, pedals: [],
    }, { name: 'my preset', color: '#338899', tag: 'live' });
    expect(preset.bus_a.map(slot => slot.loop_id)).toEqual(['L5', 'L2', 'L3', 'L1', 'L4']);
    expect(firmwareRouteStateFromPresetPayload(preset)).toMatchObject({
      inputRouting: { A: 2, B: 2 }, physicalOrder: { A: order }, busBSlots: [],
      loopBypass: { 1: true, 2: false, 3: true, 4: true, 5: false },
      virtualLoop1Enabled: false, virtualLoop2Enabled: false,
    });
  });

  it('keeps enabled state attached to physical loops after a reorder', () => {
    const order = [3, 2, 1, 4, 5];
    const route = stompboxRoute({ enabled: [true, false, true, false, false], input: 1, order, previousRoute: null });
    const display = stompboxDisplayState([
      { id: 'one', name: 'One', type: 'drive', color: '#111111', active: false },
      { id: 'two', name: 'Two', type: 'delay', color: '#222222', active: false },
      { id: 'three', name: 'Three', type: 'fuzz', color: '#333333', active: false },
    ], [true, false, true, false, false], order);

    expect(route.busASlots).toEqual([3, 1]);
    expect(route.stateCode).toBe('31000000');
    expect(display.slots.slice(0, 3)).toEqual([
      { name: 'Three', color: '#333333', active: true, loopId: 3 },
      { name: 'Two', color: '#222222', active: false, loopId: 2 },
      { name: 'One', color: '#111111', active: true, loopId: 1 },
    ]);
  });
});
