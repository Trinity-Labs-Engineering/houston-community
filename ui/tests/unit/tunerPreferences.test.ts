import { describe, expect, it } from 'vitest';

import {
  DEFAULT_TUNER_PREFERENCES,
  sanitiseTunerPreferences,
  stepTunerModel,
  tunerModelLabel,
} from '../../src/lib/tunerPreferences';

describe('tuner preferences', () => {
  it('defaults to the Contex tuner model', () => {
    expect(DEFAULT_TUNER_PREFERENCES.model).toBe('contex');
    expect(sanitiseTunerPreferences({ mode: 'classic' })).toEqual({ mode: 'classic', model: 'contex' });
  });

  it('retains the selected Contex and Helike models', () => {
    expect(sanitiseTunerPreferences({ mode: 'fullscreen', model: 'contex' })).toEqual({ mode: 'fullscreen', model: 'contex' });
    expect(sanitiseTunerPreferences({ mode: 'classic', model: 'helike' })).toEqual({ mode: 'classic', model: 'helike' });
  });

  it('cycles model selection in both directions', () => {
    expect(stepTunerModel('classic', 1)).toBe('contex');
    expect(stepTunerModel('classic', -1)).toBe('helike');
    expect(tunerModelLabel('helike')).toBe('Helike');
  });
});
