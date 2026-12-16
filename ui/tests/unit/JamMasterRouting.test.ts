import { describe, expect, it } from 'vitest';
import { normaliseJamMasterRouting, withJamMasterRouting } from '../../src/lib/jamMasterRouting';
import type { FirmwareRouteState } from '../../src/lib/houstonApi';

const baseRoute: FirmwareRouteState = {
  inputRouting: { A: 1, B: 2 },
  outputRouting: { A: 1, B: 2 },
  virtualLoop1Enabled: true,
  virtualLoop2Enabled: false,
  busASlots: [1, 3],
  busBSlots: [2],
};

describe('Jam master routing', () => {
  it('defaults to bypass, including previously stored choices without opt-in', () => {
    const modes = normaliseJamMasterRouting({ input: 'single', output: 'mono' });
    expect(modes.enabled).toBe(false);
    expect(withJamMasterRouting(baseRoute, modes)).toBe(baseRoute);
  });
  it('encodes every hardware input and output selection while retaining loop bypass', () => {
    for (const a of [1, 2]) {
      for (const b of [1, 2]) {
        for (const [left, right, bits] of [
          ['BUSA', 'BUSB', 0x10], ['BUSB', 'BUSA', 0x20], ['BUSA', 'MIX', 0x11],
          ['BUSB', 'MIX', 0x21], ['MIX', 'BUSA', 0x24], ['MIX', 'BUSB', 0x14], ['MIX', 'MIX', 0x15],
        ] as const) {
          const modes = normaliseJamMasterRouting({ enabled: true, inputRouting: { A: a, B: b }, outputSources: { 1: left, 2: right } });
          expect(withJamMasterRouting(baseRoute, modes).routeIov).toBe(bits | 0x02 | (a === 2 ? 0x80 : 0) | (b === 2 ? 0x40 : 0));
        }
      }
    }
  });
  it('overrides only I/O while retaining loop and virtual-loop state', () => {
    const route = withJamMasterRouting(baseRoute, normaliseJamMasterRouting({ enabled: true, input: 'single', output: 'mono' }));

    expect(route.inputRouting).toEqual({ A: 1, B: 1 });
    expect(route.outputRouting).toEqual({ A: 'MIX', B: 'MIX' });
    expect(route.routeIov).toBe(0x17);
    expect(route.busASlots).toEqual([1, 3]);
    expect(route.busBSlots).toEqual([2]);
    expect(route.virtualLoop1Enabled).toBe(true);
    expect(route.virtualLoop2Enabled).toBe(false);
  });
});
