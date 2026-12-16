import { describe, expect, it } from 'vitest';
import {
  GTX_NO_VALVE_INDEX,
  gtxAmpSelectionFromTubeIndex,
  gtxDefaultTubeIndexForMode,
  gtxTubeIndexForValve,
  gtxTubeIndexLabel,
  nextGTXTubeIndex,
  normaliseGTXTubeIndex,
  GTX_AMP_MODELS,
  getGTXAmpModel,
  gtxAmpControlValue,
  gtxAmpControlParameterKey,
  gtxAmpStoredControlKey,
  gtxAmpControlTargetValue,
  nextGTXAmpModelId,
} from '../../src/components/views/models/virtual-stack/gtxAmpModels';
import { buildHeadControls } from '../../src/components/views/models/virtual-stack/ampStageControls';
import { buildDefaultAmpInstance } from '../../src/components/views/VirtualLoopEditor';
import { normaliseStageConfig, withAmpStageUpdate } from '../../src/components/views/models/virtual-stack/ampStageConfig';
import { getGTXAmpArtwork } from '../../src/components/views/models/virtual-stack/gtxAmpArtwork';

describe('curated GTX amp catalog', () => {
  it('shows zero dB at calibrated noon without exposing the internal makeup gain', () => {
    const amp = withAmpStageUpdate(buildDefaultAmpInstance('loop1'), 'head', { modelId: 'fender-twin-reverb' });
    const level = buildHeadControls(amp, normaliseStageConfig(amp.metadata)).find(c => c.id === 'level')!;
    expect(level.defaultValue).toBe(.5);
    expect(gtxAmpControlTargetValue(level.levelTarget!, .5)).toBeCloseTo(0);
    expect(gtxAmpControlTargetValue(level.levelTarget!, 0)).toBeCloseTo(-24);
    expect(gtxAmpControlTargetValue(level.levelTarget!, 1)).toBeCloseTo(6);
  });
  it('ships the 16 selectable artwork assemblies with matching faceplate controls', () => {
    expect(GTX_AMP_MODELS).toHaveLength(16);
    for (const model of GTX_AMP_MODELS) {
      const artwork = getGTXAmpArtwork(model.id);
      expect(artwork, model.id).toBeDefined();
      expect(artwork!.thumbnailUrl).toContain(`${model.id}/thumbnail.png`);
      expect(model.name).not.toMatch(/ampeg|epiphone|fender|marshall|orange|sovtek|vox|reverbrocket|valve junior|princeton|twin reverb|bassman|jtm|jcm|plexi|dark terror|mig100|ac15|ac30/i);
      expect(model.controls.filter((control) => control.id !== 'level').map((control) => control.id).sort())
        .toEqual(artwork!.controls.map((control) => control.slug).sort());
      expect(model.controls.filter((control) => control.id === 'level')).toHaveLength(1);
    }
    expect(getGTXAmpModel('engl')).toBeUndefined();
    expect(getGTXAmpModel('not-installed')).toBeUndefined();
  });

  it('retires AC15 and matches Orange EQ to Marshall without Marshall presence controls', () => {
    expect(GTX_AMP_MODELS.some(model => model.id === 'vox-ac15')).toBe(false);
    expect(getGTXAmpModel('vox-ac15')).toBeDefined(); // Saved presets remain readable.
    const marshall = getGTXAmpModel('marshall-jcm800')!;
    const orange = getGTXAmpModel('orange-dark-terror')!;
    expect(orange.controls.some(control => control.id === 'shape')).toBe(false);
    for (const id of ['bass', 'mid', 'treble']) {
      expect(orange.controls.find(control => control.id === id)?.targets).toEqual(marshall.controls.find(control => control.id === id)?.targets);
    }
    for (const model of GTX_AMP_MODELS.filter(model => model.id.startsWith('marshall-'))) {
      expect(model.controls.some(control => control.id === 'presence')).toBe(false);
    }
  });

  it('steps in both directions and wraps without assigning a model to legacy state', () => {
    const first = GTX_AMP_MODELS[0];
    const last = GTX_AMP_MODELS.at(-1)!;
    expect(nextGTXAmpModelId(first.id, -1)).toBe(last.id);
    expect(nextGTXAmpModelId(last.id, 1)).toBe(first.id);
    expect(nextGTXAmpModelId(undefined, 1)).toBe(first.id);
    expect(getGTXAmpModel(undefined)).toBeUndefined();
  });

  it('reads normalized persisted and optimistic values using model-scoped keys', () => {
    const model = getGTXAmpModel('marshall-jcm800')!;
    const gain = model.controls.find((control) => control.id === 'gain')!;
    const head = { enabled: true, tubeIndex: 18, modelId: model.id, controls: { gain: 0.3 } };
    expect(gtxAmpControlValue(head, gain)).toBe(0.3);
    expect(gtxAmpControlValue({ ...head, controls: { gain: NaN } }, gain)).toBe(gain.default);
    expect(gtxAmpControlValue({ ...head, controls: { gain: 9 } }, gain)).toBe(1);
    const amp = {
      id: 'amp', name: 'Amp', type: 'amp', color: '', shape: 'rectangle' as const,
      parameters: { [gtxAmpStoredControlKey(model.id, gain.id)]: 0.7 },
    };
    expect(gtxAmpControlValue(head, gain, amp)).toBe(0.7);
    amp.parameters[gtxAmpControlParameterKey(model.id, gain.id)] = 0.8;
    expect(gtxAmpControlValue(head, gain, amp)).toBe(0.8);
    expect(gtxAmpControlParameterKey(model.id, gain.id)).not.toBe(gtxAmpControlParameterKey('ampeg-vl501', gain.id));
  });

  it('retains distinct drive mappings and a clean output Level on every model', () => {
    const jcm = getGTXAmpModel('marshall-jcm800')!;
    expect(jcm.controls.find((control) => control.id === 'gain')?.targets[0].parameter).toBe('JCM800Pre.P6v');
    expect(jcm.controls.find((control) => control.id === 'master')?.targets[0].parameter).toBe('poweramp.Pregain');
    const volume = getGTXAmpModel('epiphone-valve-junior')!.controls.find((control) => control.id === 'volume')!;
    expect(volume.targets.map((target) => target.parameter)).toEqual(['amp2.stage1.Pregain', 'poweramp.Pregain']);
    for (const model of GTX_AMP_MODELS) {
      const level = model.controls.find((control) => control.id === 'level')!;
      expect(model.controls.every(control => control.default === 0.5)).toBe(true);
      expect(gtxAmpControlTargetValue(level.targets[0], level.default)).toBeCloseTo(model.outputTrimDb);
    }
  });
});

describe('legacy GTX tube metadata', () => {
  it.each([
    [0, 'preamp', 'British Head', '12AX7', false],
    [6, 'preamp', 'British Head', '12AX7', true],
    [3, 'preamp', 'Boutique / Studio Preamp', '6DJ8', false],
    [9, 'preamp', 'Boutique / Studio Preamp', '6DJ8', true],
    [4, 'preamp', 'Boutique / Vintage Preamp', '6C16', false],
    [10, 'full', 'American Combo', '12AX7 + 6V6', false],
    [15, 'full', 'American Combo', '12AU7 + 6V6', true],
    [17, 'full', 'American Combo', '6DJ8 + 6V6', true],
    [5, 'power', 'Small American / Tweed Combo', '6V6', false],
  ])('maps Guitarix index %i to its semantic controls', (index, mode, family, valve, alternate) => {
    const selection = gtxAmpSelectionFromTubeIndex(index);

    expect(selection?.family.mode).toBe(mode);
    expect(selection?.family.label).toBe(family);
    expect(selection?.valve.label).toBe(valve);
    expect(selection?.alternateEnabled).toBe(alternate);
  });

  it('keeps the legacy 12AT7 feedback index readable but not newly selectable', () => {
    const selection = gtxAmpSelectionFromTubeIndex(8);

    expect(selection?.valve.label).toBe('12AT7');
    expect(selection?.legacyIndex).toBe(true);
    expect(selection?.valve.alternateIndex).toBeUndefined();
    expect(gtxTubeIndexForValve(selection!.valve, true)).toBe(2);
  });

  it('preserves a compatible valve but resets unrelated topology when moving modes', () => {
    const pushPull6dj8 = gtxAmpSelectionFromTubeIndex(17);

    expect(gtxDefaultTubeIndexForMode('preamp', pushPull6dj8)).toBe(3);
    expect(gtxDefaultTubeIndexForMode('power', pushPull6dj8)).toBe(5);
  });

  it('steps the navbar through semantic configurations without offering legacy index 8', () => {
    expect(nextGTXTubeIndex(0, 1)).toBe(6);
    expect(nextGTXTubeIndex(7, 1)).toBe(2);
    expect(nextGTXTubeIndex(2, 1)).toBe(3);
    expect(nextGTXTubeIndex(8, 1)).toBe(3);
    expect(nextGTXTubeIndex(8, -1)).toBe(7);
  });

  it('normalises invalid values and produces friendly navbar labels', () => {
    expect(normaliseGTXTubeIndex('bad')).toBe(GTX_NO_VALVE_INDEX);
    expect(gtxAmpSelectionFromTubeIndex(GTX_NO_VALVE_INDEX)).toBeNull();
    expect(gtxTubeIndexLabel(15)).toBe('American Combo · 12AU7 + 6V6 · Push-Pull');
    expect(gtxTubeIndexLabel(GTX_NO_VALVE_INDEX)).toBe('No Valve');
  });
});


describe('curated amp display order', () => {
  it('prioritises the driven amps and retains British Lead last', () => {
    expect(GTX_AMP_MODELS.slice(0, 4).map(model => model.name)).toEqual([
      'Vintage Lead', 'British Heavy', 'Mother Russia', 'Classic Drive',
    ]);
    expect(GTX_AMP_MODELS.at(-1)?.name).toBe('British Lead');
    expect(new Set(GTX_AMP_MODELS.map(model => model.name)).size).toBe(GTX_AMP_MODELS.length);
  });
});
