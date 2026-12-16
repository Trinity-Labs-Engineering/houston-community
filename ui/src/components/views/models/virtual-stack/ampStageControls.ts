import { AMP_PARAMETER_DEFS } from '../../../../lib/presetPedalCatalog';
import { normaliseStageConfig } from './ampStageConfig';
import type { AmpStageConfig, Pedal, PedalParameterDefinition } from './types';
import { getDefaultPotValue, normalisePotValue } from './pedalParameterUtils';
import { getGTXAmpModel, gtxAmpControlParameterKey, gtxAmpControlValue, type GTXAmpControlTarget } from './gtxAmpModels';
import { getGTXCabModel, GTX_CAB_CONTROLS, migrateCabControls } from './gtxCabModels';
export interface RuntimeControl {
  key: string;
  label: string;
  gtxName: string;
  parameterName: string;
  min: number;
  max: number;
  value: number;
  defaultValue: number;
  step?: number;
  potType?: string;
}

export function buildRuntimeControls(amp: Pedal, stage: 'head' | 'nam' | 'ir'): RuntimeControl[] {
  const stageConfig = normaliseStageConfig(amp.metadata);
  const cabinet = stage === 'ir' && getGTXCabModel(stageConfig.ir.modelId);
  const parameters = cabinet ? migrateCabControls(amp.parameters) : amp.parameters;
  // Saved/offline stacks can carry a cabinet selection without runtime definitions.
  // The cabinet catalog is authoritative for all three controls and their defaults.
  const definitions: PedalParameterDefinition[] = cabinet ? GTX_CAB_CONTROLS.map(control => ({
    ...control,
    key: amp.parameterDefs?.find(definition => definition.gtx_name === control.gtx_name)?.key ?? control.key,
  })) : (amp.parameterDefs?.length ? amp.parameterDefs : AMP_PARAMETER_DEFS).filter(definition => {
    const name = String(definition.gtx_name || '');
    if (name.includes('.tone_')) return false;
    return stage === 'head' ? !['mnam.', 'nam.', 'mrtneural.', 'jconv_mono.', 'cab.', 'amp_model.'].some(prefix => name.startsWith(prefix))
      : name.startsWith(stage === 'nam' ? 'mnam.' : 'jconv_mono.');
  });
  return definitions.map((definition) => {
    const key = definition.key;
    const label = definition.display_name || definition.label || key;
    const gtxName = String(definition.gtx_name || '');
    const min = Number.isFinite(Number(definition.min)) ? Number(definition.min) : 0;
    const max = Number.isFinite(Number(definition.max)) ? Number(definition.max) : 1;
    const fallback = definition.default ?? definition.default_value
      ?? getDefaultPotValue(min, max, definition.pot_type, definition.step);
    const value = normalisePotValue(
      typeof parameters?.[key] === 'number'
        ? parameters[key]
        : typeof parameters?.[gtxName] === 'number'
          ? parameters[gtxName]
          : cabinet && typeof stageConfig.ir.controls?.[definition.key] === 'number'
            ? stageConfig.ir.controls[definition.key]
            : fallback,
      min,
      max,
      definition.pot_type,
      definition.step,
    );
    return {
      key,
      label,
      gtxName,
      parameterName: gtxName || key,
      min,
      max,
      value,
      defaultValue: fallback,
      step: definition.step,
      potType: definition.pot_type,
    };
  });
}


export interface AmpControl {
  defaultValue: number; id: string; label: string; value: number;
  parameterName: string; levelTarget?: GTXAmpControlTarget;
}
export function buildHeadControls(amp: Pedal, stageConfig: AmpStageConfig): AmpControl[] {
  const model = getGTXAmpModel(stageConfig.head.modelId);
  return model?.controls.map(control => ({
    id: control.id, label: control.label,
    value: gtxAmpControlValue(stageConfig.head, control, amp),
    defaultValue: control.default,
    parameterName: gtxAmpControlParameterKey(model.id, control.id),
    // Display the user's level relative to the calibrated noon position.
    // The recipe's internal makeup gain is applied only by the backend.
    levelTarget: control.id === 'level' ? {
      ...control.targets[0],
      points: control.targets[0].points.map(([position, db]): [number, number] => [position, db - model.outputTrimDb]),
    } : undefined,
  })) ?? [];
}
