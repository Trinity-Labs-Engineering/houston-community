import { describe, expect, it } from 'vitest';
import {
  isMidiClockParameter,
  midiClockParameterValue,
} from '../../src/components/views/VirtualLoopEditor';

describe('isMidiClockParameter', () => {
  it('allows tempo controls and rejects ordinary pots', () => {
    expect(isMidiClockParameter({ key: 'delay.bpm', label: 'BPM', pot_type: 'Tap Pot' })).toBe(true);
    expect(isMidiClockParameter({ key: 'lfo.rate', label: 'Rate', pot_type: 'Pot' })).toBe(true);
    expect(isMidiClockParameter({ key: 'feedback', label: 'Feedback', pot_type: 'Pot' })).toBe(false);
  });

  it('applies the selected clock multiplier, step, and parameter bounds', () => {
    const parameter = { min: 24, max: 360, step: 1, pot_type: 'Tap Pot' };
    expect(midiClockParameterValue(parameter, 90.2, 2)).toBe(180);
    expect(midiClockParameterValue(parameter, 120, 4)).toBe(360);
    expect(midiClockParameterValue(parameter, 200, 4)).toBe(200);
    expect(midiClockParameterValue(parameter, 361, 1)).toBeNull();
  });
});
