import { describe, expect, it } from 'vitest';

import {
  organiseVirtualPedalLibrary,
  pedalFocusTitle,
  VIRTUAL_PEDALS,
} from '../../src/lib/presetPedalCatalog';
import { isVirtualPedalDrawerVisible } from '../../src/lib/virtualPedalCategories';

function visibleNames(category: string): string[] {
  return VIRTUAL_PEDALS
    .filter((pedal) => pedal.type === category && isVirtualPedalDrawerVisible(pedal))
    .map((pedal) => pedal.name);
}

describe('virtual pedal drawer organisation', () => {
  it('uses the nine artwork names only on their matching focus pages', () => {
    for (const [oldName, title] of Object.entries({
      'Mouse Drive': 'Cat Drive', 'OCD Drive': 'ADHD Drive', 'Yen Drive': 'Clumble',
      Flapjack: 'Hot Food', 'Klon Centaur': 'NotNotAKlon', 'Tube Screamer': 'Trinity Screamer',
      'JCM800 Preamp': '800 Drive', 'Big Muff Pi': 'Big Fuzz', 'Bias Fuzz': 'Fuzz Shop',
    })) {
      const pedal = VIRTUAL_PEDALS.find(entry => entry.name === oldName)!;
      expect(pedalFocusTitle(pedal)).toBe(title);
      expect(pedalFocusTitle({ ...pedal, name: 'my drive' })).toBe('my drive');
    }
  });

  it('hides retired drawer IDs in both catalogues while retaining archived templates', () => {
    for (const id of ['audition_percolator_alternate', 'virtual_capo', 'mod-virtual-capo',
      'fuzz-harmonic-percolator-alternate', 'audition_muff_1', 'fuzz-muff-laboratory-4-stages']) {
      expect(isVirtualPedalDrawerVisible({ id, name: id })).toBe(false);
    }
    expect(isVirtualPedalDrawerVisible({ id: 'neural-nam', name: 'Virtual Capo' })).toBe(true);
    expect(VIRTUAL_PEDALS.some(p => p.id === 'virtual_capo')).toBe(true);
  });

  it('keeps Gain at the end of Boost and reverses the remaining Drive pedals', () => {
    expect(visibleNames('boost')).toEqual([
      'Linear Power Booster',
      'EHX Hogsfoot',
      'EHX Mole',
      'High Freq Booster I',
      'High Freq Booster II',
      'Rangemaster',
      'Gain',
    ]);
    expect(visibleNames('drive')).toEqual([
      'OCD Drive',
      'Yen Drive',
      'Flapjack',
      'Klon Centaur',
      'Tube Screamer',
      'Bit-Crusher',
      'B-Boom',
      'A-Clipper',
      'JCM800 Preamp',
    ]);
  });

  it('re-homes Astrofuzz and Mouse Drive in Distortion', () => {
    expect(visibleNames('dist')).toEqual([
      'El-Distortion',
      'MXR Distortion',
      'Astrofuzz',
      'Mouse Drive',
    ]);
    expect(visibleNames('drive')).not.toContain('Astrofuzz');
    expect(visibleNames('drive')).not.toContain('Mouse Drive');
  });

  it('keeps the preferred Fuzz pedals first and the requested groups at the end', () => {
    expect(visibleNames('fuzz')).toEqual([
      'Axface',
      'B-Fuzz',
      'Fuzz Freak',
      'Fuzz Master',
      'Big Muff Pi',
      'Bias Fuzz',
      'Fuzz Machine',
      'Harmonic Percolator — Stock',
      'Foxey Lady',
      'Fuzzface',
      'Fuzzface-FM',
      'Fuzzface-RM',
      'Fuzz Drive',
      'Ruiner',
      'Sustainer',
    ]);
  });

  it('groups Modulation as Univibe, Ring Mod, Tremolo, Chorus, Phaser, then Flanger', () => {
    expect(visibleNames('mod')).toEqual([
      'Mono Univibe',
      'Ring Modulator',
      'Tremolo',
      'Harmonic Tremolo',
      'Mono Chorus',
      'Mono Phaser',
      'Phase 90',
      'Mono Flanger',
      'Mono Flanger Plus',
      'Modulation Capture',
    ]);
  });

  it('restores the same canonical sequence for All and runtime library refreshes', () => {
    const reversedRuntimeLibrary = [...VIRTUAL_PEDALS]
      .reverse()
      .map((pedal) => pedal.name === 'Astrofuzz'
        ? { ...pedal, type: 'drive', color: '#000000' }
        : { ...pedal });
    const organised = organiseVirtualPedalLibrary(reversedRuntimeLibrary);

    expect(organised.map((pedal) => pedal.name)).toEqual(VIRTUAL_PEDALS.map((pedal) => pedal.name));
    expect(organised.find((pedal) => pedal.name === 'Astrofuzz')).toMatchObject({
      type: 'dist',
      color: VIRTUAL_PEDALS.find((pedal) => pedal.name === 'Astrofuzz')?.color,
    });
  });
});
