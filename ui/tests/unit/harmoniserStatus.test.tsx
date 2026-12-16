import { act, render, renderHook, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { VIRTUAL_PEDALS } from '../../src/lib/presetPedalCatalog';
import { useHarmoniserStatus } from '../../src/lib/useHarmoniserStatus';
import { VirtualPedalArtwork } from '../../src/components/views/models/pedals/VirtualPedalArtwork';

const api = vi.hoisted(() => ({ getHarmoniserStatus: vi.fn() }));
vi.mock('../../src/lib/houstonApi', () => ({ connectHoustonApi: vi.fn(async () => api) }));
const pedal = { ...VIRTUAL_PEDALS.find((item) => item.name === 'Harmoniser')!, instanceId: 'harm-1' };
const status = { available: true, active: true, locked: true, outOfKey: true, generation: 1 };

afterEach(() => { vi.useRealTimers(); vi.clearAllMocks(); });

describe('harmoniser tracking feedback', () => {
  it.each(['Harmoniser', 'Dual Harmoniser'])('shows both indicators on %s and clears bypassed feedback', (name) => {
    const model = VIRTUAL_PEDALS.find((item) => item.name === name)!;
    const { rerender } = render(<VirtualPedalArtwork pedal={model} trackingStatus={status} />);
    expect(screen.getByRole('img', { name: 'Lock: on' })).toBeTruthy();
    expect(screen.getByRole('img', { name: 'Out of Key: on' })).toBeTruthy();
    rerender(<VirtualPedalArtwork pedal={model} trackingStatus={{ ...status, outOfKey: false }} />);
    expect(screen.getByRole('img', { name: 'Out of Key: off' })).toBeTruthy();
    rerender(<VirtualPedalArtwork pedal={model} trackingStatus={status} bypassed />);
    expect(screen.getByRole('img', { name: 'Lock: off' })).toBeTruthy();
    expect(screen.getByRole('img', { name: 'Out of Key: off' })).toBeTruthy();
  });

  it('polls the selected loop, expires stopped callbacks and stops when bypassed', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    api.getHarmoniserStatus.mockResolvedValue({ ok: true, harmoniserStatus: status });
    const { result, rerender, unmount } = renderHook(({ enabled }) => useHarmoniserStatus(pedal, 'loop2', enabled),
      { initialProps: { enabled: true } });
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(api.getHarmoniserStatus).toHaveBeenCalledWith('loop2', 'harmoniser');
    expect(result.current?.locked).toBe(true);
    await act(async () => { await vi.advanceTimersByTimeAsync(600); });
    expect(result.current).toBeNull();
    api.getHarmoniserStatus.mockResolvedValue({ ok: true, harmoniserStatus: { ...status, generation: 2 } });
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    expect(result.current?.locked).toBe(true);
    rerender({ enabled: false });
    const count = api.getHarmoniserStatus.mock.calls.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(500); });
    expect(api.getHarmoniserStatus).toHaveBeenCalledTimes(count);
    expect(result.current).toBeNull();
    unmount();
  });

  it('never overlaps requests or applies an old loop response', async () => {
    vi.useFakeTimers();
    let finish!: (value: unknown) => void;
    api.getHarmoniserStatus.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const { result, rerender, unmount } = renderHook(({ loop }) => useHarmoniserStatus(pedal, loop, true),
      { initialProps: { loop: 'loop1' as 'loop1' | 'loop2' } });
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(api.getHarmoniserStatus).toHaveBeenCalledTimes(1);
    api.getHarmoniserStatus.mockResolvedValue({ ok: true, harmoniserStatus: { ...status, outOfKey: false } });
    rerender({ loop: 'loop2' });
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    await act(async () => { finish({ ok: true, harmoniserStatus: status }); });
    expect(result.current?.outOfKey).toBe(false);
    unmount();
  });
});
