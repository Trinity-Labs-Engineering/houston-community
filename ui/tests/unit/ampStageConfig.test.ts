import { describe, it, expect } from 'vitest';
import { AMP_STAGE_CONFIG_KEY, normaliseStageConfig } from '../../src/components/views/models/virtual-stack/ampStageConfig';
describe('amp stage configuration', () => {
  it('preserves both saved amp stages, model controls and IR on read', () => {
    const config = normaliseStageConfig({
      [AMP_STAGE_CONFIG_KEY]: {
        head: { tubeIndex: 18, modelId: 'marshall-jcm800', controls: { gain: 0.2, master: 0.7 }, recipe: { version: 1 } },
        nam: { enabled: true, fileA: '/models/existing.nam' },
        ir: { enabled: true, cabFile: '/irs/existing.wav' },
      },
    });
    expect(config.head).toMatchObject({ modelId: 'marshall-jcm800', controls: { gain: 0.2, master: 0.7 }, recipe: { version: 1 } });
    expect(config.nam).toMatchObject({ enabled: true, fileA: '/models/existing.nam' });
    expect(config.ir).toMatchObject({ enabled: true, cabFile: '/irs/existing.wav' });
  });

});

import { buildDefaultAmpInstance } from '../../src/components/views/VirtualLoopEditor';
import { withAmpStageUpdate, mergeRuntimeAmpStage, stageClearUpdates, withAmpParameterValue } from '../../src/components/views/models/virtual-stack/ampStageConfig';
it('replaces either amp type and merges both amp stages without losing the cab', () => {
  const head = withAmpStageUpdate(buildDefaultAmpInstance('loop1'), 'head', { modelId: 'marshall-jcm800', enabled: true });
  const current = withAmpStageUpdate(head, 'ir', { cabFile: '/cab.wav', enabled: true });
  const nam = withAmpStageUpdate(current, 'nam', { fileA: '/capture.nam', enabled: true });
  expect(normaliseStageConfig(nam.metadata).head).toEqual({ enabled: false, tubeIndex: 18 });
  expect(Object.keys(nam.parameters!).some(key => key.startsWith('amp_model'))).toBe(false);
  const merged = mergeRuntimeAmpStage(current, nam, 'nam');
  expect(normaliseStageConfig(merged.metadata)).toEqual(normaliseStageConfig(nam.metadata));
  const replaced = withAmpStageUpdate(merged, 'head', { modelId: 'marshall-jcm800', enabled: true });
  expect(normaliseStageConfig(replaced.metadata).nam).toEqual({ enabled: false, dualMode: false, fileA: '', fileB: '' });
  expect(normaliseStageConfig(mergeRuntimeAmpStage(merged, replaced, 'head').metadata)).toEqual(normaliseStageConfig(replaced.metadata));
});
it.each(['head', 'nam', 'ir'] as const)('merges and clears only the acknowledged %s stage', stage => {
  const original = withAmpStageUpdate(withAmpStageUpdate(withAmpStageUpdate(buildDefaultAmpInstance('loop1'), 'head', { modelId: 'marshall-jcm800' }), 'nam', { fileA: '/a.nam' }), 'ir', { cabFile: '/cab.wav' });
  const canonical = withAmpStageUpdate(original, stage, stageClearUpdates(stage));
  const current = { ...original, parameters: { ...original.parameters, another: .8 } };
  const merged = mergeRuntimeAmpStage(current, canonical, stage);
  const config = normaliseStageConfig(merged.metadata);
  const before = normaliseStageConfig(current.metadata);
  for (const other of ['head', 'nam', 'ir'] as const) if (other !== stage) expect(config[other]).toEqual(before[other]);
  expect(config[stage].enabled).toBe(false); expect(merged.parameters!.another).toBe(.8);
});
it('updates transport, stored macro key and head controls together', () => {
  const amp = withAmpStageUpdate(buildDefaultAmpInstance('loop1'), 'head', { modelId: 'marshall-jcm800' });
  const changed = withAmpParameterValue(amp, 'amp_model.marshall-jcm800.gain', .7);
  expect(changed.parameters).toMatchObject({ 'amp_model.marshall-jcm800.gain': .7, amp_model_marshall_jcm800_gain: .7 });
  expect(normaliseStageConfig(changed.metadata).head.controls!.gain).toBe(.7);
});
it('hydrates aliased IR controls without replacing newer Head definitions or values', () => {
  const current = buildDefaultAmpInstance('loop1');
  current.parameterDefs = [{ key: 'ir_mix', gtx_name: 'jconv_mono.mix', label: 'Mix', min: 0, max: 1 },
    { key: 'amp_model_new_gain', gtx_name: 'amp_model.new.gain', label: 'Gain', min: 0, max: 1 }];
  current.parameters = { ir_mix: .2, amp_model_new_gain: .9 };
  const canonical = { ...current, parameters: { ir_mix: .8, amp_model_old_gain: .1 }, parameterDefs: [
    current.parameterDefs[0], { key: 'amp_model_old_gain', gtx_name: 'amp_model.old.gain', label: 'Gain', min: 0, max: 1 },
  ] };
  const merged = mergeRuntimeAmpStage(current, canonical, 'ir');
  expect(merged.parameters).toEqual({ ir_mix: .8, amp_model_new_gain: .9 });
  expect(merged.parameterDefs?.map(def => def.key).sort()).toEqual(['amp_model_new_gain', 'ir_mix']);
});

it('does not drop legacy NAM on bypass or unrelated IR edits', () => {
  const amp = buildDefaultAmpInstance('loop1');
  amp.metadata = { amp_stage_config: { head: { enabled: true, tubeIndex: 17 },
    nam: { enabled: true, fileA: '/Ampeg.nam', fileB: '/SVT.nam', dualMode: false }, ir: { enabled: false } } };
  const original = JSON.stringify(amp);
  const bypassed = withAmpStageUpdate(amp, 'head', { enabled: false });
  expect(normaliseStageConfig(bypassed.metadata).nam.fileA).toBe('/Ampeg.nam');
  const cab = withAmpStageUpdate(amp, 'ir', { enabled: true, cabFile: '/cab.wav' });
  expect(normaliseStageConfig(cab.metadata).head.tubeIndex).toBe(17);
  expect(normaliseStageConfig(cab.metadata).nam.fileB).toBe('/SVT.nam');
  const variant = withAmpStageUpdate(amp, 'nam', { fileA: '/variant.nam' });
  expect(normaliseStageConfig(variant.metadata).head.tubeIndex).toBe(17);
  expect(normaliseStageConfig(variant.metadata).nam.fileA).toBe('/variant.nam');
  expect(JSON.stringify(amp)).toBe(original);
});
