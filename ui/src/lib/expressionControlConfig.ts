export type ExpressionResponseCurve = 'linear' | 'slow-start' | 'fast-start' | 's-curve';

export interface ExpressionPedalConfig {
  enabled: boolean;
  smoothingWindowMs: number;
  min: number;
  max: number;
  curve: ExpressionResponseCurve;
}

export interface ExpressionControlConfig {
  pedals: [ExpressionPedalConfig, ExpressionPedalConfig];
}

export const EXPRESSION_CONTROL_STORAGE_KEY = 'houston.expression.control.config.v1';
export const EXPRESSION_VALUE_MIN = 0;
export const EXPRESSION_VALUE_MAX = 127;
export const EXPRESSION_SMOOTHING_MIN_MS = 0;
export const EXPRESSION_SMOOTHING_MAX_MS = 250;

export const EXPRESSION_CURVE_OPTIONS: Array<{ id: ExpressionResponseCurve; label: string }> = [
  { id: 'linear', label: 'Linear' },
  { id: 'slow-start', label: 'Slow Start' },
  { id: 'fast-start', label: 'Fast Start' },
  { id: 's-curve', label: 'S-Curve' },
];

function clampExpressionValue(value: unknown, fallback: number): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    return fallback;
  }
  return Math.max(EXPRESSION_VALUE_MIN, Math.min(EXPRESSION_VALUE_MAX, Math.round(parsed)));
}

function clampSmoothingMs(value: unknown, fallback: number): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    return fallback;
  }
  return Math.max(EXPRESSION_SMOOTHING_MIN_MS, Math.min(EXPRESSION_SMOOTHING_MAX_MS, Math.round(parsed)));
}

function normaliseCurve(value: unknown, fallback: ExpressionResponseCurve): ExpressionResponseCurve {
  return EXPRESSION_CURVE_OPTIONS.some((option) => option.id === value)
    ? value as ExpressionResponseCurve
    : fallback;
}

export function defaultExpressionPedalConfig(): ExpressionPedalConfig {
  return {
    enabled: true,
    smoothingWindowMs: 5,
    min: EXPRESSION_VALUE_MIN,
    max: EXPRESSION_VALUE_MAX,
    curve: 'linear',
  };
}

export function defaultExpressionControlConfig(): ExpressionControlConfig {
  return {
    pedals: [defaultExpressionPedalConfig(), defaultExpressionPedalConfig()],
  };
}

export function sanitiseExpressionControlConfig(raw: unknown): ExpressionControlConfig {
  const fallback = defaultExpressionControlConfig();
  if (!raw || typeof raw !== 'object') {
    return fallback;
  }

  const source = raw as Partial<ExpressionControlConfig>;
  const rawPedals = Array.isArray(source.pedals) ? source.pedals : [];
  const pedals = [0, 1].map((index) => {
    const pedalFallback = fallback.pedals[index];
    const rawPedal = rawPedals[index];
    if (!rawPedal || typeof rawPedal !== 'object') {
      return pedalFallback;
    }
    const pedal = rawPedal as Partial<ExpressionPedalConfig>;
    return {
      enabled: typeof pedal.enabled === 'boolean' ? pedal.enabled : pedalFallback.enabled,
      smoothingWindowMs: clampSmoothingMs(pedal.smoothingWindowMs, pedalFallback.smoothingWindowMs),
      min: clampExpressionValue(pedal.min, pedalFallback.min),
      max: clampExpressionValue(pedal.max, pedalFallback.max),
      curve: normaliseCurve(pedal.curve, pedalFallback.curve),
    };
  }) as [ExpressionPedalConfig, ExpressionPedalConfig];

  return { pedals };
}

export function loadExpressionControlConfig(): ExpressionControlConfig {
  if (typeof window === 'undefined') {
    return defaultExpressionControlConfig();
  }

  try {
    const raw = window.localStorage.getItem(EXPRESSION_CONTROL_STORAGE_KEY);
    if (!raw) {
      return defaultExpressionControlConfig();
    }
    return sanitiseExpressionControlConfig(JSON.parse(raw));
  } catch {
    return defaultExpressionControlConfig();
  }
}

export function saveExpressionControlConfig(config: ExpressionControlConfig): void {
  if (typeof window === 'undefined') {
    return;
  }

  try {
    window.localStorage.setItem(EXPRESSION_CONTROL_STORAGE_KEY, JSON.stringify(sanitiseExpressionControlConfig(config)));
  } catch {
    // Local persistence is best-effort.
  }
}

/** Apply the response curve across pedal travel, then map into the output bounds. */
export function processExpressionValue(value: number | null, config: ExpressionPedalConfig): number | null {
  if (value === null || !Number.isFinite(value) || !config.enabled) {
    return null;
  }

  const normalised = Math.max(0, Math.min(1, value / EXPRESSION_VALUE_MAX));
  let curved = normalised;
  if (config.curve === 'slow-start') {
    curved = normalised * normalised;
  } else if (config.curve === 'fast-start') {
    curved = Math.sqrt(normalised);
  } else if (config.curve === 's-curve') {
    curved = normalised * normalised * (3 - (2 * normalised));
  }
  return Math.round(config.min + curved * (config.max - config.min));
}
