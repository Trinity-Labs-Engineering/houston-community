import { Profiler, type ProfilerOnRenderCallback } from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { SignalMeter } from '../../src/components/views/models/audio/SignalMeter';

function meterResponse(peak: number, rms: number, clipped = peak >= 1): Response {
  return {
    ok: true,
    json: async () => ({
      meter: {
        available: true,
        peak_l: peak,
        peak_r: 0,
        rms_l: rms,
        rms_r: 0,
        clipped_l: clipped,
        clipped_r: false,
      },
    }),
  } as Response;
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('SignalMeter compositor updates', () => {
  it('distinguishes a previous clip from silence on a live master', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(meterResponse(0, 0, true)));
    render(<SignalMeter source="post" channel="left" label="Master" />);
    const meter = screen.getByRole('meter', { name: 'Master left level' });
    await waitFor(() => expect(meter.getAttribute('aria-valuetext')).toBe('−∞ dB, previously clipped'));
    expect(meter.querySelector<HTMLElement>('[data-meter-layer="clip"]')?.style.opacity).toBe('0');
    expect(meter.querySelector<HTMLElement>('[data-meter-layer="clip-history"]')?.hidden).toBe(false);
  });

  it('stays at silence and does not poll while its virtual loop is bypassed', () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    render(<SignalMeter source="pre" channel="right" label="Bypassed" active={false} />);

    const meter = screen.getByRole('meter', { name: 'Bypassed right level' });
    expect(meter.getAttribute('data-meter-active')).toBe('false');
    expect(meter.getAttribute('aria-valuenow')).toBe('-60');
    expect(meter.getAttribute('aria-valuetext')).toBe('−∞ dB');
    expect(meter.querySelector<HTMLElement>('[data-meter-band="green"]')?.style.transform)
      .toBe('scale3d(0, 1, 1)');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('caps above-unity readings at 0 dBFS without committing another React render', async () => {
    let resolveFirstFetch: ((response: Response) => void) | undefined;
    const firstFetch = new Promise<Response>((resolve) => {
      resolveFirstFetch = resolve;
    });
    const fetchMock = vi.fn()
      .mockImplementationOnce(() => firstFetch)
      .mockResolvedValue(meterResponse(10 ** (6 / 20), 0.1));
    vi.stubGlobal('fetch', fetchMock);

    const commits: Array<Parameters<ProfilerOnRenderCallback>> = [];
    render(
      <Profiler
        id="signal-meter"
        onRender={(...args) => {
          commits.push(args);
        }}
      >
        <SignalMeter source="pre" channel="left" label="Input" />
      </Profiler>,
    );
    const initialCommitCount = commits.length;

    resolveFirstFetch?.(meterResponse(10 ** (6 / 20), 0.1));

    const meter = screen.getByRole('meter', { name: 'Input left level' });
    const redBand = meter.querySelector<HTMLElement>('[data-meter-band="red"]');
    const rmsLayer = meter.querySelector<HTMLElement>('[data-meter-layer="rms"]');
    const value = meter.querySelector<HTMLElement>('span:last-child');
    await waitFor(() => {
      const redScale = Number(redBand?.style.transform.match(/scale3d\(([^,]+)/)?.[1]);
      expect(redScale).toBeCloseTo(1);
      expect(Number(meter.getAttribute('aria-valuenow'))).toBe(0);
      expect(meter.getAttribute('aria-valuemax')).toBe('0');
      expect(value?.textContent).toBe('0.0');
    });

    expect(rmsLayer?.style.transform).toContain('scale3d(0.666');
    expect(commits).toHaveLength(initialCommitCount);
    expect(fetchMock).toHaveBeenCalledWith(
      'http://127.0.0.1:7712/levels',
      expect.objectContaining({ cache: 'no-store' }),
    );
  });

  it('falls back to the legacy state endpoint at 1 Hz when levels is unavailable', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 404 } as Response)
      .mockResolvedValue(meterResponse(0.25, 0.1));
    vi.stubGlobal('fetch', fetchMock);

    render(<SignalMeter source="pre" channel="left" label="Input" />);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
      await Promise.resolve();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
      await Promise.resolve();
    });

    expect(fetchMock.mock.calls[0]?.[0]).toBe('http://127.0.0.1:7712/levels');
    expect(fetchMock.mock.calls[1]?.[0]).toBe('http://127.0.0.1:7712/state');
    expect(fetchMock).toHaveBeenCalledTimes(2);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(999);
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls[2]?.[0]).toBe('http://127.0.0.1:7712/state');
  });

  it('pauses polling while the page is hidden and resumes immediately when visible', async () => {
    let hidden = true;
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => (
      hidden ? 'hidden' : 'visible'
    ));
    const fetchMock = vi.fn().mockResolvedValue(meterResponse(0.25, 0.1));
    vi.stubGlobal('fetch', fetchMock);

    render(<SignalMeter source="post" channel="left" label="Output" />);
    expect(fetchMock).not.toHaveBeenCalled();

    hidden = false;
    document.dispatchEvent(new Event('visibilitychange'));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        'http://127.0.0.1:7713/levels',
        expect.objectContaining({ cache: 'no-store' }),
      );
    });
  });

  it('does not strand the readout when a signal quickly changes within the meter range', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(meterResponse(0.25, 0.1))
      .mockResolvedValue(meterResponse(0.5, 0.1));
    vi.stubGlobal('fetch', fetchMock);

    render(<SignalMeter source="pre" channel="left" label="Input" />);

    const meter = screen.getByRole('meter', { name: 'Input left level' });
    const value = meter.querySelector<HTMLElement>('span:last-child');
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(Number(meter.getAttribute('aria-valuenow'))).toBeCloseTo(20 * Math.log10(0.5));
      expect(value?.textContent).toBe('-6.0');
    });
  });

  it('scales vertical bands from the bottom using the expanded thresholds', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(meterResponse(0.1, 0.05)));

    render(
      <SignalMeter
        source="post"
        channel="left"
        orientation="vertical"
        label="Output"
      />,
    );

    const meter = screen.getByRole('meter', { name: 'Output left level' });
    const greenBand = meter.querySelector<HTMLElement>('[data-meter-band="green"]');
    const yellowBand = meter.querySelector<HTMLElement>('[data-meter-band="yellow"]');
    const redBand = meter.querySelector<HTMLElement>('[data-meter-band="red"]');
    await waitFor(() => {
      expect(greenBand?.style.transform).toContain('scale3d(1, 0.833');
    });

    expect(greenBand?.style.bottom).toBe('0%');
    expect(greenBand?.style.height).toBe('80%');
    expect(greenBand?.style.transformOrigin).toBe('center bottom');
    expect(yellowBand?.style.bottom).toBe('80%');
    expect(yellowBand?.style.height).toBe('10%');
    expect(redBand?.style.bottom).toBe('90%');
    expect(redBand?.style.height).toBe('10%');
  });

});
