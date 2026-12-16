import { describe, expect, it } from 'vitest';
import { potValueFormatter, pedalPotValueFormatter } from '../../src/lib/potValueDisplay';
import type { Pedal } from '../../src/components/views/models/virtual-stack/types';

describe('pot display scales', () => {
  it.each(['Gain', 'Volume', 'Drive', 'Tone', 'Bass', 'Mid', 'Treble', 'Presence', 'Feedback', 'Depth', 'Level (dB)'])('shows %s on a 0–10 scale', label => {
    const format = potValueFormatter({ label, min: -60, max: 20 });
    expect([-60, -20, 20].map(format)).toEqual(['0.0', '5.0', '10.0']);
  });

  it.each(['Mix', 'Wet/Dry', 'Dry/Wet', 'A/B Mix', 'Wet', 'Dry', 'Percent'])('shows %s as a percentage', label => {
    expect(potValueFormatter({ label, min: 0, max: 1 })(0.4)).toBe('40%');
    expect(potValueFormatter({ label, min: 0, max: 100 })(40)).toBe('40%');
  });

  it.each(['BPM', 'Rate (Hz)', 'Frequency', 'Pitch', 'Detune', 'Attack (ms)', 'Predelay (ms)', 'Decay (s)', 'Q', 'Ratio'])('keeps exact %s values', label => {
    expect(potValueFormatter({ label, min: 0, max: 2000 })(123.45)).toBe('123.45');
  });

  it('uses DSP identity when a physical parameter has a custom label', () => {
    expect(potValueFormatter({ label: 'Modulation', gtxName: 'effect.rate', min: 0, max: 10 })(2)).toBe('2');
    expect(potValueFormatter({ label: 'Balance', gtx_name: 'effect.wet_dry', min: 0, max: 1 })(0.25)).toBe('25%');
  });

  it.each([
    ['Gain', 0, 1, 0.531, '5'],
    ['Mix', 0, 1, 0.4176, '42%'],
    ['Tempo', 24, 360, 118.67, '119 BPM'],
    ['Highpass', 20, 20000, 120.49, '120 Hz'],
    ['Rate (Hz)', 0.1, 10, 0.503, '0.5 Hz'],
    ['Predelay (ms)', 0, 100, 25.13, '25 ms'],
    ['Decay (s)', 0.2, 10, 2.001, '2 s'],
    ['Level (dB)', -20, 20, -3.1, '-3 dB'],
  ] as const)('formats %s for the focus readout', (label, min, max, value, expected) => {
    expect(potValueFormatter({ label, min, max }, true)(value)).toBe(expected);
  });

  it('distinguishes tone-shaping Attack and Voice knobs from physical quantities', () => {
    expect(potValueFormatter({ label: 'Attack', gtx_name: 'axface.Attack', min: 0.4, max: 0.8 })(0.6)).toBe('5.0');
    expect(potValueFormatter({ label: 'Voice', gtx_name: 'audition_yen.voice', min: 0, max: 1 })(0.5)).toBe('5.0');
    expect(potValueFormatter({ label: 'Decay', gtx_name: 'plate_reverb.decay', min: 0.1, max: 0.95 })(0.95)).toBe('10.0');
  });

  it('clamps display values and handles fixed and reversed native ranges', () => {
    const format = potValueFormatter({ label: 'Gain', min: -20, max: 20 });
    expect(format(-50)).toBe('0.0');
    expect(format(100)).toBe('10.0');
    expect(potValueFormatter({ label: 'Gain', min: 1, max: 1 })(1)).toBe('0.0');
    expect(potValueFormatter({ label: 'Gain', min: 20, max: -20 })(20)).toBe('0.0');
  });

  it.each([
    ['Wet/Dry', -1, 1, 0],
    ['Mix', 0, 1, 0.5],
    ['A/B Mix', 0, 100, 50],
    ['Wet', 0, 50, 25],
  ] as const)('shows %s as a percentage of its native range', (label, min, max, value) => {
    const format = potValueFormatter({ label, min, max });
    expect(format(min)).toBe('0%');
    expect(format(value)).toBe('50%');
    expect(format(max)).toBe('100%');
  });

  it('preserves musical choices while harmoniser mix and levels use the standard scales', () => {
    const defs = ['tonic', 'mode', 'voice1', 'mix', 'dry'].map(key => ({ key, label: key, gtx_name: `dual_harmoniser.${key}`, min: 0, max: key === 'dry' ? 50 : 100 }));
    const pedal = { parameterDefs: defs } as Pedal;
    const format = (key: string, value: number) => pedalPotValueFormatter(pedal, defs.find(d => d.key === key)!)(value);
    expect(format('tonic', 0)).toBe('A');
    expect(format('mode', 0)).toBe('Major');
    expect(format('voice1', 0)).toBe('-');
    expect(format('mix', 50)).toBe('50%');
    expect(format('dry', 25)).toBe('50%');
  });
});
