import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { VIRTUAL_PEDALS } from '../../src/lib/presetPedalCatalog';
import { hydrateVirtualStack } from '../../src/lib/presetEditorState';
import { HARMONY_INTERVALS, HARMONY_MODES, HARMONY_TONICS, harmoniserValueFormatter } from '../../src/lib/harmoniserControls';
import { VirtualPedalArtwork, virtualPedalControlPlacements } from '../../src/components/views/models/pedals/VirtualPedalArtwork';
import { VirtualLoopEditor } from '../../src/components/views/VirtualLoopEditor';
import { DEFAULT_APP_THEME } from '../../src/lib/appTheme';

vi.mock('../../src/lib/houstonApi', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../src/lib/houstonApi')>(),
  connectHoustonApi: vi.fn(async () => ({
    subscribeFootswitchEvents: () => () => undefined,
    subscribeExpressionEvents: () => () => undefined,
  })),
}));

describe.each(['Harmoniser', 'Dual Harmoniser'])('%s', (name) => {
  const template = VIRTUAL_PEDALS.find((pedal) => pedal.name === name)!;
  const dual = name.startsWith('Dual');
  const slug = dual ? 'dual-harmoniser' : 'harmoniser';

  it('restores every setting and exposes the requested discrete scales', () => {
    const parameters = dual
      ? { tonic: 11, mode: 6, voice_1_interval: -6, voice_2_interval: 7, voice_mix: 73, dry: 0, bass_mode: 1 }
      : { tonic: 11, mode: 6, interval: -6, wet: 100, dry: 0, bass_mode: 1 };
    const metadata = { expression_assignments: { tonic: { pedal: 1, minimum: 0, maximum: 11 } } };
    const [restored] = hydrateVirtualStack([{ name, parameters, metadata }]);
    expect(restored.parameters).toEqual(parameters);
    expect(restored.metadata?.expression_assignments).toEqual(metadata.expression_assignments);
    expect(virtualPedalControlPlacements(template).map(({ parameterKey }) => parameterKey)).toEqual(Object.keys(parameters).filter(key => key !== 'bass_mode'));
    for (const [key, labels, offset] of [['tonic', HARMONY_TONICS, 0], ['mode', HARMONY_MODES, 0], [dual ? 'voice_1_interval' : 'interval', HARMONY_INTERVALS, -7]] as const) {
      labels.forEach((label, index) => expect(harmoniserValueFormatter(template, key)?.(index + offset)).toBe(label));
    }
  });

  it('shows named settings over the layered FocusMode artwork', () => {
    const { container, rerender } = render(<VirtualPedalArtwork pedal={template} />);
    expect(container.querySelector('img')?.getAttribute('src')).toContain(`${slug}-168.png`);
    rerender(<VirtualPedalArtwork pedal={template} interactive previewParameters={{ tonic: 11, mode: 5, interval: -7, voice_1_interval: -7 }} />);
    expect(screen.getByText('G#')).toBeTruthy();
    expect(screen.getByText('Minor')).toBeTruthy();
    expect(screen.getByText('-12')).toBeTruthy();
    expect(container.querySelector<HTMLElement>('[data-pedal-control-layer="tonic"]')?.style.transform).toBe('rotate(135deg)');
  });

  it('labels saved second, fourth and sixth slots as compound intervals on every voice', async () => {
    const keys = dual ? ['voice_1_interval', 'voice_2_interval'] : ['interval'];
    const { container, rerender } = render(<VirtualPedalArtwork pedal={template} interactive />);
    for (const [slot, label] of [[-5,'↓13th'],[-3,'↓11th'],[-1,'↓9th'],[1,'↑9th'],[3,'↑11th'],[5,'↑13th']] as const) {
      const parameters = Object.fromEntries(keys.map((key) => [key, slot]));
      const [restored] = hydrateVirtualStack([{ name, parameters }]);
      expect(restored.parameters).toMatchObject(parameters);
      rerender(<VirtualPedalArtwork pedal={template} interactive previewParameters={parameters} />);
      for (const key of keys) {
        expect(harmoniserValueFormatter(template, key)?.(slot)).toBe(label);
        expect(screen.getAllByText(label).length).toBeGreaterThan(0);
      }
    }
    expect(container.querySelector('svg')).toBeNull();
  });

  it('edits every control from VirtualLoopEditor and routes the correct instance and key', async () => {
    const onChange = vi.fn();
    const onToggle = vi.fn();
    const pedal = { ...template, instanceId: `${slug}-1`, enabled: true };
    render(<VirtualLoopEditor
      virtualLoop1Stack={[pedal]} virtualLoop2Stack={[]} virtualLoop1Enabled virtualLoop2Enabled
      onClose={vi.fn()} onUpdateLoop1Stack={vi.fn()} onUpdateLoop2Stack={vi.fn()}
      onLoop1EnabledChange={vi.fn()} onLoop2EnabledChange={vi.fn()}
      onLoop1ParameterChange={onChange} onLoop2ParameterChange={vi.fn()}
      onLoop1NamFileChange={vi.fn(async () => null)} onLoop2NamFileChange={vi.fn(async () => null)}
      onLoop1AmpStageChange={vi.fn(async () => null)} onLoop2AmpStageChange={vi.fn(async () => null)}
      onLoop1AmpStageStatusRefresh={vi.fn(async () => null)} onLoop2AmpStageStatusRefresh={vi.fn(async () => null)}
      onLoop1TogglePedalEnabled={onToggle} onLoop2TogglePedalEnabled={vi.fn()}
      virtualLibrary={[template]} theme={DEFAULT_APP_THEME} renderNavigation={() => null}
    />);
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`^Expand ${name}; drag`) }));
    expect(screen.getByRole('slider', { name: 'Tonic' }).getAttribute('aria-valuetext')).toBe('C');
    expect(screen.getByRole('slider', { name: 'Mode' }).getAttribute('aria-valuetext')).toBe('Major');
    for (const definition of template.parameterDefs!.filter(parameter => parameter.key !== 'bass_mode')) {
      const slider = screen.getByRole('slider', { name: definition.label });
      fireEvent.keyDown(slider, { key: 'ArrowUp' });
      expect(onChange.mock.lastCall?.slice(0, 2)).toEqual([pedal.instanceId, definition.key]);
    }
    fireEvent.click(screen.getByRole('switch', { name: 'Bass mode' }));
    expect(onChange.mock.lastCall).toEqual([pedal.instanceId, 'bass_mode', 1]);
    fireEvent.click(screen.getByRole('button', { name: `Bypass ${name}` }));
    expect(onToggle).toHaveBeenCalledWith(pedal.instanceId, false);
  });
});
