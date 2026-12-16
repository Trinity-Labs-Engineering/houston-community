import { describe, expect, it } from 'vitest';
import { availableTempoSubdivisions, effectiveTempoSubdivision } from '../../src/lib/tempoSubdivisions';
import { hydrateVirtualStack } from '../../src/lib/presetEditorState';
import { virtualPedalControlPlacements } from '../../src/components/views/models/pedals/VirtualPedalArtwork';
import { isMidiClockParameter } from '../../src/components/views/VirtualLoopEditor';
import { migrateTempoControls } from '../../src/lib/tempoControlMigration';

describe('tempo limits', () => {
  it('only offers exact supported tempos at the boundaries', () => {
    expect(availableTempoSubdivisions(180, 24, 360)).toEqual([.25, .5, 1, 2]);
    expect(availableTempoSubdivisions(180.01, 24, 360)).toEqual([.25, .5, 1]);
    expect(availableTempoSubdivisions(120, 24, 360)).toEqual([.25, .5, 1, 2, 3]);
    expect(availableTempoSubdivisions(30, 24, 360)).toEqual([1, 2, 3, 4, 6, 8, 12]);
    expect(availableTempoSubdivisions(361, 24, 360)).toEqual([]);
    expect(availableTempoSubdivisions(NaN, 24, 360)).toEqual([]);
    expect(availableTempoSubdivisions(10, 24, 360)).toEqual([3, 4, 6, 8, 12]);
  });
  it('adapts existing clock assignments as tempo rises and falls', () => {
    expect(effectiveTempoSubdivision(90, 4, 24, 360)).toBe(4);
    expect(effectiveTempoSubdivision(180, 4, 24, 360)).toBe(2);
    expect(effectiveTempoSubdivision(200, 4, 24, 360)).toBe(1);
    expect(effectiveTempoSubdivision(90, 4, 24, 360)).toBe(4);
  });
});

describe('saved tempo controls', () => {
  it('hydrates compact old presets into clock-eligible controls matched to artwork', () => {
    for (const [name, key, value, expected] of [
      ['Duck Delay', 'time', 500, 120], ['Reverse Delay', 'time', 1000, 60],
      ['Mono Chorus', 'freq', 2, 120], ['Mono Flanger Plus', 'freq', 1, 60],
      ['Tremolo', 'freq', 5, 300], ['Mono Univibe', 'freq', 4.4, 264],
    ] as const) {
      const [pedal] = hydrateVirtualStack([{ name, parameters: { [key]: value } }]);
      expect(pedal.parameters?.bpm).toBe(expected);
      expect(pedal.parameters?.[key]).toBeUndefined();
      const control = pedal.parameterDefs!.find((definition) => definition.key === 'bpm')!;
      expect(isMidiClockParameter(control)).toBe(true);
      expect(virtualPedalControlPlacements(pedal).find((placement) => placement.parameterKey === 'bpm')?.label)
        .toBe(name.endsWith('Delay') ? 'Time (ms)' : 'BPM');
      const [restored] = hydrateVirtualStack([{ name, parameters: pedal.parameters }]);
      expect(restored.parameters?.bpm).toBe(expected);
    }
  });

  it('converts milliseconds and expression direction only once', () => {
    const migrated = migrateTempoControls([
      { key: 'time', label: 'Time', gtx_name: 'duckDelay.time', min: 1, max: 2000 },
    ], { time: 500 }, { expression_assignments: { time: { pedal: 1, minimum: 250, maximum: 1000 } } });
    expect(migrated.parameters.bpm).toBe(120);
    expect(migrated.parameterDefs?.[0]).toMatchObject({ gtx_name: 'duckDelay.bpm', label: 'Time (ms)', min: 24, max: 6000, pot_type: 'Pot' });
    expect(migrated.metadata.expression_assignments).toEqual({ bpm: { pedal: 1, minimum: 60, maximum: 240, inverted: true } });
    expect(migrateTempoControls(migrated.parameterDefs, migrated.parameters, migrated.metadata)).toEqual(migrated);
  });
  it('converts Hz and replaces legacy output gain with a useful depth', () => {
    const migrated = migrateTempoControls([
      { key: 'freq', label: 'Freq', gtx_name: 'tremolo.freq', min: 0.1, max: 50 },
      { key: 'level', label: 'Level', gtx_name: 'phaser_mono.level', min: -10, max: 10 },
    ], { freq: 5, level: 0 }, {});
    expect(migrated.parameters).toEqual({ bpm: 300, depth: 0.5 });
  });
});
