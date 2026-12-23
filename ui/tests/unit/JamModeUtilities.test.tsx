import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  activatePresetScene: vi.fn(),
  deactivatePresetScene: vi.fn(),
  setControlOutputs: vi.fn(),
  activatePreparedSongScene: vi.fn(),
  applyFirmwareRoute: vi.fn(),
  getFirmwareRouteStatus: vi.fn(),
  applyMixerZero: vi.fn(),
  listPresets: vi.fn(),
  listBanks: vi.fn(),
  listMidiUtilities: vi.fn(),
  loadJamState: vi.fn(),
  loadPreset: vi.fn(),
  prepareSongScenes: vi.fn(),
  reportTestEvent: vi.fn(),
  requestLoadingScreenDismiss: vi.fn(),
  saveJamState: vi.fn(),
  saveMidiUtility: vi.fn(),
  savePreset: vi.fn(),
  deleteMidiUtility: vi.fn(),
}));

vi.mock('../../src/lib/houstonApi', () => ({
  connectHoustonApi: vi.fn(async () => api),
}));

vi.mock('../../src/lib/myPedalboardStorage', () => {
  const state = {
    library: [],
    slots: [
      { id: 'one', name: 'Drive', type: 'Drive', color: '#ef4444' },
      { id: 'two', name: 'Delay', type: 'Delay', color: '#3b82f6' },
      null,
      null,
      null,
    ],
    fixedSlots: [null, null],
  };
  return {
    loadActiveMyPedalboardNumber: () => 1,
    loadMyPedalboardState: () => state,
    loadMyPedalboardStateFromApi: async () => state,
  };
});

vi.mock('../../src/lib/liveLevelMeter', () => ({
  useLiveLevelMeter: () => ({ peak: 0, rms: 0, db: -24, available: false }),
}));

vi.mock('@plugins/recorder8/frontend/JamInlineRecorderWidget', () => ({
  JamInlineRecorderWidget: () => null,
}));

vi.mock('@plugins/tuner/frontend/JamInlineTunerWidget', () => ({
  JamInlineTunerWidget: () => null,
}));

vi.mock('../../src/components/views/models/audio/TopEdgeLevelGlow', () => ({
  TopEdgeLevelGlow: () => null,
}));

vi.mock('../../src/components/views/models/navigation/SwipeNavigationSurface', () => ({
  SwipeNavigationSurface: ({ children }: { children?: ReactNode }) => children ?? null,
}));

vi.mock('../../src/components/views/models/ui/PaletteSettingsDialog', () => ({
  PaletteSettingsDialog: ({ open, itemLabel, name, onDone, onNameChange }: {
    open: boolean;
    itemLabel: string;
    name: string;
    onDone: () => void;
    onNameChange: (value: string) => void;
  }) => open ? (
    <div role="dialog" aria-label={`Edit ${itemLabel.toLowerCase()}`}>
      <span>{name}</span>
      <input aria-label={`${itemLabel} Name`} value={name} onChange={(event) => onNameChange(event.target.value)} />
      <button type="button" onClick={onDone}>Done</button>
    </div>
  ) : null,
}));

vi.mock('../../src/components/views/models/preset-editor/MidiConnectorIcon', () => ({
  MidiConnectorIcon: () => null,
}));

import { JAM_UTILITY_ACTIONS } from '../../src/lib/jamUtilities';
import { JamMode } from '../../src/components/views/JamMode';
import { defaultFootswitchConfig } from '../../src/lib/footswitchConfig';

it('updates and clears saved tags on every Jam slot using the preset', async () => {
  const path = '/presets/clean/preset.json';
  let tag = 'Old Tag';
  api.listPresets.mockImplementation(async () => ({ ok: true, presets: [{ name: 'Clean', path, tag }] }));
  api.loadJamState.mockResolvedValue({ ok: true, exists: true, jam: {
    selectedPreset: 1, deletedSlots: [3, 4, 5], slots: [1, 2].map(() => ({ name: 'Clean', path, tag, color: '#826AED' })),
  } });
  const onPresetsChange = vi.fn();
  const { rerender } = render(<JamMode onPresetsChange={onPresetsChange} />);
  await waitFor(() => expect(api.listPresets).toHaveBeenCalled());
  await waitFor(() => expect(onPresetsChange).toHaveBeenCalled());

  tag = 'New Tag';
  const assignment = { token: 1, slotId: 1, presetPath: path, presetName: 'Clean', color: '#826AED', presetTag: tag };
  rerender(<JamMode onPresetsChange={onPresetsChange} incomingPresetAssignment={assignment} />);
  await waitFor(() => expect(onPresetsChange.mock.lastCall?.[0].slice(0, 2).map((slot: { tag?: string }) => slot.tag)).toEqual(['New Tag', 'New Tag']));

  tag = '';
  rerender(<JamMode onPresetsChange={onPresetsChange} incomingPresetAssignment={{ ...assignment, token: 2, presetTag: undefined }} />);
  await waitFor(() => expect(onPresetsChange.mock.lastCall?.[0].slice(0, 2).map((slot: { tag?: string }) => slot.tag)).toEqual([undefined, undefined]));
  await waitFor(() => expect(api.listPresets.mock.calls.length).toBeGreaterThanOrEqual(3));
  expect(onPresetsChange.mock.lastCall?.[0].slice(0, 2).map((slot: { tag?: string }) => slot.tag)).toEqual([undefined, undefined]);
});

beforeEach(() => {
  api.deactivatePresetScene.mockResolvedValue({ ok: true });
  api.setControlOutputs.mockResolvedValue({ ok: true });
  api.applyFirmwareRoute.mockResolvedValue({ ok: true });
  api.getFirmwareRouteStatus.mockResolvedValue({ ok: true, firmwareRouteState: { applied: { routeMisc: 0x30 } } });
  api.activatePresetScene.mockResolvedValue({ ok: true, superseded: false });
  api.activatePreparedSongScene.mockResolvedValue({
    ok: true,
    superseded: false,
    scene: { slot: 1 },
    audioSession: { transition: 'resident-running' },
  });
  api.applyMixerZero.mockResolvedValue({ ok: true });
  api.listPresets.mockResolvedValue({ ok: true, presets: [] });
  api.listMidiUtilities.mockResolvedValue({ ok: true, midiUtilities: [] });
  api.loadJamState.mockResolvedValue({
    ok: true,
    exists: true,
    jam: {
      selectedPreset: 1,
      deletedSlots: [3, 4, 5],
      slots: [
        {
          name: 'Clean',
          description: 'Current Jam preset',
          color: '#826AED',
          path: '/presets/clean/preset.json',
        },
        {
          name: 'Lead',
          description: 'Second Current Jam preset',
          color: '#FF6B6B',
          path: '/presets/lead/preset.json',
        },
      ],
    },
  });
  api.loadPreset.mockResolvedValue({
    ok: true,
    preset: {
      name: 'Clean',
      mixer: { schema_version: '2.0', data: [[100, 100, 100, 100, 100, 100], 0] },
      virtual_stacks: { primary: [], secondary: [] },
    },
  });
  api.prepareSongScenes.mockImplementation(async (songId: string, revision: string) => ({
    ok: true,
    preparedSongScenes: {
      state: 'ready',
      songId,
      revision,
      generation: 1,
      readySlots: [1, 2],
    },
  }));
  api.reportTestEvent.mockResolvedValue({ ok: true });
  api.requestLoadingScreenDismiss.mockResolvedValue({ ok: true });
  api.saveJamState.mockResolvedValue({ ok: true });
  api.saveMidiUtility.mockResolvedValue({ ok: true });
  api.savePreset.mockResolvedValue({ ok: true, path: '/presets/clean/preset.json' });
  api.deleteMidiUtility.mockResolvedValue({ ok: true, deleted: true });
});

async function openUtilities(slot = 3) {
  fireEvent.click(screen.getByRole('button', { name: `Add Preset to Slot ${slot}` }));
  const presets = screen.getByRole('button', { name: 'Presets', pressed: true });
  const utilities = screen.getByRole('button', { name: 'Utilities', pressed: false });
  fireEvent.click(utilities);
  expect(utilities.getAttribute('aria-pressed')).toBe('true');
  expect(presets.getAttribute('aria-pressed')).toBe('false');
}

async function waitForSound() {
  await waitFor(() => expect(api.activatePreparedSongScene).toHaveBeenCalledTimes(1));
}

describe('Jam utility presets', () => {
  it('assigns a Snapshot from its Bank and persists its tag and colour', async () => {
    const snapshot = { name: 'Bright', tag: 'Lead', path: '/banks/rig/bright/preset.json', color: '#4433AA' };
    api.listBanks.mockResolvedValue({ ok: true, banks: [{
      name: 'Live rig', tag: 'Stage', color: '#AA3322', path: '/banks/rig/bank.json', snapshots: [snapshot],
    }] });
    render(<JamMode />);
    await waitForSound();
    fireEvent.click(screen.getByRole('button', { name: 'Add Preset to Slot 3' }));
    api.prepareSongScenes.mockImplementation(async (songId: string, revision: string) => ({
      ok: true, preparedSongScenes: { state: 'ready', songId, revision, generation: 2, readySlots: [1, 2, 3] },
    }));
    fireEvent.click(screen.getByRole('button', { name: 'Snapshots' }));
    fireEvent.click(await screen.findByRole('button', { name: /Live rig.*Stage.*Snapshot/ }));
    fireEvent.change(screen.getByPlaceholderText('Search snapshots by name or tag…'), { target: { value: 'Lead' } });
    fireEvent.click(screen.getByRole('button', { name: /Bright.*Lead/ }));
    await waitFor(() => expect(api.saveJamState).toHaveBeenCalledWith(expect.objectContaining({
      slots: expect.arrayContaining([expect.objectContaining(snapshot)]),
    }), { progressIntent: 'background' }));
    await waitFor(() => expect(api.activatePreparedSongScene.mock.calls.at(-1)?.[2]).toBe(3));
  });

  it('shows a completely empty board when no Jam state exists after a factory reset', async () => {
    api.loadJamState.mockResolvedValueOnce({ ok: true, exists: false, jam: {} });

    render(<JamMode />);

    for (let slot = 1; slot <= 5; slot += 1) {
      expect(await screen.findByRole('button', { name: `Add Preset to Slot ${slot}` })).toBeTruthy();
    }
    expect(screen.queryByRole('button', { name: 'Preset 1' })).toBeNull();
    expect(api.activatePreparedSongScene).not.toHaveBeenCalled();
    await waitFor(() => expect(api.saveJamState).toHaveBeenCalledWith(expect.objectContaining({
      selectedPreset: null,
      deletedSlots: [1, 2, 3, 4, 5],
    }), { progressIntent: 'background' }));
  });

  it('adds a utility without activating it or replacing the sound, and saves the assignment', async () => {
    const onUtilityAction = vi.fn();
    render(<JamMode onUtilityAction={onUtilityAction} />);
    await waitForSound();
    await openUtilities();
    fireEvent.change(screen.getByPlaceholderText('Search utilities...'), { target: { value: 'Tuner' } });
    fireEvent.click(screen.getByRole('button', { name: 'Presets', pressed: false }));
    expect((screen.getByPlaceholderText('Search presets...') as HTMLInputElement).value).toBe('');
    fireEvent.click(screen.getByRole('button', { name: 'Utilities', pressed: false }));
    for (const label of ['Tuner', 'Recorder', 'Previous Song', 'Next Song', 'Global Mute']) {
      expect(screen.getByRole('button', { name: new RegExp(label) })).toBeTruthy();
    }
    expect(screen.getByRole('button', { name: 'Stompbox Mode Enter or leave Stompbox Mode' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Tuner Open or close the tuner' }));
    expect(screen.getByRole('button', { name: 'Tuner' }).getAttribute('aria-pressed')).toBe('false');
    expect(onUtilityAction).not.toHaveBeenCalled();
    expect(api.activatePreparedSongScene).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(api.saveJamState).toHaveBeenLastCalledWith(expect.objectContaining({
      selectedPreset: 1,
      deletedSlots: [4, 5],
      slots: expect.arrayContaining([expect.objectContaining({ utilityAction: 'Toggle Tuner' })]),
    }), { progressIntent: 'background' }));
  }, 15_000);

  it('creates, assigns, and persists a named MIDI utility', async () => {
    const onUtilityAction = vi.fn();
    render(<JamMode onUtilityAction={onUtilityAction} />);
    await waitForSound();
    await openUtilities();

    fireEvent.click(screen.getByRole('button', { name: 'Create MIDI Utility' }));
    const save = screen.getByRole('button', { name: 'Save MIDI Utility' });
    expect(save.hasAttribute('disabled')).toBe(true);

    fireEvent.change(screen.getByRole('textbox', { name: 'MIDI utility name' }), {
      target: { value: 'Amp Channel' },
    });
    fireEvent.change(screen.getByRole('textbox', { name: 'MIDI message 1 channel' }), {
      target: { value: '2' },
    });
    fireEvent.change(screen.getByRole('textbox', { name: 'MIDI message 1 control change' }), {
      target: { value: '10' },
    });
    fireEvent.change(screen.getByRole('textbox', { name: 'MIDI message 1 value' }), {
      target: { value: '127' },
    });

    expect(save.hasAttribute('disabled')).toBe(false);
    fireEvent.click(save);
    const utilitySlot = screen.getByRole('button', { name: 'Amp Channel' });
    fireEvent.click(utilitySlot);

    expect(utilitySlot.className).toContain('shadow-lg');
    expect(onUtilityAction).toHaveBeenCalledWith(expect.objectContaining({
      type: 'midi',
      name: 'Amp Channel',
      messages: expect.arrayContaining([expect.objectContaining({
        type: 'cc', channel: '2', controlChange: '10', programChange: '127',
      })]),
    }));
    await waitFor(() => expect(api.saveMidiUtility).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'midi', name: 'Amp Channel' }),
      { progressIntent: 'background' },
    ));
    await waitFor(() => expect(api.saveJamState).toHaveBeenLastCalledWith(expect.objectContaining({
      selectedPreset: 3,
      midiUtilities: [expect.objectContaining({ type: 'midi', name: 'Amp Channel' })],
      slots: expect.arrayContaining([
        expect.objectContaining({ utilityAction: expect.objectContaining({ type: 'midi', name: 'Amp Channel' }) }),
      ]),
    }), { progressIntent: 'background' }));

    await openUtilities(4);
    const edit = screen.getByRole('button', { name: 'Edit MIDI Utility Amp Channel' });
    const remove = screen.getByRole('button', { name: 'Delete MIDI utility Amp Channel' });
    expect(edit.parentElement?.className).toContain('absolute');
    expect(edit.parentElement?.className).toContain('rounded-t-3xl');
    fireEvent.click(edit);
    expect((screen.getByRole('textbox', { name: 'MIDI utility name' }) as HTMLInputElement).value).toBe('Amp Channel');
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    fireEvent.click(remove);
    await waitFor(() => expect(api.deleteMidiUtility).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: 'Edit MIDI Utility Amp Channel' })).toBeNull();
  }, 15_000);

  it('loads MIDI utility Houston Objects into every Jam utility library', async () => {
    api.listMidiUtilities.mockResolvedValue({ ok: true, midiUtilities: [{
      type: 'MidiUtility',
      id: 'hx-tune',
      name: 'HX Tune',
      messages: [{ type: 'pc', channel: '1', controlChange: '', programChange: '12' }],
    }] });

    render(<JamMode />);
    await waitForSound();
    await openUtilities();

    expect(await screen.findByRole('button', { name: 'Edit MIDI Utility HX Tune' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'HX Tune Send 1 MIDI command' }));
    expect(screen.getByRole('button', { name: 'HX Tune' })).toBeTruthy();
  });

  it('edits an assigned MIDI utility from its Jam slot instead of offering copy', async () => {
    const midiUtility = {
      type: 'midi' as const,
      id: 'amp-channel',
      name: 'Amp Channel',
      messages: [
        { type: 'cc' as const, channel: '2', controlChange: '10', programChange: '127' },
      ],
    };
    const onSongLoadApplied = vi.fn();
    const { rerender } = render(<JamMode />);
    await waitForSound();
    rerender(<JamMode onSongLoadApplied={onSongLoadApplied} incomingSongLoad={{
      token: 10,
      songId: 'midi-edit',
      songName: 'MIDI Edit',
      defaultPresetSlot: 2,
      deletedSlots: new Set([3, 4, 5]),
      presets: [
        { id: 1, name: 'Amp Channel', description: 'Send 1 MIDI command', color: '#ff9500', utilityAction: midiUtility },
        { id: 2, name: 'Clean', description: 'Sound', color: '#ff0000', path: '/presets/clean/preset.json' },
      ],
    }} />);
    await waitFor(() => expect(onSongLoadApplied).toHaveBeenCalledWith(10));

    const edit = screen.getByRole('button', { name: 'Edit MIDI Utility Amp Channel' });
    expect(edit.querySelector('svg')).not.toBeNull();
    expect(screen.queryByRole('button', { name: 'Choose slots to receive preset 1' })).toBeNull();
    fireEvent.click(edit);

    const utilityName = screen.getByRole('textbox', { name: 'MIDI utility name' });
    expect((utilityName as HTMLInputElement).value).toBe('Amp Channel');
    fireEvent.change(utilityName, { target: { value: 'Amp Channel Two' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save MIDI Utility' }));

    expect(screen.getByRole('button', { name: 'Amp Channel Two' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Edit MIDI Utility Amp Channel Two' })).toBeTruthy();
  });

  it('toggles fill independently, never opens invert on repeat presses, and leaves sound activation alone', async () => {
    const onUtilityAction = vi.fn();
    const onShiftMenuOpen = vi.fn();
    const props = { onUtilityAction, onShiftMenuOpen };
    const { rerender } = render(<JamMode {...props} />);
    await waitForSound();
    await openUtilities();
    fireEvent.click(screen.getByRole('button', { name: 'Tuner Open or close the tuner' }));
    const tuner = screen.getByRole('button', { name: 'Tuner' });
    expect(tuner.className).toContain('border-4');
    fireEvent.click(tuner);
    expect(tuner.className).toContain('shadow-lg');
    rerender(<JamMode {...props} activeUtilityActions={['Toggle Tuner']} showInlineTuner />);
    expect(tuner.getAttribute('aria-pressed')).toBe('true');
    expect(tuner.className).not.toContain('border-4');
    fireEvent.click(tuner);
    rerender(<JamMode {...props} activeUtilityActions={[]} />);
    expect(tuner.getAttribute('aria-pressed')).toBe('false');
    expect(tuner.className).toContain('border-4');
    expect(onUtilityAction.mock.calls).toEqual([['Toggle Tuner'], ['Toggle Tuner']]);
    expect(onShiftMenuOpen).not.toHaveBeenCalled();
    expect(api.activatePreparedSongScene).toHaveBeenCalledTimes(1);
    // Changing a regular sound leaves the utility's active state intact.
    rerender(<JamMode {...props} activeUtilityActions={['Toggle Tuner']} showInlineTuner />);
    act(() => { (window as any).__jamActivatePresetHandler(2); });
    await waitFor(() => expect(api.activatePreparedSongScene).toHaveBeenCalledTimes(2));
    expect(tuner.getAttribute('aria-pressed')).toBe('true');
  });

  it('keeps utility and sound slots available while the utility recorder is open', async () => {
    const onUtilityAction = vi.fn();
    const { rerender } = render(<JamMode onUtilityAction={onUtilityAction} />);
    await waitForSound();
    await openUtilities();
    fireEvent.click(screen.getByRole('button', { name: 'Recorder Open or close the recorder' }));
    act(() => { (window as any).__jamActivatePresetHandler(3); });
    rerender(<JamMode onUtilityAction={onUtilityAction} showInlineRecorder recorderUsesPresetSlots
      activeUtilityActions={['Toggle Recorder']} />);
    expect(screen.getByRole('button', { name: 'Recorder' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'Add Preset to Slot 4' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Recorder' }));
    expect(onUtilityAction.mock.calls).toEqual([['Toggle Recorder'], ['Toggle Recorder']]);
    expect(api.activatePreparedSongScene).toHaveBeenCalledTimes(1);
  });

  it('renders the recorder live-action labels supplied by its runtime state', async () => {
    api.loadPreset.mockResolvedValue({ ok: true, preset: looperPayload(true) });
    const { rerender } = render(
      <JamMode
        showInlineRecorder
        recorderFootswitchLabels={['Back', 'Record', 'Clear Track', 'Play', 'Tracks']}
      />,
    );
    await waitForSound();
    expect(screen.getByRole('button', { name: 'Record 2' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Play 4' })).toBeTruthy();

    rerender(
      <JamMode
        showInlineRecorder
        recorderPlaying
        recorderFootswitchLabels={['Back', 'Stop Recording', 'Clear Track', 'Pause', 'Tracks']}
      />,
    );
    expect(screen.getByRole('button', { name: 'Stop Recording 2' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Pause 4' })).toBeTruthy();
    const tap = vi.fn();
    rerender(<JamMode showInlineRecorder recorderTracksOpen onShiftMenuAction={tap}
      recorderFootswitchLabels={['Back', 'Track 1 On', 'Track 2 Empty', 'Track 3 Muted', 'Track 4 On']} />);
    const muted = screen.getByRole('button', { name: 'Track 3 Muted' });
    expect(muted.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(muted);
    expect(tap).toHaveBeenCalledWith(4);
    fireEvent.click(screen.getByRole('button', { name: 'Track 2 Empty' }));
    expect(tap.mock.calls).toEqual([[4], [3]]);

  });

  it('dispatches navigation on every press and clears its momentary fill', async () => {
    const onUtilityAction = vi.fn();
    render(<JamMode onUtilityAction={onUtilityAction} />);
    await waitForSound();
    await openUtilities();
    fireEvent.click(screen.getByRole('button', { name: 'Next Song Load the next song in the song chain' }));
    const next = screen.getByRole('button', { name: 'Next Song' });
    fireEvent.click(next);
    expect(next.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(next);
    expect(onUtilityAction.mock.calls).toEqual([['Next Song'], ['Next Song']]);
    await waitFor(() => expect(next.getAttribute('aria-pressed')).toBe('false'));
    expect(api.activatePreparedSongScene).toHaveBeenCalledTimes(1);
  });

  it('restores an all-utility Jam without automatically triggering a utility or loading a sound', async () => {
    api.loadJamState.mockResolvedValue({ ok: true, jam: {
      selectedPreset: 1,
      deletedSlots: [],
      slots: JAM_UTILITY_ACTIONS.map((utilityAction) => ({ name: utilityAction, utilityAction, color: '#ff0000' })),
    } });
    const onUtilityAction = vi.fn();
    render(<JamMode onUtilityAction={onUtilityAction} />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Toggle Tuner' })).toBeTruthy());
    expect(screen.getByRole('button', { name: 'Toggle Tuner' }).className).toContain('shadow-lg');
    expect(api.activatePreparedSongScene).not.toHaveBeenCalled();
    expect(api.loadPreset).not.toHaveBeenCalled();
    expect(onUtilityAction).not.toHaveBeenCalled();
    act(() => { (window as any).__jamActivatePresetHandler(1); });
    expect(onUtilityAction).toHaveBeenCalledWith('Toggle Tuner');
  });

  it('runs a utility default on song load while retaining a sound for the audio scene', async () => {
    const onSongLoadApplied = vi.fn();
    const onSongUpdate = vi.fn();
    const onUtilityAction = vi.fn();
    const { rerender } = render(<JamMode onUtilityAction={onUtilityAction} />);
    await waitForSound();
    rerender(<JamMode onSongLoadApplied={onSongLoadApplied} onSongUpdate={onSongUpdate} onUtilityAction={onUtilityAction} incomingSongLoad={{
      token: 7, songId: 'utilities', songName: 'Utilities song', defaultPresetSlot: 1,
      deletedSlots: new Set([3, 4, 5]),
      presets: [
        { id: 1, name: 'Tuner', description: 'Toggle on / off', color: '#00ff00', utilityAction: 'Toggle Tuner' },
        { id: 2, name: 'Lead', description: 'Sound', color: '#ff0000', path: '/presets/lead/preset.json' },
      ],
    }} />);
    await waitFor(() => expect(onSongLoadApplied).toHaveBeenCalledWith(7));
    expect(onUtilityAction).toHaveBeenCalledWith('Toggle Tuner');
    expect(screen.getByRole('button', { name: 'Tuner' }).className).toContain('shadow-lg');
    await waitFor(() => expect(onSongUpdate).toHaveBeenCalledWith(expect.objectContaining({
      defaultPresetSlot: 1,
      presets: expect.arrayContaining([expect.objectContaining({ utilityAction: 'Toggle Tuner' })]),
    })));
  });

  it('can promote a selected utility slot to the song default', async () => {
    const onSongLoadApplied = vi.fn();
    const onSongUpdate = vi.fn();
    const onUtilityAction = vi.fn();
    const { rerender } = render(<JamMode onUtilityAction={onUtilityAction} />);
    await waitForSound();
    rerender(<JamMode onSongLoadApplied={onSongLoadApplied} onSongUpdate={onSongUpdate} onUtilityAction={onUtilityAction} incomingSongLoad={{
      token: 9, songId: 'select-utility', songName: 'Select Utility', defaultPresetSlot: 1,
      deletedSlots: new Set([4, 5]),
      presets: [
        { id: 1, name: 'Clean', description: 'Sound', color: '#ff0000', path: '/presets/clean/preset.json' },
        { id: 2, name: 'Lead', description: 'Sound', color: '#00ff00', path: '/presets/lead/preset.json' },
        { id: 3, name: 'Tuner', description: 'Toggle on / off', color: '#0099ff', utilityAction: 'Toggle Tuner' },
      ],
    }} />);
    await waitFor(() => expect(onSongLoadApplied).toHaveBeenCalledWith(9));
    onSongUpdate.mockClear();

    const utilitySlot = screen.getByRole('button', { name: 'Tuner' });
    fireEvent.click(utilitySlot);
    expect(utilitySlot.className).toContain('shadow-lg');
    fireEvent.click(screen.getByTitle('Set This Preset as the Song Default'));

    expect(onSongUpdate).toHaveBeenCalledWith(expect.objectContaining({
      defaultPresetSlot: 3,
    }));
  });

  it('sends a persisted MIDI utility when it is the song default', async () => {
    const onSongLoadApplied = vi.fn();
    const onUtilityAction = vi.fn();
    const midiUtility = {
      type: 'midi' as const,
      id: 'amp-channel',
      name: 'Amp Channel',
      messages: [
        { type: 'cc' as const, channel: '2', controlChange: '10', programChange: '127' },
      ],
    };
    const { rerender } = render(<JamMode onUtilityAction={onUtilityAction} />);
    await waitForSound();
    rerender(<JamMode onSongLoadApplied={onSongLoadApplied} onUtilityAction={onUtilityAction} incomingSongLoad={{
      token: 8, songId: 'midi-utility', songName: 'MIDI Utility', defaultPresetSlot: 1,
      deletedSlots: new Set([3, 4, 5]),
      presets: [
        { id: 1, name: 'Amp Channel', description: 'Send 1 MIDI command', color: '#ff9500', utilityAction: midiUtility },
        { id: 2, name: 'Clean', description: 'Sound', color: '#ff0000', path: '/presets/clean/preset.json' },
      ],
    }} />);

    await waitFor(() => expect(onSongLoadApplied).toHaveBeenCalledWith(8));
    expect(onUtilityAction).toHaveBeenCalledWith(midiUtility);
    expect(screen.getByRole('button', { name: 'Amp Channel' }).className).toContain('shadow-lg');
    expect(api.activatePreparedSongScene).toHaveBeenCalledTimes(1);
  });
});

it('keeps the disabled recorder invert tile tappable for its setup explanation', async () => {
  const config = { ...defaultFootswitchConfig(), inverted: true };
  const onShiftMenuAction = vi.fn();
  const { rerender } = render(<JamMode footswitchConfig={config} recorderAvailable={false} onShiftMenuAction={onShiftMenuAction} />);
  await waitForSound();
  const button = screen.getByRole('button', { name: /Recorder/ }) as HTMLButtonElement;
  expect(button.getAttribute('aria-disabled')).toBe('true');
  expect(button.disabled).toBe(false);
  expect(button.style.filter).toBe('grayscale(1)');
  fireEvent.click(button);
  expect(onShiftMenuAction).toHaveBeenCalled();
  rerender(<JamMode footswitchConfig={config} recorderAvailable onShiftMenuAction={onShiftMenuAction} />);
  expect(screen.getByRole('button', { name: /Recorder/ }).getAttribute('aria-disabled')).toBeNull();
});

function looperPayload(enabled: boolean) {
  return {
    name: 'Looper', route_iov: 0x50, route_slots: 1, route_misc: 0,
    virtual_route: { v1: 3, v2: 6 },
    virtual_stack: [], virtual_stacks: { primary: [], secondary: [] },
    mixer: { schema_version: '2.0', data: [[100, 100, 100, 100, 100, 100], 0] },
    metadata: { recorder_enabled: enabled, ui_state: { path_b_mode: 'parallel' } },
  };
}

describe('looper preset switching', () => {
  it('keeps looper library presets selectable and checks their saved routing before assigning a slot', async () => {
    api.listPresets.mockResolvedValue({ ok: true, presets: [
      { name: 'Stereo Loop', path: '/presets/stereo/preset.json', metadata: { recorder_enabled: true } },
      { name: 'Old Loop', path: '/presets/old/preset.json', metadata: { recorder_enabled: true } },
      { name: 'Plain Sound', path: '/presets/plain/preset.json', metadata: { recorder_enabled: false } },
    ] });
    api.loadPreset.mockImplementation(async (path: string) => ({ ok: true, preset: {
      ...looperPayload(true),
      ...(path.includes('/old/') ? { virtual_route: { v1: 1, v2: 4 } } : {}),
    } }));
    api.prepareSongScenes.mockImplementation(async (songId: string, revision: string) => ({
      ok: true, preparedSongScenes: { state: 'ready', songId, revision, generation: 1, readySlots: [1, 2, 3] },
    }));
    const { rerender } = render(<JamMode />);
    await waitForSound();
    rerender(<JamMode recorderPlaying recorderUsesPresetSlots />);
    fireEvent.click(screen.getByRole('button', { name: 'Add Preset to Slot 3' }));
    const stereo = (await screen.findByText('Stereo Loop')).closest('button')!;
    expect(stereo.disabled).toBe(false);
    expect(screen.getByText('Plain Sound').closest('button')!.disabled).toBe(true);
    fireEvent.click(screen.getByText('Old Loop').closest('button')!);
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('needs stereo looper setup'));
    expect(api.activatePreparedSongScene).toHaveBeenCalledTimes(1);
    fireEvent.click(stereo);
    await waitFor(() => expect(api.activatePreparedSongScene).toHaveBeenCalledTimes(2));
    expect(api.loadPreset).toHaveBeenCalledWith('/presets/stereo/preset.json');
    expect((screen.getByRole('button', { name: /^Stereo Loop/ }) as HTMLButtonElement).disabled).toBe(false);
    expect(api.deactivatePresetScene).not.toHaveBeenCalled();
  });

  it.each(['open', 'playing'] as const)('greys out and blocks non-looper presets while %s, then unlocks them', async (mode) => {
    api.loadPreset.mockImplementation(async (path: string) => ({ ok: true, preset: looperPayload(path.includes('clean')) }));
    const { rerender } = render(<JamMode />);
    await waitForSound();
    await waitFor(() => expect(api.loadPreset).toHaveBeenCalledWith('/presets/lead/preset.json'));
    rerender(<JamMode showInlineRecorder={mode === 'open'} recorderPlaying={mode === 'playing'} recorderUsesPresetSlots />);
    const lead = screen.getByRole('button', { name: /^Lead/ }) as HTMLButtonElement;
    expect(lead.disabled).toBe(true);
    expect(lead.style.filter).toBe('grayscale(1)');
    expect(lead.style.opacity).toBe('0.4');
    fireEvent.click(lead);
    await act(async () => { (window as any).__jamActivatePresetHandler(2); });
    expect(api.activatePreparedSongScene).toHaveBeenCalledTimes(1);
    expect(api.deactivatePresetScene).not.toHaveBeenCalled();
    rerender(<JamMode />);
    expect((screen.getByRole('button', { name: /^Lead/ }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: /^Lead/ }));
    await waitFor(() => expect(api.activatePreparedSongScene).toHaveBeenCalledTimes(2));
  });

  it('allows a looper preset without saved mixer levels and keeps the invert menu usable', async () => {
    api.loadPreset.mockResolvedValue({ ok: true, preset: { ...looperPayload(true), mixer: undefined } });
    const onShiftMenuAction = vi.fn();
    const { rerender } = render(<JamMode onShiftMenuAction={onShiftMenuAction} />);
    await waitForSound();
    await waitFor(() => expect(api.loadPreset).toHaveBeenCalledWith('/presets/lead/preset.json'));
    rerender(<JamMode showInlineRecorder recorderUsesPresetSlots onShiftMenuAction={onShiftMenuAction} />);
    const lead = screen.getByRole('button', { name: /^Lead/ }) as HTMLButtonElement;
    expect(lead.disabled).toBe(false);
    fireEvent.click(lead);
    await waitFor(() => expect(api.activatePreparedSongScene).toHaveBeenCalledTimes(2));
    const config = { ...defaultFootswitchConfig(), inverted: true };
    rerender(<JamMode showInlineRecorder footswitchConfig={config} recorderAvailable onShiftMenuAction={onShiftMenuAction} />);
    const recorder = screen.getByRole('button', { name: /Recorder/ }) as HTMLButtonElement;
    expect(recorder.disabled).toBe(false);
    expect(recorder.style.filter).toBe('');
    fireEvent.click(recorder);
    expect(onShiftMenuAction).toHaveBeenCalled();
    expect(api.activatePreparedSongScene).toHaveBeenCalledTimes(2);
  });

  it('rejects an external MIDI preset without replacing the current looper', async () => {
    api.loadPreset.mockImplementation(async (path: string) => ({ ok: true, preset: looperPayload(path.includes('clean')) }));
    const onApplied = vi.fn();
    const { rerender } = render(<JamMode />);
    await waitForSound();
    rerender(<JamMode recorderPlaying incomingExternalPresetLoad={{
      token: 71, source: 'midi', presetPath: '/presets/lead/preset.json', presetName: 'Lead',
    }} onExternalPresetLoadApplied={onApplied} />);
    await waitFor(() => expect(onApplied).toHaveBeenCalledWith(71));
    expect(api.activatePreparedSongScene).toHaveBeenCalledTimes(1);
    expect(api.activatePresetScene).not.toHaveBeenCalled();
    expect(api.deactivatePresetScene).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toContain('choose a looper-enabled preset');
  });
});
