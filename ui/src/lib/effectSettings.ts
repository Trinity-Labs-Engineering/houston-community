import type { Pedal, PedalParameterDefinition } from '../components/views/models/virtual-stack/types';

export const DEFAULT_EFFECT_SETTING_NAME = 'Default';

export type EffectSettingKind = 'pedal' | 'amp';
export type EffectSettingSortMode = 'recent' | 'name';

export interface EffectSettingContext {
  kind: EffectSettingKind;
  category: string;
  effectId: string;
  effectName: string;
  effectFolder: string;
}

export interface EffectSettingPedalState {
  id: string;
  name: string;
  type: string;
  color: string;
  shape: Pedal['shape'];
  enabled: boolean;
  parameters: Record<string, number>;
  parameter_defs: PedalParameterDefinition[];
  metadata: Record<string, unknown>;
}

export interface SavedEffectSetting {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  context: EffectSettingContext;
  pedal: EffectSettingPedalState;
  path: string;
  relativePath: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function slugifyName(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-|-$/g, '') || 'effect';
}

function normaliseShape(value: unknown): Pedal['shape'] {
  if (value === 'square' || value === 'circle' || value === 'rectangle' || value === 'rounded') {
    return value;
  }
  return 'rounded';
}

function normaliseParameterDefinitions(value: unknown): PedalParameterDefinition[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.flatMap((entry, index) => {
    if (!isRecord(entry)) {
      return [];
    }

    const label = typeof entry.display_name === 'string' && entry.display_name.trim()
      ? entry.display_name.trim()
      : typeof entry.label === 'string' && entry.label.trim()
        ? entry.label.trim()
        : `Param ${index + 1}`;
    const key = typeof entry.key === 'string' && entry.key.trim()
      ? entry.key.trim()
      : slugifyName(label);
    const min = Number(entry.min);
    const max = Number(entry.max);
    const step = Number(entry.step);

    return [{
      key,
      label,
      display_name: label,
      gtx_name: typeof entry.gtx_name === 'string' ? entry.gtx_name : undefined,
      min: Number.isFinite(min) ? min : 0,
      max: Number.isFinite(max) ? max : 1,
      pot_type: typeof entry.pot_type === 'string' ? entry.pot_type : undefined,
      step: Number.isFinite(step) ? step : undefined,
    }];
  });
}

function normaliseParameters(value: unknown): Record<string, number> {
  if (!isRecord(value)) {
    return {};
  }

  return Object.entries(value).reduce<Record<string, number>>((acc, [key, rawValue]) => {
    const parsed = Number(rawValue);
    if (Number.isFinite(parsed)) {
      acc[key] = parsed;
    }
    return acc;
  }, {});
}

export function isDefaultEffectSettingName(name: string): boolean {
  return name.trim().toLowerCase() === DEFAULT_EFFECT_SETTING_NAME.toLowerCase();
}

export function buildEffectSettingContext(pedal: Pedal): EffectSettingContext {
  if (pedal.type === 'amp') {
    return {
      kind: 'amp',
      category: 'amp',
      effectId: 'all-amps',
      effectName: 'All Amps',
      effectFolder: 'all-amps',
    };
  }

  const metadata = isRecord(pedal.metadata) ? pedal.metadata : {};
  const effectName = pedal.name.trim() || pedal.id || 'Effect';
  const effectId =
    typeof metadata.source_id === 'string' && metadata.source_id.trim()
      ? metadata.source_id.trim()
      : pedal.id || slugifyName(effectName);
  return {
    kind: 'pedal',
    category: pedal.type || 'pedal',
    effectId,
    effectName,
    effectFolder: slugifyName(effectName),
  };
}

export function buildEffectSettingLabel(context: EffectSettingContext): string {
  return context.kind === 'amp' ? 'Amp Settings' : `${context.effectName} Settings`;
}

export function buildEffectSettingSubtitle(context: EffectSettingContext): string {
  if (context.kind === 'amp') {
    return 'Shared across all virtual amp models';
  }
  return `${context.category} / ${context.effectName}`;
}

export function serialiseEffectSettingPedalState(pedal: Pedal): EffectSettingPedalState {
  const metadata = isRecord(pedal.metadata) ? { ...pedal.metadata } : {};
  const sourceId =
    typeof metadata.source_id === 'string' && metadata.source_id.trim()
      ? metadata.source_id.trim()
      : pedal.id;
  const parameterDefs = (pedal.parameterDefs ?? []).map((definition) => ({ ...definition }));
  return {
    id: sourceId || pedal.id,
    name: pedal.name,
    type: pedal.type,
    color: pedal.color,
    shape: normaliseShape(pedal.shape),
    enabled: pedal.enabled !== false,
    parameters: { ...(pedal.parameters ?? {}) },
    parameter_defs: parameterDefs,
    metadata: {
      ...metadata,
      source_id: sourceId || pedal.id,
      color: pedal.color,
      enabled: pedal.enabled !== false,
      parameter_defs: parameterDefs,
    },
  };
}

export function buildEffectSettingPayload(
  pedal: Pedal,
  values: {
    name: string;
    path?: string;
  },
): Record<string, unknown> {
  return {
    ...(values.path ? { path: values.path } : {}),
    name: values.name.trim() || DEFAULT_EFFECT_SETTING_NAME,
    context: buildEffectSettingContext(pedal),
    pedal: serialiseEffectSettingPedalState(pedal),
  };
}

export function normaliseEffectSetting(source: unknown): SavedEffectSetting | null {
  if (!isRecord(source)) {
    return null;
  }

  const rawContext = isRecord(source.context) ? source.context : {};
  const rawPedal = isRecord(source.pedal) ? source.pedal : {};
  const kind: EffectSettingKind =
    rawContext.kind === 'amp' || rawPedal.type === 'amp'
      ? 'amp'
      : 'pedal';
  const context: EffectSettingContext = kind === 'amp'
    ? {
        kind: 'amp',
        category: 'amp',
        effectId: typeof rawContext.effectId === 'string' && rawContext.effectId.trim() ? rawContext.effectId : 'all-amps',
        effectName: typeof rawContext.effectName === 'string' && rawContext.effectName.trim() ? rawContext.effectName : 'All Amps',
        effectFolder: typeof rawContext.effectFolder === 'string' && rawContext.effectFolder.trim() ? rawContext.effectFolder : 'all-amps',
      }
    : {
        kind: 'pedal',
        category: typeof rawContext.category === 'string' && rawContext.category.trim() ? rawContext.category : String(rawPedal.type ?? 'pedal'),
        effectId: typeof rawContext.effectId === 'string' && rawContext.effectId.trim() ? rawContext.effectId : String(rawPedal.id ?? ''),
        effectName: typeof rawContext.effectName === 'string' && rawContext.effectName.trim() ? rawContext.effectName : String(rawPedal.name ?? 'Effect'),
        effectFolder: typeof rawContext.effectFolder === 'string' && rawContext.effectFolder.trim() ? rawContext.effectFolder : slugifyName(String(rawPedal.name ?? rawPedal.id ?? 'effect')),
      };

  const pedal: EffectSettingPedalState = {
    id: typeof rawPedal.id === 'string' ? rawPedal.id : context.effectId,
    name: typeof rawPedal.name === 'string' && rawPedal.name.trim() ? rawPedal.name : context.effectName,
    type: typeof rawPedal.type === 'string' && rawPedal.type.trim() ? rawPedal.type : (kind === 'amp' ? 'amp' : context.category),
    color: typeof rawPedal.color === 'string' && rawPedal.color.trim() ? rawPedal.color : 'from-slate-600 to-slate-700',
    shape: normaliseShape(rawPedal.shape),
    enabled: rawPedal.enabled !== false,
    parameters: normaliseParameters(rawPedal.parameters),
    parameter_defs: normaliseParameterDefinitions(rawPedal.parameter_defs),
    metadata: isRecord(rawPedal.metadata) ? { ...rawPedal.metadata } : {},
  };

  const path = typeof source.path === 'string' ? source.path : '';
  const relativePath = typeof source.relativePath === 'string' ? source.relativePath : '';
  if (!path || !relativePath) {
    return null;
  }

  return {
    id: typeof source.id === 'string' && source.id.trim() ? source.id : relativePath,
    name: typeof source.name === 'string' && source.name.trim() ? source.name : DEFAULT_EFFECT_SETTING_NAME,
    createdAt: typeof source.createdAt === 'string' ? source.createdAt : '',
    updatedAt: typeof source.updatedAt === 'string' ? source.updatedAt : '',
    context,
    pedal,
    path,
    relativePath,
  };
}

export function normaliseEffectSettings(source: unknown): SavedEffectSetting[] {
  if (!Array.isArray(source)) {
    return [];
  }
  return source
    .map((entry) => normaliseEffectSetting(entry))
    .filter((entry): entry is SavedEffectSetting => Boolean(entry));
}

export function matchesEffectSettingContext(setting: SavedEffectSetting, context: EffectSettingContext): boolean {
  if (setting.context.kind !== context.kind) {
    return false;
  }
  if (context.kind === 'amp') {
    return true;
  }
  if (setting.context.category.trim().toLowerCase() !== context.category.trim().toLowerCase()) {
    return false;
  }
  if (setting.context.effectId && context.effectId) {
    return setting.context.effectId.trim().toLowerCase() === context.effectId.trim().toLowerCase();
  }
  return setting.context.effectName.trim().toLowerCase() === context.effectName.trim().toLowerCase();
}

export function sortEffectSettings(settings: SavedEffectSetting[], mode: EffectSettingSortMode): SavedEffectSetting[] {
  const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });
  const byRecent = [...settings].sort((left, right) => {
    const leftTime = Date.parse(left.updatedAt || left.createdAt || '');
    const rightTime = Date.parse(right.updatedAt || right.createdAt || '');
    return (Number.isFinite(rightTime) ? rightTime : 0) - (Number.isFinite(leftTime) ? leftTime : 0);
  });

  if (mode === 'name') {
    return [...settings].sort((left, right) => collator.compare(left.name, right.name));
  }
  return byRecent;
}

export function applyEffectSettingToPedal(target: Pedal, setting: SavedEffectSetting | null): Pedal {
  if (!setting) {
    return target;
  }

  const parameterDefs = target.parameterDefs && target.parameterDefs.length > 0
    ? target.parameterDefs.map((definition) => ({ ...definition }))
    : setting.pedal.parameter_defs.map((definition) => ({ ...definition }));
  const mergedParameters = {
    ...(target.parameters ?? {}),
    ...setting.pedal.parameters,
  };
  const mergedMetadata = {
    ...(setting.pedal.metadata ?? {}),
    ...(isRecord(target.metadata) ? target.metadata : {}),
  };

  return {
    ...target,
    enabled: target.type === 'amp' ? target.enabled : setting.pedal.enabled,
    parameters: mergedParameters,
    parameterDefs,
    metadata: mergedMetadata,
  };
}
