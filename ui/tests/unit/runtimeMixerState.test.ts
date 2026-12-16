import { describe, expect, it } from 'vitest';

import {
  mixerPayloadFromState,
  mixerPayloadFromPreset,
  mixerStateFromPresetPayload,
  updateVirtualLoopMuteInMixerChannels,
  virtualLoopEnabledFromFirmwarePayload,
  virtualLoopEnabledFromMixerChannels,
} from '../../src/lib/runtimeMixerState';

describe('preset mixer state resolution', () => {
  it('round-trips the exact six schema-2 levels even when derived dB fields are stale', () => {
    const levels = [17, 29, 41, 83, 67, 79];
    const payload = mixerPayloadFromState({
      channels: levels.map((level, index) => ({
        id: index + 1,
        name: `Channel ${index + 1}`,
        level,
        db: 0,
        pan: 0,
        mute: false,
        solo: false,
        type: 'loop',
      })),
      globalMuteEnabled: false,
      busBPhaseInvertEnabled: false,
    });

    expect(payload.schema_version).toBe('2.0');
    expect(mixerStateFromPresetPayload({ mixer: payload }).channels.map((channel) => channel.level))
      .toEqual(levels);
    expect((payload.channels as Array<{ db: number }>).map((channel) => channel.db))
      .toEqual([-26.56, -22.72, -35.4, -10.2, -3.3, -2.1]);
  });

  it('round-trips preset-scoped expression assignments in mixer metadata', () => {
    const payload = mixerPayloadFromState({
      expressionAssignments: {
        'virtual-loop-in-1': 1,
        'bus-b-gain': 2,
      },
    });

    expect((payload.metadata as Record<string, unknown>).expression_assignments).toEqual({
      'virtual-loop-in-1': 1,
      'bus-b-gain': 2,
    });
    expect(mixerStateFromPresetPayload({ mixer: payload }).expressionAssignments).toEqual({
      'virtual-loop-in-1': 1,
      'bus-b-gain': 2,
    });
  });

  it('keeps both linked mixer strips aligned with a virtual-loop relay bypass', () => {
    const channels = updateVirtualLoopMuteInMixerChannels(undefined, 1, false);

    expect(channels.find((channel) => channel.strip_id === 'virtual-loop-in-1')?.mute).toBe(true);
    expect(channels.find((channel) => channel.strip_id === 'virtual-loop-out-1')?.mute).toBe(true);
    expect(channels.find((channel) => channel.strip_id === 'virtual-loop-in-2')?.mute).toBe(false);
    expect(virtualLoopEnabledFromMixerChannels(channels, 1)).toBe(false);
    expect(virtualLoopEnabledFromMixerChannels(channels, 2)).toBe(true);
  });

  it('reads the acknowledged virtual relay bit from firmware responses', () => {
    expect(virtualLoopEnabledFromFirmwarePayload({ applied: { routeIov: 0x52 } }, 1)).toBe(true);
    expect(virtualLoopEnabledFromFirmwarePayload({ applied: { routeIov: 0x5a } }, 1)).toBe(false);
    expect(virtualLoopEnabledFromFirmwarePayload({ routeState: { applied: { routeIov: 0x58 } } }, 2)).toBe(true);
    expect(virtualLoopEnabledFromFirmwarePayload({}, 2)).toBeNull();
  });

  it('hydrates a compact schema-2 mixer instead of falling back to maximum levels', () => {
    const state = mixerStateFromPresetPayload({
      name: 'Compact preset',
      mixer: {
        type: 'Mixer',
        schema_version: '2.0',
        data: [[12, 24, 36, 48, 60, 72], (1 << 2) | (1 << 12) | (1 << 13)],
      },
    });

    expect(state.channels.map((channel) => channel.level)).toEqual([12, 24, 36, 48, 60, 72]);
    expect(state.channels[2].mute).toBe(true);
    expect(state.globalMuteEnabled).toBe(true);
    expect(state.busBPhaseInvertEnabled).toBe(true);
  });

  it('selects hydrated compatibility channels from a merged preset', () => {
    const hydratedChannels = [
      { strip_id: 'virtual-loop-in-1', level: 20, db: -102 },
      { strip_id: 'virtual-loop-in-2', level: 30, db: -89.25 },
      { strip_id: 'bus-a-gain', level: 40, db: -36 },
      { strip_id: 'bus-b-gain', level: 50, db: -30 },
      { strip_id: 'virtual-loop-out-1', level: 60, db: -4 },
      { strip_id: 'virtual-loop-out-2', level: 70, db: -3 },
    ];
    const preset = {
      name: 'Merged preset',
      mixer: { type: 'Mixer', schema_version: '2.0' },
      mixerSettings: hydratedChannels,
    };

    expect(mixerPayloadFromPreset(preset)).toBe(hydratedChannels);
    expect(mixerStateFromPresetPayload(preset).channels.map((channel) => channel.level))
      .toEqual([20, 30, 40, 50, 60, 70]);
  });

  it('keeps the fallback scoped to presets that have no mixer snapshot', () => {
    const fallback = {
      channels: [
        { strip_id: 'virtual-loop-in-1', level: 25, db: -95.63 },
      ],
      globalMuteEnabled: true,
    };

    const state = mixerStateFromPresetPayload({ name: 'No mixer here' }, fallback);

    expect(state.channels[0].level).toBe(25);
    expect(state.globalMuteEnabled).toBe(true);
  });
});
