import { doubleTap, mockPrototypeViewport } from '../prototypeViewport';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  PresetOnlyEditorChromeProps,
  PresetOnlyEditorNavigationProps,
} from '../../src/components/views/models/preset-editor/PresetOnlyEditorNavigation';

const api = vi.hoisted(() => ({
  subscribeControlStatus: vi.fn(() => () => {}),
  subscribeFootswitchEvents: vi.fn(() => () => {}),
  subscribeExpressionEvents: vi.fn(() => () => {}),
  sendPresetMidi: vi.fn(async () => ({ ok: true })),
  activatePresetScene: vi.fn(async () => ({ ok: true })),
  getVirtualPedalLibrary: vi.fn(async () => ({ ok: true, virtualPedals: [] })),
  loadSessionSnapshot: vi.fn(async () => ({ ok: true, snapshot: null })),
  previewVirtualPedalParameter: vi.fn(),
  setVirtualPedalEnabled: vi.fn(async () => ({ ok: true })),
  bankEditor: vi.fn(),
  saveBankDraft: vi.fn(),
  previewBankDraft: vi.fn(),
  loadPreset: vi.fn(),
  listPresets: vi.fn(async () => ({ ok: true, presets: [] })),
  setControlOutputs: vi.fn(async () => ({ ok: true })),
  saveSessionSnapshot: vi.fn(async () => ({ ok: true })),
  syncVirtualStack: vi.fn(async () => ({ ok: true })),
  syncVirtualStackFor: vi.fn(async () => ({ ok: true })),
  applyFirmwareRoute: vi.fn(async () => ({ ok: true })),
  savePreset: vi.fn(),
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
vi.mock('../../src/components/views/VirtualLoopEditor', () => ({
  VirtualLoopEditor: () => null,
  buildDefaultAmpInstance: vi.fn(),
}));
vi.mock('../../src/components/views/VirtualOnlyEditor', async () => {
  const { PresetOnlyEditorNavigation } = await import('../../src/components/views/models/preset-editor/PresetOnlyEditorNavigation');
  return { VirtualOnlyEditor: ({ navigation, onClose, onChangeNamMode, snapshotNavigation, onLoop1TogglePedalEnabled, onLoop2ParameterPreview }: {
    navigation: PresetOnlyEditorChromeProps; onClose: () => void; onChangeNamMode: (mode: 'lite') => void;
    onLoop1TogglePedalEnabled: (id: string, enabled: boolean) => void;
    onLoop2ParameterPreview: (id: string, param: string, value: number, interaction: string, seq: number) => void;
    snapshotNavigation?: { previous?: string; next?: string; disabled: boolean; move: (direction: -1 | 1) => void };
  }) => (
    <><PresetOnlyEditorNavigation {...navigation} onBack={onClose} />
      <button onClick={() => onLoop1TogglePedalEnabled('pedal', false)}>Bypass pedal</button>
      <button onClick={() => onLoop1TogglePedalEnabled('pedal', true)}>Enable pedal</button>
      <button onClick={() => onLoop2ParameterPreview('pedal', 'gain', 1, 'knob', 1)}>Turn knob</button>
      <button onClick={() => onChangeNamMode('lite')}>Change Mode</button>
      <button onClick={navigation.onSave}>Save draft</button>
      {snapshotNavigation && <>
        {snapshotNavigation.previous && <button disabled={snapshotNavigation.disabled} onClick={() => snapshotNavigation.move(-1)}>Back to {snapshotNavigation.previous}</button>}
        <button disabled={snapshotNavigation.disabled} onClick={() => snapshotNavigation.move(1)}>{snapshotNavigation.next}</button>
      </>}
    </>
  ) };
});

vi.mock('../../src/components/views/MidiEditor', () => ({ MidiEditor: () => null }));
vi.mock('../../src/components/views/models/preset-editor/PresetEditorDialogs', () => ({
  ParallelLoopWarningDialog: () => null,
  PedalParametersDialog: () => null,
  PresetSettingsDialog: () => null,
}));

import { PresetEditor } from '../../src/components/views/PresetEditor';
import { saveJamMasterRouting } from '../../src/lib/jamMasterRouting';
import { DEFAULT_APP_THEME } from '../../src/lib/appTheme';
import { ROUTE_MISC_L1_PHYSICAL_BYPASS, ROUTE_MISC_L6_BYPASS } from '../../src/lib/presetEditorState';

const path = '/presets/physical.json';
const preset = {
  name: 'Physical preset',
  bus_a: [
    { name: 'Overdrive', loop_id: 'L1', enabled: true },
    { name: 'Chorus', loop_id: 'L3', enabled: true },
  ],
  bus_b: [{ name: 'Fuzz', loop_id: 'L2', enabled: true }],
  route_misc: 0x30,
};
const props = {
  onBack: vi.fn(), onPresetSaved: vi.fn(),
  onNavigateToPedalboard: vi.fn(), onTunerToggle: vi.fn(),
  onMixerToggle: vi.fn(), onMidiToggle: vi.fn(), isMidiPageOpen: false,
  midiInChannel: 1, midiInMode: 'off' as const,
  onMidiInChannelChange: vi.fn(), onMidiInModeChange: vi.fn(), midiMapEntries: [],
  theme: DEFAULT_APP_THEME, focusModeEnabled: false, onFocusModeChange: vi.fn(),
};

async function openEditor(jamSongId?: string) {
  render(<PresetEditor {...props} presetPath={path} jamSongId={jamSongId} />);
  await waitFor(() => expect(api.setControlOutputs).toHaveBeenCalled());
  await waitFor(() => expect(screen.queryByText('Loading Preset')).toBeNull());
}

function backToSavePrompt() {
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  expect(screen.getByRole('dialog').textContent).toContain('Save This Preset?');
  const nameInput = screen.getByRole('textbox', { name: 'Preset Name' });
  expect(nameInput.getAttribute('data-osk-layout')).toBeNull();
  expect(nameInput.style.backgroundColor).toBe('rgb(20, 20, 25)');
  expect(screen.getByRole('button', { name: "Don't Save" }).querySelector('.lucide-log-out')).not.toBeNull();
  expect(screen.getByRole('button', { name: 'Save' })).toBeTruthy();
  expect(props.onBack).not.toHaveBeenCalled();
}

beforeEach(() => {
  mockPrototypeViewport();
  vi.clearAllMocks();
  api.loadPreset.mockResolvedValue({ ok: true, preset });
  api.savePreset.mockResolvedValue({ ok: true, path });
});

describe('preset editor save prompt on exit', () => {
  it('keeps new bank settings after Done', async () => {
    api.saveBankDraft.mockResolvedValue({ ok: true, bankPath: '/banks/new/bank.json', path: '/banks/new/snapshot.json' });
    render(<PresetEditor {...props} startBlank virtualOnly />);
    await waitFor(() => expect(api.setControlOutputs).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByText('Loading Preset')).toBeNull());
    fireEvent.click(screen.getByText('New Bank'));
    const name = screen.getByRole('textbox', { name: 'Bank name' }) as HTMLInputElement;
    name.setRangeText('My Bank', 0, name.value.length, 'end');
    fireEvent.input(name);
    const tag = screen.getByRole('textbox', { name: 'Tag' }) as HTMLInputElement;
    tag.setRangeText('Rock', 0, tag.value.length, 'end');
    fireEvent.input(tag);
    const colorButton = screen.getByRole('button', { name: 'Select bank settings colour 3' });
    fireEvent.click(colorButton);
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.getByText('My Bank')).toBeTruthy();
    fireEvent.click(screen.getByText('My Bank'));
    expect((screen.getByRole('textbox', { name: 'Bank name' }) as HTMLInputElement).value).toBe('My Bank');
    expect((screen.getByRole('textbox', { name: 'Tag' }) as HTMLInputElement).value).toBe('Rock');
    expect(screen.getByRole('button', { name: 'Select bank settings colour 3' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    fireEvent.click(screen.getByRole('button', { name: 'Back', exact: true }));
    expect((screen.getByRole('textbox', { name: 'Bank name' }) as HTMLInputElement).value).toBe('My Bank');
    fireEvent.click(screen.getByRole('button', { name: 'Save Bank' }));
    await waitFor(() => expect(api.saveBankDraft).toHaveBeenCalledWith(expect.objectContaining({
      bank: expect.objectContaining({ name: 'My Bank', tag: 'Rock', color: '#00C46E' }),
    })));
  });

  it.each(['Bypass pedal', 'Turn knob'])('starts a numbered Snapshot on %s and accepts its default name', async action => {
    api.saveBankDraft.mockResolvedValue({ ok: true, path: '/banks/new/a/preset.json', bankPath: '/banks/new/bank.json',
      preset: { name: 'Snapshot 1', tag: '', color: '#F15025', bank_name: 'New Bank', bank_tag: '', bank_color: '#F15025' } });
    api.loadPreset.mockResolvedValue({ ok: true, preset: { ...preset, name: 'New Preset',
      metadata: { ui_state: { editor_variant: 'virtual-only' } } } });
    await openEditor();
    expect(screen.getByText('New Bank')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: action }));
    fireEvent.click(screen.getByRole('button', { name: 'Back', exact: true }));
    expect((screen.getByRole('textbox', { name: 'Bank name' }) as HTMLInputElement).value).toBe('New Bank');
    fireEvent.click(screen.getByRole('button', { name: 'Save Bank', exact: true }));
    await waitFor(() => expect(api.saveBankDraft).toHaveBeenCalledWith(expect.objectContaining({
      current: 'draft:1',
      drafts: { 'draft:1': expect.objectContaining({ name: 'Snapshot 1' }) },
      bank: expect.objectContaining({ name: 'New Bank' }),
    })));
  });

  it('recalls a clean sibling without writing the bank or prompting on exit', async () => {
    const bank = '/banks/rig/bank.json';
    const sibling = '/banks/rig/b/preset.json';
    const snapshot = { type: 'Snapshot', bank_path: bank, bank_revision: 'v1', bank_name: 'Rig', tag: 'Clean tone',
      virtual_stack: [], virtual_stacks: { secondary: [] }, route_iov: 0x50, route_slots: 1, route_misc: 192,
      virtual_route: { v1: 3, v2: 6 }, metadata: { ui_state: { editor_variant: 'virtual-only', path_b_mode: 'parallel' } } };
    const bankEditor = {
      path: bank, name: 'Rig', tag: '', color: '#F15025',
      snapshots: [{ path, name: 'Clean' }, { path: sibling, name: 'Lead' }], used: { primary: {}, secondary: {} },
    };
    api.loadPreset.mockResolvedValue({ ok: true, preset: { ...snapshot, name: 'Clean' } });
    api.bankEditor.mockResolvedValue({ ok: true, bankEditor });
    api.previewBankDraft.mockResolvedValue({ ok: true, bankEditor, preset: { ...snapshot, name: 'Lead' } });
    await openEditor();
    fireEvent.click(await screen.findByRole('button', { name: 'Lead' }));
    await screen.findByRole('button', { name: 'Back to Clean' });
    expect(api.activatePresetScene).toHaveBeenCalledTimes(2);
    expect(props.onPresetSaved).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Back', exact: true }));
    await waitFor(() => expect(props.onBack).toHaveBeenCalled());
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(api.saveBankDraft).not.toHaveBeenCalled();
  });

  it('saves Bank routing across snapshots while auditioning the global override', async () => {
    saveJamMasterRouting({
      enabled: true, inputRouting: { A: 1, B: 1 }, outputSources: { 1: 'MIX', 2: 'MIX' }, bypassAmpStacks: false,
    });
    const bank = '/banks/rig/bank.json';
    const sibling = '/banks/rig/b/preset.json';
    const snapshot = { name: 'Clean', type: 'Snapshot', bank_path: bank, bank_revision: 'v1', bank_name: 'Rig',
      virtual_stack: [], virtual_stacks: { secondary: [] }, route_iov: 0x50, route_slots: 1, route_misc: 192,
      virtual_route: { v1: 3, v2: 6 }, metadata: { ui_state: { editor_variant: 'virtual-only', path_b_mode: 'parallel' } } };
    const bankEditor = {
      path: bank, name: 'Rig', tag: '', color: '#F15025',
      snapshots: [{ path, name: 'Clean' }, { path: sibling, name: 'Lead' }], used: { primary: {}, secondary: {} },
    };
    api.loadPreset.mockResolvedValue({ ok: true, preset: snapshot });
    api.bankEditor.mockResolvedValue({ ok: true, bankEditor });
    api.previewBankDraft.mockImplementation(async draft => ({
      ok: true, bankEditor, preset: { ...snapshot, name: 'Lead', route_iov: draft.routeIov },
    }));
    api.saveBankDraft.mockResolvedValue({
      ok: true, path: sibling, bankPath: bank,
      preset: { ...snapshot, name: 'Lead', route_iov: 0xD4, color: '#F15025', bank_color: '#F15025', bank_tag: '', tag: '' },
    });

    await openEditor('bank-song');
    fireEvent.click(screen.getByRole('button', { name: 'Path A Input 1' }));
    fireEvent.click(screen.getByRole('button', { name: 'Left Output Source BUSA' }));
    await waitFor(() => expect(api.applyFirmwareRoute.mock.calls.at(-1)?.[0].routeIov).toBe(0x15));
    fireEvent.click(await screen.findByRole('button', { name: 'Lead' }));
    await screen.findByRole('button', { name: 'Back to Clean' });
    expect(api.activatePresetScene.mock.calls.at(-1)?.[0].routeIov).toBe(0x15);
    expect(screen.getByRole('button', { name: 'Path A Input 2' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Left Output Source MIX' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Back', exact: true }));
    fireEvent.click(screen.getByRole('button', { name: 'Save Bank' }));
    await waitFor(() => expect(api.saveBankDraft).toHaveBeenCalledWith(expect.objectContaining({
      current: sibling, routeIov: 0xD4,
    })));
    expect(Object.keys(api.saveBankDraft.mock.calls[0][0].drafts)).toEqual([sibling]);
  });

  it('keeps edits in both snapshots and writes them together on exit', async () => {
    const bank = '/banks/rig/bank.json';
    const snapshot = { name: 'Clean', type: 'Snapshot', bank_path: bank, bank_revision: 'v1',
      bank_name: 'Rig', tag: 'Clean tone', color: '#F15025',
      virtual_stack: [{ name: 'Chorus', id: 'chorus', instance_id: 'pedal', enabled: true }],
      virtual_stacks: { secondary: [] },
      route_iov: 0x50, route_slots: 1, route_misc: 192, virtual_route: { v1: 3, v2: 6 },
      metadata: { ui_state: { editor_variant: 'virtual-only', path_b_mode: 'parallel' } } };
    const bankEditor = {
      path: bank, name: 'Rig', tag: '', color: '#F15025',
      snapshots: [{ path, name: 'Clean' }], used: { primary: {}, secondary: {} },
    };
    api.loadPreset.mockResolvedValue({ ok: true, preset: snapshot });
    api.bankEditor.mockResolvedValue({ ok: true, bankEditor });
    const previewEditor = { ...bankEditor, snapshots: [...bankEditor.snapshots, { path: 'draft:2', name: 'Snapshot 2' }] };
    const bypassed = { ...snapshot, virtual_stack: [{ ...snapshot.virtual_stack[0], enabled: false }] };
    api.previewBankDraft
      .mockResolvedValueOnce({ ok: true, path: 'draft:2', bankEditor: previewEditor, preset: { ...bypassed, name: 'Snapshot 2' } })
      .mockResolvedValueOnce({ ok: true, bankEditor: previewEditor, preset: bypassed });
    api.saveBankDraft.mockResolvedValue({ ok: true, bankPath: bank, path, preset: bypassed });
    await openEditor();
    await waitFor(() => expect((screen.getByRole('button', { name: 'Snapshot 2' }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: 'Bypass pedal' }));
    fireEvent.click(screen.getByRole('button', { name: 'Snapshot 2' }));
    await screen.findByRole('button', { name: 'Back to Clean' });
    expect(api.saveBankDraft).not.toHaveBeenCalled();
    expect(api.previewBankDraft).toHaveBeenCalledWith(expect.objectContaining({ current: path }), undefined, 'Snapshot 2');
    fireEvent.click(screen.getByRole('button', { name: 'Enable pedal' }));
    fireEvent.click(screen.getByRole('button', { name: 'Back to Clean' }));
    await screen.findByRole('button', { name: 'Snapshot 2' });
    fireEvent.click(screen.getByRole('button', { name: 'Back', exact: true }));
    fireEvent.click(screen.getByRole('button', { name: 'Save Bank' }));
    await waitFor(() => expect(api.saveBankDraft).toHaveBeenCalledWith(expect.objectContaining({
      current: path,
      drafts: {
        [path]: expect.objectContaining({ name: 'Clean', virtual_stack: [expect.objectContaining({ enabled: false })] }),
        'draft:2': expect.objectContaining({ name: 'Snapshot 2', virtual_stack: [expect.objectContaining({ enabled: true })] }),
      },
    })));
    await waitFor(() => expect(props.onBack).toHaveBeenCalled());
  });

  it('opens the live prototype surface as the full editor', async () => {
    await openEditor();
    expect(document.querySelector('[data-prototype-editor="live"]')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Prototype mode' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Edit V[12] chain/ })).toBeNull();
    for (const position of ['A-pre', 'A-mid', 'A-post']) {
      expect(document.querySelector(`[data-prototype-position="${position}"]`)).toBeTruthy();
    }
    expect(api.savePreset).not.toHaveBeenCalled();
  });

  it('keeps a mode change pending until the preset save succeeds and clears it on cancel', async () => {
    api.loadPreset.mockResolvedValue({ ok: true, preset: { ...preset, metadata: { ui_state: { editor_variant: 'ampsim-only' } } } });
    await openEditor();
    fireEvent.click(screen.getByRole('button', { name: 'Change Mode' }));
    fireEvent.click(screen.getByRole('button', { name: 'Close save dialog' }));
    expect(props.onBack).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Change Mode' }));
    api.savePreset.mockResolvedValueOnce({ ok: false, error: 'Storage unavailable' });
    fireEvent.click(screen.getByRole('button', { name: 'Save', exact: true }));
    await screen.findByText(/Storage unavailable/);
    expect(props.onBack).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Save', exact: true }));
    await waitFor(() => expect(props.onBack).toHaveBeenCalledWith({ restorePreviousRuntime: false, namMode: 'lite' }));
  });

  it.each(['standard', 'virtual-only', 'ampsim-only'])('leaves a %s preset without prompting when it has not changed', async (variant) => {
    api.loadPreset.mockResolvedValue({ ok: true, preset: {
      ...preset, metadata: { ui_state: { editor_variant: variant } },
    } });
    await openEditor();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(props.onBack).toHaveBeenCalledWith({ restorePreviousRuntime: false }));
  });

  it.each([
    ['Overdrive', 'bus_a', 'L1'],
    ['Chorus', 'bus_a', 'L3'],
    ['Fuzz', 'bus_b', 'L2'],
  ])('prompts and persists bypassing physical %s', async (name, bus, loop) => {
    await openEditor();
    doubleTap(screen.getByRole('button', { name: new RegExp(`Move ${name} from`) }));
    expect(screen.getByRole('button', { name: new RegExp(`Move ${name} from`) }).closest('.prototype-physical-slot')?.className).toContain('is-bypassed');
    backToSavePrompt();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(props.onBack).toHaveBeenCalledWith({ restorePreviousRuntime: false }));
    const saved = api.savePreset.mock.calls[0][0];
    expect(saved[bus]).toEqual(expect.arrayContaining([
      expect.objectContaining({ loop_id: loop, enabled: false, metadata: expect.objectContaining({ bypassed: true }) }),
    ]));
    if (loop === 'L1') expect(saved.route_misc & ROUTE_MISC_L1_PHYSICAL_BYPASS).toBeTruthy();
    expect(api.savePreset.mock.calls[0][1]).toBe(path);
    expect(props.onPresetSaved).toHaveBeenCalledWith(expect.objectContaining({ path }));
  });

  it('previews song routing and amp bypass while saving the preset’s own I/O and amp state', async () => {
    saveJamMasterRouting({ enabled: true, inputRouting: { A: 1, B: 1 }, outputSources: { 1: 'MIX', 2: 'MIX' }, bypassAmpStacks: true });
    const amp = { id: "amp-virtual-amp", type: "amp", instance_id: "amp-1", name: "Virtual Amp", enabled: true };
    api.loadPreset.mockResolvedValue({ ok: true, preset: { ...preset, virtual_stack: [amp], route_iov: 0x10,
      virtual_route: { v1: 5, v2: 2 }, metadata: { ui_state: { path_b_mode: 'parallel' } } } });
    await openEditor('mono-song');
    expect(screen.getByText("Amp stacks bypassed for this song")).toBeTruthy();
    expect(api.activatePresetScene.mock.calls[0][7]).toBe(true);
    expect(api.activatePresetScene.mock.calls[0][0]).toMatchObject({ routeIov: 0x15 });
    doubleTap(screen.getByRole('button', { name: /Move Overdrive from/ }));
    backToSavePrompt();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.savePreset).toHaveBeenCalled());
    expect(api.savePreset.mock.calls[0][0].virtual_stack).toEqual(expect.arrayContaining([expect.objectContaining({ instance_id: "amp-1", enabled: true })]));
    expect(api.savePreset.mock.calls[0][0].route_iov).toBe(0x10);
    expect(api.applyFirmwareRoute.mock.calls.at(-1)?.[0].routeIov).toBe(0x15);
  });

  it('prompts and persists bypassing a fixed physical loop', async () => {
    await openEditor();
    fireEvent.click(screen.getByRole('button', { name: 'Bypass Fixed Delay' }));
    backToSavePrompt();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(props.onBack).toHaveBeenCalled());
    expect(api.savePreset.mock.calls[0][0].route_misc & ROUTE_MISC_L6_BYPASS).toBe(0);
  });

  it('protects edits made while runtime activation is still finishing', async () => {
    let finishActivation!: (value: { ok: boolean }) => void;
    api.activatePresetScene.mockReturnValueOnce(new Promise((resolve) => { finishActivation = resolve; }));
    render(<PresetEditor {...props} presetPath={path} />);
    doubleTap(await screen.findByRole('button', { name: /Move Chorus/ }));
    backToSavePrompt();
    await act(async () => { finishActivation({ ok: true }); });
    expect(screen.getByRole('button', { name: "Don't Save" })).toBeTruthy();
    expect(props.onBack).not.toHaveBeenCalled();
  });

  it('returns to editing without losing changes and prompts again on the next Back', async () => {
    await openEditor();
    doubleTap(screen.getByRole('button', { name: /Move Chorus/ }));
    backToSavePrompt();
    fireEvent.click(screen.getByRole('button', { name: 'Close save dialog' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('button', { name: /Move Chorus/ }).closest('.prototype-physical-slot')?.className).toContain('is-bypassed');
    backToSavePrompt();
    fireEvent.click(screen.getByRole('button', { name: "Don't Save" }));
    expect(api.savePreset).not.toHaveBeenCalled();
    await waitFor(() => expect(props.onBack).toHaveBeenCalledWith({ restorePreviousRuntime: true }));
  });

  it('waits for save acknowledgement and keeps the prompt open after a failed save', async () => {
    let finishSave!: (value: { ok: boolean; error: string }) => void;
    api.savePreset.mockReturnValueOnce(new Promise((resolve) => { finishSave = resolve; }));
    await openEditor();
    doubleTap(screen.getByRole('button', { name: /Move Chorus/ }));
    backToSavePrompt();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.savePreset).toHaveBeenCalledTimes(1));
    expect(props.onBack).not.toHaveBeenCalled();
    await act(async () => { finishSave({ ok: false, error: 'Disk full' }); });
    expect(screen.getByText('Disk full')).toBeTruthy();
    expect(props.onBack).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(props.onBack).toHaveBeenCalledTimes(1));
    expect(api.savePreset.mock.calls[1][0].bus_a[1].enabled).toBe(false);
  });
});

describe('looper preset setting', () => {
  it('converts an analog preset and persists compatible stereo routing', async () => {
    await openEditor();
    fireEvent.click(screen.getByRole('button', { name: 'Looper Settings' }));
    fireEvent.click(screen.getByRole('button', { name: 'Enable Looper' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    backToSavePrompt();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.savePreset).toHaveBeenCalled());
    expect(api.savePreset.mock.calls[0][0]).toMatchObject({
      metadata: { recorder_enabled: true, ui_state: { path_b_mode: 'parallel' } },
      virtual_route: { v1: 3, v2: 6 },
    });
    expect(api.activatePresetScene.mock.calls.at(-1)![0]).toMatchObject({
      inputRouting: { A: 1, B: 2 }, outputRouting: { A: 1, B: 2 },
      virtualLoop1Enabled: true, virtualLoop2Enabled: true,
    });
  });

  it('offers conversion when virtual effects precede analog pedals', async () => {
    api.loadPreset.mockResolvedValue({ ok: true, preset: {
      ...preset, virtual_route: { v1: 1, v2: 4 },
      metadata: { recorder_enabled: true, ui_state: { virtual_loop_1_enabled: true, virtual_loop_2_enabled: true } },
    } });
    await openEditor();
    fireEvent.click(screen.getByRole('button', { name: 'Looper Settings' }));
    expect((screen.getByRole('button', { name: 'Enable Looper' }) as HTMLButtonElement).disabled).toBe(false);
  });
});

it('loads and disables looper mode for a standard preset', async () => {
  api.loadPreset.mockResolvedValue({ ok: true, preset: {
    ...preset, virtual_route: { v1: 3, v2: 6 }, route_iov: 0x50,
    metadata: { recorder_enabled: true, ui_state: { editor_variant: 'standard', path_b_mode: 'parallel' } },
  } });
  await openEditor();
  fireEvent.click(screen.getByRole('button', { name: 'Looper Settings' }));
  fireEvent.click(screen.getByRole('button', { name: 'Disable Looper' }));
  backToSavePrompt();
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(api.savePreset).toHaveBeenCalled());
  expect(api.savePreset.mock.calls[0][0].metadata.recorder_enabled).toBe(false);
});

it('keeps looper mode enabled for a virtual-only preset', async () => {
  api.loadPreset.mockResolvedValue({ ok: true, preset: {
    ...preset, virtual_route: { v1: 3, v2: 6 }, route_iov: 0x50,
    metadata: { ui_state: { editor_variant: 'virtual-only', path_b_mode: 'parallel' } },
  } });
  await openEditor();
  fireEvent.click(screen.getByRole('button', { name: 'Looper Settings' }));
  expect(screen.getByText('Looper Enabled')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Disable Looper' })).toBeNull();
});
