import { fireEvent, render, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { TopNavigationBar } from '../../src/components/views/models/navigation/TopNavigationBar';

vi.mock('../../src/lib/houstonApi', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../src/lib/houstonApi')>(),
  connectHoustonApi: vi.fn(async () => null),
}));

vi.mock('../../src/lib/pluginRegistry', () => ({
  findPluginById: (id: string) => id === 'tuner' ? {
    WidgetControls: ({ onRequestClose }: { onRequestClose: () => void }) => (
      <button onClick={onRequestClose}>Close tuner controls</button>
    ),
  } : null,
}));

describe('TopNavigationBar active fill', () => {
  it.each(['Tuner', 'Recorder8'])('uses icon controls and restores the caller from the %s plugin page', (title) => {
    const onPluginBack = vi.fn();
    const onPresetManagerBack = vi.fn();
    const { getByRole, getByText } = render(
      <TopNavigationBar
        currentView="plugin"
        managerCenterLabel={title}
        isTunerOpen={title === 'Tuner'}
        isRecorderOpen={title === 'Recorder8'}
        isMixerOpen={false}
        onMixerToggle={vi.fn()}
        onViewChange={vi.fn()}
        onPluginBack={onPluginBack}
        showPresetManagerBackButton
        onPresetManagerBack={onPresetManagerBack}
      />,
    );
    expect(getByRole('navigation').classList.contains('grid')).toBe(false);
    expect(getByRole('button', { name: 'Back' }).querySelector('svg')).not.toBeNull();
    expect(getByRole('button', { name: 'Tuner' }).querySelector('svg')).not.toBeNull();
    expect(getByText(title)).toBeTruthy();
    fireEvent.click(getByRole('button', { name: 'Back' }));
    expect(onPluginBack).toHaveBeenCalledOnce();
    expect(onPresetManagerBack).not.toHaveBeenCalled();
  });

  it('keeps MIDI section back navigation and clock controls in the icon navbar', () => {
    const onMidiBack = vi.fn();
    const onMidiClockOpen = vi.fn();
    const { getByRole } = render(
      <TopNavigationBar currentView="midi" onViewChange={vi.fn()} isTunerOpen={false}
        isMixerOpen={false} onMixerToggle={vi.fn()} showMidiBackButton
        onMidiBack={onMidiBack} onMidiClockOpen={onMidiClockOpen} />,
    );
    fireEvent.click(getByRole('button', { name: 'Back' }));
    expect(onMidiBack).toHaveBeenCalledOnce();
    fireEvent.click(getByRole('button', { name: /MIDI Clock/i }));
    expect(onMidiClockOpen).toHaveBeenCalledOnce();
  });

  it('shows MIDI clock status in the center when MIDI mapping is opened from Preferences', () => {
    const { getByRole } = render(
      <TopNavigationBar
        currentView="midi"
        onViewChange={vi.fn()}
        isSettingsModeActive
      />,
    );

    expect(getByRole('status', { name: 'Waiting for MIDI Clock' })).toBeTruthy();
  });

  it('shows an external preset title and MIDI icon instead of its enclosing setlist', () => {
    const { getByRole, getByText, queryByRole, rerender } = render(
      <TopNavigationBar
        currentView="jam"
        onViewChange={vi.fn()}
        isJamStandalonePresetActive
        isJamSetlistActive
        canEditJamSetlistName
        jamNavbarPrimaryText="Ambient Lead"
      />,
    );

    expect(getByText('Preset: Ambient Lead')).toBeTruthy();
    expect(queryByRole('button', { name: 'Edit Setlist Name' })).toBeNull();
    expect(getByRole('button', { name: 'Jam Page' }).querySelectorAll('svg circle')).toHaveLength(6);

    rerender(
      <TopNavigationBar
        currentView="jam"
        onViewChange={vi.fn()}
        isJamSetlistActive
        canEditJamSetlistName
        jamNavbarPrimaryText="Evening Set"
      />,
    );
    expect(getByText('Setlist: Evening Set')).toBeTruthy();
    expect(getByRole('button', { name: 'Edit Setlist Name' })).toBeTruthy();
    expect(getByRole('button', { name: 'Jam Page' }).querySelectorAll('svg circle').length).not.toBe(6);
  });

  it('opens and closes tuner controls in the setlist manager without loading a song', async () => {
    const onQuickControlChange = vi.fn();
    const props = {
      currentView: 'setlist',
      onViewChange: vi.fn(),
      isTunerOpen: false,
      isManageModeActive: true,
      onQuickControlChange,
    };
    const { getByRole, rerender } = render(<TopNavigationBar {...props} />);
    fireEvent.click(getByRole('button', { name: 'Tuner' }));
    await waitFor(() => expect(onQuickControlChange).toHaveBeenCalledWith('tuner'));
    rerender(<TopNavigationBar {...props} openQuickControl="tuner" />);
    fireEvent.click(getByRole('button', { name: 'Close tuner controls' }));
    expect(onQuickControlChange).toHaveBeenLastCalledWith(null);
  });

  it('uses the caller-provided pedalboard return action instead of falling back to the manager', () => {
    const onPedalboardBack = vi.fn();
    const onViewChange = vi.fn();
    const { getByRole } = render(
      <TopNavigationBar
        currentView="pedalboard"
        onViewChange={onViewChange}
        onPedalboardBack={onPedalboardBack}
        isTunerOpen={false}
        onMixerToggle={vi.fn()}
        isMixerOpen={false}
      />,
    );

    fireEvent.click(getByRole('button', { name: 'Back' }));

    expect(onPedalboardBack).toHaveBeenCalledOnce();
    expect(onViewChange).not.toHaveBeenCalled();
  });

  it('shows a friendly, keyboard-safe Jam song save dialog with Save as the primary action', async () => {
    const onCancel = vi.fn();
    const onDiscard = vi.fn();
    const onSave = vi.fn();
    const onNameChange = vi.fn();
    document.documentElement.style.setProperty('--osk-safe-area', '320px');
    const { getByRole } = render(
      <TopNavigationBar
        currentView="jam"
        onViewChange={vi.fn()}
        jamExitPromptTarget="settings"
        jamExitSongName="Copied Song"
        onJamExitCancel={onCancel}
        onJamExitDiscard={onDiscard}
        onJamExitSave={onSave}
        onJamExitSongNameChange={onNameChange}
      />,
    );

    const dialog = getByRole('dialog');
    expect(within(dialog).getByText('Save This Song?')).toBeTruthy();
    expect(dialog.getAttribute('data-osk-persistent')).toBe('true');
    const overlay = document.querySelector('[data-save-changes-overlay]') as HTMLElement;
    await waitFor(() => {
      expect(overlay.style.paddingBottom).toBe('calc(320px + var(--dialog-edge-gap))');
      expect(dialog.style.maxHeight).toBe('calc(100dvh - var(--osk-safe-area, 0px) - (var(--dialog-edge-gap) * 2))');
    });
    expect(dialog.getAttribute('data-save-changes-layout')).toBe('wide');
    expect(dialog.classList.contains('overflow-y-auto')).toBe(false);
    const buttons = within(dialog).getAllByRole('button');
    expect(buttons.map((button) => button.getAttribute('aria-label') ?? button.textContent?.trim())).toEqual(['Close save dialog', "Don't Save", 'Save']);
    expect(buttons[0].querySelector('.lucide-x')).not.toBeNull();
    expect(buttons[1].querySelector('.lucide-log-out')).not.toBeNull();

    const nameInput = within(dialog).getByRole('textbox', { name: 'Song Name' });
    expect(nameInput).toHaveProperty('value', 'Copied Song');
    expect(nameInput.getAttribute('data-osk-layout')).toBeNull();
    expect(nameInput.style.backgroundColor).toBe('rgb(20, 20, 25)');
    expect(nameInput.style.color).toBe('rgb(255, 255, 255)');
    fireEvent.change(nameInput, { target: { value: 'Setlist Song' } });
    fireEvent.click(buttons[0]);
    fireEvent.click(buttons[1]);
    fireEvent.click(buttons[2]);
    fireEvent.click(overlay);

    expect(onNameChange).toHaveBeenCalledWith('Setlist Song');
    expect(onCancel).toHaveBeenCalledTimes(2);
    expect(onDiscard).toHaveBeenCalledOnce();
    expect(onSave).toHaveBeenCalledOnce();
    document.documentElement.style.setProperty('--osk-safe-area', '0px');
  });

  it('uses a back arrow to leave the song editing session', () => {
    const onHomeOpen = vi.fn();
    const { getByRole } = render(
      <TopNavigationBar currentView="jam" onViewChange={vi.fn()} onHomeOpen={onHomeOpen} />,
    );
    const back = getByRole('button', { name: 'Back' });
    expect(back.querySelector('.lucide-arrow-left')).not.toBeNull();
    fireEvent.click(back);
    expect(onHomeOpen).toHaveBeenCalledOnce();
  });

  it('shows save failures and prevents exiting or submitting again while saving', () => {
    const onCancel = vi.fn();
    const onSave = vi.fn();
    const { getByRole } = render(
      <TopNavigationBar
        currentView="jam"
        onViewChange={vi.fn()}
        jamExitPromptTarget="home"
        jamExitSongName="New Song"
        jamExitPromptError="Unable to save song. Please try again."
        isJamSongSaving
        onJamExitCancel={onCancel}
        onJamExitSave={onSave}
      />,
    );
    expect(getByRole('alert').textContent).toContain('Unable to save song');
    expect(getByRole('button', { name: 'Close save dialog' })).toHaveProperty('disabled', true);
    expect(getByRole('button', { name: "Don't Save" })).toHaveProperty('disabled', true);
    expect(getByRole('button', { name: 'Saving…' })).toHaveProperty('disabled', true);
    const input = getByRole('textbox', { name: 'Song Name' });
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(onSave).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
  });

  it('keeps left controls square while rendering right utility controls as borderless squares', () => {
    const { getByRole } = render(
      <TopNavigationBar
        currentView="presets"
        onViewChange={vi.fn()}
        isTunerOpen
        onMixerToggle={vi.fn()}
        isMixerOpen={false}
      />,
    );

    const home = getByRole('button', { name: 'Home' });
    const settings = getByRole('button', { name: 'Settings' });
    const recorder = getByRole('button', { name: 'Looper' });
    const mixer = getByRole('button', { name: 'Mixer' });
    const tuner = getByRole('button', { name: 'Tuner' });
    const navigation = getByRole('navigation');

    expect(home.style.backgroundColor).toBe('transparent');
    expect(home.className).not.toMatch(/rounded/);
    expect(home.classList.contains('h-full')).toBe(true);
    expect(home.classList.contains('w-20')).toBe(true);
    expect(home.classList.contains('border-r')).toBe(true);
    expect(settings.classList.contains('border-r')).toBe(true);
    expect(navigation.classList.contains('pr-3')).toBe(true);
    for (const button of [recorder, mixer, tuner]) {
      expect(button.classList.contains('h-14')).toBe(true);
      expect(button.classList.contains('w-14')).toBe(true);
      expect(button.classList.contains('rounded-full')).toBe(true);
      expect(button.classList.contains('border-r')).toBe(false);
      expect(button.style.boxShadow).not.toBe('');
    }
    expect(tuner.getAttribute('aria-pressed')).toBe('true');
    expect(tuner.style.backgroundColor).toBe('rgb(0, 196, 110)');
    expect(tuner.querySelector('[data-nav-active-indicator="true"]')).toBeNull();
    expect(recorder.getAttribute('aria-pressed')).toBe('false');
    expect(mixer.getAttribute('aria-pressed')).toBe('false');
  });

  it('shows a MIDI action and a vertical board selector with add and remove controls', () => {
    const onPedalboardNumberChange = vi.fn();
    const onPedalboardAdd = vi.fn();
    const onPedalboardRemoveRequest = vi.fn();
    const onPedalboardRename = vi.fn();
    const { container, getByRole, getByText, queryByRole, rerender } = render(
      <TopNavigationBar
        currentView="pedalboard"
        onViewChange={vi.fn()}
        isTunerOpen={false}
        onMixerToggle={vi.fn()}
        isMixerOpen={false}
        managerCenterLabel="My Pedalboard 1"
        pedalboardNumbers={[1]}
        activePedalboardNumber={1}
        pedalboardNames={{ 1: 'My Pedalboard 1' }}
        onPedalboardNumberChange={onPedalboardNumberChange}
        onPedalboardRename={onPedalboardRename}
        onPedalboardAdd={onPedalboardAdd}
        onPedalboardRemoveRequest={onPedalboardRemoveRequest}
      />,
    );

    expect(getByRole('button', { name: 'Back' })).toBeTruthy();
    expect(getByRole('button', { name: 'Settings' })).toBeTruthy();
    expect(getByRole('button', { name: 'Jam Page' })).toBeTruthy();
    expect(getByText('My Pedalboard 1')).toBeTruthy();
    const renamePedalboard = getByRole('button', { name: 'Rename My Pedalboard 1' });
    expect(renamePedalboard.querySelector('.lucide-pencil')).not.toBeNull();
    fireEvent.click(renamePedalboard);
    const nameInput = getByRole('textbox', { name: 'Pedalboard name' });
    expect(document.activeElement).toBe(nameInput);
    fireEvent.change(nameInput, { target: { value: 'Ambient Board' } });
    fireEvent.blur(nameInput);
    expect(onPedalboardRename).toHaveBeenCalledWith(1, 'Ambient Board');
    expect(getByRole('navigation').classList.contains('pr-3')).toBe(true);
    const tab1 = getByRole('button', { name: 'Pedalboard 1' });
    expect(getByRole('button', { name: 'MIDI Devices' })).toBeTruthy();
    expect(queryByRole('button', { name: 'Add pedalboard' })).toBeNull();
    expect(tab1.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(tab1);
    const addPedalboard = getByRole('button', { name: 'Add pedalboard' });
    const removePedalboard = getByRole('button', { name: 'Remove pedalboard' });
    expect(container.querySelectorAll('[data-pedalboard-tab]')).toHaveLength(2);
    expect(tab1.style.backgroundColor).toBe('rgb(0, 196, 110)');
    expect(tab1.style.borderColor).toBe('');
    expect(tab1.style.color).toBe('var(--app-surface)');
    expect(tab1.getAttribute('aria-pressed')).toBe('true');
    expect(getByRole('button', { name: 'Select pedalboard 1' }).getAttribute('aria-pressed')).toBe('true');
    expect((removePedalboard as HTMLButtonElement).disabled).toBe(true);
    expect(container.querySelector('[data-pedalboard-remove="true"]')).toBe(removePedalboard);
    fireEvent.click(getByRole('button', { name: 'Select pedalboard 1' }));
    expect(onPedalboardNumberChange).toHaveBeenCalledWith(1);
    fireEvent.click(tab1);
    fireEvent.click(getByRole('button', { name: 'Add pedalboard' }));
    expect(onPedalboardAdd).toHaveBeenCalledOnce();
    expect(queryByRole('button', { name: 'Save board' })).toBeNull();
    expect(queryByRole('button', { name: 'Open boards' })).toBeNull();
    expect(queryByRole('button', { name: 'Looper' })).toBeNull();
    expect(queryByRole('button', { name: 'Mixer' })).toBeNull();
    expect(queryByRole('button', { name: 'Tuner' })).toBeNull();

    rerender(
      <TopNavigationBar
        currentView="pedalboard"
        onViewChange={vi.fn()}
        isTunerOpen={false}
        onMixerToggle={vi.fn()}
        isMixerOpen={false}
        managerCenterLabel="My Pedalboard 2"
        pedalboardNumbers={[1, 2]}
        activePedalboardNumber={2}
        onPedalboardNumberChange={onPedalboardNumberChange}
        onPedalboardAdd={onPedalboardAdd}
        onPedalboardRemoveRequest={onPedalboardRemoveRequest}
      />,
    );
    const tab2 = getByRole('button', { name: 'Pedalboard 2' });
    expect(tab2.style.backgroundColor).toBe('rgb(0, 196, 110)');
    expect(tab2.style.color).toBe('var(--app-surface)');
    expect(tab2.getAttribute('aria-pressed')).toBe('true');
    expect((getByRole('button', { name: 'Remove pedalboard' }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(getByRole('button', { name: 'Remove pedalboard' }));
    expect(onPedalboardRemoveRequest).toHaveBeenCalledOnce();

    rerender(
      <TopNavigationBar
        currentView="pedalboard"
        onViewChange={vi.fn()}
        isTunerOpen={false}
        onMixerToggle={vi.fn()}
        isMixerOpen={false}
        managerCenterLabel="My Pedalboard 5"
        pedalboardNumbers={[1, 2, 3, 4, 5]}
        activePedalboardNumber={5}
        onPedalboardNumberChange={onPedalboardNumberChange}
        onPedalboardAdd={onPedalboardAdd}
        onPedalboardRemoveRequest={onPedalboardRemoveRequest}
      />,
    );
    expect(container.querySelectorAll('[data-pedalboard-tab]')).toHaveLength(1);
    fireEvent.click(getByRole('button', { name: 'Pedalboard 5' }));
    expect(container.querySelectorAll('[data-pedalboard-tab]')).toHaveLength(6);
    expect(queryByRole('button', { name: 'Add pedalboard' })).toBeNull();
    expect((getByRole('button', { name: 'Remove pedalboard' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('highlights Settings without also highlighting Home in settings mode', () => {
    const { getByRole } = render(
      <TopNavigationBar
        currentView="presets"
        onViewChange={vi.fn()}
        isTunerOpen={false}
        onMixerToggle={vi.fn()}
        isMixerOpen={false}
        isSettingsModeActive
        isHomeNavigationActive
      />,
    );

    const home = getByRole('button', { name: 'Home' });
    const settings = getByRole('button', { name: 'Settings' });

    expect(home.style.backgroundColor).toBe('transparent');
    expect(home.style.color).toBe('rgb(255, 255, 255)');
    expect(settings.style.backgroundColor).toBe('rgb(241, 80, 37)');
    expect(settings.style.color).toBe('var(--app-surface)');
  });

  it('inverts the colours of open recorder and mixer controls', () => {
    const { getByRole } = render(
      <TopNavigationBar
        currentView="jam"
        openQuickControl="recorder8"
        onViewChange={vi.fn()}
        isTunerOpen={false}
        onMixerToggle={vi.fn()}
        isMixerOpen
      />,
    );

    const recorder = getByRole('button', { name: 'Looper' });
    const mixer = getByRole('button', { name: 'Mixer' });
    const tuner = getByRole('button', { name: 'Tuner' });

    const recorderIndicator = recorder.querySelector('[data-nav-active-indicator="true"]') as HTMLElement;
    const mixerIndicator = mixer.querySelector('[data-nav-active-indicator="true"]') as HTMLElement;

    expect(recorder.getAttribute('aria-pressed')).toBe('true');
    expect(mixer.getAttribute('aria-pressed')).toBe('true');
    expect(recorderIndicator).toBeNull();
    expect(mixerIndicator).toBeNull();
    expect(recorder.style.backgroundColor).toBe('rgb(234, 179, 8)');
    expect(mixer.style.backgroundColor).toBe('rgb(59, 130, 246)');
    expect(recorder.style.color).toBe('var(--app-surface)');
    expect(mixer.style.color).toBe('var(--app-surface)');
    expect(tuner.getAttribute('aria-pressed')).toBe('false');
    expect(tuner.querySelector('[data-nav-active-indicator="true"]')).toBeNull();
  });

  it('shows an explicit setlist-name edit action beside the Jam title', () => {
    const openSetlistSettings = vi.fn();
    (window as typeof window & { __jamOpenSetlistSettings?: () => void }).__jamOpenSetlistSettings = openSetlistSettings;

    const { getByRole } = render(
      <TopNavigationBar
        currentView="jam"
        onViewChange={vi.fn()}
        isTunerOpen={false}
        onMixerToggle={vi.fn()}
        isMixerOpen={false}
        jamNavbarPrimaryText="Friday Night"
        canEditJamSetlistName
      />,
    );

    const editSetlistName = getByRole('button', { name: 'Edit Setlist Name' });
    expect(editSetlistName.textContent).toContain('Friday Night');
    expect(editSetlistName.textContent).toContain('Edit Setlist Name');
    expect((editSetlistName.querySelector('svg') as SVGElement).style.color).toBe('rgb(241, 80, 37)');

    fireEvent.click(editSetlistName);
    expect(openSetlistSettings).toHaveBeenCalledOnce();

    delete (window as typeof window & { __jamOpenSetlistSettings?: () => void }).__jamOpenSetlistSettings;
  });

  it('uses yellow, green, and blue accents for the right-side utility controls', () => {
    const { getByRole } = render(
      <TopNavigationBar
        currentView="jam"
        onViewChange={vi.fn()}
        isTunerOpen={false}
        onMixerToggle={vi.fn()}
        isMixerOpen={false}
      />,
    );

    const recorder = getByRole('button', { name: 'Looper' });
    const mixer = getByRole('button', { name: 'Mixer' });
    const tuner = getByRole('button', { name: 'Tuner' });
    const jam = getByRole('button', { name: 'Jam Page' });

    expect(recorder.style.backgroundColor).toBe('transparent');
    expect(mixer.style.backgroundColor).toBe('transparent');
    expect(tuner.style.backgroundColor).toBe('transparent');
    expect(recorder.style.color).toBe('rgb(234, 179, 8)');
    expect(mixer.style.color).toBe('rgb(59, 130, 246)');
    expect(tuner.style.color).toBe('rgb(0, 196, 110)');
    expect(recorder.style.borderColor).toBe('');
    expect(mixer.style.borderColor).toBe('');
    expect(tuner.style.borderColor).toBe('');
    expect((recorder.querySelector('svg') as SVGElement).style.color).toBe('');
    expect((mixer.querySelector('svg') as SVGElement).style.color).toBe('');
    expect((tuner.querySelector('svg') as SVGElement).style.color).toBe('');
    expect(jam.style.backgroundColor).toBe('rgb(241, 80, 37)');
    expect(jam.style.color).toBe('var(--app-surface)');
  });

  it('shows an explicit Back button on a settings panel and leaves options in the page', () => {
    const onManagerHomeBack = vi.fn();
    const { getByRole, queryByRole } = render(
      <TopNavigationBar currentView="settings" onViewChange={vi.fn()}
        showManagerHomeBackButton managerHomeBackLabel="Back to Settings"
        onManagerHomeBack={onManagerHomeBack} />,
    );
    expect(queryByRole('button', { name: 'Power' })).toBeNull();
    expect(queryByRole('button', { name: 'Mixer' })).toBeNull();
    fireEvent.click(getByRole('button', { name: 'Back to Settings' }));
    expect(onManagerHomeBack).toHaveBeenCalledOnce();
  });

  it('plays one-way press animations across the navigation glyphs', () => {
    const animate = vi.fn();
    const originalAnimate = SVGElement.prototype.animate;
    Object.defineProperty(SVGElement.prototype, 'animate', {
      configurable: true,
      value: animate,
    });

    try {
      const { getByRole } = render(
        <TopNavigationBar
          currentView="presets"
          onViewChange={vi.fn()}
          isTunerOpen={false}
          onMixerToggle={vi.fn()}
          isMixerOpen={false}
        />,
      );

      fireEvent.pointerDown(getByRole('button', { name: 'Settings' }));
      expect(animate).toHaveBeenLastCalledWith(
        [{ transform: 'rotate(0deg)' }, { transform: 'rotate(360deg)' }],
        expect.objectContaining({ duration: 420 }),
      );

      fireEvent.pointerDown(getByRole('button', { name: 'Jam Page' }));
      expect(animate).toHaveBeenLastCalledWith(
        [{ transform: 'rotateY(0deg)' }, { transform: 'rotateY(360deg)' }],
        expect.objectContaining({ duration: 440 }),
      );

      fireEvent.pointerDown(getByRole('button', { name: 'Home' }));
      expect(animate).toHaveBeenLastCalledWith(
        expect.arrayContaining([{ transform: 'translateY(-5px)', offset: 0.38 }]),
        expect.objectContaining({ duration: 340 }),
      );

      fireEvent.pointerDown(getByRole('button', { name: 'Looper' }));
      expect(animate).toHaveBeenLastCalledWith(
        [{ transform: 'rotate(0deg)' }, { transform: 'rotate(360deg)' }],
        expect.objectContaining({ duration: 480 }),
      );

      const callsBeforeMixer = animate.mock.calls.length;
      fireEvent.pointerDown(getByRole('button', { name: 'Mixer' }));
      expect(animate.mock.calls).toHaveLength(callsBeforeMixer + 3);
      animate.mock.calls.slice(-3).forEach(([, options], index) => {
        expect(options).toEqual(expect.objectContaining({ duration: 360, delay: index * 45 }));
      });

      fireEvent.pointerDown(getByRole('button', { name: 'Tuner' }));
      expect(animate).toHaveBeenLastCalledWith(
        expect.arrayContaining([{ transform: 'rotate(-8deg)', offset: 0.2 }]),
        expect.objectContaining({ duration: 360 }),
      );
    } finally {
      if (originalAnimate) {
        Object.defineProperty(SVGElement.prototype, 'animate', {
          configurable: true,
          value: originalAnimate,
        });
      } else {
        delete (SVGElement.prototype as SVGElement & { animate?: typeof animate }).animate;
      }
    }
  });
});

it('provides a toggled help quick action only on Jam', () => {
  const onJamHelpToggle = vi.fn();
  const props = { onViewChange: vi.fn(), onMixerToggle: vi.fn(), isMixerOpen: false, isTunerOpen: false, onJamHelpToggle };
  const { getByRole, queryByRole, rerender } = render(<TopNavigationBar {...props} currentView="jam" jamHelpOpen />);
  const help = getByRole('button', { name: 'Jam Help' });
  expect(help.getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(help);
  expect(onJamHelpToggle).toHaveBeenCalledOnce();
  rerender(<TopNavigationBar {...props} currentView="presets" />);
  expect(queryByRole('button', { name: 'Jam Help' })).toBeNull();
});

  it('greys out an unavailable recorder but keeps the explanation action tappable', () => {
    const open = vi.fn();
    const { getByRole } = render(<TopNavigationBar currentView="jam" onViewChange={vi.fn()} isTunerOpen={false} onMixerToggle={vi.fn()} isMixerOpen={false} recorderAvailable={false} onJamRecorderOpen={open} />);
    const button = getByRole('button', { name: 'Looper' }) as HTMLButtonElement;
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(button.disabled).toBe(false);
    expect(button.style.filter).toBe('grayscale(1)');
    fireEvent.click(button);
    expect(open).toHaveBeenCalledOnce();
  });
