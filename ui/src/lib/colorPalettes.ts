import { letteringColour, relativeLuminance } from './appTheme';

export type ColorPaletteContext = 'preset' | 'song' | 'setlist' | 'footswitch' | 'realPedal' | 'virtualPedal';

export interface ColorPaletteConfig {
  preset: string[];
  song: string[];
  setlist: string[];
  footswitch: string[];
  realPedal: string[];
  virtualPedal: string[];
}

export const COLOR_PALETTE_STORAGE_KEY = 'houston.color.palettes.v1';
export const DEFAULT_COLOR = '#52525B';
export const EMPTY_COLOR = '#4B5563';

export const DEFAULT_PRESET_MAGENTA = '#FF00FF';
export const LEGACY_PRESET_PURPLE = '#826AED';
const DEFAULT_FIVE = ['#E63946', '#F15025', '#00C46E', '#0EA5E9', DEFAULT_PRESET_MAGENTA];
const DEFAULT_SIXTEEN = [
  '#E63946', '#F15025', '#F59E0B', '#EAB308',
  '#65A30D', '#00C46E', '#0D9488', '#06B6D4',
  '#0EA5E9', '#2563EB', '#4F46E5', '#826AED',
  '#9333EA', '#D946EF', '#EC4899', '#E11D48',
];

const LEGACY_TAILWIND_HEX: Record<string, string> = {
  'gray-500': '#6B7280', 'gray-600': '#4B5563', 'gray-700': '#374151',
  'slate-500': '#64748B', 'slate-600': '#475569', 'slate-700': '#334155',
  'zinc-500': '#71717A', 'zinc-600': '#52525B', 'zinc-700': '#3F3F46',
  'zinc-950': '#09090B', 'neutral-500': '#737373', 'neutral-950': '#0A0A0A',
  'stone-500': '#78716C', 'red-500': '#EF4444', 'red-600': '#DC2626',
  'rose-500': '#F43F5E', 'rose-600': '#E11D48', 'orange-500': '#F97316',
  'orange-600': '#EA580C', 'amber-500': '#F59E0B', 'amber-600': '#D97706',
  'yellow-500': '#EAB308', 'yellow-600': '#CA8A04', 'lime-600': '#65A30D',
  'green-500': '#22C55E', 'green-600': '#16A34A', 'emerald-500': '#10B981',
  'emerald-600': '#059669', 'teal-500': '#14B8A6', 'teal-600': '#0D9488',
  'cyan-400': '#22D3EE', 'cyan-500': '#06B6D4', 'cyan-600': '#0891B2',
  'sky-500': '#0EA5E9', 'sky-600': '#0284C7', 'blue-500': '#3B82F6',
  'blue-600': '#2563EB', 'blue-700': '#1D4ED8', 'indigo-500': '#6366F1',
  'indigo-600': '#4F46E5', 'indigo-700': '#4338CA', 'violet-500': '#8B5CF6',
  'violet-600': '#7C3AED', 'purple-500': '#A855F7', 'purple-600': '#9333EA',
  'fuchsia-500': '#D946EF', 'fuchsia-600': '#C026D3', 'pink-500': '#EC4899',
  'pink-600': '#DB2777',
};

let standardScheme = true;
let paletteMode: 'direct' | 'accessible' | 'greyscale' = 'direct';

// Resolve saved preset colours for display and lighting only. Their archived
// values stay available when a player returns to a direct colour profile.
export function presetDisplayColor(value: unknown): string {
  const color = normaliseHexColor(value);
  const palette = deviceConfig.preset;
  if (paletteMode === 'direct' || palette.includes(color)) return color;
  const factoryIndex = DEFAULT_FIVE.indexOf(normalisePresetColor(color));
  if (factoryIndex >= 0) return palette[factoryIndex];
  const luminance = relativeLuminance(color);
  return palette.reduce((nearest, swatch) =>
    Math.abs(relativeLuminance(swatch) - luminance) < Math.abs(relativeLuminance(nearest) - luminance)
      ? swatch : nearest);
}

export function deviceLedColor(hex: string): string {
  return paletteMode === 'greyscale' ? '#FFFFFF' : presetDisplayColor(hex);
}

let deviceConfig = defaultColorPaletteConfig();

export function normaliseHexColor(value: unknown, fallback = DEFAULT_COLOR): string {
  const text = typeof value === 'string' ? value.trim() : '';
  if (/^#[0-9a-f]{6}$/i.test(text)) {
    return text.toUpperCase();
  }
  if (/^#[0-9a-f]{3}$/i.test(text)) {
    return `#${text.slice(1).split('').map((digit) => `${digit}${digit}`).join('')}`.toUpperCase();
  }
  const bracketMatch = text.match(/(?:^|\s)from-\[(#[0-9a-f]{6})\](?:\s|$)/i);
  if (bracketMatch?.[1]) {
    return bracketMatch[1].toUpperCase();
  }
  const namedMatch = text.match(/(?:^|\s)from-([a-z]+-\d{3})(?:\s|$)/i);
  if (namedMatch?.[1]) {
    const resolved = LEGACY_TAILWIND_HEX[namedMatch[1].toLowerCase()];
    if (resolved) {
      return resolved;
    }
  }
  return /^#[0-9a-f]{6}$/i.test(fallback) ? fallback.toUpperCase() : DEFAULT_COLOR;
}

export function normalisePresetColor(value: unknown, fallback = DEFAULT_COLOR): string {
  const color = normaliseHexColor(value, fallback);
  return color === LEGACY_PRESET_PURPLE ? DEFAULT_PRESET_MAGENTA : color;
}

export function defaultColorPaletteConfig(): ColorPaletteConfig {
  return {
    preset: [...DEFAULT_FIVE],
    song: [...DEFAULT_SIXTEEN],
    setlist: [...DEFAULT_SIXTEEN],
    footswitch: [...DEFAULT_SIXTEEN],
    realPedal: [...DEFAULT_SIXTEEN],
    virtualPedal: [...DEFAULT_SIXTEEN],
  };
}

// Resolve the shared device default before loading any preset views.
export async function initialiseDevicePalette(): Promise<void> {
  try {
    const response = await fetch('/api/preset-palette', { cache: 'no-store', signal: AbortSignal.timeout(2000) });
    if (!response.ok) return;
    const { palette, paletteMode: mode } = await response.json();
    if (Array.isArray(palette) && palette.length === 5 &&
        palette.every(color => typeof color === 'string' && /^#[a-f0-9]{6}$/i.test(color))) {
      paletteMode = mode === 'accessible' || mode === 'greyscale' ? mode : 'direct';
      deviceConfig = { ...defaultColorPaletteConfig(), preset: palette.map(color => color.toUpperCase()) };
      standardScheme = paletteMode === 'direct' && deviceConfig.preset.every((color, index) => color === DEFAULT_FIVE[index]);
    }
  } catch {
    // Standalone and development servers can use the bundled palette.
  }
}

export function loadColorPaletteConfig(): ColorPaletteConfig {
  return deviceConfig;
}

export function useColorPaletteConfig(): ColorPaletteConfig {
  return deviceConfig;
}

export function paletteColor(
  context: ColorPaletteContext,
  index = 0,
  config = loadColorPaletteConfig(),
): string {
  const palette = config[context];
  const safeIndex = Number.isFinite(index) ? Math.max(0, Math.trunc(index)) : 0;
  return palette[safeIndex % palette.length] ?? DEFAULT_COLOR;
}

export function virtualPedalCategoryIndex(category: string): number {
  const categories = [
    'amp', 'boost', 'comp', 'delay', 'dist', 'drive', 'eq', 'fuzz',
    'mod', 'neural', 'reverb', 'wah', 'virtual', 'overdrive', 'chorus', 'gate',
  ];
  const index = categories.indexOf(String(category || '').trim().toLowerCase());
  return index >= 0 ? index : 13;
}

export function presetSurfaceStyle(color: unknown) {
  return colorSurfaceStyle(presetDisplayColor(color));
}

export function colorSurfaceStyle(color: unknown) {
  const backgroundColor = normaliseHexColor(color);
  return { backgroundColor, color: standardScheme ? '#ffffff' : letteringColour(backgroundColor) };
}
