import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { VIRTUAL_PEDALS } from '../../src/lib/presetPedalCatalog';
import { auditionValueFormatter } from '../../src/lib/auditionControls';
import {
  VirtualPedalArtwork,
  virtualPedalArtworkSlug,
  virtualPedalParameterCount,
} from '../../src/components/views/models/pedals/VirtualPedalArtwork';

const curatedNames = [
  'Bias Fuzz',
  'Mouse Drive',
  'Yen Drive',
  'Fuzz Machine',
  'Flapjack',
  'OCD Drive',
  'Muff Laboratory — 1 Stage',
  'Muff Laboratory — 2 Stages',
  'Muff Laboratory — 3 Stages',
  'Muff Laboratory — 4 Stages',
  'Harmonic Percolator — Stock',
  'Harmonic Percolator — Alternate',
];

describe('Curated Guitarix effects', () => {
  it('shows curated pedals in their shipped categories with pedal artwork', () => {
    expect(VIRTUAL_PEDALS.some((pedal) => pedal.type === 'audition')).toBe(false);
    for (const name of curatedNames) {
      const pedal = VIRTUAL_PEDALS.find((entry) => entry.name === name)!;
      expect(pedal, name).toBeDefined();
      expect(['drive', 'fuzz', 'dist']).toContain(pedal.type);
      const slug = virtualPedalArtworkSlug(pedal);
      expect(slug, name).not.toBeNull();
      const { container, unmount } = render(<VirtualPedalArtwork pedal={pedal} />);
      expect(container.querySelector('img')?.getAttribute('src')).toContain(`${slug}-168.png`);
      unmount();
    }
  });

  it('fixes each Muff stage and hides the stage control', () => {
    for (let stage = 1; stage <= 4; stage += 1) {
      const pedal = VIRTUAL_PEDALS.find((entry) => entry.id === `audition_muff_${stage}`)!;
      const stageDefinition = pedal.parameterDefs!.find((definition) => definition.key === 'stages')!;
      expect(stageDefinition.hidden).toBe(true);
      expect(pedal.parameters!.stages).toBe(stage);
      expect(virtualPedalParameterCount(pedal)).toBe(pedal.parameterDefs!.length - 1);
    }
  });

  it('preserves each saved Percolator default and exposes Mode and Clipping', () => {
    for (const [id, version] of [['audition_percolator_stock', 0], ['audition_percolator_alternate', 1]] as const) {
      const pedal = VIRTUAL_PEDALS.find((entry) => entry.id === id)!;
      expect(pedal.parameterDefs!.find((definition) => definition.key === 'version')?.hidden).not.toBe(true);
      expect(pedal.parameters!.version).toBe(version);
      expect(pedal.parameterDefs!.find((definition) => definition.key === 'clipping')?.hidden).not.toBe(true);
      expect(virtualPedalParameterCount(pedal)).toBe(4);
    }
  });

  it('retains stepped-control labels after removing the Audition category', () => {
    const machine = VIRTUAL_PEDALS.find((pedal) => pedal.id === 'audition_fuzz_machine')!;
    expect(auditionValueFormatter(machine, 'mode')!(0)).toBe('1.5');
    expect(auditionValueFormatter(machine, 'mode')!(1)).toBe('2');
    const muff = VIRTUAL_PEDALS.find((pedal) => pedal.id === 'audition_muff_1')!;
    expect(auditionValueFormatter(muff, 'voicing')!(3)).toBe('Russian');
    const ocd = VIRTUAL_PEDALS.find((pedal) => pedal.id === 'audition_ocd')!;
    expect(auditionValueFormatter(ocd, 'hp')!(0)).toBe('LP');
    expect(auditionValueFormatter(ocd, 'hp')!(1)).toBe('HP');
  });

  it('does not expose rejected candidates or retired Houston effects', () => {
    const names = new Set(VIRTUAL_PEDALS.map((pedal) => pedal.name));
    for (const name of [
      'Tone Machine', 'Super-Fuzz', 'Tone King', 'CST-BT1', 'Distortion MK2',
      'Thick Distortion', 'Cover-D', 'Baxandall',
    ]) expect(names.has(name), name).toBe(false);
  });
});
