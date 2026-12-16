import { useState } from 'react';
import { vi } from 'vitest';
import { VirtualLoopEditor, buildDefaultAmpInstance, type VirtualLoopEditorProps } from '../../src/components/views/VirtualLoopEditor';
import { withAmpStageUpdate, withAmpParameterValue } from '../../src/components/views/models/virtual-stack/ampStageConfig';
import { withParameterExpressionAssignment } from '../../src/lib/presetExpressionAssignments';
import { DEFAULT_APP_THEME } from '../../src/lib/appTheme';
import type { Pedal } from '../../src/components/views/models/virtual-stack/types';

export function ampStackCallbacks() {
  return { stage: vi.fn(async () => ({ ok: true })), ensure: vi.fn(async () => ({ ok: true })),
    update: vi.fn(), toggle: vi.fn(), parameter: vi.fn(), preview: vi.fn(), assignment: vi.fn(), refresh: vi.fn(async () => ({ ok: true })), close: vi.fn() };
}
export function AmpStackTestHarness({ initial = [], second = [], callbacks, ...overrides }: {
  initial?: Pedal[]; second?: Pedal[]; callbacks: ReturnType<typeof ampStackCallbacks>;
} & Partial<VirtualLoopEditorProps>) {
  const [first, setFirst] = useState(initial);
  const [other, setOther] = useState(second);
  const stageChange = (loop: number) => async (instanceId, stage, updates) => {
    const response = await callbacks.stage(instanceId, stage, updates, loop);
    if (response?.ok) (loop === 1 ? setFirst : setOther)(current => current.map(amp => amp.instanceId === instanceId ? withAmpStageUpdate(amp, stage, updates) : amp));
    return response;
  };
  return <VirtualLoopEditor virtualLoop1Stack={first} virtualLoop2Stack={other} virtualLoop1Enabled virtualLoop2Enabled
    onClose={callbacks.close} onUpdateLoop1Stack={stack => { callbacks.update(stack); setFirst(stack); }}
    onUpdateLoop2Stack={stack => { callbacks.update(stack); setOther(stack); }}
    onLoop1EnabledChange={vi.fn()} onLoop2EnabledChange={vi.fn()}
    onEnsureAmpStage={async (loop, stage, updates) => {
      const response = await callbacks.ensure(loop, stage, updates);
      if (response?.ok) (loop === 'loop1' ? setFirst : setOther)(current => [...current, withAmpStageUpdate(buildDefaultAmpInstance(loop), stage, updates)]);
      return response;
    }}
    onLoop1ParameterChange={(id, key, value) => { callbacks.parameter(id, key, value); setFirst(current => current.map(amp => amp.instanceId === id ? withAmpParameterValue(amp, key, value) : amp)); }}
    onLoop2ParameterChange={callbacks.parameter} onLoop1ParameterPreview={callbacks.preview} onLoop2ParameterPreview={callbacks.preview}
    onLoop1ExpressionAssignmentChange={(id, key, assignment) => { callbacks.assignment(id, key, assignment); setFirst(current => current.map(amp => amp.instanceId === id ? { ...amp, metadata: withParameterExpressionAssignment(amp.metadata, key, assignment) } : amp)); }}
    onLoop1NamFileChange={vi.fn()} onLoop2NamFileChange={vi.fn()}
    onLoop1AmpStageChange={stageChange(1)} onLoop2AmpStageChange={stageChange(2)}
    onLoop1AmpStageStatusRefresh={callbacks.refresh} onLoop2AmpStageStatusRefresh={callbacks.refresh}
    onLoop1TogglePedalEnabled={(id, enabled) => { callbacks.toggle(id, enabled, 1); setFirst(current => current.map(pedal => pedal.instanceId === id ? { ...pedal, enabled } : pedal)); }}
    onLoop2TogglePedalEnabled={(id, enabled) => { callbacks.toggle(id, enabled, 2); setOther(current => current.map(pedal => pedal.instanceId === id ? { ...pedal, enabled } : pedal)); }}
    virtualLibrary={[]} theme={DEFAULT_APP_THEME}
    {...overrides} />;
}
