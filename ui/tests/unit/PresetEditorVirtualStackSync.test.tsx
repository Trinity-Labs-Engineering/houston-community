import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Pedal } from '../../src/components/views/models/virtual-stack/types';

const api = vi.hoisted(() => ({
  subscribeFootswitchEvents: vi.fn(() => () => {}),
  subscribeExpressionEvents: vi.fn(() => () => {}),
  subscribeControlStatus: vi.fn(() => () => {}),
  sendPresetMidi: vi.fn(async () => ({ ok: true })),
  activatePresetScene: vi.fn(async () => ({ ok: true })),
  applyFirmwareRoute: vi.fn(async () => ({ ok: true })),
  getVirtualPedalLibrary: vi.fn(async () => ({ ok: true, virtualPedals: [] })),
  loadSessionSnapshot: vi.fn(async () => ({ ok: true, snapshot: null })),
  loadPreset: vi.fn(),
  listPresets: vi.fn(async () => ({ ok: true, presets: [] })),
  setControlOutputs: vi.fn(async () => ({ ok: true })),
  saveSessionSnapshot: vi.fn(async () => ({ ok: true })),
  syncVirtualStack: vi.fn(async () => ({ ok: true })),
  syncVirtualStackFor: vi.fn(async () => ({ ok: true })),
  setVirtualPedalParameter: vi.fn(async (_instanceId: string, _paramName: string, value: number) => ({ ok: true, value })),
  setVirtualPedalEnabled: vi.fn(async (_instanceId: string, enabled: boolean) => ({ ok: true, enabled })),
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

vi.mock('../../src/components/views/VirtualOnlyEditor', () => ({
  VirtualOnlyEditor: (props: {
    virtualLoop1Stack: Pedal[];
    onUpdateLoop1Stack: (stack: Pedal[]) => void;
    onLoop1ParameterChange: (instanceId: string, parameter: string, value: number) => void;
    onLoop1TogglePedalEnabled: (instanceId: string, enabled: boolean) => void;
  }) => {
    const nam = props.virtualLoop1Stack.find((pedal) => pedal.instanceId === 'nam-new');
    return (
      <div>
        <button
          type="button"
          onClick={() => props.onUpdateLoop1Stack([...props.virtualLoop1Stack, {
            id: 'neural-nam',
            instanceId: 'nam-new',
            name: 'Big Muff Pi',
            type: 'neural',
            color: '#334155',
            shape: 'rounded',
            enabled: true,
            parameters: { input: 0, output: 0 },
            metadata: { source_id: 'neural-nam', nam_path: '/models/Big Muff Pi.nam' },
          }])}
        >
          Add test NAM
        </button>
        <button
          type="button"
          disabled={!nam}
          onClick={() => props.onLoop1ParameterChange(
            'nam-new',
            'input',
            Number(nam?.parameters?.input ?? 0) + 1,
          )}
        >
          Raise NAM input
        </button>
        <button
          type="button"
          disabled={!nam}
          onClick={() => props.onLoop1TogglePedalEnabled('nam-new', false)}
        >
          Bypass test NAM
        </button>
        <output data-testid="virtual-stack-state">{JSON.stringify(props.virtualLoop1Stack)}</output>
      </div>
    );
  },
}));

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

beforeEach(() => {
  vi.clearAllMocks();
  api.loadPreset.mockResolvedValue({
    ok: true,
    preset: {
      name: 'Virtual race',
      bus_a: [{
        name: 'Virtual Loop 1 Route',
        category: 'hardware-loop',
        loop_id: 'L1',
        enabled: false,
        metadata: { virtualOnlyRouteAnchor: true },
      }],
      virtual_stack: [{
        name: 'Dual Pitch',
        instance_id: 'dual-pitch-1',
        parameters: { voice1: -5, voice2: 7, level1: 61, level2: 42, dry: 13 },
      }],
      metadata: { ui_state: { editor_variant: 'virtual-only' } },
    },
  });
});

describe('PresetEditor virtual stack synchronization', () => {
  it('restores compact model-named NAM controls when opening a saved preset', async () => {
    api.loadPreset.mockResolvedValue({
      ok: true,
      preset: {
        name: 'NAM gain regression',
        virtual_stack: [{
          id: 'neural-nam',
          name: 'PLUMES_02_M1_Mid_Crunch',
          type: 'neural',
          instance_id: 'nam-new',
          parameters: { input: -12, output: 6 },
          metadata: { nam_path: '/models/plumes.nam' },
        }],
        metadata: { ui_state: { editor_variant: 'virtual-only' } },
      },
    });
    render(<PresetEditor {...props} presetPath="/presets/nam-gain.json" virtualOnly />);
    await waitFor(() => expect(api.getVirtualPedalLibrary).toHaveBeenCalledTimes(1));
    const state = JSON.parse(screen.getByTestId('virtual-stack-state').textContent ?? '[]') as Pedal[];
    const nam = state.find(pedal => pedal.instanceId === 'nam-new')!;
    expect(nam.parameterDefs).toEqual(expect.arrayContaining([
      expect.objectContaining({ key: 'input', gtx_name: 'nam.input', min: -40, max: 20 }),
      expect.objectContaining({ key: 'output', gtx_name: 'nam.output', min: -40, max: 20 }),
    ]));
    expect(nam.parameters).toEqual({ input: -12, output: 6 });
    fireEvent.click(screen.getByRole('button', { name: 'Raise NAM input' }));
    await waitFor(() => expect(api.setVirtualPedalParameter).toHaveBeenCalledWith(
      'nam-new', 'input', -11, undefined, undefined,
    ));
  });

  it('syncs the latest pedal parameters and ignores a stale structure acknowledgement', async () => {
    let finishStructureSync!: (value: { ok: boolean; virtualStack: unknown[] }) => void;
    api.syncVirtualStack.mockReturnValueOnce(new Promise((resolve) => {
      finishStructureSync = resolve;
    }));

    render(<PresetEditor {...props} presetPath="/presets/virtual-race.json" virtualOnly />);
    await waitFor(() => expect(api.setControlOutputs).toHaveBeenCalledTimes(1));
    // Catalog refresh follows the load's final paint and runtime baseline.
    // Editing earlier can make this new pedal part of the hydration baseline.
    await waitFor(() => expect(api.getVirtualPedalLibrary).toHaveBeenCalledTimes(1));
    const addNam = await screen.findByRole('button', { name: 'Add test NAM' });
    fireEvent.click(addNam);
    await waitFor(() => expect(screen.getByTestId('virtual-stack-state').textContent).toContain('nam-new'));

    // This edit happens inside the structure-sync debounce. The sync must read
    // current state rather than the render that added the pedal.
    fireEvent.click(screen.getByRole('button', { name: 'Raise NAM input' }));
    await waitFor(() => expect(api.syncVirtualStack).toHaveBeenCalledTimes(1));
    const requestedStack = api.syncVirtualStack.mock.calls[0][0] as unknown as Array<{
      instance_id?: string;
      parameters?: Record<string, number>;
    }>;
    expect(requestedStack.find((pedal) => pedal.instance_id === 'nam-new')?.parameters?.input).toBe(1);
    expect(requestedStack.find((pedal) => pedal.instance_id === 'dual-pitch-1')?.parameters).toMatchObject({
      voice1: -5,
      voice2: 7,
      level1: 61,
      level2: 42,
      dry: 13,
    });

    // A second edit lands while that request is in flight. Its older response
    // must not roll the visual/editor state back from 2 to 1.
    fireEvent.click(screen.getByRole('button', { name: 'Raise NAM input' }));
    await waitFor(() => expect(screen.getByTestId('virtual-stack-state').textContent).toContain('"input":2'));
    await act(async () => {
      finishStructureSync({ ok: true, virtualStack: requestedStack });
    });
    await waitFor(() => expect(screen.getByTestId('virtual-stack-state').textContent).toContain('"input":2'));
  }, 10_000);

  it('uses targeted bypass without a chain reload while acknowledgement is slow', async () => {
    let finishToggle!: (value: { ok: boolean; enabled: boolean }) => void;
    api.setVirtualPedalEnabled.mockReturnValueOnce(new Promise(resolve => { finishToggle = resolve; }));
    api.loadPreset.mockResolvedValueOnce({
      ok: true,
      preset: {
        name: 'Bypass baseline',
        virtual_stack: [{ id: 'neural-nam', type: 'neural', name: 'NAM', instance_id: 'nam-new', enabled: true,
          metadata: { nam_path: '/models/a.nam' } }],
        metadata: { ui_state: { editor_variant: 'virtual-only' } },
      },
    });
    render(<PresetEditor {...props} presetPath="/presets/bypass.json" virtualOnly />);
    await waitFor(() => expect(api.getVirtualPedalLibrary).toHaveBeenCalledTimes(1));
    api.syncVirtualStack.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'Bypass test NAM' }));
    await waitFor(() => expect(api.setVirtualPedalEnabled).toHaveBeenCalledWith('nam-new', false));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 250)); });
    expect(api.syncVirtualStack).not.toHaveBeenCalled();
    await act(async () => finishToggle({ ok: true, enabled: false }));
    expect(api.syncVirtualStack).not.toHaveBeenCalled();
  });

  it('does not replace unrelated pedal parameters from a toggle response', async () => {
    api.setVirtualPedalEnabled.mockResolvedValueOnce({
      ok: true,
      enabled: false,
      virtualStack: [
        {
          name: 'Dual Pitch',
          instance_id: 'dual-pitch-1',
          parameters: { voice1: -12, voice2: 12, level1: 50, level2: 50, dry: 50 },
        },
        {
          id: 'neural-nam',
          name: 'Big Muff Pi',
          type: 'neural',
          instance_id: 'nam-new',
          enabled: false,
          parameters: { input: 0, output: 0 },
        },
      ],
    });

    render(<PresetEditor {...props} presetPath="/presets/virtual-race.json" virtualOnly />);
    const addNam = await screen.findByRole('button', { name: 'Add test NAM' });
    fireEvent.click(addNam);
    await waitFor(() => expect(screen.getByTestId('virtual-stack-state').textContent).toContain('nam-new'));

    fireEvent.click(screen.getByRole('button', { name: 'Bypass test NAM' }));
    await waitFor(() => expect(api.setVirtualPedalEnabled).toHaveBeenCalledWith('nam-new', false));

    const state = JSON.parse(screen.getByTestId('virtual-stack-state').textContent ?? '[]') as Pedal[];
    expect(state.find((pedal) => pedal.instanceId === 'dual-pitch-1')?.parameters).toMatchObject({
      voice1: -5,
      voice2: 7,
      level1: 61,
      level2: 42,
      dry: 13,
    });
    expect(state.find((pedal) => pedal.instanceId === 'nam-new')?.enabled).toBe(false);
  });
});
