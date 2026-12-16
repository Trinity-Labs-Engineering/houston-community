import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StartupGate } from '../../src/components/StartupGate';

vi.mock('../../src/lib/runtimeRecovery', () => ({
  startHoustonRuntimeHeartbeat: () => () => {},
  requestHoustonRecovery: vi.fn(),
}));

beforeEach(() => {
  vi.useFakeTimers();
  window.history.replaceState({}, '', '/?startup=1');
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.history.replaceState({}, '', '/');
});
const response = (body: unknown) => ({ ok: true, json: async () => body });

describe('StartupGate', () => {
  it('keeps controls unmounted until both engine and backend are ready', async () => {
    const childMounted = vi.fn();
    const Controls = () => { childMounted(); return <div>Audio controls</div>; };
    const fetch = vi.fn()
      .mockResolvedValueOnce(response({ engineReady: false, backendReady: false, message: 'Waiting for JACK' }))
      .mockResolvedValueOnce(response({ engineReady: true, backendReady: false }))
      .mockResolvedValue(response({ engineReady: true, backendReady: true, bootAudioMuted: true }));
    vi.stubGlobal('fetch', fetch);
    await act(async () => { render(<StartupGate><Controls /></StartupGate>); });
    expect(screen.getByText('Waiting for JACK')).toBeTruthy();
    expect(childMounted).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(500); });
    expect(childMounted).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(500); });
    expect(screen.getByText('Audio controls')).toBeTruthy();
    const warning = 'Audio is muted. Select a preset to enable the audio path.';
    expect(screen.queryByText('Audio muted — select a preset')).toBeNull();
    expect(screen.getByRole('button', { name: `${warning} Expand warning` }).getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(screen.getByRole('button', { name: `${warning} Expand warning` }));
    expect(screen.getByText('Audio muted — select a preset')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: `${warning} Minimize warning` }));
    expect(screen.queryByText('Audio muted — select a preset')).toBeNull();
  });

  it('bounds hung status requests, retries, and aborts on unmount', async () => {
    const signals: AbortSignal[] = [];
    vi.stubGlobal('fetch', vi.fn((_url, options) => new Promise((_resolve, reject) => {
      signals.push(options.signal);
      options.signal.addEventListener('abort', () => reject(new Error('aborted')));
    })));
    const view = render(<StartupGate><div>Audio controls</div></StartupGate>);
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(signals[0].aborted).toBe(true);
    expect(screen.getByText(/Retrying the Connection/)).toBeTruthy();
    expect(screen.queryByText('Audio controls')).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(500); });
    expect(signals).toHaveLength(2);
    view.unmount();
    expect(signals[1].aborted).toBe(true);
  });

  it('does not treat a listening backend as audio readiness', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({ backendReady: true, engineReady: false, message: 'Audio Is Not Ready' })));
    await act(async () => { render(<StartupGate><div>Audio controls</div></StartupGate>); });
    expect(screen.queryByText('Audio controls')).toBeNull();
    expect(screen.getByRole('button', { name: 'Return to Launchpad' })).toBeTruthy();
  });
});
