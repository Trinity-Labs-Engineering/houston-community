export type ModifierKind = 'lfo' | 'envelope' | 'pitch' | 'random';
export type ModifierWaveform = 'sine' | 'triangle' | 'square' | 'saw';
export interface ModifierSettings {
  rate_hz: number;
  waveform: ModifierWaveform;
  attack_ms: number;
  release_ms: number;
  sensitivity: number;
  low_hz: number;
  high_hz: number;
  smoothing_ms: number;
}
export interface ParameterModifierAssignment {
  source: 'modifier';
  kind: ModifierKind;
  enabled: boolean;
  minimum?: number;
  maximum?: number;
  inverted: boolean;
  settings: ModifierSettings;
}
export const MODIFIER_LABELS: Record<ModifierKind, string> = {
  lfo: 'LFO', envelope: 'Envelope', pitch: 'Pitch tracker', random: 'Random',
};
export const DEFAULT_MODIFIER_SETTINGS: ModifierSettings = {
  rate_hz: 1, waveform: 'sine', attack_ms: 20, release_ms: 250,
  sensitivity: 4, low_hz: 80, high_hz: 1000, smoothing_ms: 80,
};
export function isModifierAssignment(value: unknown): value is ParameterModifierAssignment {
  return Boolean(value && typeof value === 'object' && 'source' in value && value.source === 'modifier');
}
export function normaliseModifierAssignment(source: Record<string, unknown>): ParameterModifierAssignment | null {
  if (!Object.hasOwn(MODIFIER_LABELS, String(source.kind))) return null;
  const raw = source.settings && typeof source.settings === 'object' ? source.settings as Record<string, unknown> : {};
  const number = (key: keyof ModifierSettings, low: number, high: number) => {
    const value = raw[key] === null || raw[key] === '' ? NaN : Number(raw[key]);
    return Number.isFinite(value) ? Math.max(low, Math.min(high, value)) : DEFAULT_MODIFIER_SETTINGS[key] as number;
  };
  const lowHz = number('low_hz', 20, 1999);
  return {
    source: 'modifier', kind: source.kind as ModifierKind, enabled: source.enabled !== false,
    ...(typeof source.minimum === 'number' && Number.isFinite(source.minimum) ? { minimum: source.minimum } : {}),
    ...(typeof source.maximum === 'number' && Number.isFinite(source.maximum) ? { maximum: source.maximum } : {}),
    inverted: source.inverted === true,
    settings: {
      rate_hz: number('rate_hz', .05, 5),
      waveform: ['sine', 'triangle', 'square', 'saw'].includes(String(raw.waveform)) ? raw.waveform as ModifierWaveform : 'sine',
      attack_ms: number('attack_ms', 1, 2000), release_ms: number('release_ms', 10, 5000),
      sensitivity: number('sensitivity', .1, 20), low_hz: lowHz,
      high_hz: Math.max(lowHz + 1, number('high_hz', 21, 2000)), smoothing_ms: number('smoothing_ms', 0, 2000),
    },
  };
}
