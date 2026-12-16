import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { SlidersHorizontal } from 'lucide-react';
import { VirtualOnlyEditor } from '../../src/components/views/VirtualOnlyEditor';
import { DEFAULT_APP_THEME } from '../../src/lib/appTheme';

describe('virtual-only mixer navigation', () => {
  it.each([true, false].flatMap(ampOnly => [true, false].map(providedMixer => ({ ampOnly, providedMixer }))))(
    'shows one mixer action (ampOnly=$ampOnly, providedMixer=$providedMixer)', ({ ampOnly, providedMixer }) => {
      const openMixer = vi.fn();
      const noop = vi.fn();
      const response = vi.fn(async () => null);
      render(<VirtualOnlyEditor ampOnly={ampOnly} runtimeEnabled={false}
        virtualLoop1Stack={[]} virtualLoop2Stack={[]} virtualLoop1Enabled virtualLoop2Enabled
        virtualLibrary={[]} theme={DEFAULT_APP_THEME} onClose={noop}
        onUpdateLoop1Stack={noop} onUpdateLoop2Stack={noop}
        onLoop1EnabledChange={noop} onLoop2EnabledChange={noop}
        onLoop1ParameterChange={noop} onLoop2ParameterChange={noop}
        onLoop1NamFileChange={response} onLoop2NamFileChange={response}
        onLoop1AmpStageChange={response} onLoop2AmpStageChange={response}
        onLoop1AmpStageStatusRefresh={response} onLoop2AmpStageStatusRefresh={response}
        onLoop1TogglePedalEnabled={noop} onLoop2TogglePedalEnabled={noop}
        navigation={{ title: 'Preset', onBack: noop, onOpenSettings: noop, onSave: noop,
          onOpenMixer: openMixer, inputRouting: { A: 1, B: 2 }, outputSources: { 1: 'MIX', 2: 'MIX' },
          onCycleInput: noop, onCycleOutput: noop }}
        navigationRightItems={providedMixer ? [{ key: 'mixer', label: 'Mixer', icon: SlidersHorizontal, onClick: openMixer }] : []}
      />);
      const navButtons = within(screen.getByRole('navigation')).getAllByRole('button');
      expect(navButtons.slice(0, 3).map(button => button.getAttribute('aria-label'))).toEqual([
        'Back', 'Show VL-1 virtual load', 'Preset Settings',
      ]);
      const mixers = screen.getAllByRole('button', { name: 'Mixer', exact: true });
      expect(mixers).toHaveLength(1);
      fireEvent.click(mixers[0]);
      expect(openMixer).toHaveBeenCalledOnce();
    },
  );
});
