import type { Pedal } from './types';

export interface KnobTheme {
  accentColor: string;
  labelColor: string;
  markerColor: string;
}

const DEFAULT_MARKER_COLOR = '#f2e3c5';
const DEFAULT_LABEL_COLOR = '#efe2c7';
const DEFAULT_ACCENT_COLOR = '#cfd5df';

const PEDAL_ACCENTS: Array<{ token: string; color: string }> = [
  { token: 'cyan', color: '#67d8ff' },
  { token: 'blue', color: '#7fa5ff' },
  { token: 'emerald', color: '#5cd789' },
  { token: 'green', color: '#72d891' },
  { token: 'amber', color: '#efbe4f' },
  { token: 'orange', color: '#ef8f46' },
  { token: 'red', color: '#ec6a5d' },
  { token: 'rose', color: '#ff8098' },
  { token: 'pink', color: '#ff7fbc' },
  { token: 'fuchsia', color: '#ed7cf0' },
  { token: 'purple', color: '#ba8cff' },
  { token: 'violet', color: '#a78bfa' },
  { token: 'indigo', color: '#8d9bff' },
  { token: 'zinc', color: '#d1d5db' },
  { token: 'slate', color: '#cbd5e1' },
];

function getMetadataString(pedal: Pedal, key: string) {
  const metadata = pedal.metadata;
  if (!metadata || typeof metadata !== 'object') {
    return '';
  }
  const value = metadata[key];
  return typeof value === 'string' ? value : '';
}

export function getAmpKnobTheme(amp: Pedal): KnobTheme {
  const metadataTrimColor = getMetadataString(amp, 'image_trim_color').trim();
  const accentColor = metadataTrimColor || DEFAULT_ACCENT_COLOR;

  return {
    accentColor,
    labelColor: accentColor,
    markerColor: DEFAULT_MARKER_COLOR,
  };
}

export function getPedalKnobTheme(pedal: Pedal): KnobTheme {
  const gradient = String(pedal.color || '').toLowerCase();
  const accent = PEDAL_ACCENTS.find((entry) => gradient.includes(entry.token))?.color ?? DEFAULT_ACCENT_COLOR;

  return {
    accentColor: accent,
    labelColor: DEFAULT_LABEL_COLOR,
    markerColor: DEFAULT_MARKER_COLOR,
  };
}
