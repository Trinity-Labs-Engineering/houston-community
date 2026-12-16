import { StrictMode } from 'react';
import { act, render, screen, cleanup, fireEvent } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SpectrumPage } from '@project/components/views/SpectrumPage';
import { Save } from 'lucide-react';

const { connect, ensure, stop, native } = vi.hoisted(() => ({
  connect: vi.fn(), ensure: vi.fn(), stop: vi.fn(), native: vi.fn(),
}));
vi.mock('@project/lib/houstonApi', () => ({ connectHoustonApi: connect }));
vi.mock('@artemis-os/waveforms', () => ({
  SpectrumAnalyzer: ({ endpoint, channelMode }: { endpoint?: string; channelMode?: string }) => (
    <div data-testid="analyzer" data-channel-mode={channelMode}>{endpoint}</div>
  ),
}));
vi.mock('@project/components/views/models/navigation/NavbarStatusSurface', () => ({
  NavbarStatusSurface: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
const success = { ok: true, spectrum: { apiUrl: 'http://127.0.0.1:7716' } };
const flush = async () => { await act(async () => {}); };
beforeEach(() => {
  vi.useFakeTimers();
  ensure.mockReset().mockResolvedValue(success);
  stop.mockReset().mockResolvedValue({ ok: true });
  connect.mockReset().mockResolvedValue({ ensureSpectrumService: ensure, stopSpectrumService: stop });
});
afterEach(async () => {
  cleanup();
  await flush();
  await act(async () => { await vi.advanceTimersByTimeAsync(250); });
  vi.useRealTimers();
});

describe('Spectrum startup', () => {
  it('accepts focus navigation slots without adding generic channel or loop controls', () => {
    render(<SpectrumPage runtimeEnabled={false} targetLoop="loop1" onBack={vi.fn()}
      header={<header><button>Custom focus navigation</button></header>}
      footer={<footer><button>Custom focus actions</button></footer>} />);
    expect(screen.getByRole('button', { name: 'Custom focus navigation' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Custom focus actions' })).toBeTruthy();
    expect(screen.queryByText('VL-1 only')).toBeNull();
    expect(screen.queryByRole('group', { name: 'Spectrum input channels' })).toBeNull();
  });

  it('uses resident Guitarix telemetry for EQ without starting or stopping JUCE', async () => {
    native.mockResolvedValue({ok:true,spectrum:{apiUrl:'http://127.0.0.1:17001'}});
    connect.mockResolvedValue({ensureSpectrumService:ensure,stopSpectrumService:stop,guitarixSpectrum:native});
    const view = render(<SpectrumPage onBack={() => {}} nativeGuitarix targetLoop="loop2"><button>EQ controls</button></SpectrumPage>);
    expect(screen.getByRole('button',{name:'EQ controls'})).toBeTruthy();
    await flush();
    expect(native).toHaveBeenCalledWith('loop2');
    expect(screen.getByTestId('analyzer').textContent).toBe('http://127.0.0.1:17001/spectrum');
    expect(ensure).not.toHaveBeenCalled();
    view.unmount();
    await act(async () => { await vi.advanceTimersByTimeAsync(500); });
    expect(stop).not.toHaveBeenCalled();
  });

  it('waits for cold startup and shares the request across StrictMode remounts', async () => {
    let resolve!: (value: typeof success) => void;
    ensure.mockReturnValue(new Promise((done) => { resolve = done; }));
    render(<StrictMode><SpectrumPage onBack={() => {}} /></StrictMode>);
    await flush();
    expect(ensure).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('analyzer')).toBeNull();
    expect(screen.getByRole('status').textContent).toContain('Starting');
    await act(async () => { resolve(success); });
    expect(screen.getByTestId('analyzer').textContent).toBe('http://127.0.0.1:7716/spectrum');
    expect(stop).not.toHaveBeenCalled();
  });
  it('recovers from unavailable API, rejected startup, and RPC failure without reopening', async () => {
    connect.mockResolvedValueOnce(null);
    ensure.mockRejectedValueOnce(new Error('Connection lost'))
      .mockResolvedValueOnce({ ok: false, error: 'Port still occupied' });
    render(<SpectrumPage onBack={() => {}} />);
    await flush();
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    expect(screen.getByTestId('analyzer')).toBeTruthy();
    expect(ensure).toHaveBeenCalledTimes(3);
  });
  it('keeps telemetry visible while retrying unsettled JACK routing', async () => {
    ensure.mockResolvedValueOnce({ ...success, spectrum: { ...success.spectrum, routingError: 'Inputs settling' } });
    render(<SpectrumPage onBack={() => {}} />);
    await flush();
    expect(screen.getByTestId('analyzer')).toBeTruthy();
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(ensure).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('analyzer')).toBeTruthy();
  });
  it('switches between left, right, and overlaid channel views', async () => {
    render(<SpectrumPage onBack={() => {}} />);
    await flush();
    expect(screen.getByTestId('analyzer').dataset.channelMode).toBe('both');
    fireEvent.click(screen.getByRole('button', { name: 'Left' }));
    expect(screen.getByTestId('analyzer').dataset.channelMode).toBe('left');
    fireEvent.click(screen.getByRole('button', { name: 'Right' }));
    expect(screen.getByTestId('analyzer').dataset.channelMode).toBe('right');
  });
  it('locks a targeted virtual loop to its isolated analyser input', async () => {
    render(<SpectrumPage onBack={() => {}} targetLoop="loop2" title="11-Band EQ" />);
    await flush();
    expect(ensure).toHaveBeenCalledWith('loop2');
    expect(screen.getByTestId('analyzer').dataset.channelMode).toBe('left');
    expect(screen.queryByRole('group', { name: 'Spectrum input channels' })).toBeNull();
    expect(screen.getByText('VL-2 only')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Back to Virtual Loop Editor' })).toBeTruthy();
  });
  it('renders targeted-page navbar actions', async () => {
    const onSave = vi.fn();
    render(<SpectrumPage
      onBack={() => {}}
      targetLoop="loop1"
      navbarActions={[{ key: 'save', label: 'Save EQ Configuration', icon: Save, onClick: onSave }]}
    />);
    await flush();
    const save = screen.getByRole('button', { name: 'Save EQ Configuration' });
    expect(save.className).toContain('rounded-full');
    fireEvent.click(save);
    expect(onSave).toHaveBeenCalledOnce();
  });
  it('renders EQ solo controls beside the back button', async () => {
    const onSolo = vi.fn();
    const SoloIcon = ({ className }: { className?: string }) => <span className={className}>S</span>;
    render(<SpectrumPage
      onBack={() => {}}
      targetLoop="loop1"
      navbarLeftActions={[{
        key: 'solo', label: 'Solo VL-1 While Editing EQ', icon: SoloIcon, onClick: onSolo, active: true,
      }]}
    />);
    await flush();
    const back = screen.getByRole('button', { name: 'Back to Virtual Loop Editor' });
    const solo = screen.getByRole('button', { name: 'Solo VL-1 While Editing EQ' });
    expect(back.compareDocumentPosition(solo) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(solo.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(solo);
    expect(onSolo).toHaveBeenCalledOnce();
  });
  it('cancels retries and stops the service on navigation away', async () => {
    ensure.mockResolvedValue({ ok: false, error: 'Not ready' });
    const view = render(<SpectrumPage onBack={() => {}} />);
    await flush();
    view.unmount();
    await flush();
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    expect(ensure).toHaveBeenCalledTimes(1);
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('cleans up when startup rejects after the page has closed', async () => {
    let reject!: (error: Error) => void;
    ensure.mockReturnValue(new Promise((_resolve, fail) => { reject = fail; }));
    const view = render(<SpectrumPage onBack={() => {}} />);
    await flush();
    view.unmount();
    await act(async () => { reject(new Error('Connection lost')); });
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(ensure).toHaveBeenCalledTimes(1);
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('waits for an in-progress shutdown before reopening the service', async () => {
    let finishStop!: () => void;
    stop.mockReturnValue(new Promise<void>((resolve) => { finishStop = resolve; }));
    const view = render(<SpectrumPage onBack={() => {}} />);
    await flush();
    view.unmount();
    await flush();
    await act(async () => { await vi.advanceTimersByTimeAsync(250); });
    render(<SpectrumPage onBack={() => {}} />);
    await flush();
    expect(ensure).toHaveBeenCalledTimes(1);
    await act(async () => { finishStop(); });
    expect(ensure).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('analyzer')).toBeTruthy();
  });
});
