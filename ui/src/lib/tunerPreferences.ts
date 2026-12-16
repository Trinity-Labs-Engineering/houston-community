export type TunerMode = 'classic' | 'fullscreen';
export type TunerModel = 'classic' | 'contex' | 'helike';

export const TUNER_MODELS: readonly TunerModel[] = ['classic', 'contex', 'helike'];

const TUNER_MODEL_LABELS: Record<TunerModel, string> = {
  classic: 'Classic',
  contex: 'Contex',
  helike: 'Helike',
};

export interface TunerPreferences {
  mode: TunerMode;
  model: TunerModel;
}

export const TUNER_PREFERENCES_STORAGE_KEY = 'houston.tuner-preferences.v1';

export const DEFAULT_TUNER_PREFERENCES: TunerPreferences = {
  mode: 'classic',
  model: 'contex',
};

export function tunerModelLabel(model: TunerModel): string {
  return TUNER_MODEL_LABELS[model];
}

export function stepTunerModel(model: TunerModel, direction: -1 | 1): TunerModel {
  const currentIndex = TUNER_MODELS.indexOf(model);
  const nextIndex = (Math.max(0, currentIndex) + direction + TUNER_MODELS.length) % TUNER_MODELS.length;
  return TUNER_MODELS[nextIndex];
}

export function sanitiseTunerPreferences(value: unknown): TunerPreferences {
  if (!value || typeof value !== 'object') {
    return DEFAULT_TUNER_PREFERENCES;
  }
  const source = value as Partial<TunerPreferences>;
  return {
    mode: source.mode === 'fullscreen' ? 'fullscreen' : 'classic',
    model: source.model === 'classic' || source.model === 'helike' ? source.model : 'contex',
  };
}

export function loadTunerPreferences(): TunerPreferences {
  if (typeof window === 'undefined' || !window.localStorage) {
    return DEFAULT_TUNER_PREFERENCES;
  }
  try {
    return sanitiseTunerPreferences(JSON.parse(window.localStorage.getItem(TUNER_PREFERENCES_STORAGE_KEY) ?? 'null'));
  } catch {
    return DEFAULT_TUNER_PREFERENCES;
  }
}

export function saveTunerPreferences(preferences: TunerPreferences): void {
  if (typeof window === 'undefined' || !window.localStorage) {
    return;
  }
  try {
    window.localStorage.setItem(TUNER_PREFERENCES_STORAGE_KEY, JSON.stringify(sanitiseTunerPreferences(preferences)));
  } catch {
    // Settings remain usable when browser storage is unavailable.
  }
}
