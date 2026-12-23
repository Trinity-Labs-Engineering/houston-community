import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  activatePresetScene: vi.fn(),
  activatePreparedSongScene: vi.fn(),
  applyFirmwareRoute: vi.fn(),
  getFirmwareRouteStatus: vi.fn(),
  applyMixerZero: vi.fn(),
  deactivatePresetScene: vi.fn(),
  listPresets: vi.fn(),
  loadJamState: vi.fn(),
  loadPreset: vi.fn(),
  prepareSongScenes: vi.fn(),
  reportTestEvent: vi.fn(),
  requestLoadingScreenDismiss: vi.fn(),
  saveJamState: vi.fn(),
  savePreset: vi.fn(),
  saveSnapshotMixer: vi.fn(),
  sendPresetMidi: vi.fn(),
  setControlOutputs: vi.fn(),
  getRuntimeTempo: vi.fn(),
  setRuntimeTempo: vi.fn(),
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

vi.mock('../../src/components/views/models/library/LibrarySelectionDialog', () => ({
  LibrarySelectionDialog: ({
    headerActions,
    open,
  }: {
    headerActions?: ReactNode;
    open?: boolean;
  }) => open ? <div>{headerActions}</div> : null,
}));

vi.mock('../../src/components/views/models/library/LibrarySortChips', () => ({
  LibrarySortChips: () => null,
}));

vi.mock('../../src/components/views/models/library/PresetLibraryCard', () => ({
  PresetLibraryCard: () => null,
}));

vi.mock('../../src/components/views/models/presets/PresetSlotBoard', () => ({
  PresetSlotBoard: ({
    activeSlotId,
    inactiveSlotAppearance,
    onAddSlot,
    onMoveSlot,
    onSelectSlot,
    renderActivePanel,
    slots,
  }: {
    activeSlotId: number | null;
    inactiveSlotAppearance?: 'filled' | 'outline';
    onAddSlot?: (slotId: number) => void;
    onMoveSlot?: (sourceSlotId: number, targetSlotId: number) => void;
    onSelectSlot?: (slotId: number) => void;
    renderActivePanel?: (slot: { id: number; name: string } | null) => ReactNode;
    slots: Array<{ id: number; name: string }>;
  }) => (
    <div data-testid="preset-slot-board" data-inactive-slot-appearance={inactiveSlotAppearance}>
      {slots.map((slot) => (
        <div key={slot.id}>
          <button
            data-testid={`preset-slot-${slot.id}`}
            onClick={() => onSelectSlot?.(slot.id)}
            type="button"
          >
            {slot.name}{activeSlotId === slot.id ? ' (active)' : ''}
          </button>
          {onAddSlot ? (
            <button
              data-testid={`add-preset-slot-${slot.id}`}
              onClick={() => onAddSlot(slot.id)}
              type="button"
            >
              Add {slot.id}
            </button>
          ) : null}
        </div>
      ))}
      {onMoveSlot ? (
        <button type="button" data-testid="move-slot-3-to-1" onClick={() => onMoveSlot(3, 1)}>
          Move 3 to 1
        </button>
      ) : null}
      {renderActivePanel?.(slots.find((slot) => slot.id === activeSlotId) ?? null)}
    </div>
  ),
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

import { JamMode } from '../../src/components/views/JamMode';
import { defaultFootswitchConfig } from '../../src/lib/footswitchConfig';
import { DEFAULT_JAM_MASTER_ROUTING, loadJamMasterRouting, saveJamMasterRouting } from '../../src/lib/jamMasterRouting';

beforeEach(() => {
  window.localStorage.clear();
  api.getRuntimeTempo.mockResolvedValue({ ok: true, tempo: { songId: null, bpm: null, effectiveBpm: 120, source: 'unset' } });
  api.setRuntimeTempo.mockImplementation(async (bpm, source, songId) => ({ ok: true, tempo: { bpm, effectiveBpm: bpm ?? 120, source, songId } }));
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
  api.deactivatePresetScene.mockResolvedValue({ ok: true });
  api.listPresets.mockResolvedValue({ ok: true, presets: [] });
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
  api.savePreset.mockResolvedValue({ ok: true, path: '/presets/clean/preset.json' });
  api.sendPresetMidi.mockResolvedValue({ ok: true });
  api.setControlOutputs.mockResolvedValue({ ok: true });
});

const standalonePreset = {
  token: 10,
  source: 'midi' as const,
  presetName: 'Ambient Swell',
  presetPath: '/presets/ambient-swell/preset.json',
  color: '#23867C',
};

const standaloneSongSession = {
  token: 0,
  songId: 'wrapped-song',
  songName: 'Wrapped Song',
  presets: [
    { id: 1, name: 'Rhythm', description: '', color: '#826AED', path: '/presets/rhythm/preset.json' },
    { id: 2, name: 'Solo', description: '', color: '#FF6B6B', path: '/presets/solo/preset.json' },
  ],
  deletedSlots: new Set([3, 4, 5]),
  defaultPresetSlot: 1,
  selectedPresetSlot: 2,
};

const cleanSong = {
  ...standaloneSongSession,
  selectedPresetSlot: 1,
  presets: [
    { id: 1, name: 'Clean', description: '', color: '#826AED', path: '/presets/clean/preset.json' },
    { id: 2, name: 'Lead', description: '', color: '#FF6B6B', path: '/presets/lead/preset.json' },
  ],
};
describe('JamMode prepared scenes', () => {
  it.each([false, true])('edits song tempo from the navbar with setlist=%s', async (inSetlist) => {
    const onTempoControlChange = vi.fn();
    const onSongUpdate = vi.fn();
    render(<JamMode initialSongSession={{ ...standaloneSongSession, tempo: 95, tempoSource: 'manual' }}
      onTempoControlChange={onTempoControlChange} onSongUpdate={onSongUpdate}
      songChain={inSetlist ? { source: 'setlist', activeIndex: 0, songs: [{
        ...standaloneSongSession, id: standaloneSongSession.songId, name: standaloneSongSession.songName,
      }] } : null} />);
    await waitFor(() => expect(onTempoControlChange).toHaveBeenLastCalledWith({ bpm: 95, onEdit: expect.any(Function) }));
    act(() => onTempoControlChange.mock.lastCall?.[0].onEdit());
    const input = screen.getByRole('textbox', { name: 'Song BPM' });
    expect(input.getAttribute('data-osk-mode')).toBe('numpad');
    fireEvent.change(input, { target: { value: '140' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply', exact: true }));
    await waitFor(() => expect(api.setRuntimeTempo).toHaveBeenLastCalledWith(140, 'manual', 'wrapped-song'));
    expect(onSongUpdate).toHaveBeenCalledWith({ songId: 'wrapped-song', tempo: 140, tempoSource: 'manual' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Song Tempo' })).toBeNull());
  });

  it('retries an uninstalled bank on the next footswitch', async () => {
    const prepare = api.prepareSongScenes.getMockImplementation()!;
    let installed = false;
    api.prepareSongScenes.mockImplementation(async (...args) => installed
      ? prepare(...args)
      : { ok: true, preparedSongScenes: { state: 'degraded', matchesRequest: false, readySlots: [] } });
    render(<JamMode initialSongSession={cleanSong} />);
    await waitFor(() => expect(api.activatePresetScene).toHaveBeenCalled());
    installed = true;
    fireEvent.click(screen.getByTestId('preset-slot-2'));
    await waitFor(() => expect(api.activatePreparedSongScene).toHaveBeenLastCalledWith(
      cleanSong.songId, expect.any(String), 2, 'preset', DEFAULT_JAM_MASTER_ROUTING,
    ));
  });

  it('keeps global routing and amp bypass when another song loads', async () => {
    const mono = { enabled: true, inputRouting: { A: 1, B: 1 }, outputSources: { 1: 'MIX', 2: 'MIX' }, bypassAmpStacks: true } as const;
    window.localStorage.setItem('houston.jam-master-routing.v1', JSON.stringify(mono));
    const { rerender } = render(<JamMode initialSongSession={cleanSong} />);
    await waitFor(() => expect(api.activatePreparedSongScene).toHaveBeenLastCalledWith(
      cleanSong.songId, expect.any(String), 1, 'preset', mono,
    ));
    rerender(<JamMode incomingSongLoad={{ ...cleanSong, token: 1, songId: 'fresh-song' }} />);
    await waitFor(() => expect(api.activatePreparedSongScene).toHaveBeenLastCalledWith(
      'fresh-song', expect.any(String), 1, 'preset', mono,
    ));
  });

  it('recalls the saved split topology after the editor removes the last tap', async () => {
    const route_state = { route_iov: 16, route_slots: 316, route_misc: 0, virtual_route: { v1: 5, v2: 2 } };
    const current = { route_state, virtual_stack: [], mixer: { schema_version: '2.0', data: [[100, 100, 100, 100, 100, 100], 0] } };
    const old = { ...current, metadata: { virtual_splits: { 2: { taps: ['pre', 'post'], blend: 81 } } } };
    api.loadPreset.mockResolvedValue({ ok: true, preset: old });
    const { rerender } = render(<JamMode initialSongSession={cleanSong} />);
    await waitFor(() => expect(api.activatePreparedSongScene).toHaveBeenCalledOnce());
    api.loadPreset.mockResolvedValue({ ok: true, preset: current });
    api.prepareSongScenes.mockResolvedValue({ ok: true, preparedSongScenes: { readySlots: [] } });
    rerender(<JamMode incomingPresetAssignment={{ token: 1, slotId: 1, presetPath: cleanSong.presets[0].path,
      presetName: 'Clean', color: '#826AED', presetPayload: old, runtimeAlreadyApplied: false }} />);
    await waitFor(() => expect(api.activatePresetScene).toHaveBeenCalledOnce());
    const [route] = api.activatePresetScene.mock.calls[0];
    expect(route.virtualRoute).toEqual({ v1: 5, v2: 2 });
    expect(route.virtualSplits).toBeUndefined();
  });

  it('keeps the playing slot and graph when the current layout is saved as a song', async () => {
    const { rerender } = render(<JamMode />);
    await waitFor(() => expect(api.activatePreparedSongScene).toHaveBeenCalled());
    fireEvent.click(screen.getByTestId('preset-slot-2'));
    await waitFor(() => expect(api.activatePreparedSongScene).toHaveBeenLastCalledWith(
      expect.any(String), expect.any(String), 2, 'preset', DEFAULT_JAM_MASTER_ROUTING,
    ));
    api.prepareSongScenes.mockClear();
    api.activatePreparedSongScene.mockClear();
    const applied = vi.fn();
    rerender(<JamMode incomingSongLoad={{ ...cleanSong, token: 1, adoptCurrentLayout: true }} onSongLoadApplied={applied} />);
    await waitFor(() => expect(applied).toHaveBeenCalledWith(1));
    expect(api.prepareSongScenes).not.toHaveBeenCalled();
    expect(api.activatePreparedSongScene).not.toHaveBeenCalled();
    expect(api.activatePresetScene).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('preset-slot-1'));
    await waitFor(() => expect(api.activatePreparedSongScene).toHaveBeenLastCalledWith(
      cleanSong.songId, expect.any(String), 1, 'preset', DEFAULT_JAM_MASTER_ROUTING,
    ));
  });

  it('hydrates the saved layout if Jam remounts before the save handoff arrives', async () => {
    const onUtilityAction = vi.fn();
    const presets = [{ ...standaloneSongSession.presets[0], utilityAction: 'Toggle Tuner' as const }, standaloneSongSession.presets[1]];
    render(<JamMode initialSongSession={standaloneSongSession} onUtilityAction={onUtilityAction}
      incomingSongLoad={{ ...standaloneSongSession, presets, token: 1, adoptCurrentLayout: true }} />);
    await waitFor(() => expect(api.activatePreparedSongScene).toHaveBeenLastCalledWith(
      standaloneSongSession.songId, expect.any(String), 2, 'preset', DEFAULT_JAM_MASTER_ROUTING,
    ));
    expect(screen.getByTestId('preset-slot-2').textContent).toContain('Solo');
    expect(onUtilityAction).not.toHaveBeenCalled();
  });

  it('persists master I/O modes and applies them to the current prepared scene', async () => {
    const onTempoControlChange = vi.fn();
    render(<JamMode initialSongSession={{ ...standaloneSongSession, tempo: 95, tempoSource: 'manual' }}
      onTempoControlChange={onTempoControlChange} />);
    await waitFor(() => expect(onTempoControlChange).toHaveBeenCalledWith({
      bpm: 95,
      onEdit: expect.any(Function),
    }));
    const tempoControl = onTempoControlChange.mock.calls
      .map(([value]) => value)
      .find((value) => value?.bpm === 95);
    act(() => tempoControl.onEdit());

    expect(screen.getByRole('switch', { name: 'Global Master Routing' }).getAttribute('aria-checked')).toBe('false');
    fireEvent.click(screen.getByRole('switch', { name: 'Global Master Routing' }));
    fireEvent.click(screen.getByRole('button', { name: 'Input B: 2' }));
    fireEvent.click(screen.getByRole('button', { name: 'Output L: BUSA' }));
    fireEvent.click(screen.getByRole('button', { name: 'Output R: BUSB' }));
    fireEvent.click(screen.getByRole('button', { name: 'Apply', exact: true }));

    await waitFor(() => expect(api.activatePreparedSongScene).toHaveBeenLastCalledWith(
      expect.any(String),
      expect.any(String),
      2,
      'preset',
      { enabled: true, inputRouting: { A: 1, B: 1 }, outputSources: { 1: 'MIX', 2: 'MIX' }, bypassAmpStacks: false },
    ));
    expect(loadJamMasterRouting()).toEqual({
      enabled: true,
      inputRouting: { A: 1, B: 1 }, outputSources: { 1: 'MIX', 2: 'MIX' }, bypassAmpStacks: false,
    });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Song Tempo' })).toBeNull());
    act(() => tempoControl.onEdit());
    fireEvent.click(screen.getByRole('switch', { name: 'Global Master Routing' }));
    fireEvent.click(screen.getByRole('switch', { name: 'Bypass Amp' }));
    expect(screen.getByRole('switch', { name: 'Bypass Cab' }).getAttribute('aria-checked')).toBe('false');
    fireEvent.click(screen.getByRole('button', { name: 'Apply', exact: true }));
    await waitFor(() => expect(api.activatePreparedSongScene).toHaveBeenLastCalledWith(
      expect.any(String), expect.any(String), 2, 'preset',
      { enabled: false, inputRouting: { A: 1, B: 1 }, outputSources: { 1: 'MIX', 2: 'MIX' }, bypassAmpStacks: 'amp' },
    ));
  });

  it.each(['midi', 'library'] as const)('keeps the %s preset name visible after the song label timer expires', async (source) => {
    const onActivePresetChange = vi.fn();
    const songChain = {
      source: 'setlist' as const,
      setlistId: 'wrapped-setlist',
      setlistName: 'Wrapped Setlist',
      activeIndex: 0,
      songs: [{ ...standaloneSongSession, id: standaloneSongSession.songId, name: standaloneSongSession.songName }],
    };
    const { rerender } = render(<JamMode
      initialSongSession={standaloneSongSession}
      songChain={songChain}
      onActivePresetChange={onActivePresetChange}
    />);
    await waitFor(() => expect(api.activatePreparedSongScene).toHaveBeenCalled());

    vi.useFakeTimers();
    try {
      await act(async () => {
        rerender(<JamMode
          initialSongSession={standaloneSongSession}
          songChain={songChain}
          incomingExternalPresetLoad={{ ...standalonePreset, source }}
          onActivePresetChange={onActivePresetChange}
        />);
      });
      expect(screen.getByText('Ambient Swell')).toBeTruthy();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2600);
      });

      expect(screen.getByText('Ambient Swell')).toBeTruthy();
      expect(screen.queryByText('Wrapped Song')).toBeNull();
      expect(onActivePresetChange).toHaveBeenLastCalledWith(expect.objectContaining({
        name: 'Ambient Swell',
        path: standalonePreset.presetPath,
        slotId: null,
        source,
      }));
      expect(screen.getByTestId('preset-slot-1').textContent).toBe('Rhythm');
      expect(screen.getByTestId('preset-slot-2').textContent).toBe('Solo');
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(['touch', 'footswitch'] as const)('asks before switching a standalone preset through %s', async (interaction) => {
    const onActivePresetChange = vi.fn();
    render(<JamMode
      incomingExternalPresetLoad={standalonePreset}
      onActivePresetChange={onActivePresetChange}
    />);
    await waitFor(() => expect(api.setControlOutputs).toHaveBeenCalled());
    api.activatePreparedSongScene.mockClear();
    api.activatePresetScene.mockClear();

    if (interaction === 'touch') {
      fireEvent.click(screen.getByTestId('preset-slot-2'));
    } else {
      act(() => {
        (window as Window & { __jamActivatePresetHandler?: (slotId: number) => void }).__jamActivatePresetHandler?.(2);
      });
    }

    expect(screen.getByRole('dialog', { name: 'Switch Preset or Copy?' })).toBeTruthy();
    expect(api.activatePreparedSongScene).not.toHaveBeenCalled();
    expect(api.activatePresetScene).not.toHaveBeenCalled();
    expect(screen.getByTestId('preset-slot-2').textContent).toBe('Lead');
    expect(onActivePresetChange).toHaveBeenLastCalledWith(expect.objectContaining({ name: 'Ambient Swell', slotId: null }));

    fireEvent.click(screen.getByRole('button', { name: 'Switch Preset' }));
    await waitFor(() => expect(api.activatePreparedSongScene).toHaveBeenCalledWith(
      expect.stringMatching(/^current-jam-layout:/),
      expect.any(String),
      2,
      'preset',
      { enabled: false, inputRouting: { A: 1, B: 2 }, outputSources: { 1: 'BUSA', 2: 'BUSB' }, bypassAmpStacks: false },
    ));
    expect(api.activatePresetScene).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByTestId('preset-slot-2').textContent).toBe('Lead (active)');
    expect(onActivePresetChange).toHaveBeenLastCalledWith(expect.objectContaining({
      name: 'Lead', path: '/presets/lead/preset.json', slotId: 2,
    }));
    expect(['midi', 'library']).not.toContain(onActivePresetChange.mock.calls.at(-1)?.[0]?.source);
  });

  it.each([2, 3])('copies a standalone preset and its mixer into slot %i only after confirmation', async (slotId) => {
    const onActivePresetChange = vi.fn();
    const onPresetsChange = vi.fn();
    const onMixerOpen = vi.fn();
    api.loadPreset.mockImplementation(async (path: string) => ({
      ok: true,
      preset: {
        name: path === standalonePreset.presetPath ? 'Ambient Swell' : 'Clean',
        mixer: { schema_version: '2.0', data: [[100, 100, 61, 73, 44, 53], 0] },
        virtual_stacks: { primary: [], secondary: [] },
      },
    }));
    render(<JamMode
      incomingExternalPresetLoad={{ ...standalonePreset, source: 'library' }}
      onActivePresetChange={onActivePresetChange}
      onPresetsChange={onPresetsChange}
      onMixerOpen={onMixerOpen}
    />);
    await waitFor(() => expect(api.setControlOutputs).toHaveBeenCalled());
    await waitFor(() => expect(onMixerOpen).toHaveBeenLastCalledWith(expect.objectContaining({
      presetName: 'Ambient Swell',
      channels: expect.arrayContaining([expect.objectContaining({ strip_id: 'bus-a-gain', level: 61 })]),
    })));
    api.activatePreparedSongScene.mockClear();
    api.activatePresetScene.mockClear();

    fireEvent.click(screen.getByTestId(`${slotId === 3 ? 'add-' : ''}preset-slot-${slotId}`));
    expect(screen.getByRole('dialog', { name: 'Switch Preset or Copy?' })).toBeTruthy();
    expect(api.activatePreparedSongScene).not.toHaveBeenCalled();
    expect(api.activatePresetScene).not.toHaveBeenCalled();
    expect(onPresetsChange.mock.calls.at(-1)?.[0][slotId - 1]?.path).not.toBe(standalonePreset.presetPath);

    fireEvent.click(screen.getByRole('button', { name: `Copy to Slot ${slotId}` }));
    await waitFor(() => expect(screen.getByTestId(`preset-slot-${slotId}`).textContent).toBe('Ambient Swell (active)'));
    const [presets, deletedSlots] = onPresetsChange.mock.calls.at(-1)!;
    expect(presets[slotId - 1]).toEqual(expect.objectContaining({
      name: 'Ambient Swell',
      path: standalonePreset.presetPath,
      color: standalonePreset.color,
      mixerState: expect.objectContaining({
        channels: expect.arrayContaining([
          expect.objectContaining({ strip_id: 'bus-a-gain', level: 61 }),
          expect.objectContaining({ strip_id: 'bus-b-gain', level: 73 }),
        ]),
      }),
    }));
    expect(deletedSlots.has(slotId)).toBe(false);
    expect(presets[0]).toEqual(expect.objectContaining({ name: 'Clean', path: '/presets/clean/preset.json' }));
    expect(onActivePresetChange).toHaveBeenLastCalledWith(expect.objectContaining({
      name: 'Ambient Swell', path: standalonePreset.presetPath, slotId,
    }));
    expect(['midi', 'library']).not.toContain(onActivePresetChange.mock.calls.at(-1)?.[0]?.source);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('restores a standalone preset on remount while retaining the surrounding song slots', async () => {
    const onActivePresetChange = vi.fn();
    const onPresetsChange = vi.fn();
    render(<JamMode
      initialSongSession={standaloneSongSession}
      initialExternalPreset={standalonePreset}
      onActivePresetChange={onActivePresetChange}
      onPresetsChange={onPresetsChange}
    />);

    await waitFor(() => expect(onActivePresetChange).toHaveBeenLastCalledWith(expect.objectContaining({
      name: 'Ambient Swell', path: standalonePreset.presetPath, slotId: null, source: 'midi',
    })));
    expect(screen.getByText('Ambient Swell')).toBeTruthy();
    expect(screen.getByTestId('preset-slot-1').textContent).toBe('Rhythm');
    expect(screen.getByTestId('preset-slot-2').textContent).toBe('Solo');
    expect(onPresetsChange).toHaveBeenLastCalledWith(expect.arrayContaining([
      expect.objectContaining({ id: 1, name: 'Rhythm', path: '/presets/rhythm/preset.json' }),
      expect.objectContaining({ id: 2, name: 'Solo', path: '/presets/solo/preset.json' }),
    ]), new Set([3, 4, 5]));
    expect(api.loadJamState).not.toHaveBeenCalled();
    expect(api.activatePreparedSongScene).not.toHaveBeenCalled();
  });

  it('restores the sound underneath a selected utility without firing its action', async () => {
    const path = '/presets/clean/preset.json';
    api.loadJamState.mockResolvedValue({ ok: true, jam: {
      selectedPreset: 2, audiblePresetPath: path, deletedSlots: [3, 4, 5],
      slots: [{ name: 'Clean', path }, { name: 'Tuner', utilityAction: 'Toggle Tuner' }],
    } });
    const onUtilityAction = vi.fn();
    render(<JamMode onUtilityAction={onUtilityAction} />);
    await waitFor(() => expect(api.activatePresetScene).toHaveBeenCalledTimes(1));
    expect(api.loadPreset).toHaveBeenCalledWith(path);
    expect(onUtilityAction).not.toHaveBeenCalled();
    await waitFor(() => expect(api.saveJamState).toHaveBeenLastCalledWith(expect.objectContaining({
      selectedPreset: 2, audiblePresetPath: path,
    }), { progressIntent: 'background' }));
    fireEvent.click(screen.getByRole('button', { name: 'Enter Stompbox Mode' }));
    const leave = await screen.findByRole<HTMLButtonElement>('button', { name: 'Leave Stompbox Mode' });
    await waitFor(() => expect(leave.disabled).toBe(false));
    fireEvent.click(leave);
    await waitFor(() => expect(api.activatePresetScene).toHaveBeenCalledTimes(2));
    expect(onUtilityAction).not.toHaveBeenCalled();
  });

  it('recalls a standalone sound and Stompbox routing from the persisted setlist session', async () => {
    const song = { ...standaloneSongSession, id: standaloneSongSession.songId, name: standaloneSongSession.songName, presetCount: 2 };
    const chain = { source: 'setlist', songs: [{ ...song, deletedSlots: [...song.deletedSlots] }], activeIndex: 0 };
    const stompbox = { order: [2, 1, 3, 4, 5], enabled: [true, true, false, false, false], input: 2 };
    api.loadJamState.mockResolvedValue({ ok: true, jam: {
      songId: song.id, songChain: chain, selectedPreset: null, externalPreset: standalonePreset, stompbox,
    } });
    const restore = vi.fn(() => song);
    render(<JamMode songLibrary={[song]} songChain={{ source: 'setlist', songs: [song], activeIndex: 0 }} onRestoreSong={restore} />);
    await waitFor(() => expect(api.applyFirmwareRoute).toHaveBeenCalledWith(expect.objectContaining({
      busASlots: [2, 1], inputRouting: { A: 2, B: 2 },
    }), 'stompbox'));
    expect(restore).toHaveBeenCalledWith(song.id, chain);
    expect(api.activatePresetScene).toHaveBeenCalled();
    expect(api.activatePreparedSongScene).not.toHaveBeenCalled();
    expect(api.saveJamState).toHaveBeenLastCalledWith(expect.objectContaining({
      songChain: chain, selectedPreset: null, stompbox,
      externalPreset: expect.objectContaining({ presetPath: standalonePreset.presetPath }),
    }), { progressIntent: 'background' });
  });

  it('keeps a discarded session blank across repeated page visits before the backend snapshot catches up', async () => {
    const onPresetsChange = vi.fn();
    const firstVisit = render(<JamMode initialBlankSong onPresetsChange={onPresetsChange} />);
    await waitFor(() => expect(onPresetsChange).toHaveBeenLastCalledWith(expect.any(Array), new Set([1, 2, 3, 4, 5])));
    firstVisit.unmount();
    render(<JamMode initialBlankSong onPresetsChange={onPresetsChange} />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save as Song' })).toBeTruthy());
    expect(api.loadJamState).not.toHaveBeenCalled();
    expect(screen.queryByText('Clean (active)')).toBeNull();
  });

  it('loads the saved definition on cold boot instead of an unsaved working layout', async () => {
    const song = {
      id: 'saved-song', name: 'Saved Song', presetCount: 2,
      presets: [
        { id: 1, name: 'Clean', description: '', color: '#826AED', path: '/presets/clean/preset.json' },
        { id: 2, name: 'Lead', description: '', color: '#FF6B6B', path: '/presets/lead/preset.json' },
      ],
      deletedSlots: new Set([3, 4, 5]), defaultPresetSlot: 1,
    };
    api.loadJamState.mockResolvedValue({ ok: true, jam: {
      songId: song.id,
      selectedPreset: 2, deletedSlots: [1, 3, 4, 5], slots: [],
    } });
    const onRestoreSong = vi.fn();
    const onSaveSong = vi.fn(async () => true);
    const view = render(<JamMode songLibraryReady={false} songLibrary={[song]} onRestoreSong={onRestoreSong} onSaveSong={onSaveSong} />);
    expect(api.loadJamState).not.toHaveBeenCalled();
    view.rerender(<JamMode songLibraryReady songLibrary={[song]} onRestoreSong={onRestoreSong} onSaveSong={onSaveSong} />);
    await waitFor(() => expect(screen.getByTestId('preset-slot-2').textContent).toBe('Lead (active)'));
    expect(onRestoreSong).toHaveBeenCalledWith(song.id, undefined);
    fireEvent.click(screen.getByRole('button', { name: 'Edit Song Name' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Song Name' }), { target: { value: 'Working Title' } });
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(onSaveSong).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Save Song' }));
    expect(onSaveSong).toHaveBeenCalledOnce();
    await waitFor(() => expect(api.saveJamState).toHaveBeenCalledWith(
      expect.objectContaining({ songId: song.id, selectedPreset: 2 }),
      { progressIntent: 'background' },
    ));
  });

  it.each([undefined, null, 'missing-song'])('keeps an unowned startup snapshot detached (id: %s)', async (songId) => {
    const presets = [
      { id: 1, name: 'Clean', description: '', color: '#826AED', path: '/presets/clean/preset.json' },
      { id: 2, name: 'Lead', description: '', color: '#FF6B6B', path: '/presets/lead/preset.json' },
    ];
    api.loadJamState.mockResolvedValue({ ok: true, jam: {
      ...(songId !== undefined ? { songId } : {}),
      selectedPreset: 1, deletedSlots: [3, 4, 5], slots: presets,
    } });
    const onRestoreSong = vi.fn();
    const onSaveSong = vi.fn();
    render(<JamMode songLibrary={[{
      id: 'matching-song', name: 'Do not overwrite', presets,
      deletedSlots: new Set([3, 4, 5]), presetCount: 2,
    }]} onRestoreSong={onRestoreSong} onSaveSong={onSaveSong} />);
    await waitFor(() => expect(screen.getByTestId('preset-slot-1').textContent).toBe('Clean (active)'));
    expect(onRestoreSong).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Save as Song' }));
    expect(onSaveSong).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: 'Edit song' })).toBeTruthy();
    await waitFor(() => expect(api.saveJamState).toHaveBeenCalledWith(
      expect.objectContaining({ songId: null }), { progressIntent: 'background' },
    ));
  });

  it('restores the active song and selected preset on remount instead of reading a stale Jam snapshot', async () => {
    const session = {
      token: 0,
      songId: 'song-return',
      songName: 'Return Song',
      presets: [
        { id: 1, name: 'Rhythm', description: '', color: '#826AED', path: '/presets/rhythm/preset.json' },
        { id: 2, name: 'Solo', description: '', color: '#FF6B6B', path: '/presets/solo/preset.json' },
      ],
      deletedSlots: new Set([3, 4, 5]),
      defaultPresetSlot: 1,
      selectedPresetSlot: 2,
    };
    const onPresetsChange = vi.fn();
    const onSongUpdate = vi.fn();
    const onSaveSong = vi.fn(async () => true);
    const firstVisit = render(<JamMode initialSongSession={session} />);
    await waitFor(() => expect(screen.getByTestId('preset-slot-2').textContent).toBe('Solo (active)'));
    firstVisit.unmount();
    api.loadJamState.mockClear();
    render(<JamMode initialSongSession={session} onPresetsChange={onPresetsChange} onSongUpdate={onSongUpdate} onSaveSong={onSaveSong} />);
    await waitFor(() => expect(screen.getByTestId('preset-slot-2').textContent).toBe('Solo (active)'));
    expect(screen.getByTestId('preset-slot-1').textContent).toBe('Rhythm');
    expect(api.loadJamState).not.toHaveBeenCalled();
    expect(onPresetsChange).toHaveBeenCalled();
    expect(onPresetsChange.mock.calls.every(([, deleted]) => deleted.size === 3)).toBe(true);
    expect(onSongUpdate).toHaveBeenCalledWith(expect.objectContaining({ songId: 'song-return', presetCount: 2, defaultPresetSlot: 1 }));
    fireEvent.click(screen.getByRole('button', { name: 'Save Song' }));
    expect(onSaveSong).toHaveBeenCalledOnce();
  });

  it('keeps a blank session after discard even when the previous song load finishes late', async () => {
    let resolvePreset: ((response: unknown) => void) | undefined;
    api.loadPreset.mockImplementationOnce(() => new Promise((resolve) => { resolvePreset = resolve; }));
    const session = {
      token: 0, songId: 'old-song', songName: 'Old Song',
      presets: [{ id: 1, name: 'Old Preset', description: '', color: '#826AED', path: '/old.json' }],
      deletedSlots: new Set([2, 3, 4, 5]),
    };
    const onPresetsChange = vi.fn();
    const { rerender } = render(<JamMode initialSongSession={session} onPresetsChange={onPresetsChange} />);
    await waitFor(() => expect(resolvePreset).toBeTypeOf('function'));
    rerender(<JamMode initialSongSession={session} incomingBlankSongRequest={{ token: 1 }} onPresetsChange={onPresetsChange} />);
    await waitFor(() => expect(onPresetsChange).toHaveBeenLastCalledWith(expect.any(Array), new Set([1, 2, 3, 4, 5])));
    await act(async () => resolvePreset?.({ ok: true, preset: {} }));
    expect(screen.queryByText('Old Preset')).toBeNull();
    expect(screen.getByRole('button', { name: 'Save as Song' })).toBeTruthy();
    expect(onPresetsChange).toHaveBeenLastCalledWith(expect.any(Array), new Set([1, 2, 3, 4, 5]));
  });

  it('explains why an empty song cannot be saved', async () => {
    render(<JamMode initialBlankSong />);

    await waitFor(() => expect(screen.getByRole('button', { name: 'Save as Song' })).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Save as Song' }));

    expect(screen.getByRole('dialog', { name: 'Add Presets Before Saving' }).textContent)
      .toContain('Add at least one preset to the song before saving it.');
  });

  it('keeps the original filled preset cards in the invert menu', () => {
    const footswitchConfig = defaultFootswitchConfig();
    footswitchConfig.inverted = true;

    const { rerender } = render(<JamMode />);
    expect(screen.getByTestId('preset-slot-board').dataset.inactiveSlotAppearance).toBe('outline');

    rerender(<JamMode footswitchConfig={footswitchConfig} />);
    expect(screen.getByTestId('preset-slot-board').dataset.inactiveSlotAppearance).toBe('filled');
  });

  it('switches inputs, toggles physical loops and restores the selected preset after Stompbox Mode', async () => {
    const masterRouting = { enabled: true, inputRouting: { A: 1, B: 2 }, outputSources: { 1: 'BUSA', 2: 'BUSB' }, bypassAmpStacks: false } as const;
    saveJamMasterRouting(masterRouting);
    const onStompboxStateChange = vi.fn();
    const onActivePresetChange = vi.fn();
    render(<JamMode initialSongSession={cleanSong} onStompboxStateChange={onStompboxStateChange} onActivePresetChange={onActivePresetChange} />);

    await waitFor(() => expect(api.activatePreparedSongScene).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('group', { name: 'Inputs' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Enter Stompbox Mode' }));

    await waitFor(() => expect(api.applyFirmwareRoute).toHaveBeenCalledTimes(1));
    expect(api.applyFirmwareRoute).toHaveBeenLastCalledWith(expect.objectContaining({
      stateCode: '00000000',
      busASlots: [],
      inputRouting: { A: 1, B: 1 },
      outputRouting: { A: 'MIX', B: 'MIX' },
      virtualLoop1Enabled: false,
      virtualLoop2Enabled: false,
      fixedLoop6Bypassed: true,
      fixedLoop7Bypassed: true,
    }), 'stompbox');
    expect(screen.getByTestId('preset-slot-1').textContent).toContain('Drive');
    expect(screen.getByTestId('preset-slot-2').textContent).toContain('Delay');
    expect(screen.getByTestId('preset-slot-board').dataset.inactiveSlotAppearance).toBe('outline');
    const input = screen.getByRole<HTMLButtonElement>('button', { name: /Path A input 1/ });

    act(() => {
      (window as Window & { __jamToggleStompboxLoopHandler?: (slot: number) => void }).__jamToggleStompboxLoopHandler?.(5);
    });
    await waitFor(() => expect(api.applyFirmwareRoute).toHaveBeenCalledTimes(2));
    expect(api.applyFirmwareRoute).toHaveBeenLastCalledWith(expect.objectContaining({
      stateCode: '50000000',
      busASlots: [5],
    }), 'stompbox');

    fireEvent.click(screen.getByTestId('preset-slot-1'));
    await waitFor(() => expect(api.applyFirmwareRoute).toHaveBeenCalledTimes(3));
    expect(api.applyFirmwareRoute).toHaveBeenLastCalledWith(expect.objectContaining({
      stateCode: '15000000',
      busASlots: [1, 5],
    }), 'stompbox');

    for (const slotId of [2, 3, 4]) {
      fireEvent.click(screen.getByTestId(`preset-slot-${slotId}`));
    }
    await waitFor(() => expect(api.applyFirmwareRoute).toHaveBeenCalledTimes(6));
    expect(api.applyFirmwareRoute).toHaveBeenLastCalledWith(expect.objectContaining({
      stateCode: '12345000',
      busASlots: [1, 2, 3, 4, 5],
    }), 'stompbox');

    await waitFor(() => expect(input.disabled).toBe(false));
    fireEvent.click(input);
    await waitFor(() => expect(api.applyFirmwareRoute).toHaveBeenCalledTimes(7));
    expect(api.applyFirmwareRoute).toHaveBeenLastCalledWith(expect.objectContaining({
      stateCode: '12345000',
      inputRouting: { A: 2, B: 1 },
      outputRouting: { A: 'MIX', B: 'MIX' },
    }), 'stompbox');
    expect(input.getAttribute('aria-label')).toContain('Path A input 2');
    expect(onActivePresetChange).toHaveBeenLastCalledWith(expect.objectContaining({
      recorderRoute: expect.objectContaining({ inputRouting: { A: 2, B: 1 } }),
    }));

    fireEvent.click(screen.getByTestId('move-slot-3-to-1'));
    await waitFor(() => expect(api.applyFirmwareRoute).toHaveBeenCalledTimes(8));
    expect(api.applyFirmwareRoute).toHaveBeenLastCalledWith(expect.objectContaining({
      stateCode: '32145000',
      busASlots: [3, 2, 1, 4, 5],
      inputRouting: { A: 2, B: 1 },
      outputRouting: { A: 'MIX', B: 'MIX' },
    }), 'stompbox');

    await waitFor(() => expect(input.disabled).toBe(false));
    fireEvent.click(input);
    await waitFor(() => expect(api.applyFirmwareRoute).toHaveBeenCalledTimes(9));
    expect(api.applyFirmwareRoute).toHaveBeenLastCalledWith(expect.objectContaining({
      stateCode: '32145000',
      inputRouting: { A: 1, B: 1 },
      outputRouting: { A: 'MIX', B: 'MIX' },
    }), 'stompbox');

    await waitFor(() => expect((screen.getByRole('button', { name: 'Leave Stompbox Mode' }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: 'Leave Stompbox Mode' }));
    await waitFor(() => expect(api.activatePreparedSongScene).toHaveBeenCalledTimes(2));
    expect(api.activatePreparedSongScene).toHaveBeenLastCalledWith(
      expect.any(String), expect.any(String), 1, 'preset', masterRouting,
    );
    expect(screen.queryByRole('group', { name: 'Inputs' })).toBeNull();
    expect(screen.getByTestId('preset-slot-1').textContent).toContain('Clean');
    expect(screen.getByTestId('preset-slot-board').dataset.inactiveSlotAppearance).toBe('outline');
    expect(onStompboxStateChange).toHaveBeenLastCalledWith(null);
  });

  it('uses the canonical song settings dialog when saving a standalone Jam layout', async () => {
    const onCreateSong = vi.fn().mockResolvedValue(true);
    const { getByRole, getByText } = render(<JamMode onCreateSong={onCreateSong} />);

    await waitFor(() => expect(api.loadJamState).toHaveBeenCalled());
    await waitFor(() => expect(getByRole('button', { name: 'Clean (active)' })).toBeTruthy());
    act(() => {
      (window as Window & { __jamSaveSongHandler?: () => void }).__jamSaveSongHandler?.();
    });

    expect(getByRole('dialog', { name: 'Edit song' })).toBeTruthy();
    expect(getByText('New Song')).toBeTruthy();
    fireEvent.click(getByRole('button', { name: 'Done' }));

    await waitFor(() => expect(onCreateSong).toHaveBeenCalledWith({
      name: 'New Song',
      tag: '',
      color: '#826AED',
    }));
  });

  it('uses the Jam save action directly when a persisted song is loaded', async () => {
    const onSaveSong = vi.fn().mockResolvedValue(true);
    const onSongLoadApplied = vi.fn();
    const onSongUpdate = vi.fn();
    render(
      <JamMode
        incomingSongLoad={{
          token: 1,
          songId: 'song-1',
          songName: 'Copied Song',
          songTag: 'Setlist',
          songColor: '#E63946',
          presets: [
            { id: 1, name: 'Clean', description: '', color: '#826AED', path: '/presets/clean/preset.json' },
            { id: 2, name: 'Lead', description: '', color: '#FF6B6B', path: '/presets/lead/preset.json' },
          ],
          deletedSlots: new Set([3, 4, 5]),
          defaultPresetSlot: 1,
        }}
        onSongLoadApplied={onSongLoadApplied}
        onSongUpdate={onSongUpdate}
        onSaveSong={onSaveSong}
      />,
    );

    await waitFor(() => expect(onSongLoadApplied).toHaveBeenCalledWith(1));
    await waitFor(() => expect(onSongUpdate).toHaveBeenCalledWith(expect.objectContaining({ songId: 'song-1' })));
    act(() => {
      (window as Window & { __jamSaveSongHandler?: () => void }).__jamSaveSongHandler?.();
    });
    expect(onSaveSong).toHaveBeenCalledOnce();
  });

  it('keeps song settings as draft edits until explicitly saved while a setlist is playing', async () => {
    const onSaveSong = vi.fn().mockResolvedValue(true);
    const onSongLoadApplied = vi.fn();
    const onSongUpdate = vi.fn();
    render(
      <JamMode
        incomingSongLoad={{
          token: 2,
          songId: 'song-2',
          songName: 'Original Song',
          songTag: 'Rock',
          songColor: '#E63946',
          presets: [
            { id: 1, name: 'Clean', description: '', color: '#826AED', path: '/presets/clean/preset.json' },
          ],
          deletedSlots: new Set([2, 3, 4, 5]),
          defaultPresetSlot: 1,
        }}
        songChain={{
          source: 'setlist',
          setlistId: 'setlist-1',
          setlistName: 'Friday Night',
          activeIndex: 0,
          songs: [{
            id: 'song-2',
            name: 'Original Song',
            presets: [
              { id: 1, name: 'Clean', description: '', color: '#826AED', path: '/presets/clean/preset.json' },
            ],
            deletedSlots: new Set([2, 3, 4, 5]),
            defaultPresetSlot: 1,
          }],
        }}
        onSongLoadApplied={onSongLoadApplied}
        onSongUpdate={onSongUpdate}
        onSaveSong={onSaveSong}
      />,
    );

    await waitFor(() => expect(onSongLoadApplied).toHaveBeenCalledWith(2));
    fireEvent.click(screen.getByRole('button', { name: 'Edit Song Name' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Song Name' }), {
      target: { value: 'Renamed Song' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));

    expect(onSongUpdate).toHaveBeenCalledWith(expect.objectContaining({
      songId: 'song-2',
      name: 'Renamed Song',
      tag: 'Rock',
      color: '#E63946',
    }));
    expect(onSaveSong).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Save Song' }));
    expect(onSaveSong).toHaveBeenCalledOnce();
  });

  it('loads saved mixer levels before publishing a setlist song to the mixer', async () => {
    const onMixerOpen = vi.fn();
    const onSongLoadApplied = vi.fn();
    api.loadPreset.mockResolvedValue({
      ok: true,
      preset: {
        name: 'FA Dist',
        mixer: { schema_version: '2.0', data: [[100, 100, 60, 80, 44, 53], 0] },
        virtual_stacks: { primary: [], secondary: [] },
      },
    });
    render(<JamMode
      incomingSongLoad={{
        token: 7,
        songId: 'vampires',
        songName: 'Vampires',
        presets: [{ id: 1, name: 'FA Dist', description: '', color: '#826AED', path: '/presets/fa-dist/preset.json' }],
        deletedSlots: new Set([2, 3, 4, 5]),
        defaultPresetSlot: 1,
      }}
      onMixerOpen={onMixerOpen}
      onSongLoadApplied={onSongLoadApplied}
    />);

    await waitFor(() => expect(onSongLoadApplied).toHaveBeenCalledWith(7));
    await waitFor(() => expect(onMixerOpen).toHaveBeenCalledWith(expect.objectContaining({
      presetName: 'FA Dist',
      virtualLoopAvailability: { 1: false, 2: false },
      channels: expect.arrayContaining([
        expect.objectContaining({ strip_id: 'bus-a-gain', level: 60 }),
        expect.objectContaining({ strip_id: 'bus-b-gain', level: 80 }),
      ]),
    })));
  });

  it('loads canonical preset mixer levels before restoring Current Jam on boot', async () => {
    const onMixerOpen = vi.fn();
    api.loadPreset.mockResolvedValue({
      ok: true,
      preset: {
        name: 'Clean',
        mixer: { schema_version: '2.0', data: [[100, 100, 57, 91, 100, 100], 0] },
        virtual_stacks: { primary: [], secondary: [] },
      },
    });
    render(<JamMode onMixerOpen={onMixerOpen} />);

    await waitFor(() => expect(api.activatePreparedSongScene).toHaveBeenCalled());
    expect(onMixerOpen).toHaveBeenCalledWith(expect.objectContaining({
      channels: expect.arrayContaining([
        expect.objectContaining({ strip_id: 'bus-a-gain', level: 57 }),
        expect.objectContaining({ strip_id: 'bus-b-gain', level: 91 }),
      ]),
    }));
    expect(onMixerOpen.mock.calls.some(([context]) =>
      context.channels?.some((channel: { strip_id: string; level: number }) =>
        channel.strip_id === 'bus-a-gain' && channel.level === 100))).toBe(false);
  });

  it('writes a Bank Snapshot mixer to the selected Snapshot path', async () => {
    const path = '/banks/drum/s1/preset.json';
    const bankPath = '/banks/drum/bank.json';
    const snapshot = {
      name: 'Snapshot 1', type: 'Snapshot', bank_path: bankPath,
      mixer: { schema_version: '2.0', data: [[100, 100, 100, 100, 100, 100], 0] },
    };
    api.loadPreset.mockImplementation(async () => ({ ok: true, preset: snapshot }));
    api.saveSnapshotMixer.mockImplementation(async (_bank, _path, mixer) => {
      snapshot.mixer = mixer;
      return { ok: true, path };
    });
    const onMixerOpen = vi.fn();
    render(<JamMode onMixerOpen={onMixerOpen} incomingSongLoad={{
      token: 1, songId: 'drum', songName: 'Drum Test', defaultPresetSlot: 1,
      presets: [{ id: 1, name: snapshot.name, path, description: '', color: '#826AED' }],
      deletedSlots: new Set([2, 3, 4, 5]),
    }} />);
    await waitFor(() => expect(onMixerOpen).toHaveBeenLastCalledWith(expect.objectContaining({
      songId: 'drum', onSave: expect.any(Function),
    })));
    const context = onMixerOpen.mock.calls.at(-1)![0];
    await context.onSave({ ...context, globalMuteEnabled: true });
    expect(api.saveSnapshotMixer).toHaveBeenCalledWith(bankPath, path, expect.objectContaining({ global_mute: true }));
    expect(api.savePreset).not.toHaveBeenCalled();
  });

  it('loads a saved mixer edit through the shared preset path in another setlist song', async () => {
    let canonicalPreset: Record<string, unknown> = {
      name: 'Clean',
      mixer: { schema_version: '2.0', data: [[100, 100, 75, 95, 100, 100], 0] },
      virtual_stacks: { primary: [], secondary: [] },
    };
    api.loadPreset.mockImplementation(async () => ({ ok: true, preset: canonicalPreset }));
    api.savePreset.mockImplementation(async (payload: Record<string, unknown>) => {
      canonicalPreset = payload;
      return { ok: true, path: '/presets/clean/preset.json' };
    });
    const onMixerOpen = vi.fn();
    const songLoad = (token: number, songId: string) => ({
      token,
      songId,
      songName: songId,
      presets: [{ id: 1, name: 'Clean', description: '', color: '#826AED', path: '/presets/clean/preset.json' }],
      deletedSlots: new Set([2, 3, 4, 5]),
      defaultPresetSlot: 1,
    });
    const { rerender } = render(<JamMode incomingSongLoad={songLoad(1, 'song-one')} onMixerOpen={onMixerOpen} />);
    await waitFor(() => expect(onMixerOpen).toHaveBeenCalledWith(expect.objectContaining({ songId: 'song-one' })));
    const current = onMixerOpen.mock.calls.at(-1)?.[0];
    const channels = current.channels.map((channel: { level: number; strip_id: string }) => ({
      ...channel,
      level: channel.strip_id === 'bus-a-gain' ? 61 : channel.level,
    }));
    await current.onSave({ channels, globalMuteEnabled: false, busBPhaseInvertEnabled: false });

    rerender(<JamMode incomingSongLoad={songLoad(2, 'song-two')} onMixerOpen={onMixerOpen} />);
    await waitFor(() => expect(onMixerOpen).toHaveBeenCalledWith(expect.objectContaining({
      songId: 'song-two',
      channels: expect.arrayContaining([expect.objectContaining({ strip_id: 'bus-a-gain', level: 61 })]),
    })));
  });

  it('applies master routing on return without replaying the live scene', async () => {
    saveJamMasterRouting({ enabled: true, inputRouting: { A: 1, B: 1 }, outputSources: { 1: 'MIX', 2: 'MIX' }, bypassAmpStacks: false });
    const onInitialRuntimeSelectionConsumed = vi.fn();
    render(
      <JamMode
        initialSongSession={cleanSong}
        initialRuntimeSelection={{
          slotId: 1,
          path: '/presets/clean/preset.json',
        }}
        onInitialRuntimeSelectionConsumed={onInitialRuntimeSelectionConsumed}
      />,
    );

    await waitFor(() => expect(onInitialRuntimeSelectionConsumed).toHaveBeenCalledOnce());

    await waitFor(() => expect(api.applyFirmwareRoute).toHaveBeenCalledWith(expect.objectContaining({
      inputRouting: { A: 1, B: 1 },
      outputRouting: { A: 'MIX', B: 'MIX' },
    }), 'preset'));
    expect(api.activatePreparedSongScene).not.toHaveBeenCalled();
    expect(api.activatePresetScene).not.toHaveBeenCalled();
    expect(api.sendPresetMidi).not.toHaveBeenCalled();
    expect(api.setControlOutputs).not.toHaveBeenCalled();
  });

  it('accepts an unchanged editor handoff while Jam stays mounted', async () => {
    const onConsumed = vi.fn();
    const { rerender } = render(<JamMode />);
    await waitFor(() => expect(api.activatePreparedSongScene).toHaveBeenCalledOnce());
    rerender(<JamMode audioOwnedByEditor />);
    api.activatePreparedSongScene.mockClear();
    api.applyFirmwareRoute.mockClear();

    rerender(<JamMode
      initialRuntimeSelection={{ slotId: 1, path: '/presets/clean/preset.json' }}
      onInitialRuntimeSelectionConsumed={onConsumed}
    />);
    await waitFor(() => expect(onConsumed).toHaveBeenCalledOnce());
    expect(api.applyFirmwareRoute).not.toHaveBeenCalled();
    expect(api.activatePreparedSongScene).not.toHaveBeenCalled();
    expect(api.activatePresetScene).not.toHaveBeenCalled();

    // A later explicit slot selection still recalls its scene normally.
    fireEvent.click(screen.getByTestId('preset-slot-2'));
    await waitFor(() => expect(api.activatePreparedSongScene).toHaveBeenCalledWith(
      expect.any(String), expect.any(String), 2, 'preset', expect.any(Object),
    ));
  });

  it.each([false, true])('preserves a saved editor scene with master routing enabled=%s', async (enabled) => {
    saveJamMasterRouting({ enabled, inputRouting: { A: 1, B: 1 }, outputSources: { 1: 'MIX', 2: 'MIX' }, bypassAmpStacks: false });
    const assignment = {
      token: 42,
      slotId: 1,
      presetPath: '/presets/clean/preset.json',
      presetName: 'Edited Clean',
      color: '#826AED',
      runtimeAlreadyApplied: true,
      presetPayload: {
        route_state: { route_iov: 0x50, route_slots: 242, route_misc: 192, virtual_route: { v1: 3, v2: 6 }, bus_state: '10000200' },
        virtual_stacks: { primary: [{ id: 'neural-nam', parameters: { input: 5.7, output: 9.3 } }], secondary: [] },
      },
    };
    const { rerender } = render(<JamMode initialSongSession={cleanSong} />);
    await waitFor(() => expect(api.activatePreparedSongScene).toHaveBeenCalledOnce());
    rerender(<JamMode audioOwnedByEditor incomingPresetAssignment={assignment} />);
    await waitFor(() => expect(screen.getByTestId('preset-slot-1').textContent).toContain('Edited Clean'));
    api.prepareSongScenes.mockClear();
    api.activatePreparedSongScene.mockClear();
    api.loadPreset.mockClear();
    api.applyFirmwareRoute.mockClear();

    rerender(<JamMode incomingPresetAssignment={assignment} />);
    expect(api.applyFirmwareRoute).not.toHaveBeenCalled();
    expect(api.prepareSongScenes).not.toHaveBeenCalled();
    expect(api.activatePreparedSongScene).not.toHaveBeenCalled();
    expect(api.activatePresetScene).not.toHaveBeenCalled();
    expect(api.loadPreset).not.toHaveBeenCalled();
    expect(api.sendPresetMidi).not.toHaveBeenCalled();
  });

  it('keeps a library editor save live while the surrounding song has a mono override', async () => {
    saveJamMasterRouting({ enabled: true, inputRouting: { A: 1, B: 1 }, outputSources: { 1: 'MIX', 2: 'MIX' }, bypassAmpStacks: false });
    const onActivePresetChange = vi.fn();
    const livePresetPayload = {
      path: standalonePreset.presetPath,
      route_state: { route_iov: 16, route_slots: 316, route_misc: 0, virtual_route: { v1: 5, v2: 2 } },
      virtual_stack: [],
      metadata: { virtual_splits: { 2: { taps: ['pre', 'post'], blend: 81 } } },
      mixer: { schema_version: '2.0', data: [[100, 100, 61, 100, 100, 100], 0] },
    };
    render(<JamMode initialSongSession={cleanSong} incomingExternalPresetLoad={{ ...standalonePreset, source: 'library', livePresetPayload }}
      onActivePresetChange={onActivePresetChange} />);
    await waitFor(() => expect(onActivePresetChange).toHaveBeenLastCalledWith(expect.objectContaining({
      path: standalonePreset.presetPath, presetPayload: expect.objectContaining({ metadata: livePresetPayload.metadata }),
    })));
    expect(api.prepareSongScenes).not.toHaveBeenCalled();
    expect(api.activatePresetScene).not.toHaveBeenCalled();
    expect(api.sendPresetMidi).not.toHaveBeenCalled();
    expect(api.applyFirmwareRoute).not.toHaveBeenCalled();
  });

  it('recalls the saved scene when editor changes are discarded', async () => {
    const { rerender } = render(<JamMode />);
    await waitFor(() => expect(api.activatePreparedSongScene).toHaveBeenCalledOnce());
    rerender(<JamMode audioOwnedByEditor />);
    api.activatePreparedSongScene.mockClear();
    api.applyFirmwareRoute.mockClear();
    rerender(<JamMode incomingPresetReload={{ token: 1 }} />);
    await waitFor(() => expect(api.activatePreparedSongScene).toHaveBeenCalledOnce());
    expect(api.applyFirmwareRoute).not.toHaveBeenCalled();
  });

  it('does not reuse a handoff for a different preset', async () => {
    render(<JamMode initialRuntimeSelection={{ slotId: 2, path: '/presets/lead/preset.json' }} />);
    await waitFor(() => expect(api.activatePreparedSongScene).toHaveBeenCalledOnce());
    expect(api.applyFirmwareRoute).not.toHaveBeenCalled();
  });

  it('persists mixer edits without reactivating the current firmware scene', async () => {
    let mixerSave: ((state: {
      channels: Array<Record<string, unknown>>;
      globalMuteEnabled: boolean;
      busBPhaseInvertEnabled: boolean;
    }) => void | Promise<void>) | undefined;
    render(<JamMode onMixerOpen={(context) => { mixerSave = context.onSave; }} />);

    await waitFor(() => expect(api.activatePreparedSongScene).toHaveBeenCalled());
    api.activatePreparedSongScene.mockClear();
    api.activatePresetScene.mockClear();
    await waitFor(() => expect(mixerSave).toBeTypeOf('function'));

    await mixerSave?.({
      channels: [],
      globalMuteEnabled: false,
      busBPhaseInvertEnabled: false,
    });
    await waitFor(() => expect(api.savePreset).toHaveBeenCalledOnce());

    expect(api.activatePreparedSongScene).not.toHaveBeenCalled();
    expect(api.activatePresetScene).not.toHaveBeenCalled();
  });

  it('verifies the exact six mixer levels by reloading the saved preset', async () => {
    let mixerSave: ((state: {
      channels: Array<Record<string, unknown>>;
      globalMuteEnabled: boolean;
      busBPhaseInvertEnabled: boolean;
    }) => void | Promise<void>) | undefined;
    const levels = [17, 29, 41, 83, 67, 79];
    render(<JamMode onMixerOpen={(context) => { mixerSave = context.onSave; }} />);

    await waitFor(() => expect(mixerSave).toBeTypeOf('function'));
    api.loadPreset.mockClear();
    api.savePreset.mockClear();
    api.loadPreset
      .mockResolvedValueOnce({
        ok: true,
        preset: { name: 'Clean', virtual_stacks: { primary: [], secondary: [] } },
      })
      .mockResolvedValueOnce({
        ok: true,
        preset: {
          name: 'Clean',
          mixer: { type: 'Mixer', schema_version: '2.0', data: [levels, 0] },
        },
      });

    await mixerSave?.({
      channels: levels.map((level, index) => ({
        id: index + 1,
        name: `Channel ${index + 1}`,
        level,
        db: 0,
        pan: 0,
        mute: false,
        solo: false,
        type: 'loop',
      })),
      globalMuteEnabled: false,
      busBPhaseInvertEnabled: false,
    });

    expect(api.loadPreset).toHaveBeenCalledTimes(2);
    const savedPayload = api.savePreset.mock.calls[0][0] as {
      mixer: { schema_version: string; channels: Array<{ level: number; db: number }> };
    };
    expect(savedPayload.mixer.schema_version).toBe('2.0');
    expect(savedPayload.mixer.channels.map((channel) => channel.level)).toEqual(levels);
    expect(savedPayload.mixer.channels.map((channel) => channel.db))
      .toEqual([-26.56, -22.72, -35.4, -10.2, -3.3, -2.1]);
  });

  it('keeps the active mixer untouched while opening a preset from scratch', async () => {
    const onEditPreset = vi.fn();
    render(<JamMode onEditPreset={onEditPreset} />);

    await waitFor(() => expect(api.loadJamState).toHaveBeenCalled());
    fireEvent.click(screen.getByTestId('add-preset-slot-3'));
    fireEvent.click(screen.getByRole('button', { name: 'Create New Preset' }));

    await waitFor(() => expect(onEditPreset).toHaveBeenCalledWith(expect.objectContaining({ slotId: 3 })));
    expect(api.applyMixerZero).not.toHaveBeenCalled();
  });

  it('prepares and activates an unsaved Current Jam layout through the compact API', async () => {
    render(<JamMode />);

    await waitFor(() => expect(api.prepareSongScenes).toHaveBeenCalled());
    const [ownerId, revision, presetPaths, deletedSlots] = api.prepareSongScenes.mock.calls[0];
    expect(ownerId).toMatch(/^current-jam-layout:[0-9a-f]{8}$/);
    expect(revision).toMatch(/^0-[0-9a-f]{8}$/);
    expect(presetPaths).toEqual([
      '/presets/clean/preset.json',
      '/presets/lead/preset.json',
      null,
      null,
      null,
    ]);
    expect(deletedSlots).toEqual([3, 4, 5]);

    await waitFor(() => expect(api.activatePreparedSongScene).toHaveBeenCalledWith(
      ownerId,
      revision,
      1,
      'preset',
      { enabled: false, inputRouting: { A: 1, B: 2 }, outputSources: { 1: 'BUSA', 2: 'BUSB' }, bypassAmpStacks: false },
    ));
    expect(api.activatePresetScene).not.toHaveBeenCalled();

    api.activatePreparedSongScene.mockClear();
    fireEvent.click(screen.getByTestId('preset-slot-2'));

    await waitFor(() => expect(api.activatePreparedSongScene).toHaveBeenCalledOnce());
    expect(api.activatePreparedSongScene).toHaveBeenCalledWith(
      ownerId, revision, 2, 'preset', { enabled: false, inputRouting: { A: 1, B: 2 }, outputSources: { 1: 'BUSA', 2: 'BUSB' }, bypassAmpStacks: false },
    );
    expect(api.activatePresetScene).not.toHaveBeenCalled();

    api.activatePreparedSongScene.mockClear();
    const directHandler = (window as typeof window & {
      __jamActivatePresetHandler?: (slotId: number) => void;
    }).__jamActivatePresetHandler;
    expect(directHandler).toBeTypeOf('function');
    directHandler?.(1);

    await waitFor(() => expect(api.activatePreparedSongScene).toHaveBeenCalledOnce());
    expect(api.activatePreparedSongScene).toHaveBeenCalledWith(
      ownerId, revision, 1, 'preset', { enabled: false, inputRouting: { A: 1, B: 2 }, outputSources: { 1: 'BUSA', 2: 'BUSB' }, bypassAmpStacks: false },
    );
    expect(api.activatePresetScene).not.toHaveBeenCalled();
  });

  it('prepares only neighbouring defaults and refreshes the destination bank after handoff', async () => {
    saveJamMasterRouting({ enabled: true, inputRouting: { A: 1, B: 1 }, outputSources: { 1: 'MIX', 2: 'MIX' }, bypassAmpStacks: false });
    let navigationActivator: ((songId: string) => Promise<boolean>) | null = null;
    const onSongLoadApplied = vi.fn();
    const songs = [
      {
        id: 'previous-song',
        name: 'Previous',
        presets: [{ id: 1, name: 'Previous Active', description: '', color: '#111111', path: '/presets/previous-active.json' }],
        deletedSlots: new Set([2, 3, 4, 5]),
        defaultPresetSlot: 1,
      },
      {
        id: 'current-song',
        name: 'Current',
        presets: [{ id: 1, name: 'Current', description: '', color: '#222222', path: '/presets/current.json' }],
        deletedSlots: new Set([2, 3, 4, 5]),
        defaultPresetSlot: 1,
      },
      {
        id: 'next-song',
        name: 'Next',
        presets: [
          { id: 1, name: 'Not Active', description: '', color: '#333333', path: '/presets/next-unused.json' },
          { id: 2, name: 'Next Active', description: '', color: '#444444', path: '/presets/next-active.json' },
        ],
        deletedSlots: new Set([3, 4, 5]),
        defaultPresetSlot: 2,
      },
      {
        id: 'encore-song',
        name: 'Encore',
        presets: [{ id: 1, name: 'Encore Active', description: '', color: '#555555', path: '/presets/encore.json' }],
        deletedSlots: new Set([2, 3, 4, 5]),
        defaultPresetSlot: 1,
      },
    ];
    const registerNavigation = (activator: ((songId: string) => Promise<boolean>) | null) => {
      navigationActivator = activator;
    };
    api.prepareSongScenes.mockImplementation(async (
      songId: string,
      revision: string,
      _presetPaths: Array<string | null>,
      _deletedSlots: number[],
      adjacentScenes: Array<{
        songId: string;
        revision: string;
        slot: number;
        presetPath: string;
        presetPaths?: Array<string | null>;
        deletedSlots?: number[];
      }> = [],
    ) => ({
      ok: true,
      preparedSongScenes: {
        state: 'ready',
        songId,
        revision,
        generation: 1,
        readySlots: [1, 2],
        readyAdjacentScenes: adjacentScenes.map((scene) => ({ ...scene, path: scene.presetPath })),
      },
    }));

    const { rerender } = render(
      <JamMode
        incomingSongLoad={{
          token: 1,
          songId: 'current-song',
          songName: 'Current',
          presets: [{ id: 1, name: 'Current', description: '', color: '#222222', path: '/presets/current.json' }],
          deletedSlots: new Set([2, 3, 4, 5]),
          defaultPresetSlot: 1,
        }}
        songChain={{
          source: 'setlist',
          activeIndex: 1,
          songs,
        }}
        onPreparedSongNavigationChange={registerNavigation}
        onSongLoadApplied={onSongLoadApplied}
      />,
    );

    await waitFor(() => expect(
      api.prepareSongScenes.mock.calls.find((call) => call[4]?.length === 2),
    ).toBeDefined());
    const preparation = api.prepareSongScenes.mock.calls.find((call) => call[4]?.length === 2);
    expect(preparation).toBeDefined();
    expect(preparation?.[4]).toEqual([
      expect.objectContaining({
        songId: 'previous-song',
        slot: 1,
        presetPath: '/presets/previous-active.json',
      }),
      expect.objectContaining({
        songId: 'next-song',
        slot: 2,
        presetPath: '/presets/next-active.json',
        presetPaths: [
          '/presets/next-unused.json',
          '/presets/next-active.json',
          null,
          null,
          null,
        ],
        deletedSlots: [3, 4, 5],
      }),
    ]);

    await waitFor(() => expect(navigationActivator).not.toBeNull());
    api.activatePreparedSongScene.mockClear();
    await act(async () => {
      expect(await navigationActivator?.('next-song')).toBe(true);
    });
    expect(screen.queryByRole('dialog', { name: 'Missing Items' })).toBeNull();
    expect(screen.queryByRole('dialog', { name: 'Confirm Deletion?' })).toBeNull();
    expect(api.activatePreparedSongScene).toHaveBeenCalledOnce();
    expect(api.activatePreparedSongScene).toHaveBeenCalledWith(
      'next-song',
      expect.stringMatching(/^0-[0-9a-f]{8}$/),
      2,
      'preset',
      { enabled: true, inputRouting: { A: 1, B: 1 }, outputSources: { 1: 'MIX', 2: 'MIX' }, bypassAmpStacks: false },
    );

    const preparationCount = api.prepareSongScenes.mock.calls.length;
    onSongLoadApplied.mockClear();
    rerender(
      <JamMode
        incomingSongLoad={{
          token: 2,
          songId: 'next-song',
          songName: 'Next',
          presets: songs[2].presets,
          deletedSlots: songs[2].deletedSlots,
          defaultPresetSlot: 2,
        }}
        songChain={{ source: 'setlist', activeIndex: 2, songs }}
        onPreparedSongNavigationChange={registerNavigation}
        onSongLoadApplied={onSongLoadApplied}
      />,
    );
    await waitFor(() => expect(onSongLoadApplied).toHaveBeenCalledWith(2));
    await act(async () => new Promise((resolve) => window.setTimeout(resolve, 50)));
    await waitFor(() => expect(api.prepareSongScenes.mock.calls.length).toBeGreaterThan(preparationCount));
    expect(api.prepareSongScenes).toHaveBeenLastCalledWith(
      'next-song', expect.any(String),
      ['/presets/next-unused.json', '/presets/next-active.json', null, null, null],
      [3, 4, 5],
      [expect.objectContaining({ songId: 'current-song' }), expect.objectContaining({ songId: 'encore-song' })],
    );
  });

  it('retains the prepared pool when a failed direct activation is followed one second later', async () => {
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    render(<JamMode />);

    await waitFor(() => expect(api.prepareSongScenes).toHaveBeenCalled());
    await waitFor(() => expect(api.activatePreparedSongScene).toHaveBeenCalled());
    const [ownerId, revision] = api.prepareSongScenes.mock.calls[0];
    const preparationCount = api.prepareSongScenes.mock.calls.length;
    api.activatePreparedSongScene.mockClear();
    api.activatePreparedSongScene
      .mockResolvedValueOnce({
        ok: false,
        superseded: false,
        error: 'Scene processing chain did not commit (-32001)',
      })
      .mockResolvedValueOnce({
        ok: true,
        superseded: false,
        scene: { slot: 1 },
        audioSession: { transition: 'resident-running' },
      });

    const directHandler = (window as typeof window & {
      __jamActivatePresetHandler?: (slotId: number) => void;
    }).__jamActivatePresetHandler;
    expect(directHandler).toBeTypeOf('function');
    directHandler?.(2);

    await waitFor(() => expect(warning).toHaveBeenCalledWith(
      'Direct prepared Jam activation failed',
      'Scene processing chain did not commit (-32001)',
    ));
    expect(api.activatePreparedSongScene).toHaveBeenNthCalledWith(
      1,
      ownerId,
      revision,
      2,
      'preset',
      { enabled: false, inputRouting: { A: 1, B: 2 }, outputSources: { 1: 'BUSA', 2: 'BUSB' }, bypassAmpStacks: false },
    );

    await new Promise((resolve) => window.setTimeout(resolve, 1000));
    directHandler?.(1);

    await waitFor(() => expect(api.activatePreparedSongScene).toHaveBeenCalledTimes(2));
    expect(api.activatePreparedSongScene).toHaveBeenNthCalledWith(
      2,
      ownerId,
      revision,
      1,
      'preset',
      { enabled: false, inputRouting: { A: 1, B: 2 }, outputSources: { 1: 'BUSA', 2: 'BUSB' }, bypassAmpStacks: false },
    );
    expect(api.prepareSongScenes).toHaveBeenCalledTimes(preparationCount);
    expect(api.activatePresetScene).not.toHaveBeenCalled();
    warning.mockRestore();
  });

  it('retains the prepared pool after a failed on-screen selection', async () => {
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    render(<JamMode />);

    await waitFor(() => expect(api.prepareSongScenes).toHaveBeenCalled());
    await waitFor(() => expect(api.activatePreparedSongScene).toHaveBeenCalled());
    const [ownerId, revision] = api.prepareSongScenes.mock.calls[0];
    const preparationCount = api.prepareSongScenes.mock.calls.length;
    api.activatePreparedSongScene.mockClear();
    api.activatePreparedSongScene
      .mockResolvedValueOnce({
        ok: false,
        superseded: false,
        error: 'Scene processing chain did not commit (-32001)',
      })
      .mockResolvedValueOnce({
        ok: true,
        superseded: false,
        scene: { slot: 1 },
        audioSession: { transition: 'resident-running' },
      });

    fireEvent.click(screen.getByTestId('preset-slot-2'));
    await waitFor(() => expect(warning).toHaveBeenCalledWith(
      'Direct prepared Jam activation failed',
      'Scene processing chain did not commit (-32001)',
    ));
    fireEvent.click(screen.getByTestId('preset-slot-2'));

    await waitFor(() => expect(api.activatePreparedSongScene).toHaveBeenCalledTimes(2));
    expect(api.activatePreparedSongScene).toHaveBeenNthCalledWith(
      1,
      ownerId,
      revision,
      2,
      'preset',
      { enabled: false, inputRouting: { A: 1, B: 2 }, outputSources: { 1: 'BUSA', 2: 'BUSB' }, bypassAmpStacks: false },
    );
    expect(api.activatePreparedSongScene).toHaveBeenNthCalledWith(
      2,
      ownerId,
      revision,
      2,
      'preset',
      { enabled: false, inputRouting: { A: 1, B: 2 }, outputSources: { 1: 'BUSA', 2: 'BUSB' }, bypassAmpStacks: false },
    );
    expect(api.prepareSongScenes).toHaveBeenCalledTimes(preparationCount);
    expect(api.activatePresetScene).not.toHaveBeenCalled();
    warning.mockRestore();
  });
});

describe('Jam momentary activation ownership', () => {
  it('restores after the regular activation fallback changes its internal request token', async () => {
    api.prepareSongScenes.mockResolvedValue({ ok: true, preparedSongScenes: { readySlots: [] } });
    api.loadPreset.mockResolvedValue({ ok: true, preset: { name: 'Sound', virtual_stacks: { primary: [], secondary: [] } } });
    render(<JamMode initialSongSession={{ ...standaloneSongSession, selectedPresetSlot: 1,
      presets: standaloneSongSession.presets.map(preset => ({ ...preset, footswitchMode: 'momentary' as const })),
    }} />);
    await waitFor(() => expect(screen.getByTestId('preset-slot-1').textContent).toContain('(active)'));
    await waitFor(() => expect(api.setControlOutputs).toHaveBeenCalled());
    let release: (held: boolean) => void;
    act(() => { release = (window as any).__jamBeginFootswitchGesture(2); });
    await waitFor(() => expect(screen.getByTestId('preset-slot-2').textContent).toContain('(active)'));
    act(() => release!(false));
    await waitFor(() => expect(screen.getByTestId('preset-slot-1').textContent).toContain('(active)'));
  });
});
