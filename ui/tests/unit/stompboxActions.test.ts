import { mixerStateFromPayload } from '../../src/lib/runtimeMixerState';
import { describe, expect, it, vi } from 'vitest';
import { changeBoard, resumeSettings, settingsForSession, startBoard, type Action, type LiveBoard } from '../../src/components/views/stompboxActions';
import { loadColorPaletteConfig } from '../../src/lib/colorPalettes';
import type { HoustonApi } from '../../src/lib/houstonApi';
import { firmwareRouteStateFromPresetPayload, outputSourcesForRouting } from '../../src/lib/presetEditorState';
import { stompboxPresetPayload, stompboxRoute } from '../../src/lib/stompboxMode';

function fixture() {
  const ok = async () => ({ ok: true });
  const api = {
    activatePresetScene: vi.fn(ok), applyFirmwareRoute: vi.fn(ok), syncVirtualStack: vi.fn(ok), syncVirtualStackFor: vi.fn(ok),
    setVirtualPedalEnabled: vi.fn(ok), setVirtualPedalEnabledFor: vi.fn(ok),
    setVirtualPedalParameterFor: vi.fn(ok),
    getVirtualPedalLibrary: async () => ({ ok: true, virtualPedals: ['delay', 'boost'].map(type =>
      ({ id: type, type, name: type, parameters: { gain: 1 } })) }),
  };
  let mode: LiveBoard = { enabled: [false, false, true, false, false], input: 1,
    order: [3, 2, 1, 4, 5], previousRoute: null, pedals: [], page: { kind: 'a' } };
  const send = async (action: Action) => {
    const result = await changeBoard(api as unknown as HoustonApi, mode, action, loadColorPaletteConfig());
    if (!result) throw new Error('Unexpected exit');
    mode = result;
  };
  const tap = (slot: number) => send({ slot });
  const hold = (slot: number) => send({ slot, hold: true });
  const save = () => stompboxPresetPayload(mode, { name: 'Board', tag: '', color: '#112233' });
  return { api, send, tap, hold, save, read: () => mode };
}

describe('Stompbox pages', () => {
  it('commits Bus B mixer and relay changes in the same live update', async () => {
    const { api, read, hold, tap, send } = fixture();
    const mode = read();
    mode.mixer = mixerStateFromPayload();
    const target = (mute: boolean) => expect.arrayContaining([expect.objectContaining({ bus: 'b', mute })]);
    expect(stompboxRoute(mode).mixerTargets).toEqual(target(true));
    await hold(5);
    await tap(3);
    await tap(3);
    expect(api.applyFirmwareRoute).toHaveBeenLastCalledWith(expect.objectContaining({
      busBSlots: [1], mixerTargets: target(false), loopBypass: expect.objectContaining({ 1: false }),
    }), 'stompbox');
    await send({ from: 3, to: 4 });
    await tap(4);
    expect(api.applyFirmwareRoute).toHaveBeenLastCalledWith(expect.objectContaining({
      mixerTargets: target(false), loopBypass: expect.objectContaining({ 1: true }),
    }), 'stompbox');
    await hold(5);
    await tap(3);
    expect(api.applyFirmwareRoute).toHaveBeenLastCalledWith(expect.objectContaining({
      busBSlots: [], mixerTargets: target(true),
    }), 'stompbox');
  });

  it('taps toggle, holds edit and dragging swaps inserts without sharing a position', async () => {
    const { api, read, hold, tap, send, save } = fixture();
    await hold(5);
    await tap(1);
    expect(read().page.kind).toBe('b');
    expect(read().loops?.[1]).toBe(true);
    await send({ move: 1, position: 'A-post' });
    expect(read().positions).toEqual({ 1: 'A-post', 2: 'A-pre' });
    await send({ move: 1, position: 'B-mid' });
    expect(save().metadata.ui_state.path_b_mode).toBe('parallel');
    expect(firmwareRouteStateFromPresetPayload(save())?.virtualRoute).toEqual({ v1: 5, v2: 1 });
    await tap(1);
    expect(read().loops?.[1]).toBe(false);
    await hold(1);
    expect(read().page).toMatchObject({ kind: 'editor', loop: 1 });
    expect(api.activatePresetScene).toHaveBeenCalledTimes(1);
  });

  it('moves an enabled loop between buses without duplicating it and round trips split routing', async () => {
    const { send, hold, tap, read, save } = fixture();
    await hold(5);
    await tap(5);
    await tap(5);
    await send({ from: 5, to: 4 });
    await send({ settings: { inputB: 2, outputs: { 1: 'BUSB', 2: 'BUSA' } } });
    const saved = save();
    expect(saved.bus_b[0]).toMatchObject({ loop_id: 'L3', metadata: { slot_index: 1 } });
    expect(saved.bus_a.some(item => item.loop_id === 'L3')).toBe(false);
    const route = firmwareRouteStateFromPresetPayload(saved)!;
    expect(route.busBSlots).toEqual([3]);
    expect(route.inputRouting).toEqual({ A: 1, B: 2 });
    expect(outputSourcesForRouting(route.outputRouting, route.outputBasePair)).toEqual({ 1: 'BUSB', 2: 'BUSA' });
    await hold(5);
    await tap(1);
    expect(stompboxRoute(read()).busASlots).toEqual([3]);
  });

  it('auditions, cancels, confirms, adjusts, bypasses and moves a secondary effect', async () => {
    const { api, send, hold, tap, read, save } = fixture();
    await hold(5);
    await tap(2);
    await hold(2);
    await tap(3);
    expect(save().virtual_stacks.secondary).toEqual([]);
    await hold(5);
    expect(api.syncVirtualStackFor).toHaveBeenLastCalledWith([], 'secondary');
    await tap(3);
    await tap(5);
    await tap(3);
    await tap(4);
    const instance = read().stacks![2][0].instanceId!;
    await send({ instance, key: 'gain', value: 4 });
    expect(api.setVirtualPedalParameterFor).toHaveBeenCalledWith(instance, 'gain', 4, 'secondary');
    await tap(3);
    expect(api.setVirtualPedalEnabledFor).toHaveBeenCalledWith(instance, false, 'secondary');
    await send({ from: 3, to: 5 });
    const saved = save();
    expect(saved.virtual_stacks.secondary[0]).toMatchObject({
      enabled: false, parameters: { gain: 4 }, metadata: { virtual_slot_index: 4 },
    });
    expect(firmwareRouteStateFromPresetPayload(saved)).toMatchObject({ virtualLoop2Enabled: true, virtualRoute: { v2: 3 } });
    expect(api.syncVirtualStack).not.toHaveBeenCalled();
    const resumed = resumeSettings(JSON.parse(JSON.stringify(settingsForSession(read()))));
    await startBoard(api as unknown as HoustonApi, { ...read(), ...resumed });
    expect(api.activatePresetScene).toHaveBeenLastCalledWith(expect.objectContaining({ virtualLoop2Enabled: true }),
      { primary: [], secondary: saved.virtual_stacks.secondary }, 'stompbox', undefined, undefined);
    await tap(1);
    await tap(4);
    expect(save().virtual_stacks.secondary.map(p => p.id)).toEqual(['delay', 'boost']);
  });
});
