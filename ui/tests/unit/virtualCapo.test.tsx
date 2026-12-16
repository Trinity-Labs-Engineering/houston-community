import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { VIRTUAL_PEDALS } from '../../src/lib/presetPedalCatalog';
import { hydrateVirtualStack } from '../../src/lib/presetEditorState';
import { pedalPotValueFormatter } from '../../src/lib/potValueDisplay';
import { VirtualPedalArtwork, virtualPedalControlPlacements } from '../../src/components/views/models/pedals/VirtualPedalArtwork';

describe('Virtual Capo', () => {
  const template = VIRTUAL_PEDALS.find(pedal => pedal.name === 'Virtual Capo')!;

  it('provides whole-semitone transposition and preserves the instrument and expression assignment', () => {
    expect(template.id).toBe('virtual_capo');
    expect(template.type).toBe('pitch');
    expect(template.parameters).toEqual({ semitone: 2, bass_mode: 0 });
    expect(template.parameterDefs?.map(p => [p.key, p.min, p.max])).toEqual([
      ['semitone', -12, 12], ['bass_mode', 0, 1],
    ]);
    expect(template.parameterDefs?.find(p => p.key === 'semitone')?.step).toBe(1);
    expect(template.parameterDefs?.find(p => p.key === 'bass_mode')?.pot_type).toBe('Toggle');
    const metadata = { expression_assignments: { semitone: { pedal: 1, minimum: -7, maximum: 7 } } };
    const [restored] = hydrateVirtualStack([{ name: 'Virtual Capo', parameters: { semitone: -7, bass_mode: 1 }, metadata }]);
    expect(restored.parameters).toEqual({ semitone: -7, bass_mode: 1 });
    expect(restored.metadata?.expression_assignments).toEqual(metadata.expression_assignments);
    const definition = template.parameterDefs!.find(p => p.key === 'semitone')!;
    const formatter = pedalPotValueFormatter(template, { ...definition, label: 'Transpose' }, true);
    expect([-7, 0, 2].map(formatter)).toEqual(['-7 st', '0 st', '+2 st']);
  });

  it('shows one playable transpose knob and a signed pitch readout', () => {
    expect(virtualPedalControlPlacements(template).map(p => p.parameterKey)).toEqual(['semitone']);
    const { container, rerender } = render(<VirtualPedalArtwork pedal={template} interactive previewParameters={{ semitone: -12 }} />);
    expect(container.querySelector('[data-virtual-pedal-renderer="virtual-capo"]')).not.toBeNull();
    expect(container.querySelector('[data-pedal-control-layer="semitone"]')?.getAttribute('transform')).toBe('rotate(-135 84 96)');
    expect(container.textContent).toContain('-12');
    rerender(<VirtualPedalArtwork pedal={template} interactive previewParameters={{ semitone: 12 }} />);
    expect(container.querySelector('[data-pedal-control-layer="semitone"]')?.getAttribute('transform')).toBe('rotate(135 84 96)');
    expect(container.textContent).toContain('+12');
  });
});
