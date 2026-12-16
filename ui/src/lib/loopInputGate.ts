import template from '@pytarix/pedals/input-gate.json';
import type { Pedal } from '../components/views/models/virtual-stack/types';

export const gateThreshold = template.parameter_defs[0];
export const INPUT_GATE: Pedal = {
  ...template, shape: 'rounded', isVirtual: true, enabled: false,
  parameterDefs: template.parameter_defs, parameters: { threshold: gateThreshold.default_value },
};
export const isInputGate = (pedal: Pedal) => pedal.id === INPUT_GATE.id;
