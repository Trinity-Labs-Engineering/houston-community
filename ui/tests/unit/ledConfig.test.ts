import { describe, expect, it } from 'vitest';
import {
  averagePresetColorHex,
  defaultLedConfig,
  resolveMenuLedHex,
  resolveStandardLedHex,
  sanitiseLedConfig,
} from '../../src/lib/ledConfig';

describe('LED colour configuration', () => {
  it('keeps the fifth preset magenta while using charcoal for menu Exit', () => {
    expect(defaultLedConfig().switches[4].standardColor).toBe('#FF00FF');
    expect(defaultLedConfig().switches[4].menuColor).toBe('#121212');
    const config = sanitiseLedConfig({ switches: Array.from({ length: 5 }, () => ({ standardColor: '#826AED', menuColor: '#826AED' })) });
    expect(config.switches[4].standardColor).toBe('#FF00FF');
    expect(config.switches[4].menuColor).toBe('#121212');
  });

  it('preserves arbitrary preset hex colours without reducing them to named LED colours', () => {
    const switchConfig = defaultLedConfig().switches[0];

    expect(resolveStandardLedHex(switchConfig, '#BADA55')).toBe('#BADA55');
    expect(resolveStandardLedHex(switchConfig, '#E63946')).toBe('#E63946');
  });

  it('migrates legacy named custom colours to canonical hex values', () => {
    const config = sanitiseLedConfig({
      switches: [{
        standardMode: 'custom',
        standardColor: 'red',
        menuMode: 'custom',
        menuColor: 'purple',
      }],
    });

    expect(config.switches[0].standardColor).toBe('#FF0000');
    expect(config.switches[0].menuColor).toBe('#8000FF');
  });

  it('keeps arbitrary custom standard and menu colours exact', () => {
    const config = sanitiseLedConfig({
      switches: [{
        standardMode: 'custom',
        standardColor: '#123abc',
        menuMode: 'custom',
        menuColor: '#fedcba',
      }],
    });

    expect(resolveStandardLedHex(config.switches[0], '#FFFFFF')).toBe('#123ABC');
    expect(resolveMenuLedHex(config.switches[0], '#FFFFFF')).toBe('#FEDCBA');
  });

  it('uses each switch fallback colour when no preset occupies the slot', () => {
    const switchConfig = {
      ...defaultLedConfig().switches[0],
      standardColor: '#123ABC',
    };

    expect(resolveStandardLedHex(switchConfig, undefined)).toBe('#123ABC');
  });

  it('averages legacy gradients in full RGB instead of quantising them', () => {
    expect(averagePresetColorHex('from-[#E63946] to-[#0EA5E9]', 'orange')).toBe('#7A6F98');
  });

  it('defaults and bounds the persisted global white balance', () => {
    expect(defaultLedConfig().whiteBalance).toEqual({ red: 32, green: 32, blue: 32 });
    expect(sanitiseLedConfig({
      whiteBalance: { red: -1, green: 48.6, blue: 999 },
    }).whiteBalance).toEqual({ red: 0, green: 49, blue: 255 });
  });
});
