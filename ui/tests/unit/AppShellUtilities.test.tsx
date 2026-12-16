import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const harness = vi.hoisted(() => ({
  props: null as any,
  navProps: null as any,
  managerProps: null as any,
  editorProps: null as any,
  plugins: {} as Record<string, any>,
  hardwareEvent: null as null | ((event: any) => void),
  midiEvent: null as null | ((event: any) => void),
  api: new Proxy({} as Record<string, any>, {
    get(target, key: string) {
      if (key === 'then') return undefined;
      return target[key] ??= vi.fn(async () => ({ ok: true }));
    },
  }),
}));

vi.mock('../../src/lib/houstonApi', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../src/lib/houstonApi')>(),
  connectHoustonApi: async () => harness.api,
}));
vi.mock('../../src/lib/recorderPresetReadiness', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../src/lib/recorderPresetReadiness')>(),
  recorderAccessWarnings: vi.fn(() => []),
}));
vi.mock('../../src/lib/songPluginState', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../src/lib/songPluginState')>(),
  saveCurrentTapeSessionForSong: vi.fn(async () => null),
  applySongTapeAttachment: vi.fn(async () => undefined),
}));
vi.mock('../../src/components/views/models/navigation/TopNavigationBar', () => ({ TopNavigationBar: (props: any) => {
  harness.navProps = props;
  return <div data-testid="top-navigation" />;
} }));
vi.mock('../../src/components/views/PedalboardEditor', () => ({
  PedalboardEditor: () => <div data-testid="pedalboard-editor">Make Artemis Yours</div>,
}));
vi.mock('../../src/components/views/PresetManager', () => ({ PresetManager: (props: any) => {
  harness.managerProps = props;
  return null;
} }));
vi.mock('../../src/components/views/PresetEditor', () => ({ PresetEditor: (props: any) => {
  harness.editorProps = props;
  return null;
} }));
vi.mock('../../src/components/views/MixerPage', () => ({ MixerPage: () => null }));
vi.mock('../../src/components/views/SpectrumPage', () => ({ SpectrumPage: () => null }));
vi.mock('../../src/components/views/MidiEditor', () => ({ MidiEditor: () => null }));
vi.mock('../../src/components/views/SetlistManager', () => ({ SetlistManager: () => null }));
vi.mock('../../src/lib/runtimeMemory', () => ({ scheduleMemorySweep: () => {} }));
vi.mock('../../src/lib/pluginRegistry', () => ({ findPluginById: (id: string) => harness.plugins[id] }));
vi.mock('../../src/components/views/models/pedalboard/PedalboardDialogs', () => ({ RemovePedalboardDialog: () => null }));
vi.mock('@plugins/tuner/frontend/FullScreenTunerView', () => ({ FullScreenTunerView: () => null }));
vi.mock('../../src/components/views/JamMode', async () => {
  const { useEffect } = await import('react');
  const slots = [
    { id: 1, name: 'Clean', color: '#ff0000', path: '/clean.json' },
    { id: 2, name: 'Tuner', color: '#00ff00', utilityAction: 'Toggle Tuner' },
    { id: 3, name: 'Recorder', color: '#0000ff', utilityAction: 'Toggle Recorder' },
    { id: 4, name: 'Mute', color: '#00ffff', utilityAction: 'Toggle Global Mute' },
  ];
  return { JamMode: (props: any) => {
    harness.props = props;
    useEffect(() => {
      if (props.incomingBlankSongRequest) {
        props.onPresetsChange([], new Set([1, 2, 3, 4, 5]));
        props.onActivePresetChange(null);
        props.onBlankSongRequestApplied(props.incomingBlankSongRequest.token);
        return;
      }
      const session = props.incomingSongLoad ?? props.initialSongSession;
      if (session) {
        props.onPresetsChange(session.presets, session.deletedSlots);
        props.onActivePresetChange({ name: session.presets[0]?.name, slotId: 1, activationNonce: 1 });
        if (props.incomingSongLoad) props.onSongLoadApplied(session.token);
        return;
      }
      props.onPresetsChange(slots, new Set([5]));
      props.onActivePresetChange({ name: 'Clean', path: '/clean.json', slotId: 1, color: '#ff0000', activationNonce: 1 });
    }, [props.onPresetsChange, props.onActivePresetChange]);
    useEffect(() => {
      (window as any).__jamActivatePresetHandler = (slot: number) => {
        const action = slots[slot - 1]?.utilityAction;
        if (action) props.onUtilityAction(action);
      };
      return () => { delete (window as any).__jamActivatePresetHandler; };
    }, [props.onUtilityAction]);
    return <output data-testid="utilities">{props.activeUtilityActions.join(',')}</output>;
  } };
});

import { AppShell } from '../../src/components/views/models/AppShell';
import { defaultFootswitchConfig, saveFootswitchConfig } from '../../src/lib/footswitchConfig';
import { saveTunerPreferences } from '../../src/lib/tunerPreferences';
import { recorderAccessWarnings } from '../../src/lib/recorderPresetReadiness';
import { FOOTSWITCH_UI_MODE_EVENT } from '../../src/lib/footswitchNavigation';
import { defaultLedConfig, saveLedConfig } from '../../src/lib/ledConfig';

beforeEach(() => {
  window.history.replaceState(null, '', '/');
  harness.props = null;
  harness.navProps = null;
  harness.editorProps = null;
  harness.plugins = {};
  vi.spyOn(console, 'info').mockImplementation(() => {});
  window.localStorage.clear();
  delete (window as any).__jamPresetSlotDialogFootswitchHandler;
  vi.mocked(recorderAccessWarnings).mockReturnValue([]);
  harness.api.setMixerGlobalMute.mockResolvedValue({ ok: true });
  const config = defaultFootswitchConfig();
  saveFootswitchConfig(config);
  harness.api.subscribeFootswitchEvents = vi.fn((handler) => {
    harness.hardwareEvent = handler;
    return () => { harness.hardwareEvent = null; };
  });
  harness.api.subscribeMidiEvents = vi.fn((handler) => {
    harness.midiEvent = handler;
    return () => { harness.midiEvent = null; };
  });
  harness.api.loadMidiMap.mockResolvedValue({ ok: true, midiMap: { entries: [] } });
  harness.api.loadBoardLibrary.mockReset();
  harness.api.loadBoardLibrary.mockResolvedValue({
    ok: true,
    exists: true,
    boards: [{
      id: 'my-pedalboard-1',
      number: 1,
      name: 'My Pedalboard 1',
      state: {
        library: [],
        setupComplete: true,
        slots: [null, null, null, null, null],
        fixedSlots: [null, null],
      },
    }],
  });
  harness.api.loadMyPedalboardState.mockReset();
  harness.api.loadMyPedalboardState.mockResolvedValue({
    ok: true,
    exists: true,
    pedalboardState: {
      library: [],
      setupComplete: true,
      slots: [null, null, null, null, null],
      fixedSlots: [null, null],
    },
  });
  harness.api.loadSongLibrary.mockResolvedValue({ ok: true, songs: [] });
  harness.api.saveSongLibrary.mockResolvedValue({ ok: true });
  harness.api.loadPreset.mockResolvedValue({ ok: true, preset: { route_iov: 0x50, virtual_route: { v1: 3, v2: 6 }, metadata: { recorder_enabled: true, ui_state: { path_b_mode: 'parallel', virtual_loop_positions: { 1: 'A-post', 2: 'B-post' } } } } });
});

function renderInJam() {
  const view = render(<AppShell />);
  act(() => harness.navProps.onViewChange('jam'));
  return view;
}

describe('startup route', () => {
  it('opens Home on a configured device and mounts Jam to restore audio', async () => {
    harness.api.loadMyPedalboardState.mockResolvedValue({ ok: true, exists: false });
    const { container } = render(<AppShell />);
    await waitFor(() => expect(harness.props?.songLibraryReady).toBe(true));
    const route = JSON.parse(container.querySelector('[data-houston-screen]')!.getAttribute('data-houston-screen')!);
    expect(route).toMatchObject({ view: 'presets', manager: 'home' });
    await waitFor(() => expect(harness.api.requestLoadingScreenDismiss).toHaveBeenCalledWith({ reason: 'home_visual_ready' }));
    expect(screen.getByTestId('utilities').closest('section')?.getAttribute('aria-hidden')).toBe('true');
  });

  it('opens setup after a factory reset and keeps Jam mounted for startup audio', async () => {
    harness.api.loadBoardLibrary.mockResolvedValue({ ok: true, exists: false });
    harness.api.loadMyPedalboardState.mockResolvedValue({ ok: true, exists: false });
    render(<AppShell />);
    expect(await screen.findByTestId('pedalboard-editor')).toBeTruthy();
    expect(screen.getByTestId('utilities').closest('section')?.getAttribute('aria-hidden')).toBe('true');
  });

  it('resumes the active occurrence and its default slot in an ordered setlist', async () => {
    const song = { id: 'first', name: 'First', presets: [{ name: 'Rhythm' }, { name: 'Lead' }], deletedSlots: [3, 4, 5] };
    const second = { ...song, id: 'second', name: 'Second' };
    harness.api.loadSongLibrary.mockResolvedValue({ ok: true, songs: [song, second] });
    render(<AppShell />);
    await waitFor(() => expect(harness.props?.songLibraryReady).toBe(true));
    const snapshot = {
      source: 'setlist', setlistId: 'show', setlistName: 'Live', activeIndex: 2,
      songs: [song, second, { ...song, defaultPresetSlot: 2 }],
    };
    act(() => { harness.props.onRestoreSong(song.id, snapshot); });
    expect(harness.props.songChain).toMatchObject({ setlistId: 'show', activeIndex: 2 });
    expect(harness.props.songChain.songs.map((entry: any) => entry.id)).toEqual([song.id, second.id, song.id]);
    act(() => harness.navProps.onViewChange('jam'));
    expect(harness.navProps.jamNavbarPrimaryText).toBe('Live');
    expect(harness.props.initialSongSession.defaultPresetSlot).toBe(2);
    await act(async () => harness.props.onNavigateSongChain('previous'));
    expect(harness.props.songChain.activeIndex).toBe(1);
  });
});

it('uses Launchpad colours on non-Jam pages even when a UI mode requests other colours', async () => {
  window.history.replaceState(null, '', '/?mode=preset-editor');
  render(<AppShell />);
  await waitFor(() => expect(harness.editorProps).toBeTruthy());
  act(() => window.dispatchEvent(new CustomEvent(FOOTSWITCH_UI_MODE_EVENT, {
    detail: { active: true, leds: Array.from({ length: 5 }, (_, index) => ({ led: index + 1, rgb: [20, 30, 40] })) },
  })));
  await waitFor(() => {
    const latest = new Map<number, number[]>();
    for (const [entries] of harness.api.setLedColors.mock.calls) {
      for (const entry of entries) latest.set(entry.led, entry.rgb);
    }
    expect(Array.from(latest.values())).toEqual([
      [230, 57, 70], [241, 80, 37], [0, 196, 110], [14, 165, 233], [255, 0, 255],
    ]);
  });
});

it('uses Launchpad colours in the mixer opened over Jam', async () => {
  renderInJam();
  await waitFor(() => expect(harness.navProps?.currentView).toBe('jam'));
  act(() => harness.navProps.onMixerToggle());
  await waitFor(() => {
    const latest = new Map<number, number[]>();
    for (const [entries] of harness.api.setLedColors.mock.calls) {
      for (const entry of entries) latest.set(entry.led, entry.rgb);
    }
    expect(Array.from(latest.values())).toEqual([
      [230, 57, 70], [241, 80, 37], [0, 196, 110], [14, 165, 233], [255, 0, 255],
    ]);
  });
});

describe('Home LED glow', () => {
  const openHome = () => act(() => { window.dispatchEvent(new Event('houston:home-button')); });
  const glowWrites = () => harness.api.setLedColors.mock.calls
    .map(([entries]: any) => entries)
    .filter((entries: any[]) => entries.length === 5 && entries.every(entry => typeof entry.intensity === 'number'));

  it.each([0, 87])('breathes all five LEDs without changing brightness %s and restores on a footswitch tap', async (brightness) => {
    harness.api.getLedBrightness.mockResolvedValueOnce({ ok: true, persisted: true, brightness });
    renderInJam();
    await waitFor(() => expect(harness.api.setLedBrightness).toHaveBeenCalledWith(brightness));
    const brightnessCalls = harness.api.setLedBrightness.mock.calls.length;
    openHome();
    await waitFor(() => expect(glowWrites().length).toBeGreaterThanOrEqual(3));
    const frames = glowWrites();
    expect(new Set(frames.map((entries: any[]) => entries[0].intensity)).size).toBeGreaterThan(1);
    for (const entries of frames) {
      expect(entries.map((entry: any) => entry.led)).toEqual([1, 2, 3, 4, 5]);
      expect(new Set(entries.map((entry: any) => entry.intensity)).size).toBe(1);
      for (const entry of entries) {
        expect(entry.rgb).toEqual([255, 255, 255]);
        expect(entry.intensity).toBeGreaterThanOrEqual(64);
        expect(entry.intensity).toBeLessThanOrEqual(255);
      }
    }
    act(() => {
      harness.hardwareEvent?.({ switchId: 3, pressed: true });
      harness.hardwareEvent?.({ switchId: 3, pressed: false });
    });
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(harness.api.setLedColors.mock.calls.at(-1)[0]).toEqual(expect.arrayContaining([
      { led: 2, rgb: [0, 255, 0] },
      { led: 3, rgb: [0, 0, 255] },
      { led: 4, rgb: [0, 255, 255] },
      { led: 5, rgb: [0, 0, 0] },
    ])));
    expect(harness.api.setLedBrightness).toHaveBeenCalledTimes(brightnessCalls);
    expect(harness.props.showInlineRecorder).toBe(false);
  });

  it('restores a temporary screen scene after Home closes during an in-flight glow write', async () => {
    renderInJam();
    const scene = Array.from({ length: 5 }, (_, index) => ({ led: index + 1, rgb: [20, 30, 40] }));
    act(() => window.dispatchEvent(new CustomEvent(FOOTSWITCH_UI_MODE_EVENT, {
      detail: { active: true, leds: scene },
    })));
    await waitFor(() => expect(harness.api.setLedColors).toHaveBeenCalledWith(scene));
    let finishWrite!: (value: { ok: boolean }) => void;
    harness.api.setLedColors.mockImplementationOnce(() => new Promise(resolve => { finishWrite = resolve; }));
    openHome();
    await waitFor(() => expect(finishWrite).toBeTypeOf('function'));
    fireEvent.click(screen.getByRole('button', { name: 'Close Home' }));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 180)); });
    await act(async () => finishWrite({ ok: true }));
    await waitFor(() => expect(harness.api.setLedColors.mock.calls.at(-1)[0]).toEqual(scene));
    const count = harness.api.setLedColors.mock.calls.length;
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 200)); });
    expect(harness.api.setLedColors).toHaveBeenCalledTimes(count);
  });

  it('shows the Launchpad palette in Home when LED animations are disabled', async () => {
    saveLedConfig({ ...defaultLedConfig(), animationsEnabled: false });
    renderInJam();
    await waitFor(() => expect(harness.api.setLedColors).toHaveBeenCalled());
    openHome();
    await waitFor(() => expect(harness.api.setLedColors.mock.calls.at(-1)[0]).toEqual(expect.arrayContaining([
      { led: 2, rgb: [241, 80, 37] }, { led: 5, rgb: [255, 0, 255] },
    ])));
    const count = harness.api.setLedColors.mock.calls.length;
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 200)); });
    expect(harness.api.setLedColors).toHaveBeenCalledTimes(count);
    expect(glowWrites()).toHaveLength(0);
  });
});

describe('AppShell standalone preset flow', () => {
  it.each([undefined, '/presets/Source preset.json'])('returns from prototype to the normal editor with source %s', async (presetPath) => {
    const params = new URLSearchParams({ mode: 'preset-editor' });
    if (presetPath) params.set('preset', presetPath);
    window.history.replaceState(null, '', `/?${params}`);
    render(<AppShell />);
    await waitFor(() => expect(harness.editorProps).toBeTruthy());
    expect(harness.editorProps.presetPath).toBe(presetPath);
    expect(harness.editorProps.startBlank).toBe(false);
    expect(screen.queryByTestId('utilities')).toBeNull();
    expect(window.location.search).toBe('');
  });

  it('loads manager presets through the external request and gives them title priority over a song', async () => {
    renderInJam();
    await waitFor(() => expect(harness.navProps.currentView).toBe('jam'));
    await act(async () => harness.props.onCreateSong({ name: 'Surrounding Song', tag: '', color: '#ff0000' }));
    const songSession = harness.props.initialSongSession;
    act(() => { window.dispatchEvent(new Event('houston:home-button')); });
    fireEvent.click(screen.getByRole('button', { name: /^Presets/ }));
    const preset = { path: '/lead.json', name: 'Ambient Lead', color: '#123456', tag: 'Lead' };
    await act(async () => harness.managerProps.onPresetActivate(preset));
    expect(harness.navProps.currentView).toBe('jam');
    expect(harness.props.incomingExternalPresetLoad).toEqual(expect.objectContaining({
      source: 'library', presetPath: preset.path, presetName: preset.name,
    }));
    act(() => {
      harness.props.onExternalPresetLoadApplied(harness.props.incomingExternalPresetLoad.token);
      harness.props.onActivePresetChange({ ...preset, source: 'library', slotId: null, activationNonce: 2, recorderRoute: null });
    });
    expect(harness.navProps.jamNavbarPrimaryText).toBe('Ambient Lead');
    expect(harness.navProps.isJamStandalonePresetActive).toBe(true);
    expect(harness.props.initialSongSession.songId).toBe(songSession.songId);
    expect(harness.props.initialExternalPreset).toEqual(expect.objectContaining({
      source: 'library', presetPath: preset.path, presetName: preset.name,
    }));
    act(() => harness.props.onActivePresetChange({ name: 'Clean', slotId: 1, activationNonce: 3 }));
    expect(harness.navProps.jamNavbarPrimaryText).toBe('Surrounding Song');
    expect(harness.navProps.isJamStandalonePresetActive).toBe(false);
  });

  it('routes MIDI CC loads to the same external preset flow', async () => {
    harness.api.loadMidiMap.mockResolvedValueOnce({
      ok: true,
      midiMap: { entries: [{ messageType: 'cc', controller: 12, value: 7, action: 'load_preset', targetPath: '/lead.json', targetName: 'MIDI Lead' }] },
    });
    renderInJam();
    await waitFor(() => expect(harness.midiEvent).toBeTypeOf('function'));
    await act(async () => harness.midiEvent?.({
      kind: 'CC', channel: 1, status: 0xb0, bytes: [0xb0, 12, 7], fields: { controller: 12, value: 7 },
    }));
    expect(harness.props.incomingExternalPresetLoad).toEqual(expect.objectContaining({
      source: 'midi', presetPath: '/lead.json', presetName: 'MIDI Lead',
    }));
    expect(harness.navProps.currentView).toBe('jam');
  });

  it('routes device actions from their Program Change map entries', async () => {
    harness.plugins = {
      recorder8: { id: 'recorder8', title: 'Recorder8', View: () => <div>PC Recorder</div> },
    };
    harness.api.loadMidiMap.mockResolvedValueOnce({
      ok: true,
      midiMap: { entries: [{ messageType: 'pc', program: 16, action: 'toggle_recorder' }] },
    });
    const { container } = renderInJam();
    await waitFor(() => expect(harness.midiEvent).toBeTypeOf('function'));
    await act(async () => harness.midiEvent?.({
      kind: 'ProgramChange', channel: 1, status: 0xc0, bytes: [0xc0, 16], fields: { program: 16 },
    }));
    await waitFor(() => expect(
      JSON.parse(container.querySelector('[data-houston-screen]')!.getAttribute('data-houston-screen')!).quickControl,
    ).toBe('recorder8'));
  });

  it('uses physical dialog presses before utility actions and clears held switches', async () => {
    const config = defaultFootswitchConfig();
    saveFootswitchConfig(config);
    renderInJam();
    await waitFor(() => expect(harness.hardwareEvent).toBeTypeOf('function'));
    vi.useFakeTimers();
    try {
      // Slot 5 is inactive, so this models the press which opens the dialog
      // without the selected-slot shortcut entering invert mode in the mock.
      act(() => harness.hardwareEvent?.({ switchId: 5, pressed: true }));
      const choose = vi.fn(() => {
        delete (window as any).__jamPresetSlotDialogFootswitchHandler;
        return true;
      });
      act(() => {
        (window as any).__jamPresetSlotDialogFootswitchHandler = choose;
        window.dispatchEvent(new CustomEvent(FOOTSWITCH_UI_MODE_EVENT, { detail: { active: true } }));
      });
      await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
      act(() => harness.hardwareEvent?.({ switchId: 5, pressed: false }));
      expect(choose).not.toHaveBeenCalled();
      act(() => harness.hardwareEvent?.({ switchId: 2, pressed: true }));
      expect(choose).toHaveBeenCalledExactlyOnceWith(2);
      await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
      act(() => harness.hardwareEvent?.({ switchId: 2, pressed: false }));
      expect(screen.getByTestId('utilities').textContent).toBe('');
      expect(harness.props.footswitchConfig.inverted).toBe(false);
    } finally {
      delete (window as any).__jamPresetSlotDialogFootswitchHandler;
      vi.useRealTimers();
    }
  });
});

describe('recorder warning footswitch dismissal', () => {
  async function openWarning() {
    const config = defaultFootswitchConfig();
    config.inverted = true;
    saveFootswitchConfig(config);
    vi.mocked(recorderAccessWarnings).mockReturnValue([{
      kind: 'no-virtual-loops', message: 'This preset needs both virtual loops.',
    }]);
    renderInJam();
    await waitFor(() => expect(harness.hardwareEvent).toBeTypeOf('function'));
    act(() => {
      harness.hardwareEvent?.({ switchId: 4, pressed: true });
      harness.hardwareEvent?.({ switchId: 4, pressed: false });
    });
    expect(await screen.findByRole('alertdialog')).toBeTruthy();
    expect(harness.props.footswitchConfig.inverted).toBe(true);
    expect(harness.props.showInlineRecorder).toBe(false);
  }

  function expectInvertMenu() {
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(harness.props.footswitchConfig.inverted).toBe(true);
    expect(harness.navProps.currentView).toBe('jam');
    expect(harness.props.showInlineRecorder).toBe(false);
    expect(harness.props.showInlineTuner).toBe(false);
    expect(recorderAccessWarnings).toHaveBeenCalledTimes(1);
    expect(harness.api.runRecorder8Action).not.toHaveBeenCalled();
  }

  it.each([1, 2, 3, 4, 5])('dismisses on switch %i press and consumes its hold and release', async (switchId) => {
      await openWarning();
      vi.useFakeTimers();
      try {
        act(() => harness.hardwareEvent?.({ switchId, pressed: true }));
        expectInvertMenu();
        await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
        act(() => harness.hardwareEvent?.({ switchId, pressed: false }));
        expectInvertMenu();
      } finally {
        vi.useRealTimers();
      }
      // A separate press still invokes the menu's Recorder action normally.
      act(() => {
        harness.hardwareEvent?.({ switchId: 4, pressed: true });
        harness.hardwareEvent?.({ switchId: 4, pressed: false });
      });
      expect(await screen.findByRole('alertdialog')).toBeTruthy();
      expect(recorderAccessWarnings).toHaveBeenCalledTimes(2);
  });

  it.each(['1', '2', '3', '4', '5'])('consumes mapped key %s, including repeat, hold and release', async (key) => {
    await openWarning();
    vi.useFakeTimers();
    try {
      fireEvent.keyDown(window, { key });
      expectInvertMenu();
      fireEvent.keyDown(window, { key, repeat: true });
      await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
      fireEvent.keyUp(window, { key });
      expectInvertMenu();
    } finally {
      vi.useRealTimers();
    }
  });

  it('opens looper setup for the active preset from the navbar action', async () => {
    await openWarning();
    fireEvent.click(screen.getByRole('button', { name: 'Set Up Looper' }));
    await waitFor(() => expect(harness.editorProps).toMatchObject({
      presetPath: '/clean.json', openLooperSettings: true, startBlank: false,
    }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('still dismisses with the on-screen cancel button', async () => {
    await openWarning();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expectInvertMenu();
  });
});

describe('AppShell new song exit', () => {
  it('keeps the live Jam session mounted throughout fullscreen tuning', async () => {
    saveTunerPreferences({ mode: 'fullscreen', model: 'classic' });
    renderInJam();
    await waitFor(() => expect(harness.navProps.currentView).toBe('jam'));
    const session = screen.getByTestId('utilities');
    act(() => harness.navProps.onTunerOpen());
    expect(harness.navProps.currentView).toBe('tuner-fullscreen');
    expect(screen.getByTestId('utilities')).toBe(session);
    expect(harness.props.showInlineTuner).toBe(false);
    act(() => harness.navProps.onTunerFullScreenBack());
    expect(harness.navProps.currentView).toBe('jam');
    expect(screen.getByTestId('utilities')).toBe(session);
  });

  it('returns from Home with the loaded song, its slots and its title still linked', async () => {
    renderInJam();
    await waitFor(() => expect(harness.navProps.currentView).toBe('jam'));
    await act(async () => harness.props.onCreateSong({ name: 'Return Song', tag: 'Live', color: '#ff0000' }));
    const loaded = harness.props.incomingSongLoad;
    act(() => harness.props.onSongLoadApplied(loaded.token));
    act(() => harness.navProps.onHomeOpen());
    expect(harness.navProps.currentView).toBe('presets');
    act(() => harness.navProps.onViewChange('jam'));
    expect(harness.props.incomingSongLoad).toBeNull();
    expect(harness.props.initialSongSession).toEqual(expect.objectContaining({
      songId: loaded.songId,
      songName: 'Return Song',
      presets: loaded.presets,
      deletedSlots: new Set([5]),
    }));
    expect(harness.navProps.jamNavbarPrimaryText).toBe('Return Song');
    expect(harness.props.isSongDirty).toBe(false);
  });

  it('restores the saved song after discarding edits instead of retaining the edited title', async () => {
    renderInJam();
    await waitFor(() => expect(harness.navProps.currentView).toBe('jam'));
    await act(async () => harness.props.onCreateSong({ name: 'Saved Song', tag: '', color: '#ff0000' }));
    const songId = harness.props.songChain.songs[0].id;
    act(() => harness.props.onSongUpdate({ songId, name: 'Unsaved Name', deletedSlots: new Set([2, 3, 4, 5]) }));
    act(() => harness.navProps.onHomeOpen());
    act(() => harness.navProps.onJamExitDiscard());
    act(() => harness.navProps.onViewChange('jam'));
    expect(harness.navProps.jamNavbarPrimaryText).toBe('Saved Song');
    expect(harness.props.initialSongSession).toEqual(expect.objectContaining({ songName: 'Saved Song', deletedSlots: new Set([5]) }));
    expect(harness.props.isSongDirty).toBe(false);
  });

  it('leaves restored slots without a song identity without prompting', async () => {
    renderInJam();
    await waitFor(() => expect(harness.navProps.currentView).toBe('jam'));
    act(() => harness.navProps.onHomeOpen());
    expect(harness.navProps.currentView).toBe('presets');
    expect(harness.navProps.jamExitPromptTarget).toBeNull();
  });

  it('restores song identity and ignores empty slot padding, but guards real edits', async () => {
    harness.api.loadSongLibrary.mockResolvedValue({ ok: true, songs: [{
      id: 'restored', name: 'Restored Song', artist: '', notes: '', color: '#ff0000',
      presets: [{ id: 1, name: 'Clean', path: '/clean.json', color: '#ff0000' }],
      deletedSlots: [2, 3, 4, 5], defaultPresetSlot: 1, presetCount: 1,
    }] });
    renderInJam();
    await waitFor(() => expect(harness.props.songLibraryReady).toBe(true));
    act(() => harness.props.onRestoreSong('restored'));
    expect(harness.navProps.jamNavbarPrimaryText).toBe('Restored Song');
    const song = harness.props.initialSongSession;
    act(() => harness.props.onSongUpdate({ songId: 'restored', presets: [
      ...song.presets,
      ...[2, 3, 4, 5].map(id => ({ id, name: 'Empty', color: '#000000' })),
    ] }));
    expect(harness.props.isSongDirty).toBe(false);
    act(() => harness.props.onSongUpdate({ songId: 'restored', name: 'Edited Song' }));
    expect(harness.props.isSongDirty).toBe(true);
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 400)); });
    expect(harness.api.saveSongLibrary).not.toHaveBeenCalled();
    expect(harness.props.songLibrary[0].name).toBe('Restored Song');
    act(() => harness.navProps.onHomeOpen());
    expect(harness.navProps.jamExitPromptTarget).toBe('home');
    await act(async () => harness.navProps.onJamExitSave());
    expect(harness.navProps.currentView).toBe('presets');
    act(() => harness.navProps.onViewChange('jam'));
    expect(harness.props.isSongDirty).toBe(false);
  });

  it('keeps an unsaved song available when the user returns to editing', async () => {
    renderInJam();
    await waitFor(() => expect(harness.navProps.currentView).toBe('jam'));
    await act(async () => harness.props.onCreateSong({ name: 'Saved Song', tag: '', color: '#ff0000' }));
    const songId = harness.props.initialSongSession.songId;
    act(() => harness.props.onSongUpdate({ songId, name: 'Edited Song' }));
    harness.api.saveSongLibrary.mockClear();
    const session = screen.getByTestId('utilities');
    act(() => harness.navProps.onHomeOpen());
    act(() => harness.navProps.onJamExitCancel());
    expect(harness.navProps.jamExitPromptTarget).toBeNull();
    expect(screen.getByTestId('utilities')).toBe(session);
    act(() => harness.navProps.onHomeOpen());
    expect(harness.navProps.jamExitPromptTarget).toBe('home');
    expect(harness.api.saveSongLibrary).not.toHaveBeenCalled();
  });

  it('waits for the edited song to save before closing Houston for a NAM mode change', async () => {
    renderInJam();
    await waitFor(() => expect(harness.props.songLibraryReady).toBe(true));
    await act(async () => harness.props.onCreateSong({ name: 'Saved Song', tag: '', color: '#ff0000' }));
    act(() => harness.props.onSongUpdate({ songId: harness.props.initialSongSession.songId, name: 'Edited Song' }));
    act(() => harness.props.onEditPreset({ slotId: 1 }));
    await waitFor(() => expect(harness.editorProps).toBeTruthy());
    act(() => harness.editorProps.onBack({ restorePreviousRuntime: true, namMode: 'lite' }));
    expect(harness.navProps.jamExitPromptTarget).toBe('nam-mode');
    expect(harness.api.runSystemAction).not.toHaveBeenCalled();
    harness.api.saveSongLibrary.mockResolvedValueOnce({ ok: false });
    await act(async () => harness.navProps.onJamExitSave());
    await waitFor(() => expect(harness.navProps.jamExitPromptError).toContain('Unable to save song'));
    expect(harness.api.runSystemAction).not.toHaveBeenCalled();
    harness.api.runSystemAction.mockResolvedValueOnce({ ok: true, isRunning: true });
    await act(async () => harness.navProps.onJamExitSave());
    await waitFor(() => expect(harness.api.runSystemAction).toHaveBeenCalledExactlyOnceWith('close', 'lite'));
  });

  it('keeps the song and prompt on a save failure, then allows retry', async () => {
    renderInJam();
    await waitFor(() => expect(harness.navProps.currentView).toBe('jam'));
    await act(async () => harness.props.onCreateSong({ name: 'Saved Song', tag: '', color: '#ff0000' }));
    const songId = harness.props.initialSongSession.songId;
    act(() => harness.props.onSongUpdate({ songId, name: 'Edited Song' }));
    harness.api.saveSongLibrary.mockClear();
    harness.api.saveSongLibrary.mockResolvedValueOnce({ ok: false });
    act(() => harness.navProps.onHomeOpen());
    await act(async () => harness.navProps.onJamExitSave());
    await waitFor(() => expect(harness.navProps.jamExitPromptError).toContain('Unable to save song'));
    expect(harness.navProps.currentView).toBe('jam');
    expect(harness.navProps.jamExitPromptTarget).toBe('home');
    await act(async () => harness.navProps.onJamExitSave());
    await waitFor(() => expect(harness.navProps.currentView).toBe('presets'));
    expect(harness.api.saveSongLibrary).toHaveBeenCalledTimes(2);
  });

  it('explains duplicate library names when saving a new Jam song on exit', async () => {
    harness.api.loadSongLibrary.mockResolvedValue({ ok: true, songs: [{
      id: 'existing-song', name: 'Saturday Set', artist: '', notes: '', color: '#ff0000',
      presets: [{ id: 1, name: 'Clean', path: '/clean.json', color: '#ff0000' }],
      deletedSlots: [2, 3, 4, 5], defaultPresetSlot: 1, presetCount: 1,
    }] });
    renderInJam();
    await waitFor(() => expect(harness.props.songLibrary).toHaveLength(1));
    act(() => harness.props.onPresetsChange([
      { id: 1, name: 'Lead', color: '#ff0000', path: '/lead.json' },
    ], new Set([2, 3, 4, 5])));
    act(() => harness.navProps.onHomeOpen());
    act(() => harness.navProps.onJamExitSongNameChange('  saturday set  '));
    await act(async () => harness.navProps.onJamExitSave());

    expect(harness.navProps.jamExitPromptError).toBe(
      'A song named “Saturday Set” already exists in your library. Choose a different name.',
    );
    expect(harness.navProps.jamExitPromptTarget).toBe('home');
    expect(harness.navProps.currentView).toBe('jam');
    expect(harness.api.saveSongLibrary).not.toHaveBeenCalled();
  });

  it('prompts before opening settings and restores a discarded song', async () => {
    renderInJam();
    await waitFor(() => expect(harness.navProps.currentView).toBe('jam'));
    await act(async () => harness.props.onCreateSong({ name: 'Saved Song', tag: '', color: '#ff0000' }));
    const songId = harness.props.initialSongSession.songId;
    act(() => harness.props.onSongUpdate({ songId, name: 'Edited Song' }));
    harness.api.saveSongLibrary.mockClear();
    act(() => harness.navProps.onSettingsModeOpen());
    expect(harness.navProps.jamExitPromptTarget).toBe('settings');
    act(() => harness.navProps.onJamExitDiscard());
    await waitFor(() => expect(harness.navProps.isSettingsModeActive).toBe(true));
    act(() => harness.navProps.onViewChange('jam'));
    expect(harness.navProps.jamNavbarPrimaryText).toBe('Saved Song');
    expect(harness.props.initialSongSession.songName).toBe('Saved Song');
    expect(harness.props.initialBlankSong).toBe(false);
    expect(harness.props.songChain).not.toBeNull();
    expect(harness.api.saveSongLibrary).not.toHaveBeenCalled();
  });

  it('guards deletion of all restored slots and saves only after confirmation', async () => {
    renderInJam();
    await waitFor(() => expect(harness.navProps.currentView).toBe('jam'));
    act(() => harness.props.onPresetsChange([], new Set([1, 2, 3, 4, 5])));
    expect(harness.props.isSongDirty).toBe(true);
    act(() => harness.navProps.onHomeOpen());
    expect(harness.navProps.jamExitPromptTarget).toBe('home');
    expect(harness.api.saveSongLibrary).not.toHaveBeenCalled();
    act(() => harness.navProps.onJamExitDiscard());
    expect(harness.navProps.currentView).toBe('presets');
    expect(harness.api.saveSongLibrary).not.toHaveBeenCalled();
  });

  it('guards an unnamed boot layout edit, clears on revert, and saves as a new song', async () => {
    renderInJam();
    await waitFor(() => expect(harness.navProps.currentView).toBe('jam'));
    const original = [
      { id: 1, path: '/clean.json' },
      { id: 2, utilityAction: 'Toggle Tuner' },
      { id: 3, utilityAction: 'Toggle Recorder' },
      { id: 4, utilityAction: 'Toggle Global Mute' },
    ];
    const edited = [{ id: 1, name: 'Lead', color: '#ff0000', path: '/lead.json' }, ...original.slice(1)];
    act(() => harness.props.onPresetsChange(edited, new Set([5])));
    expect(harness.props.isSongDirty).toBe(true);
    act(() => harness.props.onPresetsChange(original, new Set([5])));
    expect(harness.props.isSongDirty).toBe(false);
    act(() => harness.props.onPresetsChange(edited, new Set([5])));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 400)); });
    expect(harness.api.saveSongLibrary).not.toHaveBeenCalled();
    act(() => harness.navProps.onHomeOpen());
    expect(harness.navProps.jamExitPromptTarget).toBe('home');
    act(() => harness.navProps.onJamExitSongNameChange('New Performance'));
    await act(async () => harness.navProps.onJamExitSave());
    expect(harness.api.saveSongLibrary).toHaveBeenCalledWith([
      expect.objectContaining({ name: 'New Performance' }),
    ], { progressIntent: 'manual' });
  });

  it('continues to save edits to an existing song without creating a duplicate', async () => {
    renderInJam();
    await waitFor(() => expect(harness.navProps.currentView).toBe('jam'));
    await act(async () => harness.props.onCreateSong({ name: 'Original Song', tag: '', color: '#ff0000' }));
    const songId = harness.props.songChain.songs[0].id;
    act(() => harness.props.onSongUpdate({ songId, name: 'Edited Song' }));
    act(() => harness.navProps.onHomeOpen());
    expect(harness.navProps.jamExitSongName).toBe('Edited Song');
    await act(async () => harness.navProps.onJamExitSave());
    await waitFor(() => expect(harness.navProps.currentView).toBe('presets'));
    expect(harness.api.saveSongLibrary).toHaveBeenLastCalledWith([
      expect.objectContaining({ id: songId, name: 'Edited Song', presetCount: 4 }),
    ], { progressIntent: 'manual' });
  });
});

describe('AppShell utility footswitches', () => {
  it('keeps a persisted MIDI utility as the song default during hydration', async () => {
    const midiUtility = {
      type: 'midi',
      id: 'amp-channel',
      name: 'Amp Channel',
      messages: [
        { type: 'cc', channel: '2', controlChange: '10', programChange: '127' },
      ],
    };
    harness.api.loadSongLibrary.mockResolvedValueOnce({
      ok: true,
      songs: [{
        id: 'song-midi',
        name: 'MIDI Song',
        presets: [
          { id: 1, name: 'Amp Channel', description: 'Send MIDI', color: '#ff9500', utilityAction: midiUtility },
          { id: 2, name: 'Clean', description: 'Sound', color: '#ff0000', path: '/clean.json' },
        ],
        deletedSlots: [3, 4, 5],
        defaultPresetSlot: 1,
      }],
    });

    renderInJam();

    await waitFor(() => expect(harness.props?.songLibrary).toEqual([
      expect.objectContaining({
        id: 'song-midi',
        defaultPresetSlot: 1,
        presets: expect.arrayContaining([
          expect.objectContaining({ utilityAction: expect.objectContaining({ id: 'amp-channel' }) }),
        ]),
      }),
    ]));
  });

  it('keeps the Jam session mounted while editing a preset from a Jam slot', async () => {
    renderInJam();
    await waitFor(() => expect(harness.props).toBeTruthy());

    const jamSession = screen.getByTestId('utilities');
    act(() => harness.props.onEditPreset({ slotId: 2 }));

    await waitFor(() => expect(document.body.contains(jamSession)).toBe(true));
    expect(jamSession.closest('section')?.classList.contains('hidden')).toBe(true);
  });

  it('toggles on key press even in release mode, ignores release, and does not enter invert', async () => {
    renderInJam();
    await waitFor(() => expect(harness.hardwareEvent).toBeTypeOf('function'));
    fireEvent.keyDown(window, { key: '2' });
    await waitFor(() => expect(screen.getByTestId('utilities').textContent).toBe('Toggle Tuner'));
    fireEvent.keyUp(window, { key: '2' });
    expect(screen.getByTestId('utilities').textContent).toBe('Toggle Tuner');
    fireEvent.keyDown(window, { key: '2' });
    fireEvent.keyUp(window, { key: '2' });
    await waitFor(() => expect(screen.getByTestId('utilities').textContent).toBe(''));
    expect(harness.props.footswitchConfig.inverted).toBe(false);
  });

  it('opens recorder controls from a utility preset', async () => {
    renderInJam();
    await waitFor(() => expect(harness.hardwareEvent).toBeTypeOf('function'));
    act(() => harness.hardwareEvent?.({ switchId: 3, pressed: true }));
    await waitFor(() => expect(screen.getByTestId('utilities').textContent).toBe('Toggle Recorder'));
    expect(harness.props.recorderUsesPresetSlots).toBe(false);
    act(() => harness.hardwareEvent?.({ switchId: 3, pressed: false }));
    expect(screen.getByTestId('utilities').textContent).toBe('Toggle Recorder');
    act(() => {
      harness.hardwareEvent?.({ switchId: 1, pressed: true });
      harness.hardwareEvent?.({ switchId: 1, pressed: false });
    });
    await waitFor(() => expect(harness.props.recorderUsesPresetSlots).toBe(true));
    expect(harness.props.showInlineRecorder).toBe(true);
    act(() => {
      harness.hardwareEvent?.({ switchId: 3, pressed: true });
      harness.hardwareEvent?.({ switchId: 3, pressed: false });
    });
    await waitFor(() => expect(harness.props.recorderUsesPresetSlots).toBe(false));
  });

  it('selects occupied and empty tracks by foot or touch and holds Tracks to skip occupied tracks', async () => {
    const tracks = Array.from({ length: 8 }, (_, index) => ({ index, has_audio: index < 2 }));
    const state = { tracks, transport: { selected_track_index: 0 } };
    harness.api.getRecorder8State.mockResolvedValue({ ok: true, recorder8: { state } });
    harness.api.runRecorder8Action.mockImplementation(async (action: string, params: { track: number }) => {
      if (action === 'track.select') state.transport.selected_track_index = params.track;
      return { ok: true, recorder8: { ok: true, action, state } };
    });
    renderInJam();
    await waitFor(() => expect(harness.hardwareEvent).toBeTypeOf('function'));
    await act(async () => harness.navProps.onJamRecorderOpen());
    const press = (switchId: number) => act(() => {
      harness.hardwareEvent?.({ switchId, pressed: true });
      harness.hardwareEvent?.({ switchId, pressed: false });
    });
    press(5);
    expect(harness.props.recorderTracksOpen).toBe(true);
    act(() => harness.props.onShiftMenuAction(3));
    await waitFor(() => expect(harness.api.runRecorder8Action).toHaveBeenCalledWith('track.mute.toggle', { track: 1 }));
    expect(state.transport.selected_track_index).toBe(1);
    press(5);
    await waitFor(() => expect(state.transport.selected_track_index).toBe(3));
    expect(harness.api.runRecorder8Action).not.toHaveBeenCalledWith('track.mute.toggle', { track: 3 });
    vi.useFakeTimers();
    try {
      await act(async () => {
        harness.hardwareEvent?.({ switchId: 1, pressed: true });
        await vi.advanceTimersByTimeAsync(3000);
        harness.hardwareEvent?.({ switchId: 1, pressed: false });
      });
    } finally {
      vi.useRealTimers();
    }
    expect(harness.props.recorderTracksOpen).toBe(true);
    expect(harness.props.recorderTrackPage).toBe(1);
    press(5);
    await waitFor(() => expect(state.transport.selected_track_index).toBe(7));
    press(1);
    expect(harness.props.recorderTracksOpen).toBe(false);
    expect(harness.props.recorderUsesPresetSlots).toBe(false);
    vi.useFakeTimers();
    try {
      await act(async () => {
        harness.hardwareEvent?.({ switchId: 5, pressed: true });
        await vi.advanceTimersByTimeAsync(3000);
        harness.hardwareEvent?.({ switchId: 5, pressed: false });
      });
    } finally {
      vi.useRealTimers();
    }
    expect(state.transport.selected_track_index).toBe(2);
    expect(harness.props.recorderTracksOpen).toBe(false);
    harness.api.runRecorder8Action.mockReset();
    harness.api.getRecorder8State.mockReset();
  });

  it.each(['hardware', 'touch', 'navbar', 'quick control', 'MIDI'] as const)(
    'switches directly from invert to recorder controls when opened through %s', async (source) => {
      saveFootswitchConfig({ ...defaultFootswitchConfig(), inverted: true });
      harness.api.loadMidiMap.mockResolvedValueOnce({
        ok: true, midiMap: { entries: [{ messageType: 'pc', program: 16, action: 'toggle_recorder' }] },
      });
      renderInJam();
      await waitFor(() => expect(harness.hardwareEvent).toBeTypeOf('function'));
      await waitFor(() => expect(harness.midiEvent).toBeTypeOf('function'));
      expect(harness.props.footswitchConfig.inverted).toBe(true);

      await act(async () => {
        if (source === 'hardware') harness.hardwareEvent?.({ switchId: 4, pressed: true });
        else if (source === 'touch') harness.props.onShiftMenuAction(4);
        else if (source === 'navbar') await harness.navProps.onJamRecorderOpen();
        else if (source === 'quick control') harness.navProps.onQuickControlChange('recorder8');
        else harness.midiEvent?.({
          kind: 'ProgramChange', channel: 1, status: 0xc0, bytes: [0xc0, 16], fields: { program: 16 },
        });
      });
      await waitFor(() => expect(harness.props.showInlineRecorder).toBe(true));
      expect(harness.props.footswitchConfig.inverted).toBe(false);
      expect(harness.props.recorderUsesPresetSlots).toBe(false);
      if (source === 'hardware') {
        act(() => harness.hardwareEvent?.({ switchId: 4, pressed: false }));
      }
      expect(harness.api.runRecorder8Action).not.toHaveBeenCalled();

      act(() => {
        harness.hardwareEvent?.({ switchId: 4, pressed: true });
        harness.hardwareEvent?.({ switchId: 4, pressed: false });
      });
      await waitFor(() => expect(harness.api.runRecorder8Action).toHaveBeenCalledWith('transport.toggle', {}));

      act(() => harness.props.onShiftMenuOpen());
      expect(harness.props.footswitchConfig.inverted).toBe(true);
      await waitFor(() => expect(harness.hardwareEvent).toBeTypeOf('function'));
      act(() => {
        harness.hardwareEvent?.({ switchId: 5, pressed: true });
        harness.hardwareEvent?.({ switchId: 5, pressed: false });
      });
      await waitFor(() => expect(harness.props.footswitchConfig.inverted).toBe(false));
      expect(harness.props.showInlineRecorder).toBe(true);
      expect(harness.api.runRecorder8Action).toHaveBeenCalledTimes(1);

      await waitFor(() => expect(harness.hardwareEvent).toBeTypeOf('function'));
      act(() => {
        harness.hardwareEvent?.({ switchId: 1, pressed: true });
        harness.hardwareEvent?.({ switchId: 1, pressed: false });
      });
      await waitFor(() => expect(harness.props.recorderUsesPresetSlots).toBe(true));
      expect(harness.props.showInlineRecorder).toBe(true);
      expect(harness.props.footswitchConfig.inverted).toBe(false);
      expect(harness.navProps.currentView).toBe('jam');
      await waitFor(() => expect(harness.hardwareEvent).toBeTypeOf('function'));
      const activatePreset = vi.spyOn(window as any, '__jamActivatePresetHandler').mockImplementation(() => {});
      act(() => {
        harness.hardwareEvent?.({ switchId: 2, pressed: true });
        harness.hardwareEvent?.({ switchId: 2, pressed: false });
      });
      expect(activatePreset).toHaveBeenCalledWith(2);
      expect(harness.api.runRecorder8Action).toHaveBeenCalledTimes(1);
    },
  );

  it.each(['invert menu', 'navbar'] as const)('returns to preset controls when closing the recorder from %s', async (source) => {
    renderInJam();
    await act(async () => harness.navProps.onJamRecorderOpen());
    act(() => harness.props.onShiftMenuOpen());
    expect(harness.props.footswitchConfig.inverted).toBe(true);
    await waitFor(() => expect(harness.hardwareEvent).toBeTypeOf('function'));
    await act(async () => {
      if (source === 'navbar') harness.navProps.onQuickControlChange(null);
      else harness.props.onShiftMenuAction(4);
    });
    expect(harness.props.showInlineRecorder).toBe(false);
    expect(harness.props.footswitchConfig.inverted).toBe(false);
    expect(harness.navProps.currentView).toBe('jam');
  });

  it('reapplies an active mute after regular preset activation finishes', async () => {
    renderInJam();
    await waitFor(() => expect(harness.hardwareEvent).toBeTypeOf('function'));
    fireEvent.keyDown(window, { key: '4' });
    fireEvent.keyUp(window, { key: '4' });
    await waitFor(() => expect(screen.getByTestId('utilities').textContent).toBe('Toggle Global Mute'));
    await waitFor(() => expect(harness.api.setMixerGlobalMute).toHaveBeenCalledTimes(1));
    act(() => harness.props.onPresetRuntimePendingChange(true));
    act(() => harness.props.onPresetRuntimePendingChange(false));
    await waitFor(() => expect(harness.api.setMixerGlobalMute).toHaveBeenCalledTimes(2));
    expect(harness.api.setMixerGlobalMute).toHaveBeenLastCalledWith(true);
    expect(screen.getByTestId('utilities').textContent).toBe('Toggle Global Mute');
  });

  it('rolls back mute fill when the runtime rejects the action', async () => {
    harness.api.setMixerGlobalMute.mockResolvedValue({ ok: false, error: 'Unavailable' });
    renderInJam();
    await waitFor(() => expect(harness.hardwareEvent).toBeTypeOf('function'));
    fireEvent.keyDown(window, { key: '4' });
    await waitFor(() => expect(harness.api.setMixerGlobalMute).toHaveBeenCalledWith(true));
    await waitFor(() => expect(screen.getByTestId('utilities').textContent).toBe(''));
  });

  it('sends custom MIDI utilities directly without loading a preset', async () => {
    harness.api.sendPresetMidi.mockResolvedValue({ ok: true, midi: { skipped: false } });
    renderInJam();
    await waitFor(() => expect(harness.props).toBeTruthy());

    act(() => harness.props.onUtilityAction({
      type: 'midi',
      id: 'amp-channel',
      name: 'Amp Channel',
      messages: [
        { type: 'cc', channel: '2', controlChange: '10', programChange: '127' },
        { type: 'pc', channel: '3', controlChange: '', programChange: '6' },
      ],
    }));

    await waitFor(() => expect(harness.api.sendPresetMidi).toHaveBeenCalledWith({
      midi: { midi_out: ['2,10,127', '3,6'] },
    }, 'utility-amp-channel'));
    expect(harness.api.loadPreset).not.toHaveBeenCalled();
  });
});

describe('Jam help hardware isolation', () => {
  it('rehearses hardware presses and restores live controls', async () => {
    const config = defaultFootswitchConfig();
    saveFootswitchConfig(config);
    renderInJam();
    await waitFor(() => expect(harness.hardwareEvent).toBeTypeOf('function'));
    act(() => harness.navProps.onJamHelpToggle());
    await waitFor(() => expect(harness.hardwareEvent).toBeTypeOf('function'));
    fireEvent.click(screen.getByRole('button', { name: 'Next concept' }));
    fireEvent.click(screen.getByText('Try the Invert Menu'));
    act(() => {
      harness.hardwareEvent?.({ switchId: 1, pressed: true });
      harness.hardwareEvent?.({ switchId: 1, pressed: false });
    });
    expect(screen.getByText('Same Switches. More Options.')).toBeTruthy();
    act(() => {
      harness.hardwareEvent?.({ switchId: 4, pressed: true });
      harness.hardwareEvent?.({ switchId: 4, pressed: false });
    });
    expect(screen.getByText(/Toggle Recorder — preview only/)).toBeTruthy();
    expect(harness.props.footswitchConfig.inverted).toBe(false);
    expect(harness.props.showInlineRecorder).toBe(false);
    expect(harness.api.runRecorder8Action).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Close Jam help' }));
    await waitFor(() => expect(harness.hardwareEvent).toBeTypeOf('function'));
    act(() => {
      harness.hardwareEvent?.({ switchId: 1, pressed: true });
      harness.hardwareEvent?.({ switchId: 1, pressed: false });
    });
    expect(harness.props.footswitchConfig.inverted).toBe(true);
  });
});


describe('song slot LEDs', () => {
  it('turns off missing and deleted slots, even when a deleted slot was active', async () => {
    renderInJam();
    const latestColors = () => {
      const colors = new Map<number, number[]>();
      for (const [entries] of harness.api.setLedColors.mock.calls) {
        for (const entry of entries) colors.set(entry.led, entry.rgb);
      }
      return colors;
    };
    await waitFor(() => expect(latestColors().get(5)).toEqual([0, 0, 0]));
    expect(latestColors().get(2)).toEqual([0, 255, 0]); // Assigned utility slots remain lit.
    act(() => harness.props.onPresetsChange([
      { id: 1, name: 'Clean', color: '#ff0000', path: '/clean.json' },
      { id: 2, name: 'Tuner', color: '#00ff00', utilityAction: 'Toggle Tuner' },
    ], new Set([1, 5])));
    await waitFor(() => {
      expect(latestColors().get(1)).toEqual([0, 0, 0]);
      expect(latestColors().get(3)).toEqual([0, 0, 0]);
      expect(latestColors().get(4)).toEqual([0, 0, 0]);
    });
    const callsAfterOff = harness.api.setLedColors.mock.calls.length;
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 300)); });
    expect(harness.api.setLedColors.mock.calls).toHaveLength(callsAfterOff);
    act(() => harness.props.onPresetsChange([
      { id: 1, name: 'Clean', color: '#ff0000', path: '/clean.json' },
      { id: 2, name: 'Tuner', color: '#00ff00', utilityAction: 'Toggle Tuner' },
    ], new Set([5])));
    await waitFor(() => expect(latestColors().get(1)?.[0]).toBeGreaterThan(0));
  });
});


describe('LED scene transitions', () => {
  it('keeps the active pulse running through page changes and equivalent song updates', async () => {
    const { unmount } = renderInJam();
    await waitFor(() => expect(harness.api.setLedColors).toHaveBeenCalled());
    act(() => harness.navProps.onViewChange('pedalboard'));
    let count = harness.api.setLedColors.mock.calls.length;
    await waitFor(() => expect(harness.api.setLedColors.mock.calls.length).toBeGreaterThan(count));
    act(() => harness.navProps.onViewChange('jam'));
    count = harness.api.setLedColors.mock.calls.length;
    await waitFor(() => expect(harness.api.setLedColors.mock.calls.length).toBeGreaterThan(count));
    act(() => harness.props.onPresetsChange([
      { id: 1, name: 'Clean', color: '#ff0000', path: '/clean.json' },
      { id: 2, name: 'Tuner', color: '#00ff00', utilityAction: 'Toggle Tuner' },
      { id: 3, name: 'Recorder', color: '#0000ff', utilityAction: 'Toggle Recorder' },
      { id: 4, name: 'Mute', color: '#00ffff', utilityAction: 'Toggle Global Mute' },
    ], new Set([5])));
    count = harness.api.setLedColors.mock.calls.length;
    await waitFor(() => expect(harness.api.setLedColors.mock.calls.length).toBeGreaterThan(count));
    unmount();
    count = harness.api.setLedColors.mock.calls.length;
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 250)); });
    expect(harness.api.setLedColors.mock.calls).toHaveLength(count);
  });

  it('restores Launchpad colours after a departing page write completes', async () => {
    renderInJam();
    await waitFor(() => expect(harness.api.setLedColors).toHaveBeenCalled());
    let finishWrite!: (value: { ok: boolean }) => void;
    harness.api.setLedColors.mockImplementationOnce(() => new Promise(resolve => { finishWrite = resolve; }));
    act(() => window.dispatchEvent(new CustomEvent(FOOTSWITCH_UI_MODE_EVENT, {
      detail: { active: true, leds: Array.from({ length: 5 }, (_, index) => ({ led: index + 1, rgb: [20, 30, 40] })) },
    })));
    await waitFor(() => expect(finishWrite).toBeTypeOf('function'));
    act(() => {
      harness.navProps.onViewChange('pedalboard');
      window.dispatchEvent(new CustomEvent(FOOTSWITCH_UI_MODE_EVENT, { detail: { active: false } }));
    });
    // Let the restoration timer fire while the previous page's write is pending.
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 180)); });
    const previousCalls = harness.api.setLedColors.mock.calls.length;
    await act(async () => finishWrite({ ok: true }));
    await waitFor(() => expect(harness.api.setLedColors.mock.calls.length).toBeGreaterThan(previousCalls));
    const restored = harness.api.setLedColors.mock.calls[previousCalls][0];
    expect(restored).toEqual([
      { led: 1, rgb: [230, 57, 70] },
      { led: 2, rgb: [241, 80, 37] },
      { led: 3, rgb: [0, 196, 110] },
      { led: 4, rgb: [14, 165, 233] },
      { led: 5, rgb: [255, 0, 255] },
    ]);
    const count = harness.api.setLedColors.mock.calls.length;
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 200)); });
    expect(harness.api.setLedColors).toHaveBeenCalledTimes(count);
  });
});


it('drives the active white LED from channel-independent MIDI clock events', async () => {
  renderInJam();
  await waitFor(() => expect(harness.api.setLedColors).toHaveBeenCalled());
  await waitFor(() => expect(harness.midiEvent).toBeTypeOf('function'));
  let now = performance.now();
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  const latestWhite = () => harness.api.setLedColors.mock.calls
    .flatMap(([entries]: any) => entries).filter((entry: any) => entry.led === 1).at(-1)?.rgb;
  act(() => {
    for (let i = 0; i <= 12; i++) {
      harness.midiEvent?.({ kind: 'clock', status: 0xf8, bytes: [0xf8], fields: {}, timestamp: 1 + i / 48 });
    }
  });
  await waitFor(() => expect(latestWhite()).toEqual([8, 8, 8]));
  now += 250;
  act(() => {
    for (let i = 13; i <= 24; i++) {
      harness.midiEvent?.({ kind: 'clock', status: 0xf8, bytes: [0xf8], fields: {}, timestamp: 1 + i / 48 });
    }
  });
  await waitFor(() => expect(latestWhite()).toEqual([255, 255, 255]));
});

it('sends the invert menu colours to all five LEDs, including empty song slots', async () => {
  saveFootswitchConfig({ ...defaultFootswitchConfig(), inverted: true });
  renderInJam();
  await waitFor(() => expect(harness.api.setLedColors).toHaveBeenCalledWith([
    { led: 1, rgb: [0, 196, 110] },
    { led: 2, rgb: [14, 165, 233] },
    { led: 3, rgb: [234, 179, 8] },
    { led: 4, rgb: [230, 57, 70] },
    expect.objectContaining({ led: 5, rgb: [255, 0, 255], intensity: expect.any(Number) }),
  ]));
});

describe('active toggle utility LEDs', () => {
  it.each([
    [true, 'Toggle Tuner', 3, [234, 179, 8]],
    [true, 'Toggle Recorder', 4, [230, 57, 70]],
    [true, 'Toggle Global Mute', 2, [14, 165, 233]],
    [false, 'Toggle Tuner', 2, [0, 255, 0]],
    [false, 'Toggle Recorder', 3, [0, 0, 255]],
    [false, 'Toggle Global Mute', 4, [0, 255, 255]],
  ] as const)('pulses %s / %s and restores its colour on toggle off', async (inverted, action, led, idleRgb) => {
    const config = defaultFootswitchConfig();
    config.inverted = inverted;
    config.switches[1].invertAssignment = 'Toggle Global Mute';
    saveFootswitchConfig(config);
    renderInJam();
    const frames = () => harness.api.setLedColors.mock.calls.flatMap(([entries]: any) => entries)
      .filter((entry: any) => entry.led === led);
    await waitFor(() => expect(frames().at(-1)?.rgb).toEqual(idleRgb));
    const initialCount = frames().length;
    await act(async () => harness.props.onUtilityAction(action));
    await waitFor(() => {
      const pulsing = frames().slice(initialCount).filter((entry: any) => entry.intensity !== undefined);
      expect(new Set(pulsing.map((entry: any) => entry.intensity)).size).toBeGreaterThan(1);
      for (const entry of pulsing) expect(entry.rgb).toEqual(idleRgb);
    });
    await act(async () => harness.props.onUtilityAction(action));
    await waitFor(() => expect(frames().at(-1)).toEqual({ led, rgb: idleRgb }));
    const restoredCount = frames().length;
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 250)); });
    expect(frames()).toHaveLength(restoredCount);
  });

  it('pulses multiple active toggles together and resumes after a temporary LED scene', async () => {
    const config = defaultFootswitchConfig();
    config.inverted = true;
    config.switches[1].invertAssignment = 'Toggle Global Mute';
    saveFootswitchConfig(config);
    renderInJam();
    await waitFor(() => expect(harness.api.setLedColors).toHaveBeenCalled());
    await act(async () => harness.props.onUtilityAction('Toggle Global Mute'));
    await act(async () => harness.props.onUtilityAction('Toggle Tuner'));
    const expectBothPulsing = () => {
      const entries = harness.api.setLedColors.mock.calls.at(-1)?.[0] ?? [];
      const mute = entries.find((entry: any) => entry.led === 2);
      const tuner = entries.find((entry: any) => entry.led === 3);
      expect(mute?.rgb).toEqual([14, 165, 233]);
      expect(tuner?.rgb).toEqual([234, 179, 8]);
      expect(tuner.intensity).toBeGreaterThan(0);
      expect(tuner.intensity).toBe(mute.intensity);
    };
    await waitFor(expectBothPulsing);
    act(() => window.dispatchEvent(new CustomEvent(FOOTSWITCH_UI_MODE_EVENT, {
      detail: { active: true, leds: Array.from({ length: 5 }, (_, index) => ({ led: index + 1, rgb: [20, 30, 40] })) },
    })));
    await waitFor(() => expect(harness.api.setLedColors.mock.calls.at(-1)[0]).toHaveLength(5));
    act(() => window.dispatchEvent(new CustomEvent(FOOTSWITCH_UI_MODE_EVENT, { detail: { active: false } })));
    await waitFor(expectBothPulsing);
  });
});

it('pulses Exit immediately, suppresses it for the tuner, and resumes immediately on close', async () => {
  vi.useFakeTimers();
  const config = defaultFootswitchConfig();
  config.inverted = true;
  saveFootswitchConfig(config);
  const { unmount } = renderInJam();
  const lastExit = () => harness.api.setLedColors.mock.calls.flatMap(([entries]: any) => entries)
    .filter((entry: any) => entry.led === 5).at(-1);
  try {
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    expect(lastExit().intensity).toBeGreaterThan(0);
    expect(lastExit().rgb).toEqual([255, 0, 255]);
    fireEvent.keyDown(window, { key: 'Unidentified' });
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    expect(lastExit().intensity).toBeGreaterThan(0);
    await act(async () => harness.props.onUtilityAction('Toggle Tuner'));
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    expect(lastExit()).toEqual({ led: 5, rgb: [255, 0, 255] });
    await act(async () => harness.props.onUtilityAction('Toggle Tuner'));
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    expect(lastExit().intensity).toBeGreaterThan(0);
    act(() => harness.navProps.onViewChange('pedalboard'));
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    expect(lastExit()).toEqual({ led: 5, rgb: [255, 0, 255] });
  } finally {
    unmount();
    vi.useRealTimers();
  }
});

describe('physical power Home navigation', () => {
  const pressPower = () => act(() => { window.dispatchEvent(new Event('houston:home-button')); });

  it('opens the Classic tuner from Home and returns to the caller even after switching plugins', async () => {
    saveTunerPreferences({ mode: 'classic', model: 'classic' });
    harness.plugins = {
      tuner: { id: 'tuner', title: 'Tuner', View: () => <div>Classic tuner</div> },
      recorder8: { id: 'recorder8', title: 'Recorder8', View: () => <div>Recorder</div> },
    };
    const { container } = renderInJam();
    await waitFor(() => expect(harness.navProps?.currentView).toBe('jam'));
    pressPower();
    fireEvent.click(screen.getByRole('button', { name: /^Tuner/ }));
    await waitFor(() => expect(screen.getByText('Classic tuner')).toBeTruthy());
    expect(harness.navProps.managerCenterLabel).toBe('Tuner');
    expect(JSON.parse(container.querySelector('[data-houston-screen]')!.getAttribute('data-houston-screen')!).plugin).toBe('tuner');
    await act(async () => harness.navProps.onOpenPlugin('recorder8'));
    expect(harness.navProps.managerCenterLabel).toBe('Recorder8');
    act(() => harness.navProps.onPluginBack());
    expect(harness.navProps.currentView).toBe('jam');
  });

  it('preserves the current view on dismissal and routes songs to the library', async () => {
    renderInJam();
    await waitFor(() => expect(harness.navProps?.currentView).toBe('jam'));
    pressPower();
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(harness.navProps.currentView).toBe('jam');
    pressPower();
    expect(harness.navProps.currentView).toBe('jam');
    pressPower();
    fireEvent.click(screen.getByRole('button', { name: /^Open a song/ }));
    await waitFor(() => expect(harness.managerProps?.modeRequest?.mode).toBe('song'));
    expect(harness.navProps.currentView).toBe('presets');
  });

  it.each([['My Pedalboard', 'pedalboard'], ['Open a setlist', 'setlist']])('routes %s to its existing screen', async (label, view) => {
    renderInJam();
    await waitFor(() => expect(harness.navProps?.currentView).toBe('jam'));
    pressPower();
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${label}`) }));
    await waitFor(() => expect(harness.navProps.currentView).toBe(view));
  });
});

describe('Home footswitch dismissal', () => {
  it.each([1, 2, 3, 4, 5])('consumes switch %i tap, hold and release, then allows a new gesture', async (switchId) => {
    renderInJam();
    await waitFor(() => expect(harness.hardwareEvent).toBeTypeOf('function'));
    act(() => { window.dispatchEvent(new Event('houston:home-button')); });
    expect(screen.getByRole('dialog')).toBeTruthy();
    const keydown = vi.fn();
    window.addEventListener('keydown', keydown);
    vi.useFakeTimers();
    try {
      act(() => harness.hardwareEvent?.({ switchId, pressed: true }));
      expect(screen.queryByRole('dialog')).toBeNull();
      await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
      act(() => harness.hardwareEvent?.({ switchId, pressed: false }));
      expect(keydown).not.toHaveBeenCalled();
      expect(harness.navProps.currentView).toBe('jam');
      expect(harness.props.footswitchConfig.inverted).toBe(false);
      act(() => {
        harness.hardwareEvent?.({ switchId: 2, pressed: true });
        harness.hardwareEvent?.({ switchId: 2, pressed: false });
      });
      expect(keydown).toHaveBeenCalledOnce();
      expect(keydown.mock.calls[0][0].key).toBe('2');
    } finally {
      vi.useRealTimers();
      window.removeEventListener('keydown', keydown);
    }
  });
});


describe('Jam slot footswitch mode persistence', () => {
  it('marks a mode-only edit dirty and saves the mode in the named song', async () => {
    renderInJam();
    await waitFor(() => expect(harness.props).toBeTruthy());
    await act(async () => harness.props.onCreateSong({ name: 'Slot Modes', tag: '', color: '#ff0000' }));
    const session = harness.props.initialSongSession;
    const presets = session.presets.map((preset: any, index: number) => ({
      ...preset, footswitchMode: index === 0 ? 'momentary' : 'press',
    }));
    act(() => harness.props.onSongUpdate({ songId: session.songId, presets }));
    expect(harness.props.isSongDirty).toBe(true);
    harness.api.saveSongLibrary.mockClear();
    await act(async () => harness.props.onSaveSong());
    expect(harness.api.saveSongLibrary).toHaveBeenCalledWith([
      expect.objectContaining({ presets: expect.arrayContaining([
        expect.objectContaining({ id: 1, footswitchMode: 'momentary' }),
      ]) }),
    ], { progressIntent: 'manual' });
    expect(harness.props.isSongDirty).toBe(false);
  });
});
