import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useSyncExternalStore } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { CaptureScreen } from '../../src/components/views/CaptureScreen';
import { CaptureGallery } from '../../src/components/views/models/capture/CaptureGallery';
import { createCaptureDemo } from '../../src/components/views/models/capture/captureDemo';
import { CaptureConnection } from '../../src/components/views/models/capture/captureSession';
import { modulationError, type CaptureState } from '../../src/lib/capture';

const client = vi.hoisted(() => ({ compare: vi.fn(), auth: vi.fn(), train: vi.fn(), search: vi.fn(), seen: vi.fn(), download: vi.fn(), cancel: vi.fn(), preview: vi.fn(), previewTick: vi.fn(), endPreview: vi.fn() }));
vi.mock('../../src/lib/houstonApi', () => ({
  connectHoustonApi: async () => ({ tone3000: client, capture: client }),
}));
vi.mock('../../src/lib/presetEditorState', () => ({
  loadLoopDrawerItemsFromStorage: () => ['Fuzz', null, 'Drive', 'Mod Echo', null].map((name, index) => ({
    loopId: 'L' + (index + 1), pedal: name ? { name, type: name === 'Mod Echo' ? 'delay' : 'drive', color: '#065f46' } : null,
  })),
}));
vi.mock('../../src/lib/myPedalboardStorage', () => ({
  MY_PEDALBOARD_TABS_CHANGED_EVENT: 'board-change', loadMyPedalboardStateFromApi: async () => null,
}));

const idle: CaptureState = { jobs: [], unread: 0, locked: false };
const first = { id: 'a', name: 'Fuzz + Drive', loops: [3, 1], createdAt: 1700000000 };
const props = () => ({
  state: idle, onBack: vi.fn(), onStart: vi.fn().mockResolvedValue(undefined), onRefresh: vi.fn().mockResolvedValue(undefined),
});
function assign(slot: number, pedal: string) {
  fireEvent.click(screen.getByRole('button', { name: 'Add pedal to slot ' + slot }));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: new RegExp(pedal) }));
}

function SampleCaptureScreen({ demo, page }: { demo: ReturnType<typeof createCaptureDemo>; page: ReturnType<typeof props> }) {
  const state = useSyncExternalStore(demo.subscribe, demo.snapshot);
  return <CaptureConnection.Provider value={demo.connect}>
    <CaptureScreen {...page} state={state} />
  </CaptureConnection.Provider>;
}

describe('Capture', () => {
  it('shows the measured modulation errors on completion and when reopening Details', async () => {
    const page = props();
    const take = { ...first, name: 'L1 Tremolo – Detail', kind: 'ltvir' as const, profile: 'detail', unread: false };
    const { rerender } = render(<CaptureScreen {...page} state={{ ...idle, locked: true,
      jobs: [{ ...take, status: 'preparing', stage: 'fitting' }] }} />);
    rerender(<CaptureScreen {...page} state={{ ...idle, jobs: [{ ...take, status: 'ready', downloaded: true,
      guitarDb: -26.65, noiseDb: -30.35, hz: 2.62, sendDb: 0, returnDb: 11.7 }] }} />);
    const result = within(await screen.findByRole('dialog', { name: 'Capture Details' }));
    expect(result.getByText('0.00216')).toBeTruthy();
    expect(result.getByText('0.00092')).toBeTruthy();
    expect(result.getByText(/Lower is better/)).toBeTruthy();
    fireEvent.click(result.getByRole('button', { name: 'Close' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Details' }));
    expect(within(await screen.findByRole('dialog')).getByText('0.00216')).toBeTruthy();
  });

  it('bounds energy ratios without reporting missing data as a perfect match', () => {
    expect(modulationError(-10)).toBe('0.10000');
    expect(modulationError(2)).toBe('1.00000');
    expect(modulationError(-90)).toBe('<0.00001');
    expect(modulationError()).toBe('—');
  });

  it('records assigned loops in signal order and submits one named pack', async () => {
    client.auth.mockResolvedValue({ connected: true, configured: true });
    const page = props();
    const view = render(<CaptureScreen {...page} />);
    assign(1, 'Fuzz');
    assign(2, 'Drive');
    fireEvent.click(screen.getByRole('button', { name: 'Edit slot 1, L1, Fuzz' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /Drive/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Capture…' }));
    fireEvent.click(screen.getByRole('button', { name: /NAM Capture/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Next' }));
    fireEvent.click(screen.getByRole('button', { name: 'Check Levels' }));
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await screen.findByRole('heading', { name: 'Check Your Connections' });
    fireEvent.click(screen.getByRole('button', { name: 'Calibrate & Record' }));
    await waitFor(() => expect(page.onStart).toHaveBeenCalledWith('Drive + Fuzz', [3, 1],
      { deferTraining: true, gear: 'pedal', sendDb: 0, returnDb: 0 }));
    view.rerender(<CaptureScreen {...page} state={{ ...idle, jobs: [{ ...first, status: 'recorded', needsDetails: true, unread: false }] }} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Name Model' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Next: Training Epochs' }));
    fireEvent.change(await screen.findByLabelText('Model Name'), { target: { value: 'Lead' } });
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect((screen.getByLabelText('New Pack Name') as HTMLInputElement).value).toBe('Lead');
    fireEvent.click(screen.getByRole('button', { name: 'Start Training' }));
    await waitFor(() => expect(client.train).toHaveBeenCalledWith('a', 'Lead', { packName: 'Lead', maxEpochs: 400 }));
    await screen.findByRole('region', { name: 'My Captures' });
  });

  it('signs in before starting and accepts an existing pedal pack', async () => {
    client.auth.mockResolvedValueOnce({ connected: false, configured: true })
      .mockResolvedValue({ connected: true, configured: true });
    client.search.mockResolvedValue({ tones: [{ id: 27, kind: 'nam', gear: 'pedal', title: 'My Drives' }], totalPages: 1 });
    const page = props();
    const view = render(<CaptureScreen {...page} />);
    assign(1, 'Drive');
    fireEvent.click(screen.getByRole('button', { name: 'Capture…' }));
    fireEvent.click(screen.getByRole('button', { name: /NAM Capture/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Continue' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Connect to TONE3000' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Next' }));
    fireEvent.click(screen.getByRole('button', { name: 'Calibrate & Record' }));
    await screen.findByRole('region', { name: 'My Captures' });
    view.rerender(<CaptureScreen {...page} state={{ ...idle, jobs: [{ ...first, status: 'uploading', needsDetails: true, unread: false }] }} />);
    fireEvent.click(screen.getByRole('button', { name: 'Name Model' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Next' }));
    fireEvent.click(screen.getByRole('button', { name: 'Existing pack' }));
    fireEvent.click(await screen.findByRole('button', { name: /My Drives/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Start Training' }));
    await waitFor(() => expect(client.train).toHaveBeenCalledWith('a', 'Fuzz + Drive', { toneId: 27, maxEpochs: 200 }));
  });

  it('names the affected pedal and lets the player reconsider or proceed', async () => {
    client.auth.mockResolvedValue({ connected: true, configured: true });
    const page = props();
    render(<CaptureScreen {...page} />);
    assign(1, 'Mod Echo');
    fireEvent.click(screen.getByRole('button', { name: 'Capture…' }));
    fireEvent.click(screen.getByRole('button', { name: /NAM Capture/ }));
    expect(screen.getByText('L4 · Mod Echo (delay)')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Back to Chain' }));
    expect(page.onStart).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Capture…' }));
    fireEvent.click(screen.getByRole('button', { name: /NAM Capture/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Proceed Anyway' }));
    await screen.findByRole('heading', { name: 'What Are You Capturing?' });
  });

  it('switches the details comparison within one preview', async () => {
    client.compare.mockResolvedValue({ id: 'ab' });
    client.previewTick.mockResolvedValue({ peakDb: -8, source: 'gear' });
    client.endPreview.mockResolvedValue({});
    const page = props();
    render(<CaptureScreen {...page} initialTab="gallery" state={{ ...idle,
      jobs: [{ ...first, status: 'ready', downloaded: true, unread: false }] }} />);
    fireEvent.click(screen.getByRole('button', { name: 'Details' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Compare A/B' }));
    await screen.findByText('-8.0 dBFS');
    window.dispatchEvent(new Event('houston-capture-footswitch'));
    await waitFor(() => expect(client.previewTick).toHaveBeenCalledWith('ab', { compare: 'model', modelTrim: -6, sendDb: 0, returnDb: 0 }));
    expect(client.compare).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Keep Model' }));
    await waitFor(() => expect(client.endPreview).toHaveBeenCalledWith('ab'));
  });

  it('locks a reloaded recording screen and releases navigation during training', async () => {
    const page = props();
    const { rerender } = render(<CaptureScreen {...page} initialTab="gallery" state={{ unread: 0, locked: true,
      jobs: [{ ...first, status: 'recording', elapsed: 65, unread: false }] }} />);
    expect(screen.getByRole('dialog', { name: 'Recording Sweep' })).toBeTruthy();
    expect(screen.getByText('1:05')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel Sweep' }));
    await waitFor(() => expect(client.cancel).toHaveBeenCalledWith('a'));
    expect(page.onBack).not.toHaveBeenCalled();
    expect(screen.queryByRole('region', { name: 'My Captures' })).toBeNull();
    rerender(<CaptureScreen {...page} initialTab="gallery" state={{ unread: 0, locked: false,
      jobs: [{ ...first, status: 'training', unread: false }] }} />);
    expect(screen.getByText('Training on TONE3000')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Back to Home' }));
    expect(page.onBack).toHaveBeenCalledOnce();
  });

  it('auditions the selected guitar input and uses the same gains for the take', async () => {
    client.preview.mockResolvedValue({ id: 'audition' });
    client.previewTick.mockResolvedValue({ peakDb: -8 });
    client.endPreview.mockResolvedValue({});
    client.auth.mockResolvedValue({ connected: true, configured: true });
    const page = props();
    render(<CaptureScreen {...page} />);
    assign(1, 'Drive');
    fireEvent.click(screen.getByRole('button', { name: 'Preview & Levels' }));
    fireEvent.click(screen.getByRole('button', { name: 'Input 2' }));
    for (let i = 0; i < 6; i++) fireEvent.keyDown(screen.getByRole('slider', { name: /Pedal Send/ }), { key: 'ArrowDown' });
    fireEvent.click(screen.getByRole('button', { name: 'Audition Chain' }));
    await waitFor(() => expect(client.preview).toHaveBeenCalledWith([3], 2, { sendDb: -6, returnDb: 0 }));
    await screen.findByText('-8.0 dBFS');
    const gain = screen.getByRole('slider', { name: 'Record Return' });
    fireEvent.keyDown(gain, { key: 'ArrowUp' });
    expect(client.previewTick).toHaveBeenLastCalledWith('audition', { sendDb: -6, returnDb: 1 });
    fireEvent.keyDown(gain, { key: 'ArrowUp' });
    await waitFor(() => expect(client.previewTick).toHaveBeenLastCalledWith('audition', { sendDb: -6, returnDb: 2 }));
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(client.endPreview).toHaveBeenCalledWith('audition'));
    fireEvent.click(screen.getByRole('button', { name: 'Capture…' }));
    fireEvent.click(screen.getByRole('button', { name: /NAM Capture/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Next' }));
    fireEvent.click(screen.getByRole('button', { name: 'Calibrate & Record' }));
    await waitFor(() => expect(page.onStart).toHaveBeenCalledWith('Drive', [3], { gear: 'pedal', deferTraining: true, sendDb: -6, returnDb: 2 }));
  });

  it('removes a sample only after confirmation', async () => {
    const page = props();
    const demo = createCaptureDemo();
    render(<SampleCaptureScreen demo={demo} page={page} />);
    fireEvent.click(screen.getByRole('button', { name: 'My Captures' }));
    const card = screen.getByRole('heading', { name: 'Fuzz Face · Full tilt' }).closest('article')!;
    expect(screen.queryByText(/The return clipped/)).toBeNull();
    fireEvent.click(within(card).getByRole('button', { name: 'Details' }));
    await screen.findByText(/The return clipped/);
    fireEvent.click(screen.getByRole('button', { name: 'Remove Capture' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(demo.snapshot().jobs.some(job => job.id === 'sample-failed')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Remove Capture' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove Capture' }));
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Fuzz Face · Full tilt' })).toBeNull());
    expect(page.onStart).not.toHaveBeenCalled();
  });

  it('acknowledges displayed completions and loads the downloaded file into a virtual loop', async () => {
    const page = props();
    const asset = { kind: 'nam', path: '/data/NAM/Pedals/Drive.nam' };
    client.download.mockResolvedValue({ asset });
    const state: CaptureState = { locked: false, unread: 1, jobs: [
      { ...first, status: 'ready', unread: true }, { ...first, id: 'b', status: 'training', unread: false },
    ] };
    const onSelect = vi.fn();
    const editor = render(<CaptureScreen {...page} state={state} />);
    expect(client.seen).not.toHaveBeenCalled();
    editor.unmount();
    render(<CaptureGallery state={state} onRefresh={page.onRefresh} onSelect={onSelect} />);
    await waitFor(() => expect(client.seen).toHaveBeenCalledWith(['a']));
    fireEvent.click(screen.getByRole('button', { name: 'Add to Chain' }));
    await waitFor(() => expect(onSelect).toHaveBeenCalledWith(asset));
    expect(client.download).toHaveBeenCalledWith('a');
  });
});
