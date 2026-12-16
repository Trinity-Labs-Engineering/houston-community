import library from '@pytarix/pedals/lib/Modulation.json';
import type { Pedal, PedalParameterDefinition } from '../components/views/models/virtual-stack/types';

const controls = new Map(library.flatMap(model => model.pots)
  .filter(pot => 'default_val' in pot && 'step' in pot)
  .map(pot => [pot.gtx_name, pot]));

export const harmonicTremolo = library.find(model => model.id === 'harmonic_tremolo')!;
export const isVirtualCapo = (pedal: Pedal) => pedal.parameterDefs?.some(def => def.gtx_name === 'virtual_capo.semitone') ?? false;
export const isHarmonicTremolo = (pedal: Pedal) => pedal.parameterDefs?.some(def => def.gtx_name?.startsWith('harmonic_tremolo.')) ?? false;
export const modulationControl = (source?: string) => controls.get(source ?? '');
export const modulationControlIsLogarithmic = (source?: string) => modulationControl(source)?.scale === 'log';

/** Old expanded presets gain the new ranges without rewriting stored values or assignments. */
export function refreshModulationDefinitions(definitions?: PedalParameterDefinition[]): PedalParameterDefinition[] | undefined {
  if (!definitions) return definitions;
  const result = definitions.map(definition => {
    const pot = modulationControl(definition.gtx_name);
    return pot ? { ...definition, min: pot.min_val, max: pot.max_val,
      default_value: pot.default_val, step: pot.step } : definition;
  });
  // Expanded presets retain an old control list; expose the instrument switch
  // there too, without replacing any saved values or expression assignments.
  for (const pot of controls.values()) {
    if (!pot.gtx_name.endsWith('.bass_mode')) continue;
    const prefix = pot.gtx_name.split('.')[0];
    if (result.some(definition => definition.gtx_name?.startsWith(`${prefix}.`))
      && !result.some(definition => definition.gtx_name === pot.gtx_name)) {
      result.push({ key: 'bass_mode', gtx_name: pot.gtx_name, label: pot.display_name,
        display_name: pot.display_name, min: pot.min_val, max: pot.max_val,
        default_value: pot.default_val, step: pot.step, pot_type: pot.pot_type });
    }
  }
  return result;
}
