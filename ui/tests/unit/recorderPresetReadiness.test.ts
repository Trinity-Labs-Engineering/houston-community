import { describe, expect, it } from 'vitest';
import type { FirmwareRouteState } from '../../src/lib/houstonApi';
import { firmwareRouteStateFromPresetPayload } from '../../src/lib/presetEditorState';
import { recorderPresetWarnings, recorderAccessWarnings, recorderEnabledFromPreset } from '../../src/lib/recorderPresetReadiness';

function route(overrides: Partial<FirmwareRouteState> = {}): FirmwareRouteState {
  return {
    inputRouting: { A: 1, B: 2 },
    outputRouting: { A: 1, B: 2 },
    virtualLoop1Enabled: true,
    virtualLoop2Enabled: true,
    busASlots: [3, 1],
    busBSlots: [2],
    ...overrides,
  };
}

describe('recorder preset readiness', () => {
  it('blocks a preset with no active virtual loops', () => {
    const warnings = recorderPresetWarnings('Clean', route({
      virtualLoop1Enabled: false,
      virtualLoop2Enabled: false,
    }));

    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatchObject({ kind: 'no-virtual-loops' });
    expect(warnings[0].message).toContain('The Clean preset');
  });

  it('requires conversion of mono presets to stereo', () => {
    expect(recorderPresetWarnings('Mono Delay', route({
      virtualLoop2Enabled: false,
    }))[0].kind).toBe('no-virtual-loops');
  });

  it('blocks one active virtual loop when an effect follows it', () => {
    expect(recorderPresetWarnings('Mono Delay', route({
      virtualLoop2Enabled: false,
      busASlots: [1, 3],
    }))[0].kind).toBe('no-virtual-loops');
  });

  it('requires VL-1 as well as VL-2', () => {
    expect(recorderPresetWarnings('Mono B', route({
      virtualLoop1Enabled: false,
      busASlots: [3],
      busBSlots: [4, 2],
    }))[0].kind).toBe('no-virtual-loops');
  });

  it('blocks two active virtual loops placed on the same bus', () => {
    expect(recorderPresetWarnings('Lead', route({
      busASlots: [1, 2],
      busBSlots: [],
    }))[0].kind).toBe('stereo-routing');
  });

  it('blocks separately routed virtual loops when an effect follows either loop', () => {
    expect(recorderPresetWarnings('Ambient', route({
      busASlots: [1, 3],
      busBSlots: [2],
    }))[0].kind).toBe('stereo-routing');
  });

  it('allows two active virtual loops at the ends of separate buses', () => {
    expect(recorderPresetWarnings('Stereo', route())).toEqual([]);
  });

  it('allows the merged FA Dist shape when physical L1/L2 pedals are bypassed but both virtual loops are enabled', () => {
    const faDistRoute = firmwareRouteStateFromPresetPayload({
      bus_state: '10000200',
      route_state: { route_iov: 0xd0, route_slots: 0xf2, route_misc: 0xc0 },
      bus_a: [{
        name: 'Dist',
        loop_id: 'L1',
        enabled: false,
        metadata: { slot_index: 0 },
      }],
      bus_b: [{
        name: 'Blues Driver',
        loop_id: 'L2',
        enabled: false,
        metadata: { slot_index: 0 },
      }],
      metadata: {
        ui_state: {
          virtual_loop_1_enabled: true,
          virtual_loop_2_enabled: true,
        },
      },
    });

    expect(faDistRoute).toMatchObject({
      virtualLoop1Enabled: true,
      virtualLoop2Enabled: true,
      busASlots: [1],
      busBSlots: [2],
      loopBypass: { 1: true, 2: true },
    });
    expect(recorderPresetWarnings('FA Dist', faDistRoute)).toEqual([]);
  });

  it('continues to reject the merged Bypass shape', () => {
    const bypassRoute = firmwareRouteStateFromPresetPayload({
      bus_state: '00000000',
      route_state: { route_iov: 0xda, route_slots: 0x01, route_misc: 0xc0 },
      bus_a: [],
      bus_b: [],
      metadata: {
        ui_state: {
          virtual_loop_1_enabled: false,
          virtual_loop_2_enabled: false,
        },
      },
    });

    expect(recorderPresetWarnings('Bypass', bypassRoute)[0].kind).toBe('no-virtual-loops');
  });
});

describe('Rev-E independent virtual routes', () => {
  it('allows the fixed stereo post positions without L1/L2 anchors', () => {
    const [v1, v2] = [3, 6];
    expect(recorderPresetWarnings('Stereo', route({ virtualRoute: { v1, v2 }, busASlots: [4], busBSlots: [3] }))).toEqual([]);
  });
  it('requires conversion instead of borrowing analog loops', () => {
    expect(recorderPresetWarnings('Analog', route({ virtualRoute: { v1: 0, v2: 0 }, virtualLoop1Enabled: false, virtualLoop2Enabled: false }))).not.toEqual([]);
    expect(recorderPresetWarnings('Bypassed virtual', route({ virtualRoute: { v1: 1, v2: 4 }, virtualLoop1Enabled: false, virtualLoop2Enabled: false }))).not.toEqual([]);
  });
  it.each([[1, 6], [2, 6], [3, 4], [3, 5], [6, 3]])('rejects effects after a virtual loop at %s/%s', (v1, v2) => {
    expect(recorderPresetWarnings('Combo', route({ virtualRoute: { v1, v2 } }))[0].kind).toBe('stereo-routing');
  });
  it('allows legacy virtual-only pre positions', () => {
    expect(recorderPresetWarnings('Virtual', route({ virtualRoute: { v1: 1, v2: 4 } }), true)).toEqual([]);
  });
  it('rejects two independent virtual loops on the same bus', () => {
    expect(recorderPresetWarnings('Combo', route({ virtualRoute: { v1: 2, v2: 3 } }))[0].kind).toBe('stereo-routing');
  });
});

describe('per-preset recorder opt-in', () => {
  it('defaults existing presets to disabled and requires explicit true', () => {
    for (const payload of [{}, { metadata: {} }, { metadata: { recorder_enabled: 'true' } }]) {
      expect(recorderEnabledFromPreset(payload)).toBe(false);
    }
    expect(recorderEnabledFromPreset({ metadata: { recorder_enabled: true } })).toBe(true);
    expect(recorderEnabledFromPreset({ metadata: { ui_state: { editor_variant: 'virtual-only' } } })).toBe(true);
  });
  it('blocks a valid route until enabled, and an invalid route even when enabled', () => {
    expect(recorderAccessWarnings('Clean', route(), false)[0].kind).toBe('not-enabled');
    expect(recorderAccessWarnings('Clean', route(), true)).toEqual([]);
    expect(recorderAccessWarnings('Clean', route({ busASlots: [1, 3] }), true)[0].kind).toBe('stereo-routing');
  });
});
