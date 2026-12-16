import { hydrateVirtualStack, serialiseVirtualStack } from '../../src/lib/presetEditorState';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { AmpStackTestHarness, ampStackCallbacks } from './ampStackTestHarness';
import { buildDefaultAmpInstance } from '../../src/components/views/VirtualLoopEditor';
import { CAB_PLACEHOLDER_ARTWORK, GTX_CAB_FILES, GTX_CAB_MODELS, cabArtwork, cabFileArtworkId, getGTXCabModel } from '../../src/components/views/models/virtual-stack/gtxCabModels';
import { ampLibraryItemUpdates } from '../../src/components/views/models/virtual-stack/ampStackLibrary';
import { mergeRuntimeAmpStage, normaliseStageConfig, stageClearUpdates, virtualAmpStagePresent, withAmpParameterValue, withAmpStageUpdate } from '../../src/components/views/models/virtual-stack/ampStageConfig';
import { buildRuntimeControls } from '../../src/components/views/models/virtual-stack/ampStageControls';
import { prototypeEditorStack, withPrototypeEditorStack } from '../../src/components/views/models/preset-editor/PrototypeVirtualStackEditor';

describe('Guitarix cabinets', () => {
  it.each([
    [{ gain: -6, ir_gain: -20 }, -20],
    [{ gain: 8 }, 0],
    [{ gain: -6, ir_gain: 0, 'jconv_mono.gain': -17 }, -17],
  ] as const)('recalls %j after a slot-one Noise Gate insert', (parameters, expected) => {
    const amp = {
      id: 'virtual-amp-stack', name: 'Virtual Amp', type: 'amp', instance_id: 'amp-1',
      parameters: { ...parameters, ir_mix: 83 },
      metadata: { amp_stage_config: { ir: { cabFile: '/cab.wav', enabled: true } } },
    };
    const gate = { id: 'comp-noise-gate', name: 'Noise Gate', type: 'comp', instance_id: 'gate-1' };
    const editorStack = hydrateVirtualStack([amp]);
    const submitted = serialiseVirtualStack([...hydrateVirtualStack([gate]), ...editorStack]);
    const acknowledged = serialiseVirtualStack(hydrateVirtualStack(submitted));
    expect(acknowledged.map(pedal => pedal.instance_id)).toEqual(['gate-1', 'amp-1']);
    expect(acknowledged[1].parameters).toMatchObject({ gain: parameters.gain, ir_gain: expected, ir_mix: 83 });
  });

  it.each(['parameters', 'metadata'])('recalls built-in cab controls stored only in %s when editing a compact stack', source => {
    const controls = { cab_level_db: -18, cab_bass: -4, cab_treble: 3 };
    const [amp] = serialiseVirtualStack(hydrateVirtualStack([{
      id: 'virtual-amp-stack', name: 'Virtual Amp', type: 'amp',
      parameters: { bass: 0.25, treble: 0.75, ir_tone_bass: 4, ir_tone_middle: -2, ir_tone_treble: 7, ...(source === 'parameters' ? controls : {}) },
      metadata: { amp_stage_config: {
        ir: { enabled: true, modelId: '4x12', controls: source === 'metadata' ? controls : {} },
      } },
    }]));
    expect(amp.parameters).toMatchObject({ bass: 0.25, treble: 0.75, ir_tone_bass: 0, ir_tone_middle: 0, ir_tone_treble: 0, ...controls });
  });

  it.each([.5, 1, 2, 5])('migrates legacy Level %s once in offline stacks and stage metadata', raw => {
    let amp = withAmpStageUpdate(buildDefaultAmpInstance('loop1'), 'ir', { modelId: 'princeton', enabled: false });
    amp.parameters = { cab_level: raw };
    const expected = Math.round((20 * Math.log10(raw) - 2 * (raw - 1)) * 2) / 2;
    const stage = amp.metadata!.amp_stage_config as { ir: { controls: Record<string, number> } };
    stage.ir.controls = { cab_level: raw };
    expect(buildRuntimeControls(amp, 'ir').find(control => control.label === 'Level')).toMatchObject({
      key: 'cab_level_db', value: expected, min: -24, max: 24, defaultValue: 0,
    });
    amp = withAmpStageUpdate(amp, 'ir', { enabled: true });
    expect(amp.parameters!.cab_level_db).toBe(expected);
    expect(amp.parameters).not.toHaveProperty('cab_level');
    expect(normaliseStageConfig(amp.metadata).ir.controls!.cab_level_db).toBe(expected);
    expect(withAmpStageUpdate(amp, 'ir', { enabled: false }).parameters!.cab_level_db).toBe(expected);
    amp = withAmpStageUpdate(amp, 'ir', { modelId: '1x15' });
    expect(buildRuntimeControls(amp, 'ir').find(control => control.label === 'Level')!.value).toBe(0);
  });
  const removedCabinets = ['a2', 'briliant', 'vitalize', 'charisma', 'twin', 'highgain'];

  it('restores the three catalog defaults when a saved cab has no controls or values', () => {
    const amp = withAmpStageUpdate(buildDefaultAmpInstance('loop1'), 'ir', { modelId: '4x12', enabled: true });
    amp.parameterDefs = [];
    amp.parameters = {};
    expect(buildRuntimeControls(amp, 'ir').map(control => [control.label, control.value, control.defaultValue]))
      .toEqual([['Bass', 0, 0], ['Treble', 0, 0], ['Level', 0, 0]]);
  });
  it('mirrors cabinet values into stage metadata and restores them when runtime parameters are absent', () => {
    let amp = withAmpStageUpdate(buildDefaultAmpInstance('loop1'), 'ir', { modelId: '4x12', enabled: true });
    amp = withAmpParameterValue(amp, 'cab_bass', 10);
    amp = withAmpParameterValue(amp, 'cab_treble', -10);
    amp = withAmpParameterValue(amp, 'cab_level_db', 5);
    expect(normaliseStageConfig(amp.metadata).ir.controls).toEqual({ cab_bass: 10, cab_treble: -10, cab_level_db: 5 });
    amp.parameters = {};
    expect(buildRuntimeControls(amp, 'ir').map(control => control.value)).toEqual([10, -10, 5]);
  });
  it('persists imported artwork and clears TONE3000 branding when selecting a different source', () => {
    const file = { ...GTX_CAB_FILES[0], source: 'file', path: '/import.wav', assetSource: 't3k' as const };
    const selected = withAmpStageUpdate(buildDefaultAmpInstance('loop1'), 'ir',
      ampLibraryItemUpdates({ kind: 'ir', file }));
    const restored = JSON.parse(JSON.stringify(selected));
    expect(normaliseStageConfig(restored.metadata).ir.artworkId).toBe('tone3000');
    expect(normaliseStageConfig(withAmpStageUpdate(restored, 'ir', { enabled: false }).metadata).ir.artworkId).toBe('tone3000');
    const generic = withAmpStageUpdate(restored, 'ir', ampLibraryItemUpdates({
      kind: 'ir', file: { ...file, path: '/other.wav', assetSource: 'other' },
    }));
    expect(normaliseStageConfig(generic.metadata).ir.artworkId).toBe('ir');
    const direct = withAmpStageUpdate(restored, 'ir', { cabFile: '/unknown.wav' });
    expect(normaliseStageConfig(direct.metadata).ir.artworkId).toBe('ir');
  });

  it('covers every built-in assembly with distinct artwork and preserves file-based artwork', () => {
    const assets = resolve('src/assets/artemis-ui-assets/cab-assemblies');
    const manifest = JSON.parse(readFileSync(`${assets}/manifest.json`, 'utf8'));
    const allModels = manifest.cabinets.filter(cab => !['ir', 'tone3000'].includes(cab.slug));
    expect(allModels.map(cab => getGTXCabModel(cab.slug)?.id)).toEqual(allModels.map(cab => cab.slug));
    expect(GTX_CAB_MODELS.map(model => model.id)).toEqual(
      allModels.filter(cab => !removedCabinets.includes(cab.slug)).map(cab => cab.slug),
    );
    for (const model of GTX_CAB_MODELS) {
      expect(existsSync(`${assets}/${model.id}/thumbnail.png`)).toBe(true);
      expect(cabArtwork(model.id)).toContain(`${model.id}/thumbnail.png`);
    }
    expect(cabArtwork('unfinished-cabinet')).toBe(CAB_PLACEHOLDER_ARTWORK);
    expect(cabFileArtworkId({ ...GTX_CAB_FILES[0], path: '/download.wav', assetSource: 't3k' })).toBe('tone3000');
  });

  it('selects, bypasses, clears and replaces a cabinet without losing adjacent stages', () => {
    const amp = withAmpStageUpdate(buildDefaultAmpInstance('loop1'), 'nam', { fileA: '/keep.nam' });
    const selected = withAmpStageUpdate(amp, 'ir', ampLibraryItemUpdates({ kind: 'ir', file: GTX_CAB_FILES[0] }));
    expect(normaliseStageConfig(selected.metadata).ir).toMatchObject({ modelId: '4x12', cabFile: '', enabled: true });
    expect(virtualAmpStagePresent('ir', normaliseStageConfig(selected.metadata))).toBe(true);
    expect(buildRuntimeControls(selected, 'ir').map(control => control.gtxName)).toEqual(['cab.bass', 'cab.treble', 'cab.output']);
    const bypassed = withAmpStageUpdate(selected, 'ir', { enabled: false });
    expect(virtualAmpStagePresent('ir', normaliseStageConfig(bypassed.metadata))).toBe(true);
    const cleared = withAmpStageUpdate(bypassed, 'ir', stageClearUpdates('ir'));
    expect(virtualAmpStagePresent('ir', normaliseStageConfig(cleared.metadata))).toBe(false);
    const file = withAmpStageUpdate(selected, 'ir', { cabFile: '/new.wav', enabled: true });
    expect(normaliseStageConfig(file.metadata).ir).toMatchObject({ modelId: '', cabFile: '/new.wav' });
    expect(normaliseStageConfig(file.metadata).nam.fileA).toBe('/keep.nam');
    expect(buildRuntimeControls(file, 'ir').every(control => control.gtxName.startsWith('jconv_mono.'))).toBe(true);
  });

  it('merges acknowledged cabinet controls into the IR stage', () => {
    const current = buildDefaultAmpInstance('loop1');
    const canonical = withAmpStageUpdate(current, 'ir', { modelId: 'a2', enabled: true });
    canonical.parameters!.cab_bass = 4;
    const merged = mergeRuntimeAmpStage(current, canonical, 'ir');
    expect(buildRuntimeControls(merged, 'ir').find(control => control.gtxName === 'cab.bass')?.value).toBe(4);
    expect(normaliseStageConfig(merged.metadata).head).toEqual(normaliseStageConfig(current.metadata).head);
  });

  it('preserves built-in cabinets through the offline preset adapter', () => {
    const amp = withAmpStageUpdate(buildDefaultAmpInstance('loop1'), 'ir', { modelId: 'princeton', enabled: true });
    const loop = withPrototypeEditorStack({ id: 1, position: 'A-mid', enabled: true, pedals: [] }, [amp]);
    expect(loop.cab).toMatchObject({ modelId: 'princeton', name: 'Princeton' });
    expect(normaliseStageConfig(prototypeEditorStack(loop)[0].metadata).ir).toMatchObject({ modelId: 'princeton', enabled: true });
  });

  it.each([
    ['loop1', 'bassman', 'American'],
    ['loop2', 'marshall', 'British'],
    ['loop1', 'princeton', 'American 2'],
    ['loop2', 'mesa-boogie', 'Groovie'],
  ] as const)('places the built-in cabinet in %s with model ID %s and shows %s in Focus Mode', async (loop, modelId, name) => {
    const callbacks = ampStackCallbacks();
    render(<AmpStackTestHarness callbacks={callbacks} runtimeEnabled={false} initialLoop={loop} />);
    fireEvent.click(screen.getByRole('button', { name: `Open IR drawer for Virtual Loop ${loop === 'loop1' ? 1 : 2}` }));
    expect(screen.getAllByRole('button', { name: /^Choose / })).toHaveLength(11);
    for (const id of removedCabinets) {
      expect(GTX_CAB_FILES.some(file => file.id === id)).toBe(false);
      expect(screen.queryByRole('button', { name: `Choose ${getGTXCabModel(id)!.name}` })).toBeNull();
    }
    expect(screen.queryByRole('button', { name: `Choose ${getGTXCabModel(modelId)!.name}` })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: `Choose ${name}`, exact: true }));
    await waitFor(() => expect(document.querySelector('[data-focus-mode-page="true"]')).toBeTruthy());
    expect(callbacks.update.mock.calls.at(-1)?.[0][0].metadata.amp_stage_config.ir).toMatchObject({
      modelId, cabFile: '', enabled: true,
    });
    expect(screen.getAllByText(name).length).toBeGreaterThan(0);
    expect(screen.getByRole('img', { name, exact: true })).toBeTruthy();
    expect(screen.getByText('Bass')).toBeTruthy();
    expect(screen.getByText('Treble')).toBeTruthy();
    expect(callbacks.stage).not.toHaveBeenCalled();
  });
});
