import { describe, expect, it, vi } from 'vitest';
import {
  defaultColorPaletteConfig,
  loadColorPaletteConfig,
  COLOR_PALETTE_STORAGE_KEY,
  normaliseHexColor,
  normalisePresetColor,
  paletteColor,
  virtualPedalCategoryIndex,
} from '../../src/lib/colorPalettes';

describe('color palettes', () => {
  it('loads device colours for preset defaults and navigation LEDs', async () => {
    const palette = ['#112233', '#FFFFFF', '#00C46E', '#112233', '#FF00FF'];
    vi.resetModules();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ palette }) }));
    try {
      const colors = await import('../../src/lib/colorPalettes');
      await colors.initialiseDevicePalette();
      expect(colors.useColorPaletteConfig().preset).toEqual(palette);
      expect(colors.presetSurfaceStyle('#FFFFFF').color).toBe('#000000');
      expect(colors.paletteColor('preset', 0)).toBe('#112233');
      expect(colors.paletteColor('song', 0)).toBe('#E63946');
      const { LAUNCHPAD_FOOTSWITCH_LEDS } = await import('../../src/lib/launchpadFootswitchColors');
      expect(LAUNCHPAD_FOOTSWITCH_LEDS.map(led => led.rgb)).toEqual([
        [17, 34, 51], [255, 255, 255], [0, 196, 110], [17, 34, 51], [255, 0, 255],
      ]);
    } finally {
      vi.unstubAllGlobals();
      vi.resetModules();
    }
  });

  it('adapts existing colours without changing saved preset values or dimming the fifth LED', async () => {
    const palette = ['#FFFFFF', '#BFBFBF', '#808080', '#404040', '#000000'];
    vi.resetModules();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ palette, paletteMode: 'greyscale' }) }));
    try {
      const colors = await import('../../src/lib/colorPalettes');
      await colors.initialiseDevicePalette();
      expect(colors.presetSurfaceStyle('#FFFFFF').color).toBe('#000000');
      expect(colors.presetSurfaceStyle('#000000').color).toBe('#ffffff');
      expect(colors.presetDisplayColor('#FF00FF')).toBe('#000000');
      expect(colors.normalisePresetColor('#FF00FF')).toBe('#FF00FF');
      expect(palette).toContain(colors.presetDisplayColor('#AABBCC'));
      expect(colors.deviceLedColor('#000000')).toBe('#FFFFFF');
      const { LAUNCHPAD_FOOTSWITCH_LEDS } = await import('../../src/lib/launchpadFootswitchColors');
      expect(LAUNCHPAD_FOOTSWITCH_LEDS.every(led => led.rgb.join(',') === '255,255,255')).toBe(true);
    } finally {
      vi.unstubAllGlobals();
      vi.resetModules();
    }
  });

  it('ignores legacy customized defaults without rewriting stored item colors', () => {
    const legacy = JSON.stringify({ preset: Array(5).fill('#123456'), virtualPedal: Array(16).fill('#ABCDEF') });
    window.localStorage.setItem(COLOR_PALETTE_STORAGE_KEY, legacy);
    expect(loadColorPaletteConfig()).toEqual(defaultColorPaletteConfig());
    expect(paletteColor('preset', 0)).toBe('#E63946');
    expect(paletteColor('virtualPedal', 3)).toBe(defaultColorPaletteConfig().virtualPedal[3]);
    expect(window.localStorage.getItem(COLOR_PALETTE_STORAGE_KEY)).toBe(legacy);
    expect(normalisePresetColor('#123456')).toBe('#123456');
    expect(normaliseHexColor('#ABCDEF')).toBe('#ABCDEF');
    window.localStorage.removeItem(COLOR_PALETTE_STORAGE_KEY);
  });
  it('migrates stored preset purple without changing other colours or general palette contexts', () => {
    expect(normalisePresetColor('#826aed')).toBe('#FF00FF');
    expect(normalisePresetColor('from-[#826AED] to-[#E63946]')).toBe('#FF00FF');
    expect(normalisePresetColor('#123456')).toBe('#123456');
    expect(normaliseHexColor('#826AED')).toBe('#826AED');
  });
  it('uses the fixed five-color preset defaults and sixteen-color contextual defaults', () => {
    expect(defaultColorPaletteConfig().preset[4]).toBe('#FF00FF');
    expect(defaultColorPaletteConfig().song[11]).toBe('#826AED');
  });

  it('migrates legacy gradients to canonical single hex colours', () => {
    expect(normaliseHexColor('from-[#E63946] to-[#0EA5E9]')).toBe('#E63946');
    expect(normaliseHexColor('from-blue-600 to-indigo-700')).toBe('#2563EB');
    expect(normaliseHexColor('#abc')).toBe('#AABBCC');
  });

  it('keeps the required five and sixteen entry palette sizes', () => {
    const config = loadColorPaletteConfig();

    expect(config.preset).toHaveLength(5);
    expect(config.song).toHaveLength(16);
    expect(config.setlist).toHaveLength(16);
    expect(config.footswitch).toHaveLength(16);
    expect(config.realPedal).toHaveLength(16);
    expect(config.virtualPedal).toHaveLength(16);
  });

  it('cycles contextual defaults and maps virtual pedal categories', () => {
    const config = defaultColorPaletteConfig();
    expect(paletteColor('preset', 5, config)).toBe(config.preset[0]);
    expect(paletteColor('song', 17, config)).toBe(config.song[1]);
    expect(virtualPedalCategoryIndex('delay')).toBe(3);
    expect(virtualPedalCategoryIndex('gate')).toBe(15);
  });
});
