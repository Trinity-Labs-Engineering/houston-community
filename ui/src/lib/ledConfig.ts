import { DEFAULT_INVERT_MENU_COLORS } from './invertMenuColors';
import { parsePresetGradientClass } from './themeColorChoices';
import { defaultColorPaletteConfig, loadColorPaletteConfig, DEFAULT_PRESET_MAGENTA, LEGACY_PRESET_PURPLE, normaliseHexColor } from './colorPalettes';

export type LedBehaviorMode = 'all' | 'active';
export type LedColorId = 'red' | 'green' | 'orange' | 'blue' | 'purple';
export type LedStandardColorMode = 'match-preset' | 'custom';
export type LedMenuColorMode = 'match-standard' | 'custom';

export interface LedSwitchColorConfig {
  standardMode: LedStandardColorMode;
  standardColor: string;
  menuMode: LedMenuColorMode;
  menuColor: string;
}

export interface LedWhiteBalance {
  red: number;
  green: number;
  blue: number;
}

export interface LedConfig {
  menuDefaultsVersion?: number;
  behaviorMode: LedBehaviorMode;
  brightness: number;
  whiteBalance: LedWhiteBalance;
  animationsEnabled: boolean;
  switches: LedSwitchColorConfig[];
}

export const LED_STORAGE_KEY = 'houston.led.config.v1';
export const LED_BRIGHTNESS_MIN = 0;
export const LED_BRIGHTNESS_MAX = 255;
const LED_BRIGHTNESS_DEFAULT = 179;
export const LED_WHITE_BALANCE_MIN = 0;
export const LED_WHITE_BALANCE_MAX = 255;
export const LED_WHITE_BALANCE_NEUTRAL = 0x20;
// The backend applies the shared device white balance to this neutral request.
export const LED_WHITE_BALANCE = {
  red: LED_WHITE_BALANCE_NEUTRAL,
  green: LED_WHITE_BALANCE_NEUTRAL,
  blue: LED_WHITE_BALANCE_NEUTRAL,
} as const;

export const LED_COLOR_OPTIONS: Array<{ id: LedColorId; label: string; hex: string; swatchClass: string }> = [
  { id: 'red', label: 'Red', hex: '#ff0000', swatchClass: 'bg-red-500' },
  { id: 'green', label: 'Green', hex: '#00ff00', swatchClass: 'bg-green-500' },
  { id: 'orange', label: 'Orange', hex: '#ff4000', swatchClass: 'bg-orange-500' },
  { id: 'blue', label: 'Blue', hex: '#0000ff', swatchClass: 'bg-blue-500' },
  { id: 'purple', label: 'Purple', hex: '#8000ff', swatchClass: 'bg-purple-500' },
];

export const LED_MENU_FUNCTION_LABELS = [
  'Previous Song',
  'Next Song',
  'Toggle Tuner',
  'Toggle Recorder',
  'Exit',
] as const;

const DEFAULT_COLOR_IDS: LedColorId[] = ['red', 'orange', 'green', 'blue', 'purple'];
const LED_COLOR_BY_ID = LED_COLOR_OPTIONS.reduce<Record<LedColorId, string>>((acc, option) => {
  acc[option.id] = option.hex;
  return acc;
}, {} as Record<LedColorId, string>);

function clampBrightness(value: unknown): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    return LED_BRIGHTNESS_DEFAULT;
  }
  return Math.max(LED_BRIGHTNESS_MIN, Math.min(LED_BRIGHTNESS_MAX, Math.round(parsed)));
}

function normaliseWhiteBalance(_value: unknown): LedWhiteBalance {
  return {
    red: LED_WHITE_BALANCE.red,
    green: LED_WHITE_BALANCE.green,
    blue: LED_WHITE_BALANCE.blue,
  };
}

function normaliseLedHex(value: unknown, fallback: string): string {
  if (typeof value === 'string' && value in LED_COLOR_BY_ID) {
    return normaliseHexColor(LED_COLOR_BY_ID[value as LedColorId], fallback);
  }
  const normalised = normaliseHexColor(value, fallback);
  return normalised === LEGACY_PRESET_PURPLE ? DEFAULT_PRESET_MAGENTA : normalised;
}

const FACTORY_PRESET_COLORS = defaultColorPaletteConfig().preset;
const MENU_DEFAULTS_VERSION = 2;
const PREVIOUS_MENU_COLORS = ['#00C46E', '#0EA5E9', '#EAB308', '#E63946', '#FF00FF'];

function normaliseSwitchConfig(raw: unknown, index: number, menuDefaultsVersion = MENU_DEFAULTS_VERSION): LedSwitchColorConfig {
  const fallbackId = DEFAULT_COLOR_IDS[index] ?? 'orange';
  const fallbackColor = loadColorPaletteConfig().preset[index] ?? LED_COLOR_BY_ID[fallbackId];
  const fallbackMenuColor = DEFAULT_INVERT_MENU_COLORS[index] ?? fallbackColor;
  if (!raw || typeof raw !== 'object') {
    return {
      standardMode: 'match-preset',
      standardColor: fallbackColor,
      menuMode: 'custom',
      menuColor: fallbackMenuColor,
    };
  }

  const source = raw as Partial<LedSwitchColorConfig>;
  const standardMode = source.standardMode === 'custom' ? 'custom' : 'match-preset';
  const menuMode = source.menuMode === 'match-standard' ? 'match-standard' : 'custom';
  const savedMenuColor = normaliseLedHex(source.menuColor, fallbackMenuColor);
  // Earlier defaults copied preset/legacy LED colours into the menu. Upgrade
  // those defaults on existing devices, preserving other custom choices.
  const legacyDefault = savedMenuColor === FACTORY_PRESET_COLORS[index]
    || savedMenuColor === normaliseLedHex(LED_COLOR_BY_ID[fallbackId], fallbackColor);
  const usesOldDefault = (menuDefaultsVersion < 1 && legacyDefault)
    || (menuDefaultsVersion < 2 && savedMenuColor === PREVIOUS_MENU_COLORS[index]);
  const menuColor = usesOldDefault ? fallbackMenuColor : savedMenuColor;
  const savedStandard = normaliseLedHex(source.standardColor, fallbackColor);
  return {
    standardMode,
    standardColor: standardMode === 'match-preset' && savedStandard === FACTORY_PRESET_COLORS[index]
      ? fallbackColor : savedStandard,
    menuMode,
    menuColor,
  };
}

export function defaultLedConfig(): LedConfig {
  return {
    menuDefaultsVersion: MENU_DEFAULTS_VERSION,
    behaviorMode: 'all',
    brightness: LED_BRIGHTNESS_DEFAULT,
    whiteBalance: normaliseWhiteBalance(null),
    animationsEnabled: true,
    switches: Array.from({ length: 5 }, (_, index) => normaliseSwitchConfig(null, index)),
  };
}

export function sanitiseLedConfig(raw: unknown): LedConfig {
  const fallback = defaultLedConfig();
  if (!raw || typeof raw !== 'object') {
    return fallback;
  }

  const source = raw as Partial<LedConfig>;
  const behaviorMode = source.behaviorMode === 'active' ? 'active' : 'all';
  const animationsEnabled = typeof source.animationsEnabled === 'boolean'
    ? source.animationsEnabled
    : fallback.animationsEnabled;
  const switches = Array.from({ length: 5 }, (_, index) => (
    normaliseSwitchConfig(Array.isArray(source.switches) ? source.switches[index] : undefined, index, source.menuDefaultsVersion ?? 0)
  ));

  return {
    menuDefaultsVersion: MENU_DEFAULTS_VERSION,
    behaviorMode,
    brightness: clampBrightness(source.brightness),
    whiteBalance: normaliseWhiteBalance(source.whiteBalance),
    animationsEnabled,
    switches,
  };
}

export function loadLedConfig(): LedConfig {
  if (typeof window === 'undefined') {
    return defaultLedConfig();
  }

  try {
    const raw = window.localStorage.getItem(LED_STORAGE_KEY);
    if (!raw) {
      return defaultLedConfig();
    }
    return sanitiseLedConfig(JSON.parse(raw));
  } catch {
    return defaultLedConfig();
  }
}

export function saveLedConfig(config: LedConfig): void {
  if (typeof window === 'undefined') {
    return;
  }

  try {
    window.localStorage.setItem(LED_STORAGE_KEY, JSON.stringify(sanitiseLedConfig(config)));
  } catch {
    // Local persistence is best-effort.
  }
}

export function ledColorHex(color: string): string {
  return normaliseLedHex(color, LED_COLOR_BY_ID.orange);
}

export function hexToRgb(hex: string): [number, number, number] {
  const normalised = hex.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(normalised)) {
    return [255, 64, 0];
  }
  return [
    Number.parseInt(normalised.slice(0, 2), 16),
    Number.parseInt(normalised.slice(2, 4), 16),
    Number.parseInt(normalised.slice(4, 6), 16),
  ];
}

function ledColorIdFromNamedGradient(presetColor: string): LedColorId | null {
  const tokens = presetColor.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  if (tokens.some((token) => token === 'red' || token === 'rose' || token === 'crimson')) {
    return 'red';
  }
  if (tokens.some((token) => token === 'green' || token === 'emerald' || token === 'lime')) {
    return 'green';
  }
  if (tokens.some((token) => token === 'blue' || token === 'sky' || token === 'cyan')) {
    return 'blue';
  }
  if (tokens.some((token) => token === 'purple' || token === 'violet' || token === 'pink' || token === 'fuchsia' || token === 'indigo')) {
    return 'purple';
  }
  if (tokens.some((token) => token === 'orange' || token === 'amber' || token === 'yellow' || token === 'flame')) {
    return 'orange';
  }
  return null;
}

export function averagePresetColorHex(presetColor: string | undefined, fallbackColor: string): string {
  const directHex = typeof presetColor === 'string' ? presetColor.trim() : '';
  if (/^#[0-9a-f]{6}$/i.test(directHex) || /^#[0-9a-f]{3}$/i.test(directHex)) {
    return normaliseHexColor(directHex);
  }

  const parsed = parsePresetGradientClass(presetColor ?? '');
  const namedColorId = ledColorIdFromNamedGradient(presetColor ?? '');
  if (namedColorId) {
    return ledColorHex(namedColorId);
  }
  if (!parsed) {
    return ledColorHex(fallbackColor);
  }

  const primary = hexToRgb(parsed.primaryHex);
  const secondary = hexToRgb(parsed.secondaryHex);
  const averaged = primary.map((value, index) => Math.round((value + secondary[index]) / 2));
  return `#${averaged.map((channel) => channel.toString(16).padStart(2, '0')).join('')}`.toUpperCase();
}

export function resolveStandardLedHex(
  switchConfig: LedSwitchColorConfig,
  presetColor: string | undefined,
): string {
  if (switchConfig.standardMode === 'custom') {
    return ledColorHex(switchConfig.standardColor);
  }
  return averagePresetColorHex(presetColor, switchConfig.standardColor);
}

export function resolveMenuLedHex(
  switchConfig: LedSwitchColorConfig,
  standardHex: string,
): string {
  if (switchConfig.menuMode === 'match-standard') {
    return standardHex;
  }
  return ledColorHex(switchConfig.menuColor);
}
