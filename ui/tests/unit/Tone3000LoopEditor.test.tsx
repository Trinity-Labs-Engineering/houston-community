import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useState, type ComponentProps } from 'react';
import type { Pedal } from '../../src/components/views/models/virtual-stack/types';
import { CaptureProvider } from '../../src/lib/useCaptureController';
import { AmpStackTestHarness, ampStackCallbacks } from './ampStackTestHarness';
import type { Tone3000Browser } from '../../src/components/views/models/tone3000/Tone3000Browser';
import type { AmpAssetFile } from '../../src/lib/houstonApi';

const { audition } = vi.hoisted(() => ({ audition: vi.fn(async () => ({ ok: true, playing: true })) }));
vi.mock('../../src/lib/houstonApi', async importOriginal => ({
  ...await importOriginal<typeof import('../../src/lib/houstonApi')>(),
  connectHoustonApi: async () => ({
    capture: { status: async () => ({ jobs: [], locked: false, unread: 0 }) },
    auditionVirtualStack: audition, getAmpAssetCatalog: async () => ({ ok: true }),
    subscribeFootswitchEvents: () => () => {}, subscribeExpressionEvents: () => () => {},
  }),
}));

vi.mock('../../src/components/views/models/tone3000/Tone3000Browser', () => ({
  Tone3000Browser: (props: ComponentProps<typeof Tone3000Browser>) => {
    const [error, setError] = useState('');
    const file: AmpAssetFile = { id: 'model', kind: props.kind, name: props.kind === 'ir' ? 'Cab' : 'Overdrive', path: props.kind === 'ir' ? '/IR/Cab.wav' : '/NAM/Overdrive.nam',
      assetSource: 't3k', importOrigin: 'api', collectionId: 'tone3000:4', collectionName: 'Drive pack',
      tone3000: { toneId: 4, modelId: 7, title: 'Drive pack', creator: 'artist', url: 'https://www.tone3000.com',
        image: '', gear: 'pedal', license: 'CC BY' } };
    return <section aria-label={props.initialMyCaptures ? 'My Captures' : 'Catalog'}>
      <button onClick={() => props.onAudition(file)}>Audition</button>
      <button onClick={() => props.onApply(file).catch(reason => setError(reason.message))}>Add to Chain</button>
      {error && <span role="alert">{error}</span>}
      <button onClick={() => props.onClose()}>Close</button>
    </section>;
  },
}));

describe('TONE3000 virtual loop targets', () => {
  it('auditions a native secondary amp without editing it and commits only on Add', async () => {
    const callbacks = ampStackCallbacks();
    const commit = vi.fn(async () => {});
    render(<AmpStackTestHarness callbacks={callbacks} onCommitToneStack={commit} initialLoop="loop2"
      initialControlTarget={{ kind: 'amp-stage', stage: 'head' }} />);
    fireEvent.click(screen.getByRole('button', { name: 'Browse TONE3000' }));
    fireEvent.click(screen.getByRole('button', { name: 'Audition' }));
    await waitFor(() => expect(audition).toHaveBeenCalledWith('secondary', expect.any(String), 'start',
      [expect.objectContaining({ type: 'amp', metadata: expect.objectContaining({ amp_stage_config: expect.objectContaining({
        nam: expect.objectContaining({ fileA: '/NAM/Overdrive.nam' }),
      }) }) })], false));
    expect(commit).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Add to Chain' }));
    await waitFor(() => expect(commit).toHaveBeenCalledWith('loop2', [expect.objectContaining({ type: 'amp' })]));
  });

  it('opens a block before the first library download and retains native NAM identity and provenance after placement', async () => {
    const callbacks = ampStackCallbacks();
    render(<AmpStackTestHarness callbacks={callbacks} runtimeEnabled={false} virtualLibrary={[{
      id: 'neural-nam', name: 'NAM', type: 'neural', color: '#334155', shape: 'rounded', parameters: { input: 1 },
      parameterDefs: [{ key: 'input', label: 'Input', gtx_name: 'nam.input', min: -20, max: 6 }],
    }]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Open pedal drawer', exact: true }));
    fireEvent.click(screen.getByRole('button', { name: 'Add or drag TONE3000' }));
    expect(callbacks.update).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Add to Chain' }));
    await waitFor(() => expect(callbacks.update).toHaveBeenCalledWith([
      expect.objectContaining({ id: 'neural-nam', metadata: expect.objectContaining({ tone3000_browser: true,
        nam_path: '/NAM/Overdrive.nam', tone3000: expect.objectContaining({ toneId: 4, modelId: 7 }) }) }),
    ]));
    fireEvent.click(screen.getByRole('button', { name: 'Browse TONE3000' }));
    expect(screen.getByRole('region', { name: 'Catalog' })).toBeTruthy();
  });
  it('opens My captures directly from a virtual pedal slot and places the selected NAM', async () => {
    const callbacks = ampStackCallbacks();
    render(<CaptureProvider><AmpStackTestHarness callbacks={callbacks} runtimeEnabled={false} virtualLibrary={[{
      id: 'neural-nam', name: 'NAM', type: 'neural', color: '#334155', shape: 'rounded', parameters: {},
    }]} /></CaptureProvider>);
    fireEvent.click(screen.getByRole('button', { name: 'Open pedal drawer', exact: true }));
    fireEvent.click(screen.getByRole('button', { name: 'My Captures' }));
    expect(screen.getByRole('region', { name: 'My Captures' })).toBeTruthy();
    expect(callbacks.update).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Add to Chain' }));
    await waitFor(() => expect(callbacks.update).toHaveBeenCalledWith([
      expect.objectContaining({ metadata: expect.objectContaining({ nam_path: '/NAM/Overdrive.nam' }) }),
    ]));
  });

  const existingNam: Pedal = { id: 'neural-nam', name: 'NAM', type: 'neural', color: '#fff', shape: 'rounded',
    instanceId: 'original', enabled: true, metadata: { nam_path: '/NAM/a.nam' } };
  const focus = { kind: 'pedal' as const, instanceId: 'second' };

  it('auditions and commits the chosen WAV on the inline IR while retaining its tone and the adjacent NAM', async () => {
    const callbacks = ampStackCallbacks();
    const commit = vi.fn(async () => {});
    const ir: Pedal = { ...existingNam, id: 'neural-inline-ir', instanceId: 'second', name: 'Inline IR',
      parameters: { tone_bass: 3, wet_dry: 61 }, metadata: { ir_path: '/IR/Old.wav', tone3000: {
        toneId: 5, modelId: 9, title: 'Old cab', creator: 'artist', image: 'https://example.com/old-cab.jpg',
      } } };
    render(<AmpStackTestHarness callbacks={callbacks} onCommitToneStack={commit} initial={[existingNam, ir]} initialControlTarget={focus} />);
    expect(document.querySelector('[data-virtual-pedal-artwork="tone3000-ir"]')).toBeTruthy();
    expect(screen.getByRole('img', { name: 'Capture photo of Old cab' }).getAttribute('src'))
      .toBe('https://example.com/old-cab.jpg');
    const bass = screen.getByRole('slider', { name: 'Bass' });
    expect(bass.getAttribute('aria-valuenow')).toBe('3');
    fireEvent.keyDown(bass, { key: 'ArrowUp' });
    expect(callbacks.parameter).toHaveBeenLastCalledWith('second', 'tone_bass', expect.closeTo(3.1));
    fireEvent.click(screen.getByRole('button', { name: 'Browse TONE3000' }));
    fireEvent.click(screen.getByRole('button', { name: 'Audition' }));
    const parameters = { ...ir.parameters, tone_bass: expect.closeTo(3.1) };
    const expected = [existingNam, expect.objectContaining({ instanceId: 'second', parameters,
      metadata: expect.objectContaining({ ir_path: '/IR/Cab.wav', ir_import_origin: 'api', tone3000: expect.objectContaining({ modelId: 7 }) }) })];
    await waitFor(() => expect(audition).toHaveBeenCalledWith('primary', expect.any(String), 'start', [
      expect.objectContaining({ instance_id: 'original', metadata: existingNam.metadata }),
      expect.objectContaining({ instance_id: 'second', parameters, metadata: expect.objectContaining({ ir_path: '/IR/Cab.wav' }) }),
    ], false));
    expect(commit).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Add to Chain' }));
    await waitFor(() => expect(commit).toHaveBeenCalledWith('loop1', expected));
  });

  it('updates and focuses the chosen legacy NAM slot when two slots share the native processor', async () => {
    const callbacks = ampStackCallbacks();
    const second = { ...existingNam, instanceId: 'second', enabled: false };
    render(<AmpStackTestHarness callbacks={callbacks} runtimeEnabled={false}
      initial={[existingNam, second]} initialControlTarget={focus} />);
    fireEvent.click(screen.getByRole('button', { name: 'Browse TONE3000' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add to Chain' }));
    await waitFor(() => expect(callbacks.update).toHaveBeenCalledWith([
      expect.objectContaining({ instanceId: 'original', enabled: false, metadata: existingNam.metadata }),
      expect.objectContaining({ instanceId: 'second', enabled: true, metadata: expect.objectContaining({ nam_path: '/NAM/Overdrive.nam' }) }),
    ]));
    expect(document.querySelector('[data-expanded-virtual-pedal="second"]')).toBeTruthy();
  });

  it('preserves the current chain if the NAM being edited is removed while browsing', async () => {
    const callbacks = ampStackCallbacks();
    const props = { callbacks, runtimeEnabled: false, initialControlTarget: focus };
    const view = render(<AmpStackTestHarness {...props} virtualLoop1Stack={[{ ...existingNam, instanceId: 'second' }]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Browse TONE3000' }));
    view.rerender(<AmpStackTestHarness {...props} virtualLoop1Stack={[existingNam]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add to Chain' }));
    await screen.findByText('The chain has changed. Open the pedal slot again.');
    expect(callbacks.update).not.toHaveBeenCalled();
  });

});
