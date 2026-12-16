import { describe, expect, it } from 'vitest';
import { virtualStackSyncSignature } from '../../src/lib/virtualStackSyncSignature';
import type { AmpStageConfig, Pedal } from '../../src/components/views/models/virtual-stack/types';

function amp(): Pedal {
  return {
    id: 'virtual-amp', instanceId: 'amp-1', name: 'Amp', type: 'amp', color: '', shape: 'rectangle', enabled: true,
    parameters: { amp_model_marshall_jcm800_gain: 0.5 },
    metadata: {
      amp_stage_config: {
        head: { enabled: true, modelId: 'marshall-jcm800', tubeIndex: 18, controls: { gain: 0.5 }, recipe: { version: 1, gain: 0.5 } },
        nam: { enabled: false, dualMode: false, fileA: '', fileB: '' },
        ir: { enabled: false, cabFile: '', micFile: '' },
      } satisfies AmpStageConfig,
    },
  };
}

function config(pedal: Pedal): AmpStageConfig {
  return pedal.metadata!.amp_stage_config as AmpStageConfig;
}

describe('virtual stack synchronization signature', () => {
  it('does not reload a stack when model macros or their derived recipe snapshot change', () => {
    const before = amp();
    const after = amp();
    after.parameters!.amp_model_marshall_jcm800_gain = 0.8;
    after.parameters!['amp_model.marshall-jcm800.gain'] = 0.8;
    config(after).head.controls!.gain = 0.8;
    config(after).head.recipe = { version: 1, gain: 0.8, expandedTargets: { 'JCM800Pre.P6v': 0.8 } };
    expect(virtualStackSyncSignature([after])).toBe(virtualStackSyncSignature([before]));
  });

  it('leaves expression changes to the dedicated assignment RPC', () => {
    const before = amp();
    const after = amp();
    after.metadata!.expression_assignments = { 'amp_model.marshall-jcm800.gain': { pedal: 1 } };
    expect(virtualStackSyncSignature([after])).toBe(virtualStackSyncSignature([before]));
  });

  it.each([
    ['model identity', (stage: AmpStageConfig) => { stage.head.modelId = 'vox-ac30'; }],
    ['legacy tube topology', (stage: AmpStageConfig) => { stage.head.tubeIndex = 14; }],
    ['head bypass', (stage: AmpStageConfig) => { stage.head.enabled = false; }],
    ['NAM selection', (stage: AmpStageConfig) => { stage.nam.fileA = '/models/clean.nam'; }],
    ['NAM second voice', (stage: AmpStageConfig) => { stage.nam.fileB = '/models/drive.nam'; }],
    ['NAM mode', (stage: AmpStageConfig) => { stage.nam.dualMode = true; }],
    ['NAM bypass', (stage: AmpStageConfig) => { stage.nam.enabled = true; }],
    ['IR selection', (stage: AmpStageConfig) => { stage.ir.cabFile = '/irs/room.wav'; }],
    ['IR bypass', (stage: AmpStageConfig) => { stage.ir.enabled = true; }],
  ] as const)('still synchronizes %s changes', (_name, change) => {
    const before = amp();
    const after = amp();
    change(config(after));
    expect(virtualStackSyncSignature([after])).not.toBe(virtualStackSyncSignature([before]));
  });

  it('still synchronizes pedal structure, bypass and legacy NAM path changes', () => {
    const before = amp();
    const signature = virtualStackSyncSignature([before]);
    for (const changes of [
      { instanceId: 'amp-2' }, { enabled: false }, { id: 'different-amp' }, { type: 'delay' },
      { metadata: { ...before.metadata, nam_path: '/models/legacy.nam' } },
    ]) {
      expect(virtualStackSyncSignature([{ ...before, ...changes }])).not.toBe(signature);
    }
    const effect: Pedal = { ...before, id: 'effect', instanceId: 'effect-1', type: 'delay' };
    expect(virtualStackSyncSignature([before, effect])).not.toBe(virtualStackSyncSignature([effect, before]));
    expect(virtualStackSyncSignature([])).not.toBe(signature);
  });

  it('never removes persisted controls or recipe snapshots from the source', () => {
    const source = amp();
    const saved = JSON.stringify(source);
    virtualStackSyncSignature([source]);
    expect(JSON.stringify(source)).toBe(saved);
  });

  it('accepts legacy amps without curated model metadata', () => {
    const source = amp();
    delete source.metadata!.amp_stage_config;
    expect(JSON.parse(virtualStackSyncSignature([source]))[0].ampStageConfig).toBeNull();
  });
});
