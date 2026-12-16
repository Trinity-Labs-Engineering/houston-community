import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const backend = vi.hoisted(() => ({
  ensureTunerService: vi.fn(),
  stopTunerService: vi.fn(),
  setTunerHardwareBypass: vi.fn(),
}));
vi.mock('../../src/lib/houstonApi', () => ({ connectHoustonApi: async () => backend }));

const info = { apiUrl: 'http://tuner.local' };
const state = { tuner: { peak_level: 0.2, rms_level: 0.1, smoothing_window_ms: 80 } };
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  backend.ensureTunerService.mockReset().mockResolvedValue({ ok: true, tuner: info });
  backend.stopTunerService.mockReset().mockResolvedValue({ ok: true });
  backend.setTunerHardwareBypass.mockReset().mockResolvedValue({ ok: true });
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => state })));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('tuner lifecycle', () => {
  it('background meters never start or restart the tuner or issue mute commands', async () => {
    const api = await import('../../src/plugins/tuner/frontend/api');
    await expect(api.fetchCachedTunerState()).rejects.toThrow('inactive');
    expect(backend.ensureTunerService).not.toHaveBeenCalled();
    await api.ensureTunerServiceInfo();
    vi.mocked(fetch).mockRejectedValueOnce(new Error('service exited'));
    await expect(api.fetchCachedTunerState()).rejects.toThrow('service exited');
    expect(backend.ensureTunerService).toHaveBeenCalledTimes(1);
    expect(backend.setTunerHardwareBypass).not.toHaveBeenCalled();
    await api.stopTunerService();
    await expect(api.fetchCachedTunerState()).rejects.toThrow('inactive');
    expect(backend.ensureTunerService).toHaveBeenCalledTimes(1);
  });

  it('releases through one stop transaction without the old 180 ms delay or early unmute', async () => {
    const api = await import('../../src/plugins/tuner/frontend/api');
    await api.acquireForegroundTunerBypass();
    await api.ensureTunerServiceInfo();
    const released = api.releaseForegroundTunerBypass();
    await vi.advanceTimersByTimeAsync(0);
    await released;
    expect(backend.stopTunerService).toHaveBeenCalledOnce();
    expect(backend.ensureTunerService).toHaveBeenCalledWith(false);
    expect(backend.setTunerHardwareBypass).not.toHaveBeenCalled();
    expect(api.getCachedTunerServiceInfo()).toBeNull();
  });

  it('does not restart after an in-flight poll fails while closing', async () => {
    const api = await import('../../src/plugins/tuner/frontend/api');
    await api.acquireForegroundTunerBypass();
    await api.ensureTunerServiceInfo();
    const pending = deferred<Response>();
    vi.mocked(fetch).mockReturnValueOnce(pending.promise);
    const poll = api.fetchTunerState();
    const rejected = expect(poll).rejects.toThrow('closed');
    await Promise.resolve();
    await api.stopTunerService();
    pending.reject(new Error('closed'));
    await rejected;
    expect(backend.ensureTunerService).toHaveBeenCalledTimes(1);
  });

  it('orders reopen after an unfinished shutdown and retains the new service cache', async () => {
    const api = await import('../../src/plugins/tuner/frontend/api');
    await api.ensureTunerServiceInfo();
    const stopped = deferred<{ ok: boolean }>();
    backend.stopTunerService.mockReturnValueOnce(stopped.promise);
    const stop = api.stopTunerService();
    const reopen = api.ensureTunerServiceInfo();
    await vi.advanceTimersByTimeAsync(0);
    expect(backend.ensureTunerService).toHaveBeenCalledTimes(1);
    stopped.resolve({ ok: true });
    await stop;
    await reopen;
    expect(backend.ensureTunerService).toHaveBeenCalledTimes(2);
    expect(api.getCachedTunerServiceInfo()).toEqual(expect.objectContaining(info));
  });

  it('rejects discovery completed after close instead of publishing a stale service', async () => {
    const api = await import('../../src/plugins/tuner/frontend/api');
    const startup = deferred<{ ok: boolean; tuner: typeof info }>();
    backend.ensureTunerService.mockReturnValueOnce(startup.promise);
    const opening = api.ensureTunerServiceInfo();
    const rejected = expect(opening).rejects.toThrow('closed during startup');
    await vi.advanceTimersByTimeAsync(0);
    const closing = api.stopTunerService();
    startup.resolve({ ok: true, tuner: info });
    await rejected;
    await closing;
    expect(api.getCachedTunerServiceInfo()).toBeNull();
    expect(backend.ensureTunerService).toHaveBeenCalledOnce();
    expect(backend.stopTunerService).toHaveBeenCalledOnce();
  });

  it('coalesces synchronous view handoffs without shutting down the analyser', async () => {
    const api = await import('../../src/plugins/tuner/frontend/api');
    await api.acquireForegroundTunerBypass();
    const release = api.releaseForegroundTunerBypass();
    await api.acquireForegroundTunerBypass();
    await vi.runAllTimersAsync();
    expect(await release).toBeNull();
    expect(backend.stopTunerService).not.toHaveBeenCalled();
  });
});
