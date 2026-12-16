import { fireEvent, render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { SettingsScreen } from '../../src/components/views/models/manager/SettingsScreen';
import type { SettingsNavPanel } from '../../src/components/views/models/manager/settingsHomePresentation';
import { PresetManagerHomeScreen } from '../../src/components/views/PresetManagerHomeScreen';
import { defaultLedConfig } from '../../src/lib/ledConfig';
import { DEFAULT_TUNER_PREFERENCES } from '../../src/lib/tunerPreferences';

const settingsProps = {
  tunerPreferences: DEFAULT_TUNER_PREFERENCES,
  onTunerPreferencesChange: vi.fn(),
  onSelectPanel: vi.fn(),
  onOpenMidiSettings: vi.fn(),
};

const apiHarness = vi.hoisted(() => ({
  applyMixerZero: vi.fn(async () => ({ ok: true })),
  connect: vi.fn(async (): Promise<{ applyMixerZero: () => Promise<{ ok: boolean }> } | null> => null),
}));

vi.mock('../../src/lib/houstonApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/lib/houstonApi')>();
  return {
    ...actual,
    connectHoustonApi: apiHarness.connect,
  };
});

vi.mock('../../src/components/views/models/ui/slider', () => ({
  Slider: () => null,
}));

const managerProps = {
  onOpenPresetManager: vi.fn(),
  onOpenSongManager: vi.fn(),
  onOpenSetlistManager: vi.fn(),
  onOpenPedalboard: vi.fn(),
  onOpenNamLibrary: vi.fn(),
  onCreatePreset: vi.fn(),
  onCreateSong: vi.fn(),
  onCreateSetlist: vi.fn(),
};

beforeEach(() => {
  vi.clearAllMocks();
  apiHarness.connect.mockResolvedValue(null);
  apiHarness.applyMixerZero.mockResolvedValue({ ok: true });
});

describe('Home and Settings cards', () => {
  it('opens just one settings panel per card', () => {
    function Settings() {
      const [panel, setPanel] = useState<SettingsNavPanel>('home');
      return <SettingsScreen {...settingsProps} activePanel={panel} onSelectPanel={setPanel} />;
    }

    const { container, getAllByRole, getByRole } = render(<Settings />);
    expect(getAllByRole('button').map(button => button.textContent)).toEqual([
      'Preferences', 'Footswitches and LEDs', 'TONE3000', 'Expression', 'Updates', 'System',
    ]);
    fireEvent.click(getByRole('button', { name: 'Footswitches and LEDs' }));
    expect(container.querySelector('[data-settings-panel]')?.getAttribute('data-settings-panel')).toBe('footswitch');
    expect(container.querySelector('[data-home-option-grid]')).toBeNull();
    expect(container.querySelectorAll('[data-settings-panel]')).toHaveLength(1);
  });

  it('opens libraries and creation from the Home cards', () => {
    const { getByRole } = render(<PresetManagerHomeScreen {...managerProps} />);
    fireEvent.click(getByRole('button', { name: 'Create Song' }));
    expect(managerProps.onCreateSong).toHaveBeenCalledOnce();
    fireEvent.click(getByRole('button', { name: 'Create Setlist' }));
    expect(managerProps.onCreateSetlist).toHaveBeenCalledOnce();
    fireEvent.click(getByRole('button', { name: 'Open Song Library' }));
    expect(managerProps.onOpenSongManager).toHaveBeenCalledOnce();
    fireEvent.click(getByRole('button', { name: 'Open Setlist Library' }));
    expect(managerProps.onOpenSetlistManager).toHaveBeenCalledOnce();
    fireEvent.click(getByRole('button', { name: 'My Pedalboard' }));
    expect(managerProps.onOpenPedalboard).toHaveBeenCalledOnce();
    fireEvent.click(getByRole('button', { name: 'Tone Library' }));
    expect(managerProps.onOpenNamLibrary).toHaveBeenCalledOnce();

    fireEvent.keyDown(window, { key: '5' });
    fireEvent.keyDown(window, { key: '5' });
    fireEvent.keyDown(window, { key: '4' });
    expect(managerProps.onOpenPresetManager).toHaveBeenCalledOnce();
  });

  it('keeps Preferences focused on display and tuner settings with a MIDI destination', () => {
    const onOpenMidiSettings = vi.fn();
    const onTunerPreferencesChange = vi.fn();
    const { getByRole, queryByRole, queryByText } = render(
      <SettingsScreen
        activePanel="preferences"
        {...settingsProps}
        onTunerPreferencesChange={onTunerPreferencesChange}
        onOpenMidiSettings={onOpenMidiSettings}
      />,
    );

    expect(queryByRole('group', { name: 'Indicators' })).toBeNull();
    expect(queryByText('MIDI In Mode')).toBeNull();
    expect(queryByRole('button', { name: 'Next MIDI input channel' })).toBeNull();
    fireEvent.click(getByRole('button', { name: 'Open MIDI map and help' }));
    expect(onOpenMidiSettings).toHaveBeenCalledOnce();
    fireEvent.click(getByRole('switch', { name: 'Full screen tuner' }));
    expect(onTunerPreferencesChange).toHaveBeenCalledWith({ ...DEFAULT_TUNER_PREFERENCES, mode: DEFAULT_TUNER_PREFERENCES.mode === 'fullscreen' ? 'classic' : 'fullscreen' });
    fireEvent.click(getByRole('button', { name: 'Next Tuner Model' }));
    expect(onTunerPreferencesChange).toHaveBeenCalledTimes(2);
  });

  it('restores the default mixer state before opening a new preset', async () => {
    let finishMixerReset: ((response: { ok: boolean }) => void) | undefined;
    apiHarness.applyMixerZero.mockImplementationOnce(() => new Promise((resolve) => {
      finishMixerReset = resolve;
    }));
    const onCreatePreset = vi.fn();
    const { getByRole } = render(
      <PresetManagerHomeScreen {...managerProps} onCreatePreset={onCreatePreset} />,
    );

    apiHarness.connect.mockResolvedValueOnce(apiHarness);
    fireEvent.click(getByRole('button', { name: 'Create Preset' }));

    await vi.waitFor(() => expect(apiHarness.applyMixerZero).toHaveBeenCalledOnce());
    expect(onCreatePreset).not.toHaveBeenCalled();

    finishMixerReset?.({ ok: true });

    await vi.waitFor(() => expect(onCreatePreset).toHaveBeenCalledOnce());
  });

  it('updates global LED behavior on the footswitch panel', () => {
    const onLedConfigChange = vi.fn();
    const ledConfig = defaultLedConfig();
    ledConfig.switches[0] = {
      ...ledConfig.switches[0],
      standardMode: 'custom',
      standardColor: '#123ABC',
    };
    const { getByLabelText } = render(
      <SettingsScreen
        activePanel="footswitch"
        ledConfig={ledConfig}
        onLedConfigChange={onLedConfigChange}
        {...settingsProps}
      />,
    );

    fireEvent.click(getByLabelText('LED Behavior'));

    expect(onLedConfigChange).toHaveBeenCalledOnce();
    expect(onLedConfigChange.mock.calls[0][0].behaviorMode).toBe('active');
    expect(onLedConfigChange.mock.calls[0][0].switches).toEqual(ledConfig.switches);
  });
});
