import { describe, expect, it } from 'vitest';
import {
  isShippableVirtualPedalCategory,
  isVirtualPedalDrawerVisible,
  virtualPedalCategoryLabel,
  virtualPedalCategoryId,
} from '../../src/lib/virtualPedalCategories';

describe('virtual pedal categories', () => {
  it('uses complete, presentation-ready drawer labels', () => {
    expect(virtualPedalCategoryLabel('dist')).toBe('Distortion');
    expect(virtualPedalCategoryLabel('comp')).toBe('Compression');
    expect(virtualPedalCategoryLabel('mod')).toBe('Modulation');
    expect(virtualPedalCategoryLabel('pitch')).toBe('Pitch');
    expect(virtualPedalCategoryLabel('eq')).toBe('EQ');
    expect(virtualPedalCategoryLabel('gate')).toBe('Gate');
    expect(virtualPedalCategoryLabel('multi_word-effect')).toBe('Multi Word Effect');
  });

  it('groups Noise Gate under Gate without changing its runtime type', () => {
    const pedal = { name: 'Noise Gate', type: 'comp' };
    expect(virtualPedalCategoryId(pedal)).toBe('gate');
    expect(pedal.type).toBe('comp');
    expect(virtualPedalCategoryId({ name: 'Studio Compressor', type: 'comp' })).toBe('comp');
  });

  it('marks Rig as non-shipping regardless of token casing', () => {
    expect(isShippableVirtualPedalCategory('rig')).toBe(false);
    expect(isShippableVirtualPedalCategory(' RIG ')).toBe(false);
    expect(isShippableVirtualPedalCategory('drive')).toBe(true);
  });

  it('hides removed Guitarix effects from virtual pedal drawers', () => {
    for (const name of [
      'Buffer Booster',
      'DS-1',
      'Overdrive',
      'Muff',
      'Buzz',
      'Hornet',
      'Scream',
    ]) {
      expect(isVirtualPedalDrawerVisible({ name })).toBe(false);
    }

    expect(isVirtualPedalDrawerVisible({ name: 'Tube Screamer' })).toBe(true);
    expect(isVirtualPedalDrawerVisible({ name: 'Big Muff Pi' })).toBe(true);
  });
});
