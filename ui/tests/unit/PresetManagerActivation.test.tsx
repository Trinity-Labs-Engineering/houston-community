import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PresetManager } from '../../src/components/views/PresetManager';

const harness = vi.hoisted(() => ({
  navigation: null as any,
  api: {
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
