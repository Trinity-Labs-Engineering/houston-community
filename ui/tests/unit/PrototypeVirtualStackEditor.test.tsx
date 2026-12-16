import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { prototypeEditorStack, withPrototypeEditorStack } from '../../src/components/views/models/preset-editor/PrototypeVirtualStackEditor';
import { AmpStackTestHarness, ampStackCallbacks } from './ampStackTestHarness';
import { GTX_AMP_MODELS } from '../../src/components/views/models/virtual-stack/gtxAmpModels';
import { buildDefaultAmpInstance } from '../../src/components/views/VirtualLoopEditor';
import { PROTOTYPE_CABS, prototypeAmp } from '../../src/lib/prototypeFolder';
import { VIRTUAL_PEDALS } from '../../src/lib/presetPedalCatalog';
import { CompressorPage } from '../../src/components/views/CompressorPage';
import { EqSpectrumEditor } from '../../src/components/views/EqSpectrumEditor';
import type { PrototypeLoop } from '../../src/lib/prototypePresetState';

const connect = vi.hoisted(() => vi.fn());
vi.mock('../../src/lib/houstonApi', () => ({ connectHoustonApi: connect }));

describe('prototype shared virtual editor', () => {
  it('preserves long legacy chains, stable identities and independent cab settings', () => {
    const loop: PrototypeLoop = { id: 2, position: 'B-post', enabled: true,
      pedals: Array.from({ length: 16 }, (_, index) => ({
        id: `delay-${index}`, name: `Delay ${index}`, type: 'delay', color: 'red', shape: 'rectangle',
      })), cab: { name: 'Old cabinet', path: '/old/cab.wav', enabled: false, parameters: { jconv_mono_mix: .3 } },
    };
    const original = structuredClone(loop);
    const stack = prototypeEditorStack(loop);
    expect(stack.slice(0, 16).map((pedal) => pedal.name)).toEqual(loop.pedals.map((pedal) => pedal.name));
    expect(new Set(stack.map((pedal) => pedal.instanceId)).size).toBe(17);
    expect(prototypeEditorStack(loop)).toEqual(stack);
    expect(loop).toEqual(original);
    const updated = withPrototypeEditorStack(loop, stack);
    expect(updated.cab).toMatchObject(original.cab!);
    expect(updated.pedals.at(-1)?.metadata?.amp_stage_config).toMatchObject({ head: { enabled: false } });
    expect(prototypeAmp(updated)).toBeNull();
  });

  it('reflects amp and IR edits in the inline previews without changing placement', () => {
    const loop: PrototypeLoop = { id: 1, position: 'A-mid', enabled: false, pedals: [], cab: null };
    const amp = buildDefaultAmpInstance('loop1');
    amp.metadata!.amp_stage_config = { head: { enabled: true, modelId: 'vox-ac30', tubeIndex: 18 },
      nam: { enabled: true, fileA: '/models/keep.nam' }, ir: { enabled: true, cabFile: PROTOTYPE_CABS[0].path } };
    const updated = withPrototypeEditorStack(loop, [amp]);
    expect(updated).toMatchObject({ position: 'A-mid', enabled: false, cab: { name: PROTOTYPE_CABS[0].name } });
    expect(updated.pedals[0].metadata?.prototypeAmpModelId).toBe('vox-ac30');
    expect(prototypeAmp(updated)?.enabled).toBe(true);
    expect(prototypeEditorStack(updated)[0].metadata?.amp_stage_config).toMatchObject({ nam: { fileA: '/models/keep.nam' } });
    expect(withPrototypeEditorStack(updated, []).cab).toBeNull();
  });

  it('shows the amp preview as bypassed when its selected head stage is bypassed', () => {
    const amp = buildDefaultAmpInstance('loop1');
    amp.metadata!.amp_stage_config = { head: { enabled: false, modelId: 'vox-ac30', tubeIndex: 18 },
      nam: { enabled: false }, ir: { enabled: true, cabFile: PROTOTYPE_CABS[0].path } };
    expect(prototypeAmp({ id: 1, position: 'A-pre', enabled: true, pedals: [amp] })?.enabled).toBe(false);
  });

  it('edits head and IR locally without connecting or invoking runtime callbacks', async () => {
    const callbacks = ampStackCallbacks();
    render(<AmpStackTestHarness callbacks={callbacks} runtimeEnabled={false} previewIrFiles={PROTOTYPE_CABS} />);
    fireEvent.click(screen.getByRole('button', { name: 'Open Amp drawer for Virtual Loop 1' }));
    fireEvent.click(screen.getByRole('button', { name: `Choose ${GTX_AMP_MODELS[0].name}` }));
    await waitFor(() => expect(document.querySelector('[data-focus-mode-page="true"]')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    fireEvent.click(screen.getByRole('button', { name: 'Open IR drawer for Virtual Loop 1' }));
    fireEvent.click(screen.getByRole('button', { name: 'IR' }));
    fireEvent.click(screen.getByRole('button', { name: 'Choose Prototype cabinets' }));
    await waitFor(() => expect(callbacks.update.mock.calls.at(-1)?.[0][0].metadata.amp_stage_config.ir.cabFile).toBe(PROTOTYPE_CABS[0].path));
    expect(callbacks.stage).not.toHaveBeenCalled();
    expect(connect).not.toHaveBeenCalled();
    expect(screen.queryByRole('meter')).toBeNull();
  });

  it('opens compressor controls without starting a meter service', () => {
    const compressor = VIRTUAL_PEDALS.find((pedal) => pedal.name === 'Compressor')!;
    const change = vi.fn();
    render(<CompressorPage pedal={compressor} loopId="loop1" runtimeEnabled={false}
      onBack={vi.fn()} onToggleEnabled={vi.fn()} onParameterChange={change} />);
    fireEvent.keyDown(screen.getAllByRole('slider')[0], { key: 'ArrowRight' });
    expect(change).toHaveBeenCalled();
    expect(connect).not.toHaveBeenCalled();
  });

  it('opens EQ controls without starting spectrum or accessing saved device settings', () => {
    const eq = VIRTUAL_PEDALS.find((pedal) => pedal.type === 'eq')!;
    render(<EqSpectrumEditor pedal={eq} loopId="loop2" runtimeEnabled={false}
      onBack={vi.fn()} onToggleEnabled={vi.fn()} onParameterChange={vi.fn()} />);
    expect(screen.getAllByRole('slider').length).toBeGreaterThan(0);
    expect((screen.getByRole('button', { name: 'Save EQ Configuration' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Load EQ Configuration' }) as HTMLButtonElement).disabled).toBe(true);
    expect(connect).not.toHaveBeenCalled();
  });
});
