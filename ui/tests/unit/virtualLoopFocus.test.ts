import { describe, expect, it } from 'vitest';
import { sameFocusTarget, virtualLoopFocusChain } from '../../src/lib/virtualLoopFocus';
import type { Pedal } from '../../src/components/views/models/virtual-stack/types';

const effect = (id: string): Pedal => ({ id, instanceId: `instance-${id}`, name: id, type: 'delay', color: '#123456' });
const amp: Pedal = { id: 'amp', name: 'Virtual Amp', type: 'amp', color: '#123456', metadata: { amp_stage_config: {
  head: { enabled: false, modelId: 'marshall-jcm800' },
  nam: { enabled: false, fileA: '/fixture/capture.nam' },
  ir: { enabled: false, modelId: '4x12' },
} } };

describe('virtual loop focus order', () => {
  it('follows the canonical effect order then present stages, including bypassed stages and excluding utilities', () => {
    const utility = { ...effect('rig-amp-controls'), name: 'Amp utilities' };
    const chain = virtualLoopFocusChain([effect('first'), amp, utility, effect('second')]);
    expect(chain.map(entry => entry.target)).toEqual([
      { kind: 'pedal', instanceId: 'instance-first' },
      { kind: 'pedal', instanceId: 'instance-second' },
      { kind: 'amp-stage', stage: 'head' },
      { kind: 'amp-stage', stage: 'nam' },
      { kind: 'amp-stage', stage: 'ir' },
    ]);
  });

  it('excludes effects outside the visible slot capacity while retaining present amp stages', () => {
    expect(virtualLoopFocusChain([effect('first'), amp, effect('hidden')], 1).map(entry => entry.target)).toEqual([
      { kind: 'pedal', instanceId: 'instance-first' },
      { kind: 'amp-stage', stage: 'head' },
      { kind: 'amp-stage', stage: 'nam' },
      { kind: 'amp-stage', stage: 'ir' },
    ]);
  });

  it('excludes absent amp stages and uses legacy pedal IDs when an instance is missing', () => {
    const legacy = { ...effect('legacy'), instanceId: undefined };
    expect(virtualLoopFocusChain([legacy]).map(entry => entry.target)).toEqual([{ kind: 'pedal', instanceId: 'legacy' }]);
    expect(virtualLoopFocusChain([])).toEqual([]);
  });

  it('compares instance and stage identity without confusing separate focus targets', () => {
    expect(sameFocusTarget({ kind: 'pedal', instanceId: 'a' }, { kind: 'pedal', instanceId: 'a' })).toBe(true);
    expect(sameFocusTarget({ kind: 'pedal', instanceId: 'a' }, { kind: 'pedal', instanceId: 'b' })).toBe(false);
    expect(sameFocusTarget({ kind: 'amp-stage', stage: 'head' }, { kind: 'amp-stage', stage: 'head' })).toBe(true);
    expect(sameFocusTarget({ kind: 'amp-stage', stage: 'head' }, { kind: 'amp-stage', stage: 'ir' })).toBe(false);
    expect(sameFocusTarget({ kind: 'pedal', instanceId: 'head' }, { kind: 'amp-stage', stage: 'head' })).toBe(false);
  });
});
