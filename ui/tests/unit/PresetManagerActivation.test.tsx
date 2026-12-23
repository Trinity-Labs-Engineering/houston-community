import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PresetManager } from '../../src/components/views/PresetManager';

const harness = vi.hoisted(() => ({
  navigation: null as any,
  api: {
    loadSongLibrary: vi.fn(async () => ({ ok: true, songs: [] })),
    deletePreset: vi.fn(async () => ({ ok: true })),
    listPresets: vi.fn(async () => ({
      ok: true,
      presets: [{ id: 'lead', path: '/presets/lead/preset.json', name: 'Ambient Lead', tag: 'Lead', color: '#123456' }],
    })),
  },
}));

vi.mock('../../src/lib/houstonApi', () => ({ connectHoustonApi: async () => harness.api }));
vi.mock('../../src/components/views/SongManager', () => ({ SongManager: () => null }));
vi.mock('../../src/components/views/PresetManagerHomeScreen', () => ({ PresetManagerHomeScreen: () => null }));
vi.mock('../../src/components/views/models/effect-settings/EffectSettingsManagerPage', () => ({ EffectSettingsManagerPage: () => null }));
vi.mock('../../src/lib/managerFootswitchNavigation', () => ({
  useManagerFootswitchNavigation: (options: any) => {
    harness.navigation = options;
    return {};
  },
  ManagerFootswitchHintOverlay: () => null,
  ManagerFootswitchTileFrame: ({ children }: any) => <div>{children}</div>,
}));

beforeEach(() => {
  harness.navigation = null;
});

describe('PresetManager activation', () => {
  it.each([[false, false], [true, false], [true, true]])('loads only eligible presets through touch and footswitches (looper active: %s, enabled: %s)', async (looperActive, looperEnabled) => {
    harness.api.listPresets.mockResolvedValue({ ok: true, presets: [{
      id: 'lead', path: '/presets/lead/preset.json', name: 'Ambient Lead', tag: 'Lead', color: '#123456',
      metadata: { recorder_enabled: looperEnabled },
    }] });
    const onPresetActivate = vi.fn();
    const onCreatePreset = vi.fn();
    render(
      <PresetManager
        looperActive={looperActive}
        onCreatePreset={onCreatePreset}
        onPresetActivate={onPresetActivate}
        modeRequest={{ token: 1, mode: 'preset' }}
      />,
    );

    const loadButton = await screen.findByRole('button', { name: 'Load Ambient Lead' });
    if (looperActive && !looperEnabled) {
      expect((loadButton as HTMLButtonElement).disabled).toBe(true);
      fireEvent.click(loadButton);
      harness.navigation.tiles[0].onSelect();
      expect(onPresetActivate).not.toHaveBeenCalled();
      expect((screen.getByRole('button', { name: 'Edit' }) as HTMLButtonElement).disabled).toBe(true);
      return;
    }
    fireEvent.click(loadButton);
    expect(onPresetActivate).toHaveBeenCalledWith(expect.objectContaining({
      path: '/presets/lead/preset.json', name: 'Ambient Lead', tag: 'Lead', color: '#123456',
    }));
    expect(onCreatePreset).not.toHaveBeenCalled();

    harness.navigation.tiles[0].onSelect();
    expect(onPresetActivate).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    expect(onCreatePreset).toHaveBeenCalledWith('/presets/lead/preset.json');
    expect(onPresetActivate).toHaveBeenCalledTimes(2);
    expect(loadButton.getAttribute('data-footswitch-primary-action')).toBe('true');
    expect(screen.getByRole('button', { name: 'Edit' }).hasAttribute('data-footswitch-primary-action')).toBe(false);
  });
});


it('opens an archived preset directly when an older backend supplies a gain notice', async () => {
  harness.api.listPresets.mockResolvedValue({ ok: true, presets: [{
    id: 'old', path: '/presets/old/preset.json', name: 'Old Clean',
    ampGainNotice: { ampNames: ['Super Clean'] },
  }] } as any);
  const edit = vi.fn();
  render(<PresetManager onCreatePreset={edit} modeRequest={{ token: 1, mode: 'preset' }} />);
  await screen.findByRole('button', { name: 'Load Old Clean' });
  expect(screen.queryByRole('alertdialog')).toBeNull();
  expect(harness.navigation.active).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
  expect(edit).toHaveBeenCalledWith('/presets/old/preset.json');
});

it('shows a prominent missing pedalboard warning without changing the preset name', async () => {
  harness.api.listPresets.mockResolvedValue({ ok: true, presets: [{
    id: 'old', path: '/presets/old/preset.json', name: 'my preset',
    resourceStatus: { issues: [{ kind: 'pedalboard', name: 'my board', status: 'missing' }] },
  }] } as any);
  render(<PresetManager modeRequest={{ token: 1, mode: 'preset' }} />);
  expect(await screen.findByText('Missing Pedalboard')).toBeTruthy();
  expect(screen.getByText('my board')).toBeTruthy();
  fireEvent.click(screen.getByText('Show Details for my preset'));
  expect(screen.getByLabelText('Real Pedals: Unknown')).toBeTruthy();
  fireEvent.click(screen.getByText('Show Warning for my preset'));
  expect(screen.getByText('my board')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Load my preset. Missing Pedalboard: my board' })).toBeTruthy();
});


it('shows the saved pedal, loop, effect and tag summary while retaining load action', async () => {
  harness.api.listPresets.mockResolvedValue({ ok: true, presets: [{
    id: 'lead', path: '/presets/lead/preset.json', name: 'Lead', tags: ['Rock', 'Solo'],
    managerSummary: { realPedals: 2, virtualEffects: 3, virtualLoops: [
      { id: 1, enabled: true, position: 'A-pre' }, { id: 2, enabled: true, position: 'B-post' },
    ] },
  }] } as any);
  const activate = vi.fn();
  render(<PresetManager onPresetActivate={activate} modeRequest={{ token: 1, mode: 'preset' }} />);
  expect(await screen.findByLabelText('Real Pedals: 2')).toBeTruthy();
  expect(screen.getByLabelText('Virtual Effects: 3')).toBeTruthy();
  expect(screen.getByLabelText('Virtual Loops: V1 A Pre · V2 B Post')).toBeTruthy();
  expect(screen.getByLabelText('Tags: Rock, Solo')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Load Lead' }));
  expect(activate).toHaveBeenCalledOnce();
});


it('confirms deletion and names the songs that use a preset', async () => {
  harness.api.listPresets.mockResolvedValue({ ok: true, presets: [{ id: 'lead', path: '/presets/lead/preset.json', name: 'Lead' }] });
  harness.api.loadSongLibrary.mockResolvedValue({ ok: true, songs: [{ name: 'Song One', presets: [{ id: 1, path: '/presets/lead/preset.json' }], deletedSlots: [] }] } as any);
  harness.api.deletePreset.mockClear();
  render(<PresetManager modeRequest={{ token: 1, mode: 'preset' }} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Delete Lead' }));
  expect(await screen.findByText('Song One')).toBeTruthy();
  expect(screen.getByText('This Cannot Be Undone').className).toContain('text-[#F15025]');
  fireEvent.click(screen.getByRole('button', { name: 'Go Back' }));
  expect(harness.api.deletePreset).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Delete Lead' }));
  await screen.findByText('Song One');
  fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
  await waitFor(() => expect(harness.api.deletePreset).toHaveBeenCalledWith('/presets/lead/preset.json'));
});

it('asks before opening and editing a preset with missing resources', async () => {
  harness.api.listPresets.mockResolvedValue({ ok: true, presets: [{ id: 'old', path: '/presets/old/preset.json', name: 'Old',
    resourceStatus: { issues: [
      { kind: 'pedalboard', name: 'My Board', status: 'inactive' },
      { kind: 'nam', name: 'My Capture', path: '/data/missing.nam', status: 'missing' },
    ] },
  }] } as any);
  const activate = vi.fn();
  const edit = vi.fn();
  render(<PresetManager onPresetActivate={activate} onCreatePreset={edit} modeRequest={{ token: 1, mode: 'preset' }} />);
  fireEvent.click(await screen.findByRole('button', { name: /Load Old/ }));
  expect(screen.getByText('This Preset Was Set Up With A Different Saved Pedalboard Wiring')).toBeTruthy();
  expect(screen.getByText('This Preset Needs A File That This Device No Longer Has')).toBeTruthy();
  expect(screen.getByText('NAM: My Capture (Missing)')).toBeTruthy();
  expect(within(screen.getByRole('dialog', { name: 'Missing Items' })).queryByText(/\/data\//)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Go Back' }));
  expect(activate).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
  fireEvent.click(screen.getByRole('button', { name: 'Open Anyway' }));
  expect(edit).toHaveBeenCalledWith('/presets/old/preset.json');
});


it('allows activating a preset after acknowledging a missing file', async () => {
  harness.api.listPresets.mockResolvedValue({ ok: true, presets: [{ id: 'old', path: '/presets/old/preset.json', name: 'Old',
    resourceStatus: { issues: [{ kind: 'nam', name: 'Lost', path: '/data/lost.nam', status: 'missing' }] },
  }] } as any);
  const activate = vi.fn();
  render(<PresetManager onPresetActivate={activate} modeRequest={{ token: 1, mode: 'preset' }} />);
  fireEvent.click(await screen.findByRole('button', { name: /Load Old/ }));
  expect(screen.getByText('This Preset Needs A File That This Device No Longer Has')).toBeTruthy();
  expect(activate).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Open Anyway' }));
  expect(activate).toHaveBeenCalledWith(expect.objectContaining({ name: 'Old' }));
});
