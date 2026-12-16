export interface AppTheme {
  topBarColor: string;
  surfaceColor: string;
  emphasisColor: string;
  highlightColor: string;
}

export const APP_THEME_STORAGE_KEY = 'houston-app-theme-v1';

export const APP_BACKGROUND_COLOR = '#121212';

export const DEFAULT_APP_THEME: AppTheme = {
  topBarColor: APP_BACKGROUND_COLOR,
  surfaceColor: APP_BACKGROUND_COLOR,
  emphasisColor: '#6f4627',
  highlightColor: '#ff9500',
};

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function expandShortHex(value: string): string {
  return value
    .split('')
    .map((character) => `${character}${character}`)
    .join('');
}

export function normaliseHexColor(value: string | undefined | null, fallback: string): string {
  if (typeof value !== 'string') {
    return fallback;
  }

  const trimmed = value.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{3}$/.test(trimmed)) {
    return `#${expandShortHex(trimmed).toLowerCase()}`;
  }

  if (/^[0-9a-fA-F]{6}$/.test(trimmed)) {
    return `#${trimmed.toLowerCase()}`;
  }

  return fallback;
}

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const normalised = normaliseHexColor(hex, '#000000').slice(1);
  return {
    r: parseInt(normalised.slice(0, 2), 16),
    g: parseInt(normalised.slice(2, 4), 16),
    b: parseInt(normalised.slice(4, 6), 16),
  };
}

function rgbToHex(r: number, g: number, b: number): string {
  return `#${[r, g, b]
    .map((value) => clamp(Math.round(value), 0, 255).toString(16).padStart(2, '0'))
    .join('')}`;
}

function blendColors(baseHex: string, mixHex: string, mixRatio: number): string {
  const base = hexToRgb(baseHex);
  const mix = hexToRgb(mixHex);
  const ratio = clamp(mixRatio, 0, 1);
  return rgbToHex(
    base.r + (mix.r - base.r) * ratio,
    base.g + (mix.g - base.g) * ratio,
    base.b + (mix.b - base.b) * ratio,
  );
}

function rgba(hex: string, alpha: number): string {
  const { r, g, b } = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${clamp(alpha, 0, 1)})`;
}

function rgbChannelList(hex: string): string {
  const { r, g, b } = hexToRgb(hex);
  return `${r}, ${g}, ${b}`;
}

export function relativeLuminance(hex: string): number {
  const { r, g, b } = hexToRgb(hex);
  const transform = (channel: number): number => {
    const normalised = channel / 255;
    return normalised <= 0.03928
      ? normalised / 12.92
      : ((normalised + 0.055) / 1.055) ** 2.4;
  };

  return 0.2126 * transform(r) + 0.7152 * transform(g) + 0.0722 * transform(b);
}

export function letteringColour(colour: string) {
  const luminance = relativeLuminance(colour);
  const contrastWithBlack = (luminance + 0.05) / 0.05;
  const contrastWithWhite = 1.05 / (luminance + 0.05);
  return contrastWithBlack >= contrastWithWhite ? '#000000' : '#ffffff';
}

function contrastText(hex: string): string {
  return relativeLuminance(hex) > 0.45 ? '#111111' : '#f8f8f8';
}

export function sanitiseAppTheme(source: Partial<AppTheme> | null | undefined): AppTheme {
  return {
    topBarColor: normaliseHexColor(source?.topBarColor, DEFAULT_APP_THEME.topBarColor),
    surfaceColor: normaliseHexColor(source?.surfaceColor, DEFAULT_APP_THEME.surfaceColor),
    emphasisColor: normaliseHexColor(source?.emphasisColor, DEFAULT_APP_THEME.emphasisColor),
    highlightColor: normaliseHexColor(source?.highlightColor, DEFAULT_APP_THEME.highlightColor),
  };
}

export function loadAppTheme(): AppTheme {
  if (typeof window === 'undefined' || !window.localStorage) {
    return DEFAULT_APP_THEME;
  }

  try {
    const raw = window.localStorage.getItem(APP_THEME_STORAGE_KEY);
    if (!raw) {
      return DEFAULT_APP_THEME;
    }

    return sanitiseAppTheme(JSON.parse(raw) as Partial<AppTheme>);
  } catch {
    return DEFAULT_APP_THEME;
  }
}

export function saveAppTheme(theme: AppTheme): void {
  if (typeof window === 'undefined' || !window.localStorage) {
    return;
  }

  try {
    window.localStorage.setItem(APP_THEME_STORAGE_KEY, JSON.stringify(theme));
  } catch {
    // Ignore storage failures and keep the in-memory theme active.
  }
}

export function applyAppTheme(theme: AppTheme): void {
  if (typeof document === 'undefined') {
    return;
  }

  // Page surfaces are fixed; saved themes still supply the control accents.
  theme = { ...theme, surfaceColor: APP_BACKGROUND_COLOR, topBarColor: APP_BACKGROUND_COLOR };
  const root = document.documentElement;
  const textPrimary = contrastText(theme.surfaceColor);
  const textSecondary = rgba(textPrimary, 0.76);
  const textMuted = rgba(textPrimary, 0.6);
  const topBarText = contrastText(theme.topBarColor);
  const emphasisText = contrastText(theme.emphasisColor);
  const highlightText = contrastText(theme.highlightColor);

  const surfaceRaised = blendColors(theme.surfaceColor, '#ffffff', 0.08);
  const surfacePanel = blendColors(theme.surfaceColor, '#000000', 0.18);
  const surfaceInset = blendColors(theme.surfaceColor, '#000000', 0.28);
  const surfaceGradientStart = APP_BACKGROUND_COLOR;
  const surfaceGradientEnd = APP_BACKGROUND_COLOR;

  root.style.setProperty('--app-topbar', theme.topBarColor);
  root.style.setProperty('--app-topbar-rgb', rgbChannelList(theme.topBarColor));
  root.style.setProperty('--app-topbar-soft', APP_BACKGROUND_COLOR);
  root.style.setProperty('--app-topbar-border', rgba(topBarText, 0.12));
  root.style.setProperty('--app-topbar-text', topBarText);

  root.style.setProperty('--app-surface', theme.surfaceColor);
  root.style.setProperty('--app-surface-rgb', rgbChannelList(theme.surfaceColor));
  root.style.setProperty('--app-surface-raised', surfaceRaised);
  root.style.setProperty('--app-surface-panel', surfacePanel);
  root.style.setProperty('--app-surface-inset', surfaceInset);
  root.style.setProperty('--app-surface-gradient-start', surfaceGradientStart);
  root.style.setProperty('--app-surface-gradient-end', surfaceGradientEnd);

  root.style.setProperty('--app-emphasis', theme.emphasisColor);
  root.style.setProperty('--app-emphasis-rgb', rgbChannelList(theme.emphasisColor));
  root.style.setProperty('--app-emphasis-soft', rgba(theme.emphasisColor, 0.22));
  root.style.setProperty('--app-emphasis-contrast', emphasisText);

  root.style.setProperty('--app-highlight', theme.highlightColor);
  root.style.setProperty('--app-highlight-rgb', rgbChannelList(theme.highlightColor));
  root.style.setProperty('--app-highlight-soft', rgba(theme.highlightColor, 0.16));
  root.style.setProperty('--app-highlight-strong', blendColors(theme.highlightColor, '#ffffff', 0.08));
  root.style.setProperty('--app-highlight-contrast', highlightText);

  root.style.setProperty('--app-border', rgba(textPrimary, 0.14));
  root.style.setProperty('--app-border-strong', rgba(theme.highlightColor, 0.4));
  root.style.setProperty('--app-text-primary', textPrimary);
  root.style.setProperty('--app-text-secondary', textSecondary);
  root.style.setProperty('--app-text-muted', textMuted);
  root.style.setProperty('--app-overlay', 'rgba(0, 0, 0, 0.68)');
}
