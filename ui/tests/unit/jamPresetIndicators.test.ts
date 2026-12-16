import { describe, expect, it } from 'vitest';
import {
  averageGuitarixDspUsagePercent,
  jamPresetIndicatorFacts,
} from '../../src/lib/jamPresetIndicators';

function recordableRoute() {
  return {
    route_iov: 80,
    route_slots: 242,
    route_misc: 192,
    bus_a_slots: [1],
    bus_b_slots: [2],
    v1_bypass: false,
    v2_bypass: false,
  };
}

describe('Jam preset indicators', () => {
  it('describes virtual MIDI, expression, amp and recorder capabilities', () => {
    const facts = jamPresetIndicatorFacts('Lead', {
      ...recordableRoute(),
      midi: { midi_out: ['1,7'] },
      mixer: { channels: [], metadata: { expression_assignments: { 'bus-a-gain': 2 } } },
      virtual_stack: [{
        id: 'virtual-amp-stack',
        type: 'amp',
        metadata: {
          expression_assignments: { gain: { pedal: 1 } },
          amp_stage_config: { head: { enabled: true, modelId: 'test-head' } },
        },
      }],
      metadata: { recorder_enabled: true, ui_state: { editor_variant: 'virtual-only' } },
    });

    expect(facts).toMatchObject({
      usesVirtualLoops: true,
      usesMidi: true,
      recorderCapable: true,
      expressionPedals: [1, 2],
      presetType: 'virtual',
    });
    expect(facts.ampStackSignature).not.toBeNull();
  });

  it('treats a standard preset with virtual processing as a combo', () => {
    expect(jamPresetIndicatorFacts('Combo', {
      ...recordableRoute(),
      virtual_stack: [{ id: 'delay', type: 'delay' }],
      metadata: { ui_state: { editor_variant: 'standard' } },
    }).presetType).toBe('combo');
  });

  it('averages the two VLE Guitarix lane percentages once', () => {
    expect(averageGuitarixDspUsagePercent({
      ok: true,
      performance: {
        guitarixPerformance: [
          { name: 'VL1', available: true, cpuLoad: 20 },
          { name: 'VL2', available: true, cpuLoad: 40 },
        ],
      },
    })).toBe(30);
  });
});
