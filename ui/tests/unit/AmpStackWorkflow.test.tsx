import legacyDiwk from '../fixtures/legacy-diwk.json';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildDefaultAmpInstance } from '../../src/components/views/VirtualLoopEditor';
import { AmpStackTestHarness, ampStackCallbacks } from './ampStackTestHarness';
import { withAmpStageUpdate, normaliseStageConfig } from '../../src/components/views/models/virtual-stack/ampStageConfig';
import { GTX_AMP_MODELS } from '../../src/components/views/models/virtual-stack/gtxAmpModels';
import type { Pedal } from '../../src/components/views/models/virtual-stack/types';
import { installRafController } from './rafController';

const api = vi.hoisted(() => ({ catalog: vi.fn(), rename: vi.fn(), connect: vi.fn() }));
vi.mock('../../src/lib/houstonApi', () => ({ connectHoustonApi: api.connect }));
const nam = { id: 'nam-a', kind: 'nam' as const, name: 'Capture A', path: '/captures/a.nam', source: 'file' as const, loadable: true, collectionId: 'pack', collectionName: 'Captures' };
const ir = { ...nam, kind: 'ir' as const, id: 'ir-a', name: 'Cab A', path: '/irs/a.wav', collectionName: 'Cabinets' };
const model = GTX_AMP_MODELS[0];
const populated = (stage: 'head' | 'nam' = 'head') => withAmpStageUpdate(
  withAmpStageUpdate(buildDefaultAmpInstance('loop1'), stage, stage === 'head'
    ? { modelId: model.id, enabled: true } : { fileA: nam.path, enabled: true }),
  'ir', { cabFile: ir.path, enabled: true });
const stageLabel = (stage: string) => stage === 'Amp' ? 'Amp' : stage === 'NAM' ? 'NAM' : 'Cab';
const chooseLabel = (stage: string) => stage === 'Amp' ? 'Choose Amp' : stage === 'NAM' ? 'Choose NAM A' : 'Choose Cab';
const open = (stage: string, loop = 1) => {
  const drawer = screen.queryByRole('button', { name: `Open ${stage} drawer for Virtual Loop ${loop}` });
  if (drawer) {
    fireEvent.click(drawer);
    return;
  }
  if (stage === 'NAM' && !screen.queryByRole('button', { name: `Edit NAM for Virtual Loop ${loop}` })) {
    open('Amp', loop);
    fireEvent.click(screen.getByRole('button', { name: 'NAM', exact: true }));
    return;
  }
  fireEvent.click(screen.getByRole('button', { name: `Edit ${stageLabel(stage)} for Virtual Loop ${loop}` }));
  fireEvent.click(screen.getByRole('button', { name: chooseLabel(stage) }));
};
const card = () => screen.getByRole('button', { name: `Choose ${model.name}` });

beforeEach(() => {
  api.catalog.mockResolvedValue({ ok: true, ampNamFiles: [nam, { ...nam, id: 'unavailable', name: 'Unavailable capture', path: '/bad.nam', loadable: false }], pedalNamFiles: [{ ...nam, name: 'Pedal capture', path: '/pedal.nam' }], irFiles: [ir] });
  api.rename.mockResolvedValue({ ok: true, asset: { ...ir, name: 'Renamed cab', path: '/irs/renamed.wav' } });
  api.connect.mockResolvedValue({ getAmpAssetCatalog: api.catalog, renameAmpAsset: api.rename,
    subscribeFootswitchEvents: () => () => {}, subscribeExpressionEvents: () => () => {}, });
});

describe('shared amp-stack workflow', () => {
  it.each([['Amp', 'head'], ['NAM', 'nam'], ['IR', 'ir']] as const)('opens a populated %s directly in Focus Mode', (slot, stage) => {
    const callbacks = ampStackCallbacks(); render(<AmpStackTestHarness callbacks={callbacks} initial={[populated(stage === 'nam' ? 'nam' : 'head')]} />);
    fireEvent.click(screen.getByRole('button', { name: `Edit ${stageLabel(slot)} for Virtual Loop 1` }));
    const focus = document.querySelector<HTMLElement>('[data-focus-mode-page="true"]')!;
    expect(within(focus).getByRole('button', { name: chooseLabel(slot) })).toBeTruthy();
    expect(screen.queryByRole('tab')).toBeNull();
    expect(callbacks.stage).not.toHaveBeenCalled(); expect(callbacks.ensure).not.toHaveBeenCalled();
  });

  it.each([['Amp', 'head'], ['NAM', 'nam'], ['IR', 'ir']])('opens only the %s library without category tabs or mutations', async (slot, stage) => {
    const callbacks = ampStackCallbacks(); render(<AmpStackTestHarness callbacks={callbacks} initial={[populated(stage === 'nam' ? 'nam' : 'head')]} />);
    open(slot);
    expect(document.querySelector(`[data-amp-stack-drawer="${stage}"]`)).toBeTruthy();
    expect(screen.queryByRole('tab')).toBeNull();
    if (stage === 'nam') {
      expect(await screen.findByRole('button', { name: 'Choose Captures' })).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Choose Pedal capture' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Choose Unavailable capture' })).toBeNull();
    } else if (stage === 'ir') {
      expect(screen.getByRole('button', { name: 'Choose 4x12' })).toBeTruthy();
      expect(screen.queryByRole('button', { name: `Choose ${model.name}` })).toBeNull();
    } else {
      expect(card()).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Choose 4x12' })).toBeNull();
    }
    fireEvent.click(screen.getByRole('button', { name: 'Edit Controls' }));
    expect(document.querySelector('[data-focus-mode-page]')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(callbacks.stage).not.toHaveBeenCalled(); expect(callbacks.ensure).not.toHaveBeenCalled();
    expect(callbacks.update).not.toHaveBeenCalled(); expect(callbacks.parameter).not.toHaveBeenCalled(); expect(callbacks.preview).not.toHaveBeenCalled();
  });

  it('uses one insertion for first placement, then only targeted changes', async () => {
    const callbacks = ampStackCallbacks(); render(<AmpStackTestHarness callbacks={callbacks} />);
    open('Amp'); fireEvent.click(card()); fireEvent.click(card());
    await waitFor(() => expect(document.querySelector('[data-focus-mode-page="true"]')).toBeTruthy());
    expect(callbacks.ensure).toHaveBeenCalledTimes(1); expect(callbacks.stage).not.toHaveBeenCalled(); expect(callbacks.update).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Choose Amp' }));
    fireEvent.click(screen.getByRole('button', { name: `Choose ${GTX_AMP_MODELS[1].name}` }));
    await waitFor(() => expect(callbacks.stage).toHaveBeenCalledTimes(1));
    expect(document.querySelector('[data-focus-mode-page="true"]')).toBeTruthy();
    expect(callbacks.ensure).toHaveBeenCalledTimes(1); expect(callbacks.update).not.toHaveBeenCalled();
  });

  it('waits for acceptance and preserves the current selection on a conflict', async () => {
    const callbacks = ampStackCallbacks(); let finish!: (value: any) => void;
    callbacks.stage.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    render(<AmpStackTestHarness callbacks={callbacks} initial={[populated()]} />);
    open('Amp'); fireEvent.click(screen.getByRole('button', { name: `Choose ${GTX_AMP_MODELS[1].name}` }));
    expect(screen.getByText('Applying selection…')).toBeTruthy(); expect(card().hasAttribute('disabled')).toBe(true);
    expect(callbacks.update).not.toHaveBeenCalled();
    await act(async () => finish({ ok: false, error: 'Model conflict' }));
    expect(screen.getByRole('alert').textContent).toBe('Model conflict'); expect(card().getAttribute('aria-pressed')).toBe('true');
  });

  it('reopens the NAM library for B and updates only fileB, including variants', async () => {
    api.catalog.mockResolvedValue({ ok: true, ampNamFiles: [nam, { ...nam, id: 'nam-b', name: 'Capture B', path: '/captures/b.nam' }], irFiles: [] });
    const callbacks = ampStackCallbacks(); render(<AmpStackTestHarness callbacks={callbacks} initial={[populated('nam')]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit NAM for Virtual Loop 1' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add NAM Amp' }));
    expect(callbacks.stage).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: /Captures/ }));
    await waitFor(() => expect(callbacks.stage).toHaveBeenLastCalledWith('virtual-amp-stack-loop1', 'nam', expect.objectContaining({ fileB: nam.path, enabled: true, dualMode: true, folderB: expect.objectContaining({ id: 'pack' }) }), 1));
    fireEvent.click(screen.getByRole('button', { name: 'Next NAM B Variant' }));
    await waitFor(() => expect(callbacks.stage).toHaveBeenLastCalledWith('virtual-amp-stack-loop1', 'nam', expect.objectContaining({ fileB: '/captures/b.nam' }), 1));
    expect(callbacks.stage.mock.calls.every(call => call[2].fileA === undefined)).toBe(true);
    expect(callbacks.update).not.toHaveBeenCalled();
  });

  it('retains the selected NAM variant when loading fails and blocks repeated pending changes', async () => {
    api.catalog.mockResolvedValue({ ok: true, ampNamFiles: [nam, { ...nam, id: 'nam-b', name: 'Capture B', path: '/captures/b.nam' }], irFiles: [] });
    const callbacks = ampStackCallbacks(); let finish!: (value: any) => void;
    callbacks.stage.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    render(<AmpStackTestHarness callbacks={callbacks} initial={[populated('nam')]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit NAM for Virtual Loop 1' }));
    const next = await screen.findByRole('button', { name: 'Next NAM A Variant' });
    await waitFor(() => expect(next.hasAttribute('disabled')).toBe(false));
    fireEvent.click(next);
    expect(next.hasAttribute('disabled')).toBe(true);
    fireEvent.click(next);
    expect(callbacks.stage).toHaveBeenCalledTimes(1);
    await act(async () => finish({ ok: false, error: 'Capture could not be loaded' }));
    expect(screen.getByRole('alert').textContent).toBe('Capture could not be loaded');
    expect(screen.getByText('Capture A', { exact: true })).toBeTruthy();
    expect(next.hasAttribute('disabled')).toBe(false);
  });

  it('shows the five-pot NAM face with the same capture credit in the loop slot and focus view', () => {
    const origin = { toneId: 7, modelId: 8, title: 'Mesa capture', image: '/mesa.jpg', creator: 'artist', gear: 'amp' };
    const amp = withAmpStageUpdate(populated('nam'), 'nam', {
      folderA: { id: 'pack', name: 'Captures', path: nam.path, artworkId: 'tone3000', tone3000: origin },
    });
    render(<AmpStackTestHarness callbacks={ampStackCallbacks()} initial={[amp]} />);
    const slot = screen.getByRole('button', { name: 'Edit NAM for Virtual Loop 1' });
    const checkFace = (root: HTMLElement) => {
      expect(root.querySelectorAll('.capture-tone-pot')).toHaveLength(5);
      expect(root.querySelector('img[src="/mesa.jpg"]')).toBeTruthy();
      expect(root.querySelectorAll('img[alt="TONE3000"]')).toHaveLength(1);
      expect(root.textContent).toContain('Mesa capture');
      expect(root.textContent).toContain('@artist');
    };
    checkFace(slot);
    expect(slot.querySelector('[role="slider"]')).toBeNull();
    fireEvent.click(slot);
    checkFace(document.querySelector<HTMLElement>('[data-nam-face]')!);
  });

  it.each(['t3k', 'other'] as const)('selects a %s NAM folder and changes only its variants in focus mode', async assetSource => {
    const files = [nam, { ...nam, id: 'nam-b', name: 'Capture B', path: '/captures/b.nam' }].map(file => ({ ...file, assetSource }));
    api.catalog.mockResolvedValue({ ok: true, ampNamFiles: [...files,
      { ...nam, id: 'elsewhere', collectionId: 'different', collectionName: 'Other folder', path: '/other.nam' },
      { ...files[0], id: 'unavailable', name: 'Capture C', path: '/bad.nam', loadable: false }], irFiles: [] });
    const callbacks = ampStackCallbacks(); render(<AmpStackTestHarness callbacks={callbacks} initial={[populated()]} />);
    open('NAM');
    const folder = await screen.findByRole('button', { name: 'Choose Captures' });
    expect(within(folder).getByRole('img').getAttribute('data-nam-artwork')).toBe(assetSource === 't3k' ? 'tone3000' : 'nam');
    fireEvent.click(folder);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Next NAM A Variant' })).toBeTruthy());
    expect(screen.getByRole('img', { name: 'Captures' }).getAttribute('data-nam-artwork')).toBe(assetSource === 't3k' ? 'tone3000' : 'nam');
    expect(screen.getByRole('button', { name: 'Previous NAM A Variant' }).hasAttribute('disabled')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Next NAM A Variant' }));
    await waitFor(() => expect(callbacks.stage).toHaveBeenLastCalledWith('virtual-amp-stack-loop1', 'nam',
      expect.objectContaining({ fileA: '/captures/b.nam', folderA: expect.objectContaining({ id: 'pack', artworkId: assetSource === 't3k' ? 'tone3000' : 'nam' }) }), 1));
    expect(screen.getByRole('button', { name: 'Next NAM A Variant' }).hasAttribute('disabled')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Previous NAM A Variant' }));
    await waitFor(() => expect(callbacks.stage).toHaveBeenLastCalledWith('virtual-amp-stack-loop1', 'nam', expect.objectContaining({ fileA: nam.path }), 1));
    expect(callbacks.stage.mock.calls.every(call => call[2].fileB === undefined)).toBe(true);
  });

  it.each(['t3k', 'other'] as const)('preserves the correct artwork when renaming a selected %s IR', async assetSource => {
    const artworkId = assetSource === 't3k' ? 'tone3000' : 'ir';
    api.catalog.mockResolvedValue({ ok: true, ampNamFiles: [nam], irFiles: [{ ...ir, assetSource }] });
    api.rename.mockResolvedValue({ ok: true, asset: { ...ir, assetSource, name: 'Renamed cab', path: '/irs/renamed.wav' } });
    const callbacks = ampStackCallbacks(); render(<AmpStackTestHarness callbacks={callbacks}
      initial={[withAmpStageUpdate(populated(), 'ir', { artworkId })]} />);
    open('IR'); fireEvent.click(screen.getByRole('button', { name: 'IR' })); await screen.findByRole('button', { name: 'Choose Cabinets' });
    fireEvent.click(screen.getByRole('button', { name: 'Rename Cab A' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' })); expect(api.rename).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Rename Cab A' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Asset name' }), { target: { value: 'Renamed cab' } });
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Rename' }));
    await waitFor(() => expect(callbacks.stage).toHaveBeenCalledWith('virtual-amp-stack-loop1', 'ir', expect.objectContaining({ cabFile: '/irs/renamed.wav', micFile: '', artworkId, collection: expect.objectContaining({ id: 'pack', path: '/irs/renamed.wav' }) }), 1));
    expect(api.rename).toHaveBeenCalledWith('ir', ir.path, 'Renamed cab');
  });

  it.each((['head', 'nam', 'ir'] as const).flatMap(stage => [0, 40].map(outside => ({ stage, outside }))))('drags $stage artwork to a compatible slot from $outside px outside it', async ({ stage, outside }) => {
    const raf = installRafController(); const callbacks = ampStackCallbacks();
    render(<AmpStackTestHarness callbacks={callbacks} initial={[populated()]} second={[{ ...populated(stage === 'head' ? 'nam' : 'head'), instanceId: 'amp-loop2' }]} simultaneousLoops />);
    open(stage === 'head' ? 'Amp' : stage.toUpperCase());
    if (stage === 'ir') fireEvent.click(screen.getByRole('button', { name: 'IR' }));
    if (stage === 'ir') await screen.findByRole('button', { name: 'Choose Cabinets' });
    if (stage === 'nam') await screen.findByRole('button', { name: 'Choose Captures' });
    const source = stage === 'head' ? card() : screen.getByRole('button', { name: `Choose ${stage === 'nam' ? 'Captures' : 'Cabinets'}` });
    const target = screen.getByRole('button', { name: `Edit ${stage === 'head' ? 'NAM' : stage === 'nam' ? 'Amp' : 'Cab'} for Virtual Loop 2` });
    vi.spyOn(target, 'getBoundingClientRect').mockReturnValue({ left: 100, top: 100, right: 300, bottom: 250, width: 200, height: 150, x: 100, y: 100, toJSON: () => ({}) });
    const pointer = { pointerId: 72, isPrimary: true, pointerType: 'touch', button: 0, clientX: 200, clientY: 600 };
    const destination = { ...pointer, clientX: outside ? 300 + outside : 200, clientY: 180 };
    fireEvent.pointerDown(source, pointer); fireEvent.pointerMove(source, destination); raf.flush();
    expect(document.querySelector('[data-virtual-library-drag-active="true"]')).toBeTruthy();
    expect(document.querySelector('[data-amp-drop-target="true"]')).toBe(target);
    const ghost = document.querySelector('[data-virtual-drag-ghost]') as HTMLElement;
    expect(ghost.querySelector('[data-amp-library-title]')).toBeNull();
    expect(ghost.children).toHaveLength(1);
    expect(ghost.querySelector(`[data-amp-library-graphic="${stage}"]`)).toBeTruthy();
    expect(ghost.style.transform).toBe('translate3d(100px, 100px, 0)');
    expect(ghost.style.width).toBe('200px');
    expect(ghost.style.height).toBe('150px');
    fireEvent.pointerUp(source, destination);
    await waitFor(() => expect(callbacks.stage).toHaveBeenCalledTimes(1));
    expect(callbacks.stage.mock.calls[0][0]).toBe('amp-loop2'); expect(callbacks.stage.mock.calls[0][1]).toBe(stage);
    expect(callbacks.stage.mock.calls[0][3]).toBe(2); expect(callbacks.update).not.toHaveBeenCalled();
  });

  it('reactivates a legacy-bypassed amp wrapper when a head is dropped into its slot', async () => {
    const raf = installRafController();
    const callbacks = ampStackCallbacks();
    render(<AmpStackTestHarness callbacks={callbacks} initial={[{ ...populated(), enabled: false }]} />);
    open('Amp');
    const source = card();
    const target = screen.getByRole('button', { name: 'Edit Amp for Virtual Loop 1' });
    vi.spyOn(target, 'getBoundingClientRect').mockReturnValue({ left: 100, top: 100, right: 300, bottom: 250, width: 200, height: 150, x: 100, y: 100, toJSON: () => ({}) });
    const pointer = { pointerId: 81, isPrimary: true, pointerType: 'touch', button: 0, clientX: 200, clientY: 600 };
    fireEvent.pointerDown(source, pointer);
    fireEvent.pointerMove(source, { ...pointer, clientY: 180 });
    raf.flush();
    fireEvent.pointerUp(source, { ...pointer, clientY: 180 });
    await waitFor(() => expect(callbacks.stage).toHaveBeenCalledWith(
      'virtual-amp-stack-loop1',
      'head',
      expect.objectContaining({ modelId: model.id, enabled: true }),
      1,
    ));
    expect(callbacks.toggle).toHaveBeenCalledExactlyOnceWith('virtual-amp-stack-loop1', true, 1);
  });

  it('double-tap bypasses a head without removing its selection and routes the bypass signal around it', async () => {
    const callbacks = ampStackCallbacks();
    render(<AmpStackTestHarness callbacks={callbacks} initial={[populated()]} />);
    const amp = screen.getByRole('button', { name: 'Edit Amp for Virtual Loop 1' });
    const pointer = { pointerId: 82, isPrimary: true, pointerType: 'touch', button: 0, clientX: 120, clientY: 120 };
    fireEvent.pointerDown(amp, pointer);
    fireEvent.pointerUp(amp, pointer);
    fireEvent.pointerDown(amp, pointer);
    fireEvent.pointerUp(amp, pointer);
    await waitFor(() => expect(callbacks.stage).toHaveBeenCalledWith(
      'virtual-amp-stack-loop1',
      'head',
      { enabled: false },
      1,
    ));
    const bypassedAmp = screen.getByRole('button', { name: 'Edit Amp for Virtual Loop 1' });
    const indicator = within(bypassedAmp).getByRole('img', { name: 'Amp Bypassed' });
    const signal = indicator.querySelector('path[data-bypass-signal-direction="horizontal"]');
    expect(signal?.getAttribute('stroke')).toBe('var(--bypass-signal-color, #F15025)');
    expect(signal?.getAttribute('d')).toMatch(new RegExp(`^M 0 ${parseFloat(bypassedAmp.style.height) + 9} H `));
    expect(document.querySelector(`[data-virtual-amp-model="${model.id}"]`)).toBeTruthy();
  });

  it('keeps a bypassed cab in its slot and routes the bypass signal around it', async () => {
    const callbacks = ampStackCallbacks();
    render(<AmpStackTestHarness callbacks={callbacks} initial={[populated()]} />);
    const cab = screen.getByRole('button', { name: 'Edit Cab for Virtual Loop 1' });
    const pointer = { pointerId: 83, isPrimary: true, pointerType: 'touch', button: 0, clientX: 120, clientY: 320 };
    fireEvent.pointerDown(cab, pointer);
    fireEvent.pointerUp(cab, pointer);
    fireEvent.pointerDown(cab, pointer);
    fireEvent.pointerUp(cab, pointer);
    await waitFor(() => expect(callbacks.stage).toHaveBeenCalledWith(
      'virtual-amp-stack-loop1',
      'ir',
      { enabled: false },
      1,
    ));
    const bypassedCab = screen.getByRole('button', { name: 'Edit Cab for Virtual Loop 1' });
    const indicator = within(bypassedCab).getByRole('img', { name: 'Cab Bypassed' });
    expect(indicator.querySelector('path[data-bypass-signal-direction="horizontal"]')?.getAttribute('d')).toContain(`V ${parseFloat(bypassedCab.style.height) + 4} q 0 5 5 5`);
  });

  it('greys a bypassed virtual pedal and routes the bypass signal below it', async () => {
    const callbacks = ampStackCallbacks();
    const pedal: Pedal = {
      id: 'test-delay', instanceId: 'test-delay-1', name: 'Test Delay', type: 'delay',
      color: 'blue', shape: 'rounded', isVirtual: true, enabled: true, parameters: {}, parameterDefs: [],
    };
    render(<AmpStackTestHarness callbacks={callbacks} initial={[pedal]} />);
    const slot = screen.getByRole('button', { name: /Expand Test Delay/ });
    const pointer = { pointerId: 84, isPrimary: true, pointerType: 'touch', button: 0, clientX: 120, clientY: 120 };
    fireEvent.pointerDown(slot, pointer);
    fireEvent.pointerUp(slot, pointer);
    fireEvent.pointerDown(slot, pointer);
    fireEvent.pointerUp(slot, pointer);
    await waitFor(() => expect(callbacks.toggle).toHaveBeenCalledWith('test-delay-1', false, 1));
    const bypassedPedal = screen.getByRole('button', { name: /Expand Test Delay/ });
    const indicator = within(bypassedPedal.parentElement!).getByRole('img', { name: 'Test Delay Bypassed' });
    // The input lead joins the first bypassed pedal below the row.
    expect(indicator.querySelector('path[data-bypass-signal-direction="horizontal"]')?.getAttribute('d')).toMatch(/^M 0 229 H /);
    const artwork = bypassedPedal.parentElement!.querySelector<HTMLElement>('[data-virtual-pedal-artwork]')!;
    expect(artwork.style.filter).toBe('grayscale(0.9)');
    expect(artwork.style.opacity).toBe('0.78');
  });

  it('rejects an incompatible drop and cancellation without changing audio', () => {
    const raf = installRafController(); const callbacks = ampStackCallbacks(); render(<AmpStackTestHarness callbacks={callbacks} initial={[populated()]} />);
    open('Amp'); const source = card(); const target = screen.getByRole('button', { name: 'Edit Cab for Virtual Loop 1' });
    vi.spyOn(target, 'getBoundingClientRect').mockReturnValue({ left: 100, top: 100, right: 300, bottom: 250, width: 200, height: 150, x: 100, y: 100, toJSON: () => ({}) });
    const pointer = { pointerId: 73, isPrimary: true, pointerType: 'touch', button: 0, clientX: 200, clientY: 600 };
    for (const cancel of [false, true]) {
      fireEvent.pointerDown(source, pointer); fireEvent.pointerMove(source, { ...pointer, clientY: 180 }); raf.flush();
      expect(document.querySelector('[data-amp-drop-target="true"]')).toBeNull();
      (cancel ? fireEvent.pointerCancel : fireEvent.pointerUp)(source, { ...pointer, clientY: 180 });
    }
    expect(callbacks.stage).not.toHaveBeenCalled(); expect(callbacks.ensure).not.toHaveBeenCalled(); expect(callbacks.update).not.toHaveBeenCalled();
  });

  it('supports offline amp-only placement and Focus Mode without any runtime access', async () => {
    const callbacks = ampStackCallbacks(); render(<AmpStackTestHarness callbacks={callbacks} runtimeEnabled={false} ampOnly previewIrFiles={[ir]} />);
    expect(screen.queryByRole('button', { name: 'V1-1' })).toBeNull();
    open('Amp'); fireEvent.click(card()); await waitFor(() => expect(document.querySelector('[data-focus-mode-page="true"]')).toBeTruthy());
    fireEvent.keyDown(screen.getByRole('slider', { name: model.controls[0].label }), { key: 'ArrowRight' });
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    open('IR'); fireEvent.click(screen.getByRole('button', { name: 'IR' })); fireEvent.click(screen.getByRole('button', { name: 'Choose Cabinets' }));
    await waitFor(() => expect(normaliseStageConfig(callbacks.update.mock.calls.at(-1)![0][0].metadata).ir.cabFile).toBe(ir.path));
    expect(api.connect).not.toHaveBeenCalled(); expect(callbacks.stage).not.toHaveBeenCalled(); expect(callbacks.parameter).not.toHaveBeenCalled(); expect(screen.queryByRole('meter')).toBeNull();
  });
});

it.each([false, true])('clears only deleted NAM B and disables the stage only in dual mode (%s)', async dualMode => {
  const amp = withAmpStageUpdate(populated('nam'), 'nam', { dualMode, fileB: '/deleted.nam' });
  api.catalog.mockResolvedValue({ ok: true, ampNamFiles: [nam], irFiles: [ir], culledNamPaths: ['/deleted.nam'] });
  const callbacks = ampStackCallbacks(); render(<AmpStackTestHarness callbacks={callbacks} initial={[amp]} />);
  open('NAM');
  await waitFor(() => expect(callbacks.stage).toHaveBeenCalledExactlyOnceWith('virtual-amp-stack-loop1', 'nam', {
    fileB: '', ...(dualMode ? { enabled: false } : {}),
  }, 1));
  expect(callbacks.update).not.toHaveBeenCalled();
});

it('keeps a newer drawer open when an earlier selection completes', async () => {
  const callbacks = ampStackCallbacks(); let finish!: (value: any) => void;
  callbacks.stage.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  render(<AmpStackTestHarness callbacks={callbacks} initial={[populated()]} />);
  open('Amp'); fireEvent.click(card()); open('IR');
  await act(async () => finish({ ok: true }));
  expect(document.querySelector('[data-amp-stack-drawer="ir"]')).toBeTruthy();
});

it.each(['Drive', 'Fuzz'] as const)('shows both archived DIWK %s stages without dropping NAM', async name => {
  const callbacks = ampStackCallbacks();
  const source = legacyDiwk[name].primary[0];
  const amp = { ...buildDefaultAmpInstance('loop1'), ...source, instanceId: source.instance_id } as Pedal;
  const original = JSON.stringify(amp);
  const { container } = render(<AmpStackTestHarness callbacks={callbacks} initial={[amp]} runtimeEnabled={false} />);
  expect(screen.getByRole('button', { name: 'Edit Amp for Virtual Loop 1' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Edit NAM for Virtual Loop 1' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Edit Amp for Virtual Loop 1' }));
  expect(container.querySelector('[data-legacy-head-focus]')).toBeTruthy();
  expect(container.querySelector('[data-virtual-amp-family] image[data-virtual-amp-artwork]')).toBeTruthy();
  expect(screen.queryByText('No curated amp controls available')).toBeNull();
  expect(Number(screen.getByRole('slider', { name: 'Gain' }).getAttribute('aria-valuenow'))).toBeCloseTo(source.parameters.gain, 2);
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  fireEvent.click(screen.getByRole('button', { name: 'Edit NAM for Virtual Loop 1' }));
  expect(container.querySelector('[data-focus-mode-page]')).toBeTruthy();
  expect(normaliseStageConfig(amp.metadata).nam.fileA).toContain('Ampeg B15');
  expect(JSON.stringify(amp)).toBe(original);
  expect(callbacks.update).not.toHaveBeenCalled();
  expect(callbacks.stage).not.toHaveBeenCalled();
});
