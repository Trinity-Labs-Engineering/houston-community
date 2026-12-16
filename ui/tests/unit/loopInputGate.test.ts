import { expect, it } from 'vitest';
import { splitVirtualStack } from '../../src/lib/ampUtilityPedal';
import { clampPrimaryVirtualStack, hydrateVirtualStack, serialiseVirtualStack } from '../../src/lib/presetEditorState';

it('round-trips the fixed gate with all five movable pedals and an amp', () => {
  const pedals = Array.from({length: 5}, (_, i) => ({id: 'effect-' + i, instance_id: 'slot-' + i}));
  const legacy = [...pedals, {id: 'amp', type: 'amp'}];
  expect(splitVirtualStack(hydrateVirtualStack(legacy)).inputGate).toBeNull();
  const gate = {id: 'loop_input_gate', instance_id: 'loop2-input-gate', enabled: false, parameters: {threshold: 0.075}};
  const saved = serialiseVirtualStack(clampPrimaryVirtualStack(hydrateVirtualStack([gate, ...legacy])));
  const restored = splitVirtualStack(hydrateVirtualStack(saved));
  expect(restored.pedalStack.map(pedal => pedal.instanceId)).toEqual(pedals.map(pedal => pedal.instance_id));
  expect(restored.ampInStack?.id).toBe('amp');
  expect(restored.inputGate).toMatchObject({
    instanceId: gate.instance_id, enabled: false, parameters: gate.parameters,
    parameterDefs: [{key: 'threshold', gtx_name: 'loop_input_gate.threshold'}],
  });
});
