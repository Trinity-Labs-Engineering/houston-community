import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { VIRTUAL_PEDALS } from '../../src/lib/presetPedalCatalog';
import { hydrateVirtualStack } from '../../src/lib/presetEditorState';
import { repairDigitalDelayDefaults } from '../../src/lib/digitalDelayDefaults';
import { VirtualPedalArtwork, virtualPedalControlPlacements, virtualPedalArtworkSlug } from '../../src/components/views/models/pedals/VirtualPedalArtwork';

describe('Digital Delay filter defaults', () => {
  it('uses the DSP defaults instead of range midpoints', () => {
    const delay = VIRTUAL_PEDALS.find((pedal) => pedal.name === 'Digital Delay')!;
    expect(delay.parameters).toMatchObject({ bpm: 120, feedback: 50, highpass: 120, lowpass: 12000, level: 50 });
  });
  it('repairs existing compact presets and leaves custom filters alone', () => {
    for (const [highpass, lowpass, expectedHigh, expectedLow] of [[10010, 10010, 120, 12000], [100, 5000, 100, 5000], [10010, 15000, 10010, 15000]]) {
      const [pedal] = hydrateVirtualStack([{ name: 'Digital Delay', parameters: { highpass, lowpass } }]);
      expect(pedal.parameters).toMatchObject({ highpass: expectedHigh, lowpass: expectedLow });
      expect(repairDigitalDelayDefaults(pedal.parameterDefs, pedal.parameters!)).toEqual(pedal.parameters);
    }
  });
});

describe('Dual Pitch', () => {
  it('groups pitch-based effects into the Pitch library category', () => {
    const pitchEffects = VIRTUAL_PEDALS.filter((pedal) => pedal.type === 'pitch').map((pedal) => pedal.name);

    expect(pitchEffects).toEqual([
      'Pitch Shift',
      'Dual Pitch',
      'Harmoniser',
      'Dual Harmoniser',
      'Virtual Capo',
    ]);
  });

  it('restores the voice controls and instrument mode alongside the existing pitch shifter', () => {
    expect(VIRTUAL_PEDALS.find((pedal) => pedal.name === 'Pitch Shift')).toBeTruthy();
    const pedal = VIRTUAL_PEDALS.find((pedal) => pedal.name === 'Dual Pitch')!;
    expect(pedal.parameterDefs?.map(({ key, min, max }) => [key, min, max])).toEqual([
      ['voice1', -12, 12], ['voice2', -12, 12], ['level1', 0, 100], ['level2', 0, 100], ['dry', 0, 100], ['bass_mode', 0, 1],
    ]);
    expect(virtualPedalArtworkSlug(pedal)).toBe('dual-pitch');
    expect(virtualPedalControlPlacements(pedal).map(({ parameterKey }) => parameterKey)).toEqual(['voice1', 'voice2', 'level1', 'level2', 'dry']);
    const parameters = { voice1: -7, voice2: 5, level1: 0, level2: 100, dry: 30, bass_mode: 1 };
    const metadata = { expression_assignments: { level1: { pedal: 1, minimum: 0, maximum: 100 } } };
    const [restored] = hydrateVirtualStack([{ name: 'Dual Pitch', parameters, metadata }]);
    expect(restored.parameters).toEqual(parameters);
    expect(restored.metadata?.expression_assignments).toEqual(metadata.expression_assignments);
  });
  it('migrates the parameter keys emitted by older backend catalogs', () => {
    const [restored] = hydrateVirtualStack([{
      name: 'Dual Pitch',
      parameters: { voice_1: -3, voice_2: 4, v1_level: 64, v2_level: 37, dry: 9 },
    }]);
    expect(restored.parameters).toEqual({ voice1: -3, voice2: 4, level1: 64, level2: 37, dry: 9, bass_mode: 0 });
  });
  it('loads the new thumbnail and independently rotates every knob layer', () => {
    const pedal = VIRTUAL_PEDALS.find((pedal) => pedal.name === 'Dual Pitch')!;
    const { container, rerender } = render(<VirtualPedalArtwork pedal={pedal} />);
    expect(container.querySelector('img')?.getAttribute('src')).toContain('dual-pitch-168.png');
    rerender(<VirtualPedalArtwork pedal={pedal} interactive previewParameters={{ voice1: -12, voice2: 12, level1: 0, level2: 100, dry: 50 }} />);
    for (const [key, angle] of [['voice1', -135], ['voice2', 135], ['level1', -135], ['level2', 135], ['dry', 0]]) {
      expect(container.querySelector<HTMLElement>(`[data-pedal-control-layer="${key}"]`)?.style.transform).toBe(`rotate(${angle}deg)`);
    }
  });
});
