import { mockPrototypeViewport } from '../prototypeViewport';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const virtualEditor = vi.hoisted(() => ({ props: null as any }));

const api = vi.hoisted(() => ({
  subscribeFootswitchEvents: vi.fn(() => () => {}),
  subscribeExpressionEvents: vi.fn(() => () => {}),
  subscribeControlStatus: vi.fn(() => () => {}),
  sendPresetMidi: vi.fn(),
  setMixerStripSolo: vi.fn(async () => ({ ok: true })),
  setMixerStripMute: vi.fn(async () => ({ ok: true })),
  activatePresetScene: vi.fn(),
  applyFirmwareRoute: vi.fn(async () => ({ ok: true })),
  getVirtualPedalLibrary: vi.fn(async () => ({ ok: true, virtualPedals: [] })),
  loadSessionSnapshot: vi.fn(),
  loadPreset: vi.fn(),
  listPresets: vi.fn(async () => ({ ok: true, presets: [] })),
  setControlOutputs: vi.fn(async () => ({ ok: true })),
  saveSessionSnapshot: vi.fn(async () => ({ ok: true })),
  syncVirtualStack: vi.fn(async () => ({ ok: true })),
  syncVirtualStackFor: vi.fn(async () => ({ ok: true })),
}));

vi.mock('../../src/lib/houstonApi', () => ({
  connectHoustonApi: vi.fn(async () => api),
  getHoustonApiDiagnostics: () => ({}),
}));
vi.mock('../../src/lib/myPedalboardStorage', () => {
  const state = { library: [], slots: [null, null, null, null, null], fixedSlots: [null, null] };
  return {
    loadMyPedalboardState: () => state,
    loadMyPedalboardStateFromApi: async () => state,
  };
});

vi.mock('../../src/components/views/VirtualLoopEditor', () => ({
  VirtualLoopEditor: () => null,
  buildDefaultAmpInstance: vi.fn(),
}));
vi.mock('../../src/components/views/VirtualOnlyEditor', () => ({ VirtualOnlyEditor: (props: any) => { virtualEditor.props = props; return null; } }));
vi.mock('../../src/components/views/MidiEditor', () => ({ MidiEditor: () => null }));

vi.mock('../../src/components/views/models/preset-editor/PresetEditorDialogs', () => ({
  PedalParametersDialog: () => null,
  PresetSettingsDialog: () => null,
  ParallelLoopWarningDialog: () => null,
}));

import { PresetEditor } from '../../src/components/views/PresetEditor';
import { DEFAULT_APP_THEME } from '../../src/lib/appTheme';

const props = {
  onBack: vi.fn(),
  onNavigateToPedalboard: vi.fn(),
  onTunerToggle: vi.fn(),
  onMixerToggle: vi.fn(),
  onMidiToggle: vi.fn(),
  isMidiPageOpen: false,
  midiInChannel: 1,
  midiInMode: 'off' as const,
  onMidiInChannelChange: vi.fn(),
  onMidiInModeChange: vi.fn(),
  midiMapEntries: [],
  theme: DEFAULT_APP_THEME,
  focusModeEnabled: false,
  onFocusModeChange: vi.fn(),
};

const lowPreset = {
  name: 'Quiet preset',
  midi: { midi_out: ['1,7', '2,11,64'] },
  metadata: { ui_state: { control_outputs: { '1': true, '2': false } } },
  mixer: {
    type: 'Mixer',
    metadata: { expression_assignments: { 'bus-a-gain': 1 } },
    schema_version: '2.0',
    data: [[20, 30, 40, 50, 60, 70], (1 << 3) | (1 << 13)],
  },
};

function expectSavedMixerApplied() {
  expect(api.activatePresetScene).toHaveBeenLastCalledWith(
    expect.objectContaining({
      globalMute: false,
      busBPhaseInvert: true,
      mixerTargets: [
        { bus: 'a', attenuationDb: 36, mute: false },
        { bus: 'b', attenuationDb: 30, mute: true },
      ],
    }),
    expect.any(Object),
    'preset',
    undefined,
    [
      { stripId: 'virtual-loop-in-1', level: 20 },
      { stripId: 'virtual-loop-in-2', level: 30 },
      { stripId: 'virtual-loop-out-1', level: 60 },
      { stripId: 'virtual-loop-out-2', level: 70 },
    ],
    { mixer: { 'bus-a-gain': 1 } },
    {},
  );
}

beforeEach(() => {
  mockPrototypeViewport();
  vi.clearAllMocks();
  virtualEditor.props = null;
  api.sendPresetMidi.mockResolvedValue({ ok: true });
  api.activatePresetScene.mockResolvedValue({ ok: true });
  api.loadSessionSnapshot.mockResolvedValue({ ok: true, snapshot: null });
  api.loadPreset.mockResolvedValue({ ok: true, preset: lowPreset });
});

describe('preset editor initial runtime activation', () => {
  it.each([true, false])('recalls saved input buffer disabled=%s inside scene activation', async (disabled) => {
    api.loadPreset.mockResolvedValue({ ok: true, preset: {
      ...lowPreset,
      metadata: { ui_state: { ...lowPreset.metadata.ui_state, input_buffers_disabled: disabled } },
    } });
    render(<PresetEditor {...props} presetPath="/presets/buffers.json" />);
    await waitFor(() => expect(api.activatePresetScene).toHaveBeenCalledOnce());
    expect(api.activatePresetScene.mock.calls[0][6]).toEqual({ inputBuffersDisabled: disabled });
  });

  it('preserves Input 2 but locks outputs to MIX until Bus B is added', async () => {
    api.loadPreset.mockResolvedValue({ ok: true, preset: {
      ...lowPreset,
      metadata: { ui_state: {
        path_b_mode: 'parallel', bus_input_routing: { A: 2, B: 1 },
        bus_output_routing: { A: 2, B: 1 }, iov_output_base_pair: 'BUSB/BUSA',
      } },
    } });
    render(<PresetEditor {...props} presetPath="/presets/right.json" />);
    await waitFor(() => expect(api.activatePresetScene).toHaveBeenCalledOnce());
    fireEvent.click(screen.getByRole('button', { name: 'Remove Parallel Bus B' }));
    await waitFor(() => expect(api.applyFirmwareRoute).toHaveBeenLastCalledWith(expect.objectContaining({
      inputRouting: { A: 2, B: 1 }, outputRouting: { A: 'MIX', B: 'MIX' },
    }), 'firmware'));
    const routeCalls = api.applyFirmwareRoute.mock.calls.length;
    fireEvent.click(screen.getByRole('button', { name: 'Swap Left and Right Output Sources' }));
    expect(screen.getByText('Outputs Are Fixed to MIX')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Got It' }));
    expect(screen.queryByRole('button', { name: 'Use L6 and L7 as one stereo loop' })).toBeNull();
    for (const name of ['Left Output Source MIX. Select Next Source', 'Right Output Source MIX. Select Next Source']) {
      fireEvent.click(screen.getByRole('button', { name }));
      expect(screen.getByText('Outputs Are Fixed to MIX')).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Got It' }));
    }
    expect(api.applyFirmwareRoute).toHaveBeenCalledTimes(routeCalls);
    expect(screen.getByRole('button', { name: 'Path A input 2. Select next input' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Add Parallel Bus B' }));
    await waitFor(() => expect(api.applyFirmwareRoute).toHaveBeenLastCalledWith(expect.objectContaining({
      inputRouting: { A: 2, B: 1 }, outputRouting: { A: 'MIX', B: 'MIX' },
    }), 'firmware'));
  });

  it('saves a dry blend without B loops and restores the effects path after reload', async () => {
    api.loadPreset.mockResolvedValue({ ok: true, preset: {
      ...lowPreset,
      bus_a: [{ name: 'Drive', loop_id: 'L3', enabled: true }],
      bus_b: [{ name: 'Chorus', loop_id: 'L2', enabled: true }],
      mixer: { schema_version: '2.0', data: [[100, 100, 100, 100, 100, 100], 0] },
      metadata: { ui_state: { path_b_mode: 'parallel', virtual_loop_2_enabled: true } },
    } });
    const editor = render(<PresetEditor {...props} presetPath="/presets/blend.json" />);
    await waitFor(() => expect(api.activatePresetScene).toHaveBeenCalledOnce());
    fireEvent.click(screen.getByRole('button', { name: 'Dry', exact: true }));
    await waitFor(() => expect(api.applyFirmwareRoute).toHaveBeenLastCalledWith(expect.objectContaining({
      inputRouting: { A: 1, B: 1 }, outputRouting: { A: 'MIX', B: 'MIX' },
      busASlots: [3], busBSlots: [], virtualLoop2Enabled: false,
      mixerTargets: [
        { bus: 'a', attenuationDb: 0, mute: false },
        { bus: 'b', attenuationDb: 0, mute: false },
      ],
    }), 'firmware'));
    expect(editor.container.querySelectorAll('[data-preset-drop-bus="B"]')).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Path A input 1. Select next input' }));
    await waitFor(() => expect(api.applyFirmwareRoute).toHaveBeenLastCalledWith(expect.objectContaining({ inputRouting: { A: 2, B: 2 } }), 'firmware'));
    await waitFor(() => expect(api.saveSessionSnapshot.mock.calls.at(-1)?.[0]?.preset?.metadata?.ui_state?.path_b_mode).toBe('dry'), { timeout: 5000 });
    const saved = api.saveSessionSnapshot.mock.calls.at(-1)![0].preset;
    expect(saved.bus_b).toEqual([]);
    expect(saved.metadata.ui_state.parked_bus_b.slots).toEqual([expect.objectContaining({ loop_id: 'L2' })]);
    expect(saved.metadata.ui_state.bus_inputs_enabled.B).toBe(true);
    editor.unmount();
    api.loadPreset.mockResolvedValue({ ok: true, preset: saved });
    render(<PresetEditor {...props} presetPath="/presets/blend.json" />);
    await waitFor(() => expect(api.activatePresetScene).toHaveBeenCalledTimes(2));
    expect(screen.getByRole('button', { name: 'Dry', exact: true }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Effects', exact: true }));
    await waitFor(() => expect(api.applyFirmwareRoute).toHaveBeenLastCalledWith(expect.objectContaining({ busASlots: [3], busBSlots: [2] }), 'firmware'));
    expect(screen.getByRole('button', { name: /Move Chorus/ })).toBeTruthy();
  });

  it('removes Bus B after confirmation, persists the single path, and can add an empty bus again', async () => {
    api.loadPreset.mockResolvedValue({ ok: true, preset: {
      ...lowPreset,
      bus_a: [{ name: 'Drive', loop_id: 'L3', enabled: true }],
      bus_b: [{ name: 'Chorus', loop_id: 'L2', enabled: true }],
      mixer: { schema_version: '2.0', data: [[100, 100, 100, 100, 100, 100], 0] },
      metadata: { ui_state: {
        path_b_mode: 'parallel',
        bus_output_routing: { A: 'MIX', B: 'MIX' },
        fixed_loops_stereo: true,
        virtual_loop_2_enabled: true,
      } },
    } });
    const editor = render(<PresetEditor {...props} presetPath="/presets/parallel.json" />);
    await waitFor(() => expect(api.activatePresetScene).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole('button', { name: 'Remove Parallel Bus B' }));
    expect(screen.getByRole('alertdialog')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel', exact: true }));
    expect(screen.getByRole('button', { name: /Move Chorus/ })).toBeTruthy();
    expect(api.applyFirmwareRoute).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Remove Parallel Bus B' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove Bus B', exact: true }));
    await waitFor(() => expect(api.applyFirmwareRoute).toHaveBeenLastCalledWith(expect.objectContaining({
      busASlots: [3], busBSlots: [], virtualLoop2Enabled: false,
      outputRouting: { A: 'MIX', B: 'MIX' }, fixedLoop7Bypassed: false,
      mixerTargets: [
        { bus: 'a', attenuationDb: 0, mute: false },
        { bus: 'b', attenuationDb: 0, mute: true },
      ],
    }), 'firmware'));
    expect(screen.queryByRole('button', { name: /Move Chorus/ })).toBeNull();
    expect(screen.getByRole('button', { name: /Move Drive/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Left Output Source MIX. Select Next Source' })).toBeTruthy();
    expect(editor.container.querySelector('[data-footswitch-nav-id="preset-fixed-stereo"]')).toBeNull();
    expect(editor.container.querySelector('[data-footswitch-nav-id="preset-fixed-l6"]')).toBeNull();
    expect(editor.container.querySelector('[data-footswitch-nav-id="preset-fixed-l7"]')).toBeNull();
    await waitFor(() => expect(api.saveSessionSnapshot).toHaveBeenCalled(), { timeout: 5000 });
    await waitFor(() => expect(api.saveSessionSnapshot.mock.calls.at(-1)?.[0]?.preset?.metadata?.ui_state?.path_b_mode).toBe('choose'), { timeout: 5000 });
    const saved = api.saveSessionSnapshot.mock.calls.at(-1)![0];
    expect(saved.preset.bus_b).toEqual([]);

    editor.unmount();
    api.loadPreset.mockResolvedValue({ ok: true, preset: saved.preset });
    render(<PresetEditor {...props} presetPath="/presets/parallel.json" />);
    await waitFor(() => expect(api.activatePresetScene).toHaveBeenCalledTimes(2));
    fireEvent.click(screen.getByRole('button', { name: 'Add Parallel Bus B' }));
    await waitFor(() => expect(api.applyFirmwareRoute).toHaveBeenLastCalledWith(expect.objectContaining({
      busASlots: [3], busBSlots: [],
      mixerTargets: [
        { bus: 'a', attenuationDb: 0, mute: false },
        { bus: 'b', attenuationDb: 0, mute: false },
      ],
    }), 'firmware'));
    expect(screen.getByRole('button', { name: 'Add Pedal to B1' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Remove Parallel Bus B' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(screen.getByRole('button', { name: 'Add Parallel Bus B' })).toBeTruthy();
  });

  it('applies saved levels when editing a quieter preset after a loud preset without opening the mixer', async () => {
    api.loadPreset.mockResolvedValueOnce({
      ok: true,
      preset: { name: 'Loud preset', mixer: { schema_version: '2.0', data: [[100, 100, 100, 100, 100, 100], 0] } },
    });
    const editor = render(<PresetEditor {...props} presetPath="/presets/loud.json" />);
    await waitFor(() => expect(api.activatePresetScene).toHaveBeenCalledTimes(1));
    editor.unmount();
    render(<PresetEditor {...props} presetPath="/presets/quiet.json" />);
    await waitFor(() => expect(api.activatePresetScene).toHaveBeenCalledTimes(2));
    expectSavedMixerApplied();
    await waitFor(() => expect(api.setControlOutputs).toHaveBeenLastCalledWith(true, false, 'preset'));
    expect(api.sendPresetMidi).toHaveBeenLastCalledWith(lowPreset, 'preset');
    expect(api.sendPresetMidi.mock.invocationCallOrder.at(-1)).toBeLessThan(api.activatePresetScene.mock.invocationCallOrder.at(-1)!);
    expect(api.activatePresetScene.mock.invocationCallOrder.at(-1)).toBeLessThan(api.setControlOutputs.mock.invocationCallOrder.at(-1)!);
    expect(props.onMixerToggle).not.toHaveBeenCalled();
  });

  it('applies the saved mixer when restoring an editor session', async () => {
    api.loadSessionSnapshot.mockResolvedValue({
      ok: true,
      snapshot: { preset: lowPreset, preset_path: '/presets/quiet.json' },
    });
    render(<PresetEditor {...props} />);
    await waitFor(() => expect(api.activatePresetScene).toHaveBeenCalledTimes(1));
    expectSavedMixerApplied();
    await waitFor(() => expect(api.setControlOutputs).toHaveBeenLastCalledWith(true, false, 'preset'));
    expect(api.sendPresetMidi).toHaveBeenLastCalledWith(lowPreset, 'preset');
    expect(api.sendPresetMidi.mock.invocationCallOrder.at(-1)).toBeLessThan(api.activatePresetScene.mock.invocationCallOrder.at(-1)!);
    expect(api.activatePresetScene.mock.invocationCallOrder.at(-1)).toBeLessThan(api.setControlOutputs.mock.invocationCallOrder.at(-1)!);
  });

  it('preserves a scene already applied before opening the editor', async () => {
    render(<PresetEditor {...props} presetPath="/presets/quiet.json" runtimeSceneAlreadyApplied />);
    await waitFor(() => expect(api.setControlOutputs).toHaveBeenCalled());
    expect(api.activatePresetScene).not.toHaveBeenCalled();
    expect(api.sendPresetMidi).not.toHaveBeenCalled();
  });

  it('forces the unused Bus B muted for Simple presets', async () => {
    api.loadPreset.mockResolvedValue({ ok: true, preset: {
      ...lowPreset,
      mixer: { schema_version: '2.0', data: [[100, 100, 100, 100, 100, 100], 0] },
      metadata: { ui_state: { path_b_mode: 'choose' } },
    } });
    render(<PresetEditor {...props} presetPath="/presets/simple.json" />);
    await waitFor(() => expect(api.activatePresetScene).toHaveBeenCalledTimes(1));
    expect(api.activatePresetScene.mock.calls[0][0]).toMatchObject({
      mixerTargets: [
        { bus: 'a', attenuationDb: 0, mute: false },
        { bus: 'b', attenuationDb: 0, mute: true },
      ],
    });
  });

  it('uses the same saved route mute and phase flags as the editor display', async () => {
    api.loadPreset.mockResolvedValue({ ok: true, preset: { ...lowPreset, route_misc: 1 } });
    render(<PresetEditor {...props} presetPath="/presets/muted.json" />);
    await waitFor(() => expect(api.activatePresetScene).toHaveBeenCalledTimes(1));
    expect(api.activatePresetScene.mock.calls[0][0]).toMatchObject({ globalMute: true, busBPhaseInvert: false });
  });

  it('does not send CTRL after a superseded scene activation', async () => {
    api.activatePresetScene.mockResolvedValueOnce({ ok: true, superseded: true });
    await act(async () => { render(<PresetEditor {...props} presetPath="/presets/quiet.json" />); });
    expect(api.activatePresetScene).toHaveBeenCalledTimes(1);
    expect(api.setControlOutputs).not.toHaveBeenCalled();
  });

  it('does not send CTRL after a failed scene activation', async () => {
    api.activatePresetScene.mockResolvedValueOnce({ ok: false, error: 'Route rejected' });
    await act(async () => { render(<PresetEditor {...props} presetPath="/presets/quiet.json" />); });
    expect(api.activatePresetScene).toHaveBeenCalledTimes(1);
    expect(api.setControlOutputs).not.toHaveBeenCalled();
  });

  it('continues audio activation after a reported MIDI failure, matching normal preset activation', async () => {
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    api.sendPresetMidi.mockResolvedValueOnce({ ok: false, error: 'MIDI unavailable' });
    render(<PresetEditor {...props} presetPath="/presets/quiet.json" />);
    await waitFor(() => expect(api.setControlOutputs).toHaveBeenCalled());
    expectSavedMixerApplied();
    expect(warning).toHaveBeenCalledWith('Preset MIDI send failed', 'MIDI unavailable');
  });


  it('does not activate an editor that was closed while MIDI was being sent', async () => {
    let finishMidi!: (value: { ok: boolean }) => void;
    api.sendPresetMidi.mockReturnValueOnce(new Promise((resolve) => { finishMidi = resolve; }));
    const editor = render(<PresetEditor {...props} presetPath="/presets/quiet.json" />);
    await waitFor(() => expect(api.sendPresetMidi).toHaveBeenCalledTimes(1));
    editor.unmount();
    await act(async () => { finishMidi({ ok: true }); });
    expect(api.activatePresetScene).not.toHaveBeenCalled();
    expect(api.setControlOutputs).not.toHaveBeenCalled();
  });

  it('initialises a blank editor with its default mixer and open control outputs', async () => {
    render(<PresetEditor {...props} startBlank />);
    await waitFor(() => expect(api.setControlOutputs).toHaveBeenCalledWith(false, false, 'preset'));
    expect(api.sendPresetMidi).not.toHaveBeenCalled();
    expect(api.activatePresetScene.mock.calls[0][0]).toMatchObject({
      globalMute: false,
      busBPhaseInvert: false,
      outputRouting: { A: 'MIX', B: 'MIX' },
      mixerTargets: [
        { bus: 'a', attenuationDb: 0, mute: false },
        { bus: 'b', attenuationDb: 0, mute: true },
      ],
    });
    expect(api.activatePresetScene.mock.calls[0][4]).toHaveLength(4);
    fireEvent.click(screen.getByRole('button', { name: /Full Complete control/ }));
    await waitFor(() => expect(api.applyFirmwareRoute).toHaveBeenLastCalledWith(expect.objectContaining({
      inputRouting: { A: 1, B: 1 }, outputRouting: { A: 'MIX', B: 'MIX' },
      mixerTargets: [
        { bus: 'a', attenuationDb: 0, mute: false },
        { bus: 'b', attenuationDb: 0, mute: true },
      ],
    }), 'firmware'));
    expect(screen.getByRole('button', { name: 'Add Parallel Bus B' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Left Output Source MIX. Select Next Source' })).toBeTruthy();
  });

});


it('opens the shared mixer with VLE solo and keeps mixer solo edits in sync', async () => {
  api.loadPreset.mockResolvedValue({ ok: true, preset: {
    ...lowPreset, metadata: { ui_state: { editor_variant: 'virtual-only', path_b_mode: 'parallel' } },
  } });
  const onMixerOpen = vi.fn();
  render(<PresetEditor {...props} presetPath="/presets/solo.json" onMixerOpen={onMixerOpen} />);
  await waitFor(() => expect(virtualEditor.props).toBeTruthy());
  await act(async () => { await virtualEditor.props.onEqSoloChange('loop1', true); });
  await act(async () => { await virtualEditor.props.onOpenSignalMixer(); });
  expect(api.setMixerStripSolo).toHaveBeenLastCalledWith('bus-a-gain', true);
  let context = onMixerOpen.mock.calls.at(-1)![0];
  expect(context.channels[2]).toMatchObject({ level: 40, solo: true, mute: false });
  expect(context.channels[3]).toMatchObject({ level: 50, solo: false, mute: true });
  expect(context.busBPhaseInvertEnabled).toBe(true);
  expect(context.expressionAssignments).toEqual({ 'bus-a-gain': 1 });
  expect(virtualEditor.props.activeSoloLoop).toBe('loop1');

  // A normal mixer edit keeps the audition state visible on reopening.
  await act(async () => context.onStateChange({ ...context,
    channels: context.channels.map((channel: any, index: number) => index === 2 ? { ...channel, level: 42 } : channel),
  }));
  await act(async () => { await virtualEditor.props.onOpenSignalMixer(); });
  context = onMixerOpen.mock.calls.at(-1)![0];
  expect(context.channels[2]).toMatchObject({ level: 42, solo: true });

  // Releasing from the VLE restores the opposite bus's original mute.
  await act(async () => { await virtualEditor.props.onEqSoloChange('loop1', false); });
  expect(api.setMixerStripMute).toHaveBeenLastCalledWith('bus-b-gain', true);
  await act(async () => { await virtualEditor.props.onOpenSignalMixer(); });
  context = onMixerOpen.mock.calls.at(-1)![0];
  expect(context.channels[2]).toMatchObject({ level: 42, solo: false });
  expect(context.channels[3].mute).toBe(true);

  // The shared mixer may also release or change solo while the VLE is mounted.
  await act(async () => { await virtualEditor.props.onEqSoloChange('loop1', true); });
  await act(async () => { await virtualEditor.props.onOpenSignalMixer(); });
  context = onMixerOpen.mock.calls.at(-1)![0];
  await act(async () => context.onStateChange({ ...context,
    channels: context.channels.map((channel: any) => ({ ...channel, solo: false })),
  }));
  expect(virtualEditor.props.activeSoloLoop).toBe(null);
  await act(async () => context.onStateChange({ ...context,
    channels: context.channels.map((channel: any) => ({ ...channel,
      solo: channel.bus === 'BUSB', mute: channel.bus === 'BUSA',
    })),
  }));
  expect(virtualEditor.props.activeSoloLoop).toBe('loop2');
  await act(async () => { await virtualEditor.props.onEqSoloChange('loop2', false); });
  await act(async () => { await virtualEditor.props.onOpenSignalMixer(); });
  context = onMixerOpen.mock.calls.at(-1)![0];
  expect(context.channels[2]).toMatchObject({ solo: false, mute: false });
  expect(context.channels[3]).toMatchObject({ solo: false, mute: false });
});
