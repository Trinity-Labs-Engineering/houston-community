import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { VIRTUAL_PEDALS } from '../../src/lib/presetPedalCatalog';
import { DEFAULT_APP_THEME } from '../../src/lib/appTheme';
import { pedalPotValueFormatter } from '../../src/lib/potValueDisplay';
import { VirtualLoopEditor } from '../../src/components/views/VirtualLoopEditor';
import { isCompressorPedal } from '../../src/components/views/CompressorPage';

describe('Compressor models', () => {
  it.each(['studio_compressor', 'fet_compressor', 'opto_compressor'])('edits every %s control through the selected loop beside the live meter', (id) => {
    const model = VIRTUAL_PEDALS.find(p => p.id === id)!;
    // A user-supplied name must not change the processor or its editor.
    const pedal = { ...model, name: 'Compressor', instanceId: 'placed-model', enabled: true };
    expect(isCompressorPedal(pedal)).toBe(true);
    const primary = vi.fn();
    const secondary = vi.fn();
    const toggle = vi.fn();
    const { container } = render(<VirtualLoopEditor
      runtimeEnabled={false} virtualLoop1Stack={[]} virtualLoop2Stack={[pedal]}
      virtualLoop1Enabled virtualLoop2Enabled initialLoop="loop2"
      onClose={vi.fn()} onUpdateLoop1Stack={vi.fn()} onUpdateLoop2Stack={vi.fn()}
      onLoop1EnabledChange={vi.fn()} onLoop2EnabledChange={vi.fn()}
      onLoop1ParameterChange={primary} onLoop2ParameterChange={secondary}
      onLoop1NamFileChange={vi.fn(async () => null)} onLoop2NamFileChange={vi.fn(async () => null)}
      onLoop1AmpStageChange={vi.fn(async () => null)} onLoop2AmpStageChange={vi.fn(async () => null)}
      onLoop1AmpStageStatusRefresh={vi.fn(async () => null)} onLoop2AmpStageStatusRefresh={vi.fn(async () => null)}
      onLoop1TogglePedalEnabled={vi.fn()} onLoop2TogglePedalEnabled={toggle}
      virtualLibrary={[]} theme={DEFAULT_APP_THEME} renderNavigation={() => null}
    />);
    fireEvent.click(screen.getByRole('button', { name: /Expand Compressor;/ }));
    expect(container.querySelector('[data-testid="compressor-static-curve"]')).toBeTruthy();
    expect(screen.queryByRole('navigation', { name: 'Control pages' })).toBeNull();
    for (const definition of pedal.parameterDefs!) {
      const label = definition.label!;
      const slider = screen.getByRole('slider', { name: label });
      const value = pedal.parameters![definition.key];
      fireEvent.keyDown(slider, { key: value < definition.max ? 'ArrowUp' : 'ArrowDown' });
      expect(secondary.mock.lastCall?.slice(0, 2)).toEqual(['placed-model', definition.key]);
      expect(secondary.mock.lastCall?.[2]).not.toBe(value);
      expect(secondary.mock.lastCall?.[2]).toBeGreaterThanOrEqual(definition.min);
      expect(secondary.mock.lastCall?.[2]).toBeLessThanOrEqual(definition.max);
    }
    expect(primary).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Bypass Compressor' }));
    expect(toggle).toHaveBeenCalledWith('placed-model', false);
  });

  it('shows physical units and the four FET ratios, including in renamed presets', () => {
    const fet = VIRTUAL_PEDALS.find(p => p.id === 'fet_compressor')!;
    const format = (key: string) => pedalPotValueFormatter(fet, fet.parameterDefs!.find(p => p.key === key)!);
    expect([0, 1, 2, 3].map(format('ratio'))).toEqual(['4:1', '8:1', '12:1', '20:1']);
    expect(format('attack')(20)).toBe('20 µs');
    expect(format('release')(50)).toBe('50 ms');
    expect(format('input')(-12)).toBe('-12 dB');
    expect(format('colour')(35)).toBe('35%');
    expect(format('mix')(100)).toBe('100%');
  });
});
