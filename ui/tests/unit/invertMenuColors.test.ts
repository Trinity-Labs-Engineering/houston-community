import { describe, expect, it } from 'vitest';
import { INVERT_MENU_COLORS } from '../../src/lib/invertMenuColors';
import { defaultLedConfig, sanitiseLedConfig, resolveMenuLedHex } from '../../src/lib/ledConfig';
import { jamShiftPresentation } from '../../src/components/views/models/presets/jamShiftPresentation';

const colors = ['#E63946', '#3B82F6', '#00C46E', '#EAB308', '#121212'];

describe('invert menu screen and LED colours', () => {
  it('uses matching red, blue, green, yellow and charcoal defaults', () => {
    const config = defaultLedConfig();
    Object.keys(INVERT_MENU_COLORS).forEach((action, index) => {
      expect(jamShiftPresentation(action).accentColor).toBe(colors[index]);
      expect(resolveMenuLedHex(config.switches[index], '#123456')).toBe(colors[index]);
    });
  });

  it.each([
    ['#E63946', '#F15025', '#00C46E', '#0EA5E9', '#826AED'],
    ['#E63946', '#F15025', '#00C46E', '#0EA5E9', '#FF00FF'],
    ['red', 'orange', 'green', 'blue', 'purple'],
  ])('migrates existing default menu colours (%s)', (...oldColors) => {
    const config = sanitiseLedConfig({ switches: oldColors.map(menuColor => ({ menuMode: 'custom', menuColor })) });
    expect(config.switches.map(entry => entry.menuColor)).toEqual(colors);
    expect(sanitiseLedConfig(config)).toEqual(config);
  });

  it('upgrades version-one defaults without overwriting customised menu LEDs', () => {
    const previous = ['#00C46E', '#0EA5E9', '#EAB308', '#E63946', '#FF00FF'];
    const raw = { menuDefaultsVersion: 1, switches: previous.map(menuColor => ({ menuMode: 'custom', menuColor })) };
    expect(sanitiseLedConfig(raw).switches.map(entry => entry.menuColor)).toEqual(colors);
    raw.switches[1].menuColor = '#123456';
    expect(sanitiseLedConfig(raw).switches[1].menuColor).toBe('#123456');
    expect(sanitiseLedConfig(sanitiseLedConfig(raw))).toEqual(sanitiseLedConfig(raw));
  });

  it('allows a migrated device to choose a former default as a custom colour', () => {
    const config = defaultLedConfig();
    config.switches[0].menuColor = '#E63946';
    expect(sanitiseLedConfig(config).switches[0].menuColor).toBe('#E63946');
  });

  it('preserves custom colours and the explicit match-standard option', () => {
    const config = sanitiseLedConfig({ switches: [
      { menuMode: 'custom', menuColor: '#123456', standardColor: '#ABCDEF', standardMode: 'custom' },
      { menuMode: 'match-standard' },
    ] });
    expect(resolveMenuLedHex(config.switches[0], '#FFFFFF')).toBe('#123456');
    expect(config.switches[0].standardColor).toBe('#ABCDEF');
    expect(resolveMenuLedHex(config.switches[1], '#FEDCBA')).toBe('#FEDCBA');
  });
});
