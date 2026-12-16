import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AmpStackTestHarness, ampStackCallbacks } from './ampStackTestHarness';
import { buildDefaultAmpInstance } from '../../src/components/views/VirtualLoopEditor';
import { cabArtwork } from '../../src/components/views/models/virtual-stack/gtxCabModels';
import { withAmpStageUpdate } from '../../src/components/views/models/virtual-stack/ampStageConfig';

const api = vi.hoisted(() => ({ catalog: vi.fn(), connect: vi.fn() }));
vi.mock('../../src/lib/houstonApi', () => ({ connectHoustonApi: api.connect }));
const first = { id: 'mic2', kind: 'ir', name: 'Mic 2', path: '/cabs/mic2.wav', source: 'file', assetSource: 'other',
  loadable: true, collectionId: 'mesa', collectionName: 'Mesa 4x12' };
const second = { ...first, id: 'mic10', name: 'Mic 10', path: '/cabs/mic10.wav' };
const unavailable = { ...first, id: 'mic3', name: 'Mic 3', path: '/cabs/mic3.wav', loadable: false };
const elsewhere = { ...first, id: 'vox', name: 'Vox Mic', path: '/cabs/vox.wav', collectionId: 'vox', collectionName: 'Vox 2x12' };
beforeEach(() => {
  api.catalog.mockResolvedValue({ ok: true, ampNamFiles: [], irFiles: [second, unavailable, first, elsewhere] });
  api.connect.mockResolvedValue({ getAmpAssetCatalog: api.catalog,
    subscribeFootswitchEvents: () => () => {}, subscribeExpressionEvents: () => () => {} });
});

async function openCollection() {
  fireEvent.click(screen.getByRole('button', { name: 'Open IR drawer for Virtual Loop 1' }));
  fireEvent.click(await screen.findByRole('button', { name: 'IR' }));
  const card = screen.getByRole('button', { name: 'Choose Mesa 4x12' });
  expect(within(card).getByRole('img').getAttribute('src')).toBe(cabArtwork('ir'));
  expect(screen.queryByRole('button', { name: 'Choose Mic 2' })).toBeNull();
  fireEvent.click(card);
  await screen.findByRole('button', { name: 'Next Cab Variant' });
}

describe('cab model variant workflow', () => {
  it('places a model directly, changes only its available variants, and retains the chosen variant on reopening', async () => {
    const callbacks = ampStackCallbacks();
    render(<AmpStackTestHarness callbacks={callbacks} />);
    await openCollection();
    expect(screen.getByText('Variant 1 / 2')).toBeTruthy();
    expect(screen.getByRole('img', { name: 'Mesa 4x12' }).getAttribute('src')).toBe(cabArtwork('ir'));
    expect(screen.getByRole('button', { name: 'Previous Cab Variant' }).hasAttribute('disabled')).toBe(true);
    expect(callbacks.ensure).toHaveBeenCalledExactlyOnceWith('loop1', 'ir', expect.objectContaining({ cabFile: first.path,
      collection: expect.objectContaining({ id: 'mesa', name: 'Mesa 4x12' }) }));
    fireEvent.click(screen.getByRole('button', { name: 'Next Cab Variant' }));
    await waitFor(() => expect(screen.getByText('Variant 2 / 2')).toBeTruthy());
    expect(callbacks.stage).toHaveBeenLastCalledWith('virtual-amp-stack-loop1', 'ir', expect.objectContaining({ cabFile: second.path,
      collection: expect.objectContaining({ path: second.path, id: 'mesa' }) }), 1);
    expect(screen.getByText('Mic 10')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Next Cab Variant' }).hasAttribute('disabled')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Choose Cab' }));
    fireEvent.click(screen.getByRole('button', { name: 'IR' }));
    const selected = screen.getByRole('button', { name: 'Choose Mesa 4x12' });
    expect(selected.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(selected);
    await waitFor(() => expect(screen.getByText('Variant 2 / 2')).toBeTruthy());
    fireEvent.focus(screen.getByRole('button', { name: 'Previous Cab Variant' }));
    fireEvent.keyDown(window, { key: '4' });
    await waitFor(() => expect(screen.getByText('Variant 1 / 2')).toBeTruthy());
    expect(callbacks.ensure).toHaveBeenCalledTimes(1);
    expect(callbacks.update).not.toHaveBeenCalled();
  });

  it('shows the saved TONE3000 cab thumbnail and refreshes it when changing IR variants', async () => {
    const tone3000 = {
      toneId: 4, modelId: 7, title: 'Mesa capture', creator: 'artist', gear: 'cab', license: 'CC BY',
      url: 'https://www.tone3000.com', image: 'https://example.com/mic2.jpg',
    };
    const nextTone = { ...tone3000, modelId: 8, image: 'https://example.com/mic10.jpg' };
    api.catalog.mockResolvedValue({ ok: true, ampNamFiles: [], irFiles: [
      { ...first, assetSource: 't3k' },
      { ...second, assetSource: 't3k', tone3000: nextTone },
    ] });
    const amp = withAmpStageUpdate(buildDefaultAmpInstance('loop1'), 'ir', {
      cabFile: first.path, enabled: true,
      collection: { id: 'mesa', name: 'Mesa 4x12', path: first.path, artworkId: 'tone3000', tone3000 },
    });
    render(<AmpStackTestHarness callbacks={ampStackCallbacks()} initial={[amp]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit Cab for Virtual Loop 1' }));
    const thumbnail = (url: string) => document.querySelector(`[data-cab-focus] img[src="${url}"]`);
    const next = await screen.findByRole('button', { name: 'Next Cab Variant' });
    expect(thumbnail(tone3000.image)).toBeTruthy();
    await waitFor(() => expect(next.hasAttribute('disabled')).toBe(false));
    fireEvent.click(next);
    await waitFor(() => expect(thumbnail(nextTone.image)).toBeTruthy());
    expect(thumbnail(tone3000.image)).toBeNull();
  });

  it('keeps the accepted file on failure and blocks repeat requests while loading', async () => {
    const callbacks = ampStackCallbacks(); let finish!: (value: any) => void;
    const amp = withAmpStageUpdate(buildDefaultAmpInstance('loop1'), 'ir', { cabFile: first.path, enabled: true });
    callbacks.stage.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    render(<AmpStackTestHarness callbacks={callbacks} initial={[amp]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit Cab for Virtual Loop 1' }));
    const next = await screen.findByRole('button', { name: 'Next Cab Variant' });
    await waitFor(() => expect(next.hasAttribute('disabled')).toBe(false));
    fireEvent.click(next);
    expect(next.hasAttribute('disabled')).toBe(true);
    fireEvent.click(next);
    expect(callbacks.stage).toHaveBeenCalledTimes(1);
    await act(async () => finish({ ok: false, error: 'Cab file could not be loaded' }));
    expect(screen.getByRole('alert').textContent).toBe('Cab file could not be loaded');
    expect(screen.getByText('Mic 2')).toBeTruthy();
    expect(screen.getByText('Variant 1 / 2')).toBeTruthy();
    expect(next.hasAttribute('disabled')).toBe(false);
  });

  it('keeps the imported cab and adjacent amp controls when changing a bypassed variant', async () => {
    const callbacks = ampStackCallbacks();
    const amp = withAmpStageUpdate(withAmpStageUpdate(buildDefaultAmpInstance('loop1'), 'nam', { fileA: '/keep.nam' }),
      'ir', { cabFile: first.path, enabled: false });
    amp.parameters = { ...amp.parameters, jconv_mono_mix: 65, mnam_input: 3 };
    render(<AmpStackTestHarness callbacks={callbacks} initial={[amp]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit Cab for Virtual Loop 1' }));
    const next = await screen.findByRole('button', { name: 'Next Cab Variant' });
    await waitFor(() => expect(next.hasAttribute('disabled')).toBe(false));
    fireEvent.click(next);
    await waitFor(() => expect(callbacks.stage).toHaveBeenCalledWith('virtual-amp-stack-loop1', 'ir',
      expect.objectContaining({ cabFile: second.path, enabled: false }), 1));
    expect(callbacks.parameter).not.toHaveBeenCalled();
    expect(callbacks.toggle).not.toHaveBeenCalled();
  });
});
