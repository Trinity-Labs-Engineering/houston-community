import { describe, expect, it } from 'vitest';
import { activePresetPulseFrame, activePresetPulseLed, activePresetPulseRgb, ACTIVE_PRESET_PULSE_PERIOD_MS } from '../../src/lib/activePresetPulse';

describe('active preset white blink', () => {
  it('switches cleanly between full white and off', () => {
    expect(activePresetPulseRgb(0)).toEqual([255, 255, 255]);
    expect(activePresetPulseRgb(799)).toEqual([255, 255, 255]);
    expect(activePresetPulseRgb(800)).toEqual([0, 0, 0]);
    expect(activePresetPulseRgb(1599)).toEqual([0, 0, 0]);
    expect(activePresetPulseRgb(ACTIVE_PRESET_PULSE_PERIOD_MS)).toEqual([255, 255, 255]);
    for (let time = 0; time < 4000; time += 100) {
      const [r, g, b] = activePresetPulseRgb(time);
      expect([0, 255]).toContain(r);
      expect(r).toBe(g); expect(g).toBe(b);
    }
  });
  it('only pulses the active slot in all mode, yielding to menus and temporary displays', () => {
    expect(activePresetPulseLed(5, true, false, false, true)).toBe(5);
    expect(activePresetPulseLed(2, true, false, false, true)).toBe(2);
    expect(activePresetPulseLed(null, true, false, false, true)).toBeNull();
    expect(activePresetPulseLed(5, false, false, false, true)).toBeNull();
    expect(activePresetPulseLed(5, true, true, false, true)).toBeNull();
    expect(activePresetPulseLed(5, true, false, true, true)).toBeNull();
    expect(activePresetPulseLed(5, true, false, false, false)).toBeNull();
  });
});


describe('fixed-speed active preset blink', () => {
  it('uses the same 1.6 second cycle regardless of external clock activity', () => {
    expect(activePresetPulseFrame(0, 0)).toEqual({ rgb: [255, 255, 255], intervalMs: 800 });
    expect(activePresetPulseFrame(400, 0)).toEqual({ rgb: [255, 255, 255], intervalMs: 400 });
    expect(activePresetPulseFrame(800, 0)).toEqual({ rgb: [0, 0, 0], intervalMs: 800 });
    expect(activePresetPulseFrame(1101, 0)).toEqual({ rgb: [0, 0, 0], intervalMs: 499 });
  });
});
