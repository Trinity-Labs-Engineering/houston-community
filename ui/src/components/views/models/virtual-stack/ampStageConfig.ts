import { stageBypassed, type JamStageBypass } from '../../../../lib/jamMasterRouting';
import { selectedCabCollection } from './cabCollections';
import { FLAT_CAB_TONE, GTX_CAB_CONTROLS, migrateCabControls } from './gtxCabModels';
import type { AmpAssetFile as ApiAmpAssetFile, HoustonApiResponse } from '../../../../lib/houstonApi';
import type { AmpAssetFile, AmpStageConfig, Pedal } from './types';
import { getGTXAmpModel, gtxAmpControlParameterKey, gtxAmpStoredControlKey } from './gtxAmpModels';
export type AmpStageId = 'head' | 'nam' | 'ir';
export const AMP_STAGE_CONFIG_KEY = 'amp_stage_config';
export const DEFAULT_STAGE_CONFIG: AmpStageConfig = {
  head: {
    enabled: true,
    tubeIndex: 18,
  },
  nam: {
    enabled: true,
    dualMode: false,
    fileA: '',
    fileB: '',
  },
  ir: {
    enabled: false,
    cabFile: '',
    micFile: '',
  },
};


function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function boolValue(value: unknown, fallback: boolean): boolean {
  if (typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'number') {
    return value !== 0;
  }
  if (typeof value === 'string') {
    const normalised = value.trim().toLowerCase();
    if (['1', 'true', 'yes', 'on', 'enabled'].includes(normalised)) {
      return true;
    }
    if (['0', 'false', 'no', 'off', 'disabled'].includes(normalised)) {
      return false;
    }
  }
  return fallback;
}

function stageRecord(source: Record<string, unknown>, key: AmpStageId): Record<string, unknown> {
  const value = source[key];
  return isRecord(value) ? value : {};
}

export function normaliseStageConfig(metadata?: Record<string, unknown>): AmpStageConfig {
  const rawConfig = isRecord(metadata?.[AMP_STAGE_CONFIG_KEY]) ? metadata[AMP_STAGE_CONFIG_KEY] as Record<string, unknown> : {};
  const head = stageRecord(rawConfig, 'head');
  const nam = stageRecord(rawConfig, 'nam');
  const ir = stageRecord(rawConfig, 'ir');
  const legacyNamPath = typeof metadata?.nam_path === 'string' ? metadata.nam_path : '';
  const tubeIndex = Number(head.tubeIndex);
  const irCabFile = typeof ir.cabFile === 'string' ? ir.cabFile : '';
  const irMicFile = typeof ir.micFile === 'string' ? ir.micFile : '';
  const modelId = typeof ir.modelId === 'string' ? ir.modelId : '';
  const resolvedIrFile = modelId ? '' : irCabFile || irMicFile;
  const irCollection = selectedCabCollection({ ...ir, modelId, cabFile: resolvedIrFile });
  const irEnabledFallback = Boolean(resolvedIrFile || modelId);
  const irEnabled = Object.prototype.hasOwnProperty.call(ir, 'enabled')
    ? boolValue(ir.enabled, irEnabledFallback)
    : irEnabledFallback;

  const config: AmpStageConfig = {
    ...rawConfig,
    head: {
      ...head,
      enabled: boolValue(head.enabled, DEFAULT_STAGE_CONFIG.head.enabled),
      tubeIndex: Number.isFinite(tubeIndex)
        ? Math.max(0, Math.min(18, Math.round(tubeIndex)))
        : DEFAULT_STAGE_CONFIG.head.tubeIndex,
      ...(typeof head.modelId === 'string' ? { modelId: head.modelId } : {}),
      ...(numberMapValue(head.controls) ? { controls: numberMapValue(head.controls) } : {}),
    },
    nam: {
      ...nam,
      enabled: boolValue(nam.enabled, DEFAULT_STAGE_CONFIG.nam.enabled),
      dualMode: boolValue(nam.dualMode, DEFAULT_STAGE_CONFIG.nam.dualMode),
      fileA: typeof nam.fileA === 'string' ? nam.fileA : legacyNamPath,
      fileB: typeof nam.fileB === 'string' ? nam.fileB : '',
    },
    ir: {
      ...(irCollection ? { collection: irCollection } : {}),
      modelId,
      artworkId: typeof ir.artworkId === 'string' ? ir.artworkId : 'ir',
      ...(numberMapValue(ir.controls) ? { controls: migrateCabControls(numberMapValue(ir.controls)) } : {}),
      enabled: irEnabled,
      cabFile: resolvedIrFile,
      micFile: '',
    },
  };
  // Loading must preserve legacy head + NAM chains. Only an explicit
  // replacement selection may discard a stage; bypass and reads never do.
  return config;
}

export function normaliseAssetFile(file: ApiAmpAssetFile): AmpAssetFile | null {
  if (!file || typeof file.path !== 'string') {
    return null;
  }
  return {
    id: String(file.id || file.path),
    kind: file.kind,
    name: String(file.name || file.relativePath || file.path),
    path: file.path,
    relativePath: file.relativePath,
    extension: file.extension,
    source: file.source,
    assetSource: file.assetSource,
    importOrigin: file.importOrigin,
    tone3000: file.tone3000,
    loadable: file.loadable,
    namRole: file.namRole,
    collectionId: file.collectionId,
    collectionName: file.collectionName,
    sourceArchive: file.sourceArchive,
  };
}

function stringValue(source: Record<string, unknown>, key: string): string | undefined {
  const value = source[key];
  return typeof value === 'string' ? value : undefined;
}

function boolRecordValue(source: Record<string, unknown>, key: string): boolean | undefined {
  const value = source[key];
  return typeof value === 'boolean' ? value : undefined;
}

function numberMapValue(value: unknown): Record<string, number> | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  return Object.fromEntries(
    Object.entries(value).filter((entry): entry is [string, number] => typeof entry[1] === 'number'),
  );
}

function normalisePedalShape(value: unknown, fallback: Pedal['shape']): Pedal['shape'] {
  return value === 'rounded' || value === 'square' || value === 'circle' || value === 'rectangle'
    ? value
    : fallback;
}

export function runtimeAmpFromResponse(response: HoustonApiResponse | null | undefined, currentAmp: Pedal): Pedal | null {
  if (!response?.ok || !Array.isArray(response.virtualStack)) {
    return null;
  }
  const runtimeEntry = response.virtualStack.find((entry) => {
    if (!isRecord(entry)) {
      return false;
    }
    if (entry._runtime_resident_only === true) {
      return false;
    }
    const instanceId = stringValue(entry, 'instanceId') ?? stringValue(entry, 'instance_id');
    return (
      (currentAmp.instanceId && instanceId === currentAmp.instanceId) ||
      stringValue(entry, 'id') === currentAmp.id
    );
  });
  if (!isRecord(runtimeEntry)) {
    return null;
  }
  return {
    ...currentAmp,
    id: stringValue(runtimeEntry, 'id') ?? currentAmp.id,
    name: stringValue(runtimeEntry, 'name') ?? currentAmp.name,
    type: stringValue(runtimeEntry, 'type') ?? currentAmp.type,
    color: stringValue(runtimeEntry, 'color') ?? currentAmp.color,
    shape: normalisePedalShape(runtimeEntry.shape, currentAmp.shape),
    isVirtual: boolRecordValue(runtimeEntry, 'isVirtual') ?? boolRecordValue(runtimeEntry, 'is_virtual') ?? currentAmp.isVirtual,
    enabled: boolRecordValue(runtimeEntry, 'enabled') ?? currentAmp.enabled,
    parameters: numberMapValue(runtimeEntry.parameters) ?? currentAmp.parameters,
    parameterDefs: Array.isArray(runtimeEntry.parameterDefs)
      ? runtimeEntry.parameterDefs as Pedal['parameterDefs']
      : Array.isArray(runtimeEntry.parameter_defs)
        ? runtimeEntry.parameter_defs as Pedal['parameterDefs']
        : currentAmp.parameterDefs,
    instanceId: stringValue(runtimeEntry, 'instanceId') ?? stringValue(runtimeEntry, 'instance_id') ?? currentAmp.instanceId,
    metadata: isRecord(runtimeEntry.metadata) ? { ...runtimeEntry.metadata } : currentAmp.metadata,
  };
}


export function virtualAmpStagePresent(stage: AmpStageId, config: AmpStageConfig, ampPresent = true): boolean {
  if (!ampPresent) return false;
  if (stage === 'head') {
    return Boolean(
      (typeof config.head.modelId === 'string' && config.head.modelId.trim())
      || config.head.tubeIndex !== 18,
    );
  }
  if (stage === 'nam') {
    return Boolean(config.nam.fileA?.trim() || config.nam.fileB?.trim());
  }
  return Boolean(config.ir.modelId || config.ir.cabFile?.trim());
}


export function previewJamAmp(amp: Pedal, mode: JamStageBypass): Pedal {
  if (!mode || amp.type !== 'amp') return amp;
  if (mode === true) return { ...amp, enabled: false };
  const config = normaliseStageConfig(amp.metadata);
  for (const stage of ['head', 'nam', 'ir'] as const) {
    if (stageBypassed(mode, stage)) config[stage].enabled = false;
  }
  return { ...amp, metadata: { ...amp.metadata, [AMP_STAGE_CONFIG_KEY]: config } };
}

export function stageClearUpdates(stage: AmpStageId): Record<string, unknown> {
  if (stage === 'head') return { enabled: false, tubeIndex: 18, modelId: '' };
  if (stage === 'nam') return { enabled: false, dualMode: false, fileA: '', fileB: '' };
  return { enabled: false, modelId: '', cabFile: '', micFile: '' };
}

/** Used for offline edits and the single first-placement insertion only. */
export function withAmpStageUpdate(amp: Pedal, stage: AmpStageId, updates: Record<string, unknown>): Pedal {
  const config = normaliseStageConfig(amp.metadata);
  const hasHead = virtualAmpStagePresent('head', config);
  const hasNam = virtualAmpStagePresent('nam', config);
  if (!hasHead && stage === 'head' && updates.modelId) config.nam = { enabled: false, dualMode: false, fileA: '', fileB: '' };
  if (!hasNam && stage === 'nam' && (updates.fileA || updates.fileB)) config.head = { enabled: false, tubeIndex: 18 };
  if (stage === 'ir' && !updates.modelId && ('cabFile' in updates || 'micFile' in updates)) {
    const path = updates.cabFile ?? updates.micFile ?? '';
    if (path !== config.ir.cabFile && !('artworkId' in updates)) {
      updates = { ...updates, artworkId: 'ir' };
    }
    updates = { ...updates, modelId: '' };
  }
  const next = normaliseStageConfig({ [AMP_STAGE_CONFIG_KEY]: {
    ...config, [stage]: { ...config[stage], ...updates },
  } });
  let parameters = migrateCabControls(amp.parameters);
  if ((stage === 'head' && typeof updates.modelId === 'string') || (stage === 'nam' && !virtualAmpStagePresent('head', next))) {
    parameters = Object.fromEntries(Object.entries(parameters).filter(([key]) => !key.startsWith('amp_model')));
    const model = getGTXAmpModel(next.head.modelId);
    delete next.head.modelVersion;
    delete next.head.recipe;
    delete next.head.controls;
    if (model) {
      next.head.controls = Object.fromEntries(model.controls.map(control => [control.id, control.default]));
      for (const control of model.controls) parameters[gtxAmpStoredControlKey(model.id, control.id)] = control.default;
    } else if (!updates.modelId) delete next.head.modelId;
  }
  const parameterDefs = (amp.parameterDefs ?? []).filter(definition => !definition.gtx_name?.startsWith('cab.')
    && (!definition.gtx_name?.startsWith('amp_model.') || definition.gtx_name.startsWith(`amp_model.${next.head.modelId}.`)));
  if (next.ir.modelId) {
    Object.assign(parameters, FLAT_CAB_TONE);
    parameterDefs.push(...GTX_CAB_CONTROLS);
    const replacingCab = stage === 'ir' && typeof updates.modelId === 'string'
      && updates.modelId !== config.ir.modelId;
    if (replacingCab) next.ir.controls = Object.fromEntries(GTX_CAB_CONTROLS.map(control => [control.key, control.default]));
    for (const control of GTX_CAB_CONTROLS) {
      parameters[control.key] = replacingCab
        ? control.default
        : parameters[control.key] ?? next.ir.controls?.[control.key] ?? control.default;
    }
  } else {
    for (const control of GTX_CAB_CONTROLS) delete parameters[control.key];
    delete next.ir.controls;
  }
  return { ...amp, parameters, parameterDefs, metadata: { ...amp.metadata, [AMP_STAGE_CONFIG_KEY]: next } };
}

export function withAmpParameterValue(amp: Pedal, paramName: string, value: number): Pedal {
  const config = normaliseStageConfig(amp.metadata);
  const model = getGTXAmpModel(config.head.modelId);
  const control = model?.controls.find(entry => gtxAmpControlParameterKey(model.id, entry.id) === paramName);
  const cabControl = config.ir.modelId
    ? GTX_CAB_CONTROLS.find(entry => entry.key === paramName || entry.gtx_name === paramName)
    : undefined;
  return { ...amp,
    parameters: { ...amp.parameters, [paramName]: value,
      ...(model && control ? { [gtxAmpStoredControlKey(model.id, control.id)]: value } : {}) },
    metadata: control || cabControl ? { ...amp.metadata, [AMP_STAGE_CONFIG_KEY]: {
      ...config,
      ...(control ? { head: { ...config.head, controls: { ...config.head.controls, [control.id]: value } } } : {}),
      ...(cabControl ? { ir: { ...config.ir, controls: { ...config.ir.controls, [cabControl.key]: value } } } : {}),
    } } : amp.metadata,
  };
}

/** Head and NAM share one slot; IR changes remain independent. */
export function mergeRuntimeAmpStage(current: Pedal, canonical: Pedal, stage: AmpStageId): Pedal {
  const config = normaliseStageConfig(current.metadata);
  const nextConfig = normaliseStageConfig(canonical.metadata);
  const includesStage = (value: AmpStageId | undefined) => value === stage
    || (stage !== 'ir' && (value === 'head' || value === 'nam'));
  const definitionStage = (name: string): AmpStageId => name.startsWith('mnam.') ? 'nam'
    : (name.startsWith('jconv_mono.') || name.startsWith('cab.')) ? 'ir' : 'head';
  const stageForKey = (key: string, amp: Pedal): AmpStageId | undefined => {
    if (key.startsWith('amp_model')) return 'head';
    if (key.startsWith('mnam')) return 'nam';
    if (key.startsWith('jconv_mono') || key.startsWith('cab')) return 'ir';
    const definition = amp.parameterDefs?.find(entry => entry.key === key || entry.gtx_name === key);
    return definition ? definitionStage(String(definition.gtx_name ?? definition.key)) : undefined;
  };
  return { ...current,
    parameterDefs: canonical.parameterDefs ? [
      ...(current.parameterDefs ?? []).filter(definition => !includesStage(definitionStage(String(definition.gtx_name ?? definition.key)))),
      ...canonical.parameterDefs.filter(definition => includesStage(definitionStage(String(definition.gtx_name ?? definition.key)))),
    ] : current.parameterDefs,
    parameters: { ...Object.fromEntries(Object.entries(current.parameters ?? {}).filter(([key]) => !includesStage(stageForKey(key, current)))),
      ...Object.fromEntries(Object.entries(canonical.parameters ?? {}).filter(([key]) => includesStage(stageForKey(key, canonical)))),
      ...(stage === 'ir' && nextConfig.ir.modelId ? FLAT_CAB_TONE : {}) },
    metadata: { ...current.metadata, [AMP_STAGE_CONFIG_KEY]: stage === 'ir'
      ? { ...config, ir: nextConfig.ir }
      : { ...config, head: nextConfig.head, nam: nextConfig.nam } },
  };
}
