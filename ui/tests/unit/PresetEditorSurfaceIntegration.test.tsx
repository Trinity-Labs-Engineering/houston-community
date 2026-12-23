import { doubleTap, mockPrototypeViewport } from '../prototypeViewport';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ComponentProps } from 'react';
import type { VirtualLoopEditor } from '../../src/components/views/VirtualLoopEditor';
import type {
  PresetOnlyEditorChromeProps,
  PresetOnlyEditorNavigationProps,
} from '../../src/components/views/models/preset-editor/PresetOnlyEditorNavigation';

const surface = vi.hoisted(() => ({ props: null as ComponentProps<typeof VirtualLoopEditor> | null }));

const api = vi.hoisted(() => ({
  subscribeFootswitchEvents: vi.fn(() => () => {}),
  subscribeExpressionEvents: vi.fn(() => () => {}),
  subscribeControlStatus: vi.fn(() => () => {}),
  sendPresetMidi: vi.fn(async () => ({ ok: true })),
  activatePresetScene: vi.fn(async () => ({ ok: true })),
  getVirtualPedalLibrary: vi.fn(async () => ({ ok: true, virtualPedals: [] })),
  loadSessionSnapshot: vi.fn(async () => ({ ok: true, snapshot: null })),
  loadPreset: vi.fn(),
  listPresets: vi.fn(async () => ({ ok: true, presets: [] })),
  setControlOutputs: vi.fn(async () => ({ ok: true })),
  saveSessionSnapshot: vi.fn(async () => ({ ok: true })),
  syncVirtualStack: vi.fn(async () => ({ ok: true })),
  syncVirtualStackFor: vi.fn(async () => ({ ok: true })),
  applyFirmwareRoute: vi.fn(async () => ({ ok: true })),
  savePreset: vi.fn(),
  setVirtualPedalParameter: vi.fn(async () => ({ ok: true })),
  setVirtualPedalParameterFor: vi.fn(async () => ({ ok: true })),
  setVirtualPedalEnabled: vi.fn(async () => ({ ok: true })),
  setVirtualPedalEnabledFor: vi.fn(async () => ({ ok: true })),
  setVirtualPedalNamFileFor: vi.fn(async () => ({ ok: true })),
  setVirtualAmpStageFor: vi.fn(async () => ({ ok: true })),
  getVirtualAmpStageStatusFor: vi.fn(async () => ({ ok: true })),
  setRuntimeExpressionAssignments: vi.fn(async () => ({ ok: true })),
  setMixerStripMute: vi.fn(async () => ({ ok: true })),
}));

vi.mock('../../src/lib/houstonApi', () => ({
  connectHoustonApi: vi.fn(async () => api),
  getHoustonApiDiagnostics: () => ({}),
}));
vi.mock('../../src/lib/myPedalboardStorage', () => {
  const state = {
    library: [], slots: [null, null, null, null, null],
    fixedSlots: [
      { id: 'delay', name: 'Fixed Delay', type: 'delay', color: '#16A34A', active: true },
      { id: 'reverb', name: 'Fixed Reverb', type: 'reverb', color: '#16A34A', active: true },
    ],
  };
  return { loadMyPedalboardState: () => state, loadMyPedalboardStateFromApi: async () => state };
});
vi.mock('../../src/components/views/VirtualLoopEditor', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../src/components/views/VirtualLoopEditor')>(),
  VirtualLoopEditor: (props: ComponentProps<typeof VirtualLoopEditor>) => {
    surface.props = props;
    const id = props.initialLoop === 'loop2' ? 2 : 1;
    const instance = `delay-${id}`;
    return <div>
      <button onClick={props.onClose}>Close virtual editor</button>
      <button onClick={() => props[`onLoop${id}ParameterChange`](instance, 'feedback', .4)}>Parameter</button>
      <button onClick={() => props[`onLoop${id}TogglePedalEnabled`](instance, false)}>Pedal bypass</button>
      <button onClick={() => props[`onLoop${id}NamFileChange`](instance, '/captures/drive.nam')}>NAM file</button>
      <button onClick={() => props[`onLoop${id}AmpStageChange`](`amp-${id}`, 'ir', { cabFile: '/irs/cab.wav' })}>IR file</button>
      <button onClick={() => props[`onLoop${id}AmpStageStatusRefresh`](`amp-${id}`)}>Refresh amp</button>
      <button onClick={() => props[`onLoop${id}ExpressionAssignmentChange`]?.(instance, 'feedback', { pedal: 1, inverted: false })}>Expression</button>
      <button onClick={() => props[`onLoop${id}EnabledChange`](false)}>Loop bypass</button>
      <button onClick={() => props[`onUpdateLoop${id}Stack`]([])}>Remove effects</button>
    </div>;
  },
}));
vi.mock('../../src/components/views/VirtualOnlyEditor', async () => {
  const { PresetOnlyEditorNavigation } = await import('../../src/components/views/models/preset-editor/PresetOnlyEditorNavigation');
  return { VirtualOnlyEditor: ({ navigation, onClose }: { navigation: PresetOnlyEditorChromeProps; onClose: () => void }) => (
    <PresetOnlyEditorNavigation {...navigation} onBack={onClose} />
  ) };
});
vi.mock('../../src/components/views/MidiEditor', () => ({ MidiEditor: () => null }));
vi.mock('../../src/components/views/models/preset-editor/PresetEditorDialogs', () => ({
  ParallelLoopWarningDialog: () => null,
  PedalParametersDialog: () => null,
  PresetSettingsDialog: () => null,
}));

import { PresetEditor } from '../../src/components/views/PresetEditor';
import { DEFAULT_APP_THEME } from '../../src/lib/appTheme';
import { firmwareRouteStateFromPresetPayload, outputSourcesForRouting, ROUTE_MISC_L1_PHYSICAL_BYPASS } from '../../src/lib/presetEditorState';

const path = '/presets/physical.json';
const preset = {
  name: 'Physical preset',
  bus_a: [
    { name: 'Overdrive', loop_id: 'L1', enabled: true },
    { name: 'Chorus', loop_id: 'L3', enabled: true },
  ],
  bus_b: [{ name: 'Fuzz', loop_id: 'L2', enabled: true }],
  route_misc: 0x30,
  virtual_stack: [{ name: 'Digital Delay', instance_id: 'delay-1', enabled: true, parameters: { feedback: .2 } }],
  virtual_stacks: { secondary: [{ name: 'Digital Delay', instance_id: 'delay-2', enabled: true, parameters: { feedback: .3 } }] },
  metadata: { ui_state: { path_b_mode: 'parallel', virtual_loop_1_enabled: true, virtual_loop_2_enabled: true,
    virtual_loop_positions: { 1: 'A-pre', 2: null } } },
};
const props = {
  onBack: vi.fn(), onPresetSaved: vi.fn(),
  onNavigateToPedalboard: vi.fn(), onTunerToggle: vi.fn(),
  onMixerToggle: vi.fn(), onMidiToggle: vi.fn(), isMidiPageOpen: false,
  midiInChannel: 1, midiInMode: 'off' as const,
  onMidiInChannelChange: vi.fn(), onMidiInModeChange: vi.fn(), midiMapEntries: [],
  theme: DEFAULT_APP_THEME, 
};

async function openEditor() {
  const editor = render(<PresetEditor {...props} presetPath={path} />);
  await waitFor(() => expect(api.setControlOutputs).toHaveBeenCalled());
  await waitFor(() => expect(screen.queryByText('Loading Preset')).toBeNull());
  return editor;
}

beforeEach(() => {
  mockPrototypeViewport();
  vi.clearAllMocks();
  api.loadPreset.mockResolvedValue({ ok: true, preset });
  api.savePreset.mockResolvedValue({ ok: true, path });
});

async function saveDraft() {
  const count = api.savePreset.mock.calls.length;
  await act(async () => { (window as any).__presetEditorSaveHandler(); });
  await waitFor(() => expect(api.savePreset).toHaveBeenCalledTimes(count + 1));
  return api.savePreset.mock.calls.at(-1)![0];
}

async function placeLoop(id: 1 | 2, position: string) {
  fireEvent.click(document.querySelector(`[data-prototype-position="${position}"]`)!);
  fireEvent.click(await screen.findByRole('button', { name: new RegExp(`^(Move|Add) Virtual Loop ${id} (from|to)`) }));
}

function insertionGeometry() {
  return Object.fromEntries(['A-pre', 'A-mid', 'A-post', 'B-pre', 'B-mid', 'B-post'].map((position) => {
    const cell = document.querySelector(`[data-prototype-position="${position}"]`)!.closest<HTMLElement>('.prototype-insert')!;
    return [position, { left: Number.parseFloat(cell.style.left), width: Number.parseFloat(cell.style.width) }];
  }));
}

function expectFixedInsertionBoundaries() {
  const positions = insertionGeometry();
  for (const [bus, beforeMid] of [['A', 2], ['B', 1]] as const) {
    const slots = Array.from(document.querySelectorAll<HTMLElement>(`[data-prototype-bus="${bus}"] .prototype-physical-slot`))
      .map((slot) => Number.parseFloat(slot.style.left));
    expect(positions[`${bus}-pre`].left).toBeLessThan(slots[0]);
    expect(positions[`${bus}-mid`].left).toBeGreaterThan(slots[beforeMid - 1]);
    expect(positions[`${bus}-mid`].left).toBeLessThan(slots[beforeMid]);
    expect(positions[`${bus}-post`].left).toBeGreaterThan(slots.at(-1)!);
  }
}

describe('live prototype backend integration', () => {
  it('keeps undo available when restoring a virtual effect edit fails and succeeds on retry', async () => {
    await openEditor();
    await screen.findByRole('button', { name: 'Physical preset' });
    fireEvent.click(screen.getByRole('button', { name: /Edit V1 chain/ }));
    const pedal = surface.props!.virtualLoop1Stack[0];
    const initialValue = pedal.parameters!.feedback;
    const nextValue = 25;
    act(() => surface.props!.onLoop1ParameterChange(pedal.instanceId!, 'feedback', nextValue));
    expect(surface.props!.virtualLoop1Stack[0].parameters?.feedback).toBe(nextValue);
    fireEvent.click(screen.getByRole('button', { name: 'Close virtual editor' }));
    const undo = await screen.findByRole('button', { name: 'Undo' }) as HTMLButtonElement;
    const redo = screen.getByRole('button', { name: 'Redo' }) as HTMLButtonElement;

    api.activatePresetScene.mockResolvedValueOnce({ ok: false, error: 'Device unavailable' });
    fireEvent.click(undo);
    await screen.findByText("Couldn't restore preset edit: Device unavailable");
    expect(undo.disabled).toBe(false);
    expect(redo.disabled).toBe(true);

    fireEvent.click(undo);
    await waitFor(() => expect(redo.disabled).toBe(false));
    expect(undo.disabled).toBe(true);
    expect(api.activatePresetScene.mock.calls.at(-1)![1].primary[0].parameters.feedback).toBe(initialValue);

    fireEvent.click(redo);
    await waitFor(() => expect(undo.disabled).toBe(false));
    expect(redo.disabled).toBe(true);
    expect(api.activatePresetScene.mock.calls.at(-1)![1].primary[0].parameters.feedback).toBe(nextValue);
  }, 15000);

  it.each([1, 2] as const)('opens V%s preview shortcuts and keeps folder entry on the canvas', async (id) => {
    await openEditor();
    await placeLoop(2, 'B-post');
    const otherId = id === 1 ? 2 : 1;
    fireEvent.click(screen.getByRole('button', { name: `V${otherId} amp page` }));
    const block = () => document.querySelector(`[data-prototype-chain="${id}"] .prototype-chain-pedals`)!;
    fireEvent.keyDown(block(), { key: 'ArrowRight' });
    expect(document.querySelector(`[data-prototype-chain="${id}"]`)?.getAttribute('data-prototype-folder-page')).toBe(`pedal:delay-${id}`);
    fireEvent.click(block());
    expect(surface.props?.initialLoop).toBe(`loop${id}`);
    expect(surface.props?.initialControlTarget).toEqual({ kind: 'pedal', instanceId: `delay-${id}` });
    fireEvent.click(screen.getByRole('button', { name: 'Close virtual editor' }));
    // Each loop keeps its own preview while the surface is unmounted for controls.
    expect(document.querySelector(`[data-prototype-chain="${id}"]`)?.getAttribute('data-prototype-folder-page')).toBe(`pedal:delay-${id}`);
    expect(document.querySelector(`[data-prototype-chain="${otherId}"]`)?.getAttribute('data-prototype-folder-page')).toBe('amp');
    for (const [page, stage] of [['amp', 'head'], ['cab', 'ir']] as const) {
      fireEvent.click(screen.getByRole('button', { name: `V${id} ${page} page` }));
      fireEvent.click(block());
      expect(surface.props?.initialControlTarget).toEqual({ kind: 'amp-stage', stage });
      fireEvent.click(screen.getByRole('button', { name: 'Close virtual editor' }));
      expect(document.querySelector(`[data-prototype-chain="${id}"]`)?.getAttribute('data-prototype-folder-page')).toBe(page);
      expect(document.querySelector(`[data-prototype-chain="${otherId}"]`)?.getAttribute('data-prototype-folder-page')).toBe('amp');
    }
    fireEvent.click(screen.getByRole('button', { name: `V${id} pedals page` }));
    fireEvent.click(block());
    expect(surface.props?.initialControlTarget).toBeUndefined();
  });

  it('toggles the previewed pedal, amp and cab through their runtime APIs', async () => {
    const { buildDefaultAmpInstance } = await import('../../src/components/views/VirtualLoopEditor');
    const { withAmpStageUpdate } = await import('../../src/components/views/models/virtual-stack/ampStageConfig');
    const amp = withAmpStageUpdate(withAmpStageUpdate(buildDefaultAmpInstance('loop1'), 'head', { modelId: 'marshall-jcm800', enabled: true }), 'ir', { modelId: '4x12', enabled: true });
    api.loadPreset.mockResolvedValue({ ok: true, preset: { ...preset, virtual_stack: [...preset.virtual_stack, amp] } });
    api.setVirtualPedalEnabled.mockResolvedValue({ ok: true });
    api.setVirtualAmpStageFor.mockResolvedValue({ ok: true });
    await openEditor();
    const block = () => document.querySelector('[data-prototype-chain="1"] .prototype-chain-pedals')!;
    fireEvent.keyDown(block(), { key: 'ArrowRight' });
    doubleTap(block());
    await waitFor(() => expect(api.setVirtualPedalEnabled).toHaveBeenCalledWith('delay-1', false));
    fireEvent.click(screen.getByRole('button', { name: 'V1 amp page' }));
    doubleTap(block());
    await waitFor(() => expect(api.setVirtualAmpStageFor).toHaveBeenCalledWith(amp.instanceId, 'head', { enabled: false }, 'primary'));
    fireEvent.click(screen.getByRole('button', { name: 'V1 cab page' }));
    doubleTap(block());
    await waitFor(() => expect(api.setVirtualAmpStageFor).toHaveBeenCalledWith(amp.instanceId, 'ir', { enabled: false }, 'primary'));
    expect(screen.queryByRole('button', { name: 'Close virtual editor' })).toBeNull();
  });

  it('resets previews when another preset loads and when reopening a saved preset', async () => {
    const editor = await openEditor();
    fireEvent.click(screen.getByRole('button', { name: 'V1 cab page' }));
    editor.rerender(<PresetEditor {...props} presetPath="/presets/other.json" />);
    await waitFor(() => expect(api.loadPreset).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(document.querySelector('[data-prototype-chain="1"]')?.getAttribute('data-prototype-folder-page')).toBe('pedals'));
    fireEvent.click(screen.getByRole('button', { name: 'V1 amp page' }));
    editor.unmount();
    await openEditor();
    expect(document.querySelector('[data-prototype-chain="1"]')?.getAttribute('data-prototype-folder-page')).toBe('pedals');
  });

  it('creates a looper template with both empty processors and the stereo defaults', async () => {
    render(<PresetEditor {...props} startBlank />);
    const template = await screen.findByRole('button', { name: /Looper Stereo looping/ });
    await waitFor(() => expect((template as HTMLButtonElement).disabled).toBe(false));
    api.activatePresetScene.mockClear();
    fireEvent.click(template);
    await waitFor(() => expect(api.activatePresetScene).toHaveBeenCalledTimes(1));
    expect(api.activatePresetScene.mock.calls[0].slice(0, 2)).toEqual([
      expect.objectContaining({
        inputRouting: { A: 1, B: 2 }, outputRouting: { A: 1, B: 2 },
        virtualRoute: { v1: 3, v2: 6 }, virtualLoop1Enabled: true, virtualLoop2Enabled: true,
        busASlots: [], busBSlots: [],
      }),
      { primary: [], secondary: [] },
    ]);
    expect(screen.getByRole('button', { name: /Edit V1 chain, Bus A Post/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Edit V2 chain, Bus B Post/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Looper Settings' }));
    expect(screen.getByRole('button', { name: 'Disable Looper' })).toBeTruthy();
  });

  it('converts and reloads without losing pedals or effects, and locks stereo insertion points', async () => {
    const editor = await openEditor();
    const before = await saveDraft();
    api.activatePresetScene.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'Looper Settings' }));
    fireEvent.click(screen.getByRole('button', { name: 'Enable Looper' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    const converted = await saveDraft();
    expect(converted.metadata.recorder_enabled).toBe(true);
    expect(converted.virtual_route).toEqual({ v1: 3, v2: 6 });
    for (const key of ['bus_a', 'bus_b', 'virtual_stack', 'virtual_stacks', 'midi']) {
      expect(converted[key]).toEqual(before[key]);
    }
    expect(api.activatePresetScene).toHaveBeenCalledTimes(1);
    expect(api.activatePresetScene.mock.calls[0][1]).toEqual({ primary: before.virtual_stack, secondary: before.virtual_stacks.secondary });
    expect(screen.queryByRole('button', { name: /empty virtual position/ })).toBeNull();
    expect((screen.getByRole('button', { name: 'Remove Parallel Bus B' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Dry', exact: true }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: /Edit V1 chain/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Loop bypass' }));
    expect(api.setMixerStripMute).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Close virtual editor' }));
    editor.unmount();
    api.loadPreset.mockResolvedValue({ ok: true, preset: converted });
    await openEditor();
    expect(screen.getByRole('button', { name: /Edit V1 chain, Bus A Post/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Edit V2 chain, Bus B Post/ })).toBeTruthy();
    expect((await saveDraft()).metadata.recorder_enabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Looper Settings' }));
    fireEvent.click(screen.getByRole('button', { name: 'Disable Looper' }));
    await placeLoop(1, 'A-pre');
    expect((await saveDraft()).virtual_route).toEqual({ v1: 1, v2: 6 });
  });

  it('keeps the original preset after a failed conversion and allows retrying', async () => {
    await openEditor();
    const before = await saveDraft();
    api.activatePresetScene.mockResolvedValueOnce({ ok: false, error: 'Device unavailable' });
    fireEvent.click(screen.getByRole('button', { name: 'Looper Settings' }));
    fireEvent.click(screen.getByRole('button', { name: 'Enable Looper' }));
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'Looper setup failed: Device unavailable');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(await saveDraft()).toEqual(before);
    fireEvent.click(screen.getByRole('button', { name: 'Looper Settings' }));
    fireEvent.click(screen.getByRole('button', { name: 'Enable Looper' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect((await saveDraft()).metadata.recorder_enabled).toBe(true);
  });

  it('restores parked Bus B pedals when converting a dry path into a looper', async () => {
    api.loadPreset.mockResolvedValue({ ok: true, preset: {
      ...preset, bus_b: [], metadata: { ui_state: {
        ...preset.metadata.ui_state, path_b_mode: 'dry',
        parked_bus_b: { slots: preset.bus_b, loop1_enabled: false, loop2_enabled: true },
      } },
    } });
    await openEditor();
    fireEvent.click(screen.getByRole('button', { name: 'Looper Settings' }));
    fireEvent.click(screen.getByRole('button', { name: 'Enable Looper' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect((await saveDraft()).bus_b).toEqual([expect.objectContaining({ name: 'Fuzz', loop_id: 'L2' })]);
    expect(api.activatePresetScene.mock.calls.at(-1)![0]).toMatchObject({ busBSlots: [2], virtualRoute: { v1: 3, v2: 6 } });
  });

  it('starts an empty preset without virtual loops and inserts an empty V1 without a physical relay anchor', async () => {
    api.loadPreset.mockResolvedValue({ ok: true, preset: { name: 'Empty preset', bus_a: [], bus_b: [], virtual_stack: [], metadata: { ui_state: { path_b_mode: 'parallel' } } } });
    await openEditor();
    expect(screen.queryByRole('button', { name: /Edit V[12] chain/ })).toBeNull();
    expectFixedInsertionBoundaries();
    expect((await saveDraft()).virtual_route).toEqual({ v1: 0, v2: 0 });
    await placeLoop(1, 'A-mid');
    await waitFor(() => expect(api.activatePresetScene.mock.calls.at(-1)![0]).toMatchObject({
      busASlots: [], busBSlots: [], virtualRoute: { v1: 2, v2: 0 }, virtualLoop1Enabled: true,
    }));
    const saved = await saveDraft();
    expect(saved.bus_a).toEqual([]);
    expect(saved.bus_b).toEqual([]);
    expect(saved.virtual_route).toEqual({ v1: 2, v2: 0 });
    expect(saved.metadata.ui_state.virtual_loop_1_enabled).toBe(true);
  });

  it('displays firmware routing failures when an insertion is rejected', async () => {
    await openEditor();
    api.activatePresetScene.mockResolvedValueOnce({ ok: false, error: 'Independent virtual routing requires ACP 1.4 firmware.' });
    await placeLoop(1, 'A-mid');
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'Virtual routing unavailable: Independent virtual routing requires ACP 1.4 firmware.');
    expect(screen.getByRole('button', { name: /Edit V1 chain, Bus A Pre/ })).toBeTruthy();
    expect((await saveDraft()).virtual_route).toEqual({ v1: 1, v2: 0 });
  });

  it('persists a complete route when saving a standard preset', async () => {
    await openEditor();
    const saved = await saveDraft();
    expect(saved.route_iov).toEqual(expect.any(Number));
    expect(saved.route_slots).toEqual(expect.any(Number));
    expect(saved.route_misc).toEqual(expect.any(Number));
    const reconstructed = firmwareRouteStateFromPresetPayload({
      route_iov: saved.route_iov,
      route_slots: saved.route_slots,
      route_misc: saved.route_misc,
    });
    expect(reconstructed).toMatchObject({
      stateCode: saved.bus_state,
      routeIov: saved.route_iov,
    });
  });

  it('saves, sends and reloads all six insertion positions without changing physical slots or stacks', async () => {
    const editor = await openEditor();
    const baseline = await saveDraft();
    const calls = [api.applyFirmwareRoute.mock.calls.length, api.activatePresetScene.mock.calls.length];
    for (const [position, routePosition] of [['A-mid', 2], ['A-post', 3], ['B-pre', 4], ['B-mid', 5], ['B-post', 6], ['A-pre', 1]] as const) {
      await placeLoop(1, position);
      const saved = await saveDraft();
      expect(saved.metadata.ui_state.virtual_loop_positions).toEqual({ 1: position, 2: null });
      expect(saved.virtual_route).toEqual({ v1: routePosition, v2: 0 });
      await waitFor(() => expect(api.activatePresetScene.mock.calls.at(-1)![0]).toMatchObject({
        virtualRoute: { v1: routePosition, v2: 0 }, virtualLoop1Enabled: true, virtualLoop2Enabled: false,
      }));
      for (const key of ['bus_a', 'bus_b', 'route_misc', 'virtual_stack', 'virtual_stacks', 'mixer', 'midi']) {
        expect(saved[key]).toEqual(baseline[key]);
      }
    }
    expect(api.applyFirmwareRoute).toHaveBeenCalledTimes(calls[0]);
    expect(api.activatePresetScene).toHaveBeenCalledTimes(calls[1] + 6);
    expect(api.setMixerStripMute).not.toHaveBeenCalled();
    expect(api.syncVirtualStack).not.toHaveBeenCalled();
    expect(api.syncVirtualStackFor).not.toHaveBeenCalled();
    await placeLoop(1, 'B-mid');
    const saved = await saveDraft();
    editor.unmount();
    api.loadPreset.mockResolvedValue({ ok: true, preset: saved });
    await openEditor();
    expect(screen.getByRole('button', { name: /Edit V1 chain, Bus B Mid/ })).toBeTruthy();
    expect(api.activatePresetScene.mock.calls.at(-1)![0]).toMatchObject({ busASlots: [1, 3], busBSlots: [2] });
  }, 15000);

  it('keeps V1 at its insertion point when the independent physical L1 moves or bypasses', async () => {
    await openEditor();
    await placeLoop(1, 'B-post');
    fireEvent.click(screen.getByRole('button', { name: /Move Overdrive/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Add Pedal to A4' }));
    await waitFor(() => expect(api.applyFirmwareRoute).toHaveBeenLastCalledWith(expect.objectContaining({
      busASlots: [3, 1], busBSlots: [2], virtualLoop1Enabled: true, virtualRoute: { v1: 6, v2: 0 },
    }), 'firmware'));
    expect(screen.getByRole('button', { name: /Edit V1 chain, Bus B Post/ })).toBeTruthy();
    doubleTap(screen.getByRole('button', { name: /Move Overdrive/ }));
    await waitFor(() => expect(api.applyFirmwareRoute.mock.calls.at(-1)![0]).toMatchObject({
      busASlots: [3, 1], virtualLoop1Enabled: true, virtualRoute: { v1: 6, v2: 0 }, loopBypass: expect.objectContaining({ 1: true }),
    }));
  });

  it('keeps all insertion points fixed when physical pedals move across gaps or bypass', async () => {
    await openEditor();
    expectFixedInsertionBoundaries();
    const initialGeometry = insertionGeometry();

    fireEvent.click(screen.getByRole('button', { name: /Move Overdrive/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Add Pedal to A4' }));
    await waitFor(() => expect(api.applyFirmwareRoute.mock.calls.at(-1)![0]).toMatchObject({
      busASlots: [3, 1], busBSlots: [2],
    }));
    expect(insertionGeometry()).toEqual(initialGeometry);
    expectFixedInsertionBoundaries();

    fireEvent.click(screen.getByRole('button', { name: /Move Fuzz/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Add Pedal to B3' }));
    const moved = await saveDraft();
    expect(moved.bus_b).toEqual([expect.objectContaining({ loop_id: 'L2', metadata: expect.objectContaining({ slot_index: 2 }) })]);
    expect(insertionGeometry()).toEqual(initialGeometry);
    expectFixedInsertionBoundaries();

    doubleTap(screen.getByRole('button', { name: /Move Chorus/ }));
    await waitFor(() => expect(api.applyFirmwareRoute.mock.calls.at(-1)![0]).toMatchObject({
      loopBypass: expect.objectContaining({ 3: true }),
    }));
    expect(insertionGeometry()).toEqual(initialGeometry);
    expectFixedInsertionBoundaries();
  });

  it('keeps legacy relay anchors visible and movable without rewriting them', async () => {
    api.loadPreset.mockResolvedValue({ ok: true, preset: { ...preset,
      route_misc: preset.route_misc | ROUTE_MISC_L1_PHYSICAL_BYPASS,
      bus_a: [{ name: 'Virtual Loop 1 Route', loop_id: 'L1', enabled: false,
        metadata: { routePlaceholder: true, virtualOnlyRouteAnchor: true } }], bus_b: [],
    } });
    await openEditor();
    fireEvent.click(screen.getByRole('button', { name: /Move Virtual Loop 1 Route/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Add Pedal to A4' }));
    const saved = await saveDraft();
    expect(saved.bus_a).toEqual([expect.objectContaining({ loop_id: 'L1', enabled: false,
      metadata: expect.objectContaining({ slot_index: 3, virtualOnlyRouteAnchor: true }),
    })]);
    expect(firmwareRouteStateFromPresetPayload(saved)).toMatchObject({ busASlots: [1], virtualLoop1Enabled: true });
  });

  it('uses live routing, mixer, control-output, MIDI and tuner actions', async () => {
    await openEditor();
    fireEvent.click(screen.getByRole('button', { name: 'Path A input 1. Select next input' }));
    await waitFor(() => expect(api.applyFirmwareRoute.mock.calls.at(-1)![0].inputRouting.A).toBe(2));
    fireEvent.click(screen.getByRole('button', { name: 'Left Output Source BUSA. Select Next Source' }));
    await waitFor(() => {
      const route = api.applyFirmwareRoute.mock.calls.at(-1)![0];
      expect(outputSourcesForRouting(route.outputRouting, route.outputBasePair)).toEqual({ 1: 'MIX', 2: 'BUSB' });
    });
    fireEvent.click(screen.getByRole('button', { name: 'Swap Left and Right Output Sources' }));
    await waitFor(() => expect(api.applyFirmwareRoute.mock.calls.at(-1)![0].outputBasePair).toBe('BUSB/BUSA'));
    fireEvent.click(screen.getByRole('button', { name: 'CTRL Outputs' }));
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: '1' }));
    await waitFor(() => expect(api.setControlOutputs).toHaveBeenLastCalledWith(true, false, 'ctrl'));
    fireEvent.click(screen.getByRole('button', { name: 'Close CTRL output menu' }));
    fireEvent.click(screen.getByRole('button', { name: 'Mixer', exact: true }));
    fireEvent.click(screen.getByRole('button', { name: 'Midi' }));
    fireEvent.click(screen.getByRole('button', { name: 'Tuner' }));
    await waitFor(() => expect(props.onMixerToggle).toHaveBeenCalledOnce());
    expect(props.onMidiToggle).toHaveBeenCalledOnce();
    expect(props.onTunerToggle).toHaveBeenCalledOnce();
  });

  it.each([1, 2] as const)('edits V%s using the existing primary/secondary runtime callbacks', async (id) => {
    await openEditor();
    if (id === 2) await placeLoop(2, 'B-post');
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`Edit V${id} chain`) }));
    for (const name of ['Parameter', 'Pedal bypass', 'NAM file', 'IR file', 'Refresh amp', 'Expression', 'Loop bypass']) {
      fireEvent.click(screen.getByRole('button', { name, exact: true }));
    }
    const stack = id === 1 ? 'primary' : 'secondary';
    await waitFor(() => expect(api.setVirtualPedalNamFileFor).toHaveBeenCalledWith(`delay-${id}`, '/captures/drive.nam', stack));
    expect(api.setVirtualAmpStageFor).toHaveBeenCalledWith(`amp-${id}`, 'ir', { cabFile: '/irs/cab.wav' }, stack);
    expect(api.getVirtualAmpStageStatusFor).toHaveBeenCalledWith(`amp-${id}`, stack);
    const parameter = id === 1 ? api.setVirtualPedalParameter : api.setVirtualPedalParameterFor;
    expect(parameter.mock.calls[0].slice(0, 3)).toEqual([`delay-${id}`, 'feedback', .4]);
    if (id === 2) expect(parameter.mock.calls[0][3]).toBe('secondary');
    const toggle = id === 1 ? api.setVirtualPedalEnabled : api.setVirtualPedalEnabledFor;
    expect(toggle.mock.calls[0].slice(0, 2)).toEqual([`delay-${id}`, false]);
    expect(api.setRuntimeExpressionAssignments).toHaveBeenCalled();
    expect(api.setMixerStripMute).toHaveBeenCalledWith(`virtual-loop-in-${id}`, true);
    fireEvent.click(screen.getByRole('button', { name: 'Remove effects' }));
    await waitFor(() => expect(id === 1 ? api.syncVirtualStack : api.syncVirtualStackFor).toHaveBeenCalled(), { timeout: 3000 });
  });
});


describe('amp stage runtime command sequences', () => {
  it('inserts the first wrapper once, applies canonical state, then uses only stage RPCs', async () => {
    const { withAmpStageUpdate } = await import('../../src/components/views/models/virtual-stack/ampStageConfig');
    let backendStack: any[] = [];
    api.syncVirtualStack.mockImplementation(async stack => { backendStack = structuredClone(stack); return { ok: true, virtualStack: backendStack }; });
    api.setVirtualAmpStageFor.mockImplementation(async (instanceId, stage, updates) => {
      backendStack = backendStack.map(amp => (amp.instance_id ?? amp.instanceId) === instanceId
        ? withAmpStageUpdate(amp, stage, updates) : amp);
      return { ok: true, virtualStack: structuredClone(backendStack) };
    });
    await openEditor();
    fireEvent.click(screen.getByRole('button', { name: /Edit V1 chain/ }));
    await act(async () => { await surface.props!.onEnsureAmpStage!('loop1', 'head', { modelId: 'marshall-jcm800', enabled: true }); });
    expect(api.syncVirtualStack).toHaveBeenCalledTimes(1);
    expect(api.setVirtualAmpStageFor).not.toHaveBeenCalled();
    const amp = surface.props!.virtualLoop1Stack.find(pedal => pedal.type === 'amp')!;
    expect(amp.metadata!.amp_stage_config).toMatchObject({ head: { modelId: 'marshall-jcm800' } });
    await act(async () => { await surface.props!.onLoop1AmpStageChange(amp.instanceId!, 'nam', { fileA: '/models/a.nam', enabled: true }); });
    await act(async () => { await surface.props!.onLoop1AmpStageChange(amp.instanceId!, 'ir', { cabFile: '/irs/a.wav', micFile: '', enabled: true }); });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 160)); });
    expect(api.syncVirtualStack).toHaveBeenCalledTimes(1);
    expect(api.setVirtualAmpStageFor).toHaveBeenCalledTimes(2);
    expect(surface.props!.virtualLoop1Stack.find(pedal => pedal.type === 'amp')!.metadata!.amp_stage_config).toMatchObject({
      head: { enabled: false, tubeIndex: 18 }, nam: { fileA: '/models/a.nam' }, ir: { cabFile: '/irs/a.wav' },
    });
  });

  it('does not persist a rejected insertion or apply it to a newly loaded preset', async () => {
    let finish!: (response: any) => void;
    api.syncVirtualStack.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const editor = await openEditor();
    fireEvent.click(screen.getByRole('button', { name: /Edit V1 chain/ }));
    let pending: Promise<any>;
    act(() => { pending = surface.props!.onEnsureAmpStage!('loop1', 'head', { modelId: 'marshall-jcm800' }); });
    await waitFor(() => expect(api.syncVirtualStack).toHaveBeenCalledTimes(1));
    expect(surface.props!.virtualLoop1Stack.some(pedal => pedal.type === 'amp')).toBe(false);
    const oldRequest = api.syncVirtualStack.mock.calls[0][0];
    api.loadPreset.mockResolvedValue({ ok: true, preset: { ...preset, name: 'New preset' } });
    editor.rerender(<PresetEditor {...props} presetPath="/presets/new.json" />);
    await waitFor(() => expect(api.loadPreset).toHaveBeenCalledTimes(2));
    await act(async () => { finish({ ok: true, virtualStack: oldRequest }); await pending!; });
    const saved = await saveDraft();
    expect(saved.virtual_stack.some((pedal: any) => pedal.type === 'amp')).toBe(false);
  });
});

it('preserves a newer Head parameter commit when an older IR response arrives', async () => {
  const { buildDefaultAmpInstance } = await import('../../src/components/views/VirtualLoopEditor');
  const { withAmpStageUpdate, withAmpParameterValue } = await import('../../src/components/views/models/virtual-stack/ampStageConfig');
  const amp = withAmpStageUpdate(buildDefaultAmpInstance('loop1'), 'head', { modelId: 'marshall-jcm800' });
  api.loadPreset.mockResolvedValue({ ok: true, preset: { ...preset, virtual_stack: [amp] } });
  api.syncVirtualStack.mockResolvedValue({ ok: true });
  let finish!: (response: any) => void;
  api.setVirtualAmpStageFor.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  api.setVirtualPedalParameter.mockResolvedValue({ ok: true });
  await openEditor();
  fireEvent.click(screen.getByRole('button', { name: /Edit V1 chain/ }));
  let request!: Promise<any>;
  act(() => { request = surface.props!.onLoop1AmpStageChange(amp.instanceId!, 'ir', { cabFile: '/new.wav', enabled: true }); });
  await waitFor(() => expect(api.setVirtualAmpStageFor).toHaveBeenCalledOnce());
  act(() => surface.props!.onLoop1ParameterChange(amp.instanceId!, 'amp_model.marshall-jcm800.gain', .8));
  await act(async () => {
    finish({ ok: true, virtualStack: [withAmpStageUpdate(withAmpParameterValue(amp, 'amp_model.marshall-jcm800.gain', .1), 'ir', { cabFile: '/new.wav', enabled: true })] });
    await request;
  });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 160)); });
  const saved = surface.props!.virtualLoop1Stack.find(pedal => pedal.type === 'amp')!;
  expect(saved.parameters!['amp_model.marshall-jcm800.gain']).toBe(.8);
  expect(saved.metadata!.amp_stage_config).toMatchObject({ head: { controls: { gain: .8 } }, ir: { cabFile: '/new.wav' } });
  expect(api.syncVirtualStack).not.toHaveBeenCalled();
});

it.each(['head', 'nam'] as const)('acknowledges both amp stages when replacing the slot with %s', async stage => {
  const { buildDefaultAmpInstance } = await import('../../src/components/views/VirtualLoopEditor');
  const { withAmpStageUpdate, normaliseStageConfig } = await import('../../src/components/views/models/virtual-stack/ampStageConfig');
  const head = { modelId: 'marshall-jcm800', enabled: true };
  const nam = { fileA: '/NAM/Amps/capture.nam', enabled: true };
  const original = withAmpStageUpdate(buildDefaultAmpInstance('loop1'), stage === 'head' ? 'nam' : 'head', stage === 'head' ? nam : head);
  const updates = stage === 'head' ? head : nam;
  const canonical = withAmpStageUpdate(original, stage, updates);
  api.loadPreset.mockResolvedValue({ ok: true, preset: { ...preset, virtual_stack: [original] } });
  api.setVirtualAmpStageFor.mockResolvedValue({ ok: true, virtualStack: [canonical] });
  await openEditor();
  fireEvent.click(screen.getByRole('button', { name: /Edit V1 chain/ }));
  await act(async () => {
    await surface.props!.onLoop1AmpStageChange(original.instanceId!, stage, updates);
  });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 160)); });
  const saved = surface.props!.virtualLoop1Stack.find(pedal => pedal.type === 'amp')!;
  const config = normaliseStageConfig(saved.metadata);
  expect(config.head).toEqual(normaliseStageConfig(canonical.metadata).head);
  expect(config.nam).toEqual(normaliseStageConfig(canonical.metadata).nam);
  expect(api.syncVirtualStack).not.toHaveBeenCalled();
});
