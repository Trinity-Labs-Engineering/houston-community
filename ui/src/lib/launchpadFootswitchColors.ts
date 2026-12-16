import { deviceLedColor, loadColorPaletteConfig } from './colorPalettes';
import { hexToRgb } from './ledConfig';

/** Physical switch order shared with Launchpad and its calibration page. */
export const LAUNCHPAD_FOOTSWITCH_LEDS = loadColorPaletteConfig().preset.map((color, index) => ({
  led: index + 1,
  rgb: hexToRgb(deviceLedColor(color)),
}));
