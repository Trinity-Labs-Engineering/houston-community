import { useState } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_APP_THEME } from '../../src/lib/appTheme';
import { withStandaloneNamVariant } from '../../src/lib/standaloneNamPedal';
import { VirtualLoopEditor } from '../../src/components/views/VirtualLoopEditor';
import type { AmpAssetFile, Pedal } from '../../src/components/views/models/virtual-stack/types';

const apiHarness = vi.hoisted(() => ({
  getAmpAssetCatalog: vi.fn(),
  subscribeFootswitchEvents: vi.fn(() => () => undefined),
  subscribeExpressionEvents: vi.fn(() => () => undefined),
}));

vi.mock('../../src/lib/houstonApi', () => ({
  connectHoustonApi: async () => apiHarness,
}));

const files: AmpAssetFile[] = [
  { id: 'centaur', kind: 'nam', name: 'Centaur', path: '/models/Centaur.nam', loadable: true, collectionId: 'archive:drive-pack', collectionName: 'Drive Pack', sourceArchive: 'drive-pack.zip' },
  { id: 'ts9', kind: 'nam', name: 'TS9', path: '/models/TS9.nam', loadable: true, collectionId: 'archive:drive-pack', collectionName: 'Drive Pack', sourceArchive: 'drive-pack.zip' },
];

const namTemplate: Pedal = {
  id: 'neural-nam',
  name: 'NAM',
  type: 'neural',
  color: '#334155',
  shape: 'rounded',
  parameters: { input: 0, output: 0 },
  parameterDefs: [
    { key: 'input', label: 'Input', gtx_name: 'nam.input', min: -40, max: 20 },
    { key: 'output', label: 'Output', gtx_name: 'nam.output', min: -40, max: 20 },
  ],
  metadata: { source_id: 'neural-nam' },
};

const irTemplate: Pedal = {
  ...namTemplate,
  id: 'neural-inline-ir',
  name: 'Inline IR',
  parameterDefs: undefined,
  metadata: { runtime_gtx_prefix: 'inline_ir' },
};

function renderEditor({
  onUpdateLoop1Stack = vi.fn(),
  virtualLoop1Stack = [],
  initialPedalInstanceId,
  runtimeEnabled = true,
  loop = 'loop1',
  onNamFileChange = vi.fn(async () => ({ ok: true })),
  virtualLibrary = [namTemplate],
}: {
  onUpdateLoop1Stack?: ReturnType<typeof vi.fn>;
  virtualLoop1Stack?: Pedal[];
  initialPedalInstanceId?: string;
  runtimeEnabled?: boolean;
  loop?: 'loop1' | 'loop2';
  onNamFileChange?: ReturnType<typeof vi.fn>;
  virtualLibrary?: Pedal[];
} = {}) {
  function Harness() {
    const [stack, setStack] = useState(virtualLoop1Stack);
    const changeFile = async (id: string, path: string) => {
      const response = await onNamFileChange(id, path);
      if (response?.ok) setStack(current => current.map(pedal => pedal.instanceId === id
        ? withStandaloneNamVariant(pedal, files.find(file => file.path === path)!) : pedal));
      return response;
    };
    return <VirtualLoopEditor
      runtimeEnabled={runtimeEnabled}
      previewPedalNamFiles={files}
      virtualLoop1Stack={loop === 'loop1' ? stack : []}
      virtualLoop2Stack={loop === 'loop2' ? stack : []}
      virtualLoop1Enabled
      virtualLoop2Enabled
      initialLoop={loop}
      initialPedalInstanceId={initialPedalInstanceId}
      onClose={vi.fn()}
      onUpdateLoop1Stack={next => { onUpdateLoop1Stack(next); setStack(next); }}
      onUpdateLoop2Stack={vi.fn()}
      onLoop1EnabledChange={vi.fn()}
      onLoop2EnabledChange={vi.fn()}
      onLoop1ParameterChange={vi.fn()}
      onLoop2ParameterChange={vi.fn()}
      onLoop1NamFileChange={loop === 'loop1' ? changeFile : vi.fn(async () => null)}
      onLoop2NamFileChange={loop === 'loop2' ? changeFile : vi.fn(async () => null)}
      onLoop1AmpStageChange={vi.fn(async () => null)}
      onLoop2AmpStageChange={vi.fn(async () => null)}
      onLoop1AmpStageStatusRefresh={vi.fn(async () => null)}
      onLoop2AmpStageStatusRefresh={vi.fn(async () => null)}
      onLoop1TogglePedalEnabled={vi.fn()}
      onLoop2TogglePedalEnabled={vi.fn()}
      virtualLibrary={virtualLibrary}
      theme={DEFAULT_APP_THEME}
      renderNavigation={({ virtualLoadIndicator }) => virtualLoadIndicator}
    />;
  }
  render(<Harness />);
}

async function checkLoadMode(namMode: string) {
  fireEvent.click(screen.getByRole('button', { name: 'Show VL-1 virtual load' }));
  await screen.findByText(new RegExp(`^${namMode} mode$`, 'i'));
  fireEvent.click(screen.getByRole('button', { name: 'Close virtual load' }));
}

describe('VirtualLoopEditor NAM drawer integration', () => {
  beforeEach(() => {
    apiHarness.getAmpAssetCatalog.mockResolvedValue({ ok: true, pedalNamFiles: files });
  });

  it('switches variants in place offline and preserves controls, bypass and expression assignments', async () => {
    const onUpdate = vi.fn();
    const original = { ...namTemplate, instanceId: 'nam-1', enabled: false, parameters: { input: -3, output: 2 },
      metadata: { ...namTemplate.metadata, nam_path: files[0].path, nam_collection_id: 'archive:drive-pack',
        parameter_expression_assignments: { input: { pedal: 1, minimum: -20, maximum: 10 } } } };
    renderEditor({ virtualLoop1Stack: [original], runtimeEnabled: false, onUpdateLoop1Stack: onUpdate });
    fireEvent.click(await screen.findByRole('button', { name: /Expand Centaur;/ }));
    expect(screen.getByRole('button', { name: 'Previous NAM Pedal Variant' }).hasAttribute('disabled')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Next NAM Pedal Variant' }));
    await screen.findByLabelText('Loaded NAM file: TS9');
    const selected = onUpdate.mock.calls.at(-1)![0][0];
    expect(selected).toMatchObject({ id: original.id, instanceId: original.instanceId, enabled: false,
      parameters: original.parameters, parameterDefs: original.parameterDefs,
      metadata: { ...original.metadata, nam_path: files[1].path } });
    expect(screen.getByText('Variant 2 / 2')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Next NAM Pedal Variant' }).hasAttribute('disabled')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Previous NAM Pedal Variant' }));
    await screen.findByLabelText('Loaded NAM file: Centaur');
    expect(document.querySelector('[data-expanded-virtual-pedal="nam-1"]')).toBeTruthy();
  });

  it.each(['loop1', 'loop2'] as const)('waits for the %s runtime acknowledgement, rejects duplicate taps and retains the capture on failure', async loop => {
    let resolveRequest: (response: { ok: boolean; error?: string }) => void;
    const onNamFileChange = vi.fn(() => new Promise(resolve => { resolveRequest = resolve; }));
    renderEditor({ virtualLoop1Stack: [{ ...namTemplate, instanceId: 'nam-1',
      metadata: { ...namTemplate.metadata, nam_path: files[0].path } }], onNamFileChange, loop });
    fireEvent.click(await screen.findByRole('button', { name: /Expand Centaur;/ }));
    const next = await screen.findByRole('button', { name: 'Next NAM Pedal Variant' });
    fireEvent.click(next);
    fireEvent.click(next);
    expect(onNamFileChange).toHaveBeenCalledExactlyOnceWith('nam-1', files[1].path);
    expect(next.hasAttribute('disabled')).toBe(true);
    expect(screen.getByLabelText('Loaded NAM file: Centaur')).toBeTruthy();
    resolveRequest!({ ok: false, error: 'Capture unavailable' });
    await screen.findByRole('alert');
    expect(screen.getByText('Capture unavailable')).toBeTruthy();
    expect(screen.getByLabelText('Loaded NAM file: Centaur')).toBeTruthy();
    fireEvent.click(next);
    resolveRequest!({ ok: true });
    await screen.findByLabelText('Loaded NAM file: TS9');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('button', { name: 'Previous NAM Pedal Variant' }).hasAttribute('disabled')).toBe(false);
  });

  it('keeps missing captures visible without offering unrelated variants', async () => {
    renderEditor({ virtualLoop1Stack: [{ ...namTemplate, instanceId: 'nam-missing',
      metadata: { ...namTemplate.metadata, nam_path: '/missing/Archived.nam' } }] });
    fireEvent.click(await screen.findByRole('button', { name: /Expand Archived;/ }));
    await waitFor(() => expect(apiHarness.getAmpAssetCatalog).toHaveBeenCalled());
    expect(screen.getByLabelText('Loaded NAM file: Archived')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Previous NAM Pedal Variant' }).hasAttribute('disabled')).toBe(true);
    expect(screen.getByRole('button', { name: 'Next NAM Pedal Variant' }).hasAttribute('disabled')).toBe(true);
  });

  it('offers one artwork card per folder and places its first variant using the canonical effect id', async () => {
    const onUpdate = vi.fn();
    renderEditor({ onUpdateLoop1Stack: onUpdate });

    fireEvent.click(screen.getByRole('button', { name: 'Open pedal drawer' }));
    const folder = await screen.findByRole('button', { name: 'Add or drag Drive Pack' });
    expect(folder.querySelector('[data-virtual-pedal-artwork="nam"] img')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add or drag TS9' })).toBeNull();
    fireEvent.click(folder);
    expect(onUpdate).toHaveBeenCalledWith([
      expect.objectContaining({
        id: 'neural-nam',
        name: 'Drive Pack',
        metadata: expect.objectContaining({
          source_id: 'neural-nam',
          nam_path: files[0].path,
        }),
      }),
    ]);
  });

  it('keeps the loaded model name off the placed pedal artwork', async () => {
    renderEditor({
      virtualLoop1Stack: [{
        ...namTemplate,
        instanceId: 'legacy-nam-1',
        metadata: { source_id: 'neural-nam', nam_path: files[0].path },
      }],
      initialPedalInstanceId: 'legacy-nam-1',
    });

    await screen.findByLabelText('Expand Centaur; drag to reorder or remove; use left and right arrow keys to move');
    expect(screen.queryByText('Centaur')).toBeNull();
    expect(screen.queryByText('NAM Model')).toBeNull();
    expect(screen.queryByRole('button', { name: /NAM file/i })).toBeNull();
  });

  it.each(['legacy', 'lite', 'single'])('offers a second amp according to %s mode', async namMode => {
    apiHarness.getAmpAssetCatalog.mockResolvedValue({ ok: true, namMode });
    renderEditor({ virtualLoop1Stack: [{ ...namTemplate, id: 'virtual-amp-stack', type: 'amp',
      instanceId: 'amp', metadata: { amp_stage_config: { nam: { enabled: true, fileB: '/amps/Clean.nam' } } },
    }] });
    await checkLoadMode(namMode);
    const lower = screen.getByRole('button', { name: namMode === 'single' ? 'Dual Mode Not Available' : 'Add Second NAM Amp' });
    expect(lower.getAttribute('data-nam-drop-lane')).toBe(namMode === 'single' ? 'unavailable' : 'fileA');
    expect(lower.hasAttribute('disabled')).toBe(namMode === 'single');
  });

  it.each(['single', 'lite', 'legacy'])('previews the captures used by a dual NAM stage in %s mode', async namMode => {
    apiHarness.getAmpAssetCatalog.mockResolvedValue({ ok: true, namMode });
    renderEditor({ virtualLoop1Stack: [{ ...namTemplate, id: 'virtual-amp-stack', type: 'amp',
      instanceId: 'amp', metadata: { amp_stage_config: { nam: {
        enabled: true, dualMode: true, fileA: '/amps/Clean.nam', fileB: '/amps/Crunch.nam',
      } } },
    }] });
    await checkLoadMode(namMode);
    const tile = screen.getByRole('button', { name: 'Edit NAM for Virtual Loop 1' });
    expect(tile.querySelectorAll('[data-nam-face]')).toHaveLength(namMode === 'single' ? 1 : 2);
    if (namMode !== 'single') {
      expect(tile.querySelector('[data-nam-preview-slot="fileA"]')?.textContent).toContain('A · Clean');
      expect(tile.querySelector('[data-nam-preview-slot="fileB"]')?.textContent).toContain('B · Crunch');
    }
  });

  it.each(['single', 'lite'])('uses the per-loop pedal budget when adding a second capture in %s', async namMode => {
    apiHarness.getAmpAssetCatalog.mockResolvedValue({ ok: true, namMode, pedalNamFiles: files });
    const onUpdate = vi.fn();
    const first: Pedal = { ...namTemplate, instanceId: 'original', parameters: { input: -4, output: 2 },
      metadata: { ...namTemplate.metadata, nam_path: files[1].path } };
    renderEditor({ virtualLoop1Stack: [first], onUpdateLoop1Stack: onUpdate });
    await checkLoadMode(namMode);
    fireEvent.click(screen.getByRole('button', { name: 'Open pedal drawer' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Add or drag Drive Pack' }));
    const [stack] = onUpdate.mock.lastCall!;
    expect(stack).toHaveLength(2);
    expect(stack[0]).toMatchObject({ id: first.id, instanceId: first.instanceId, parameters: first.parameters,
      parameterDefs: first.parameterDefs, metadata: { nam_path: files[1].path } });
    expect(stack[1]).toMatchObject({ id: 'neural-snam', metadata: { nam_path: files[0].path, runtime_gtx_prefix: 'snam' } });
    expect(stack[1].parameterDefs.map((definition: { gtx_name: string }) => definition.gtx_name)).toEqual(['snam.input', 'snam.output']);
  });

  it.each(['legacy', 'single', 'lite'])('hides NAM at capacity in %s without hiding supported IRs', async namMode => {
    apiHarness.getAmpAssetCatalog.mockResolvedValue({ ok: true, namMode, pedalNamFiles: files });
    const first = { ...namTemplate, instanceId: 'first' };
    const second = { ...namTemplate, id: 'neural-snam', instanceId: 'second', name: 'SNAM',
      metadata: { source_id: 'neural-snam' }, parameterDefs: undefined };
    renderEditor({
      virtualLoop1Stack: namMode === 'legacy' ? [first] : [first, second],
      virtualLibrary: [namTemplate, irTemplate],
    });
    await checkLoadMode(namMode);
    fireEvent.click(screen.getByRole('button', { name: 'Open pedal drawer' }));
    expect(screen.queryByText(/NAM pedal limit reached|Both NAM pedal slots are in use/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'NAM', exact: true })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Neural', exact: true })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add or drag Drive Pack' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add or drag TONE3000' })).toBeNull();
    if (namMode === 'legacy') {
      expect(screen.queryByRole('button', { name: 'IR', exact: true })).toBeNull();
    } else {
      fireEvent.click(screen.getByRole('button', { name: 'IR', exact: true }));
      expect(screen.getByRole('button', { name: 'Add or drag TONE3000 IR' })).toBeTruthy();
    }
  });

  it.each(['single', 'lite'])('hides the IR category independently when an inline IR is already placed in %s', async namMode => {
    apiHarness.getAmpAssetCatalog.mockResolvedValue({ ok: true, namMode, pedalNamFiles: files });
    renderEditor({
      virtualLoop1Stack: [{ ...irTemplate, instanceId: 'existing-ir' }],
      virtualLibrary: [irTemplate, namTemplate],
    });
    await checkLoadMode(namMode);
    fireEvent.click(screen.getByRole('button', { name: 'Open pedal drawer' }));
    expect(screen.queryByRole('button', { name: 'IR', exact: true })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'NAM', exact: true }));
    expect(await screen.findByRole('button', { name: 'Add or drag Drive Pack' })).toBeTruthy();
  });

  it('steps between downloaded IR WAVs and opens their local file chooser', async () => {
    const irFiles = ['Balanced', 'Deep'].map((name, index) => ({
      kind: 'ir', name, path: `/IR/${name}.wav`, id: String(index), collectionId: 'tone3000:82664',
      collectionName: 'Mesa 2x12', assetSource: 't3k', loadable: true,
    }));
    apiHarness.getAmpAssetCatalog.mockResolvedValue({ ok: true, namMode: 'lite', irFiles });
    const update = vi.fn();
    const ir: Pedal = { id: 'neural-inline-ir', name: 'Balanced', type: 'neural', instanceId: 'ir-1',
      shape: 'rounded', color: '#fff', parameters: { wet_dry: 72, tone_middle: -2 }, metadata: { ir_path: irFiles[0].path } };
    renderEditor({ virtualLoop1Stack: [ir], onUpdateLoop1Stack: update });
    fireEvent.click(await screen.findByRole('button', { name: /Expand Balanced;/ }));
    const next = await screen.findByRole('button', { name: 'Next IR Pedal Variant' });
    await waitFor(() => expect(next.hasAttribute('disabled')).toBe(false));
    fireEvent.click(next);
    await waitFor(() => expect(update).toHaveBeenCalledWith([expect.objectContaining({
      instanceId: 'ir-1', parameters: ir.parameters, metadata: expect.objectContaining({ ir_path: '/IR/Deep.wav' }),
    })]));
    fireEvent.click(screen.getByRole('button', { name: 'Choose IR file' }));
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Balanced/ })).toBeTruthy();
  });

  it('restores capture previews from catalog provenance when a saved stack contains only file paths', async () => {
    const irPath = '/IR/Balanced.wav';
    apiHarness.getAmpAssetCatalog.mockResolvedValue({
      ok: true, namMode: 'lite',
      pedalNamFiles: [{ ...files[0], assetSource: 't3k', importOrigin: 'api' }],
      irFiles: [{ id: 'balanced', kind: 'ir', name: 'Balanced', path: irPath, assetSource: 't3k' }],
    });
    renderEditor({ virtualLoop1Stack: [
      { ...namTemplate, instanceId: 'saved-nam', metadata: { ...namTemplate.metadata, nam_path: files[0].path } },
      { ...irTemplate, instanceId: 'saved-ir', metadata: { ...irTemplate.metadata, ir_path: irPath } },
    ] });
    for (const skin of ['tone3000', 'tone3000-ir']) {
      await waitFor(() => expect(document.querySelector(
        `[data-virtual-pedal-artwork="${skin}"][data-virtual-pedal-renderer="capture-preview"] img[alt="TONE3000"]`,
      )).toBeTruthy());
    }
  });

  it('shows and saves the TONE3000 skin for a capture from its collection', async () => {
    apiHarness.getAmpAssetCatalog.mockResolvedValue({
      ok: true,
      pedalNamFiles: files.map((file) => ({ ...file, collectionName: 'TONE3000 Captures', assetSource: 't3k', importOrigin: 'webkiosk' })),
    });
    const onUpdate = vi.fn();
    renderEditor({ onUpdateLoop1Stack: onUpdate });
    fireEvent.click(screen.getByRole('button', { name: 'Open pedal drawer' }));
    const card = await screen.findByRole('button', { name: 'Add or drag TONE3000 Captures' });
    expect(card.querySelector('[data-virtual-pedal-renderer="capture-preview"] img[alt="TONE3000"]')).toBeTruthy();
    expect(card.textContent).toContain('TONE3000 Captures');
    fireEvent.click(card);
    expect(onUpdate).toHaveBeenCalledWith([
      expect.objectContaining({
        id: 'neural-nam',
        metadata: expect.objectContaining({ artwork_slug: 'tone3000', nam_path: files[0].path, nam_source: 't3k', nam_import_origin: 'webkiosk' }),
      }),
    ]);
  });
});
