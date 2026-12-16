import { afterEach, describe, expect, it } from 'vitest';
import { applyPrototypePedalboardAppearance, loadPrototypePreset, movePrototypeLoop, PROTOTYPE_POSITIONS, PROTOTYPE_STORAGE_KEY, prototypePhysicalSlots, savePrototypePreset, type PrototypePreset } from '../../src/lib/prototypePresetState';

const pedal = { id: 'drive', name: 'Drive', type: 'drive', color: '#339966', shape: 'rounded' as const, loopId: 'L1' };
const preset = (): PrototypePreset => ({
  name: 'Prototype', slotsA: [pedal], slotsB: [], fixedSlots: [], fixedLoopsStereo: false, pathBMode: 'parallel',
  loops: [
    { id: 1, position: 'A-pre', enabled: false, pedals: [{ ...pedal, instanceId: 'one' }] },
    { id: 2, position: 'B-post', enabled: true, pedals: [{ ...pedal, instanceId: 'two' }] },
  ],
});

afterEach(() => sessionStorage.clear());

describe('prototype virtual positions', () => {
  it('refreshes names, categories and colours by physical loop after reordering, preserving bypass and virtual chains', () => {
    const state = preset();
    state.slotsA = [null, { ...pedal, loopId: 'L2', name: 'Old delay', active: false }];
    state.slotsB = [pedal];
    state.fixedSlots = [{ ...pedal, loopId: 'L6' }];
    const result = applyPrototypePedalboardAppearance(state, [
      { ...pedal, id: 'new-drive', name: 'Custom drive', color: '#ffffff' },
      { ...pedal, id: 'delay', loopId: 'L2', name: 'Custom delay', color: '#224466', type: 'delay' },
      { ...pedal, loopId: 'L6', name: 'Custom fixed', color: '#112233' },
    ]);
    expect(result.slotsA).toEqual([null, { ...state.slotsA[1], name: 'Custom delay', color: '#224466', type: 'delay' }]);
    expect(result.slotsB).toEqual([{ ...pedal, name: 'Custom drive', color: '#ffffff' }]);
    expect(result.fixedSlots).toEqual([{ ...state.fixedSlots[0], name: 'Custom fixed', color: '#112233' }]);
    expect(result.loops).toBe(state.loops);
    expect(applyPrototypePedalboardAppearance(state, []).slotsA).toEqual(state.slotsA);
  });

  it.each(PROTOTYPE_POSITIONS)('moves either loop to $id without changing its chain, bypass or physical pedals', ({ id }) => {
    for (const loopId of [1, 2] as const) {
      const state = preset();
      const other = state.loops.find((loop) => loop.id !== loopId)!;
      other.position = PROTOTYPE_POSITIONS.find((position) => position.id !== id)!.id;
      const result = movePrototypeLoop(state, loopId, id);
      expect(result.loops.find((loop) => loop.id === loopId)).toEqual({ ...state.loops.find((loop) => loop.id === loopId), position: id });
      expect(result.loops.find((loop) => loop.id !== loopId)).toBe(other);
      expect(result.slotsA).toBe(state.slotsA);
      expect(new Set(result.loops.map((loop) => loop.position)).size).toBe(2);
    }
  });

  it('rejects an occupied position without displacing or merging either loop', () => {
    const state = preset();
    expect(movePrototypeLoop(state, 1, 'B-post')).toBe(state);
    expect(movePrototypeLoop(state, 2, 'A-pre')).toBe(state);
  });

  it('clears removed loops and reinserts them empty after reload', () => {
    const original = preset();
    original.loops[0].cab = { name: 'Cab', path: 'prototype://cab', enabled: false, parameters: { mix: .5 } };
    const oneRemoved = movePrototypeLoop(original, 1, null);
    expect(oneRemoved.loops[0]).toEqual({ id: 1, position: null, enabled: false, pedals: [], cab: null });
    expect(oneRemoved.loops[1]).toBe(original.loops[1]);
    savePrototypePreset(oneRemoved);
    expect(loadPrototypePreset(preset)).toEqual(oneRemoved);
    expect(movePrototypeLoop(oneRemoved, 1, 'B-post')).toBe(oneRemoved);
    const bothRemoved = movePrototypeLoop(oneRemoved, 2, null);
    expect(bothRemoved.loops[1]).toEqual({ id: 2, position: null, enabled: false, pedals: [], cab: null });
    savePrototypePreset(bothRemoved);
    const loaded = loadPrototypePreset(preset);
    expect(loaded).toEqual(bothRemoved);
    const restored = movePrototypeLoop(movePrototypeLoop(loaded, 2, 'B-post'), 1, 'A-pre');
    expect(restored.loops).toEqual([
      { id: 1, position: 'A-pre', enabled: true, pedals: [], cab: null },
      { id: 2, position: 'B-post', enabled: true, pedals: [], cab: null },
    ]);
  });

  it('removes relay placeholders while preserving physical L1 and L2 pedals', () => {
    const anchor = { ...pedal, metadata: { virtualOnlyRouteAnchor: true } };
    expect(prototypePhysicalSlots([pedal, anchor, null])).toEqual([pedal, null, null]);
  });

  it('keeps its draft in separate tab storage and restores both loop positions', () => {
    const state = movePrototypeLoop(preset(), 1, 'B-mid');
    state.loops[0].cab = { name: 'Prototype cab', path: 'prototype://cabs/example', enabled: true, parameters: { mix: .75 } };
    expect(savePrototypePreset(state)).toBe(true);
    expect(loadPrototypePreset(preset)).toEqual(state);
    expect(localStorage.getItem(PROTOTYPE_STORAGE_KEY)).toBeNull();
  });

  it.each(['choose', 'dry', 'parallel'] as const)('restores Bus B mode %s without losing its contents', (pathBMode) => {
    const state = { ...preset(), pathBMode, slotsB: [pedal] };
    savePrototypePreset(state);
    expect(loadPrototypePreset(preset)).toEqual(state);
  });

  it('opens older drafts with Bus B enabled', () => {
    const state = preset();
    delete state.pathBMode;
    savePrototypePreset(state);
    expect(loadPrototypePreset(preset)).toEqual({ ...state, pathBMode: 'parallel' });
  });

  it('recovers from corrupt drafts and duplicate positions', () => {
    sessionStorage.setItem(PROTOTYPE_STORAGE_KEY, '{bad json');
    expect(loadPrototypePreset(preset)).toEqual(preset());
    sessionStorage.setItem(PROTOTYPE_STORAGE_KEY, JSON.stringify({ ...preset(),
      loops: preset().loops.map((loop) => ({ ...loop, cab: { path: 42 } })),
    }));
    expect(loadPrototypePreset(preset)).toEqual(preset());
    const invalid = preset(); invalid.loops[1].position = invalid.loops[0].position;
    savePrototypePreset(invalid);
    expect(loadPrototypePreset(preset)).toEqual(preset());
  });
});
