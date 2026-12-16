import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  acquireForegroundTunerBypass: vi.fn(async () => null),
  releaseForegroundTunerBypass: vi.fn(async () => null),
  ensureTunerServiceInfo: vi.fn(),
  fetchTunerState: vi.fn(async () => ({ tuner: {} })),
  getPreferredForegroundTunerBypass: () => false,
  setPreferredForegroundTunerBypass: vi.fn(),
  setTunerBypassEnabled: vi.fn(),
}));
vi.mock('../../src/plugins/tuner/frontend/api', () => api);
import { useTunerRuntime } from '../../src/plugins/tuner/frontend/useTunerRuntime';

beforeEach(() => vi.clearAllMocks());

it('keeps one foreground owner when discovery completes and polling changes', async () => {
  let ready!: (info: { apiUrl: string }) => void;
  api.ensureTunerServiceInfo.mockReturnValue(new Promise((resolve) => { ready = resolve; }));
  const hook = renderHook(() => useTunerRuntime());
  expect(api.acquireForegroundTunerBypass).toHaveBeenCalledOnce();
  await act(async () => ready({ apiUrl: 'http://tuner.local' }));
  await waitFor(() => expect(hook.result.current.serviceInfo).not.toBeNull());
  expect(api.acquireForegroundTunerBypass).toHaveBeenCalledOnce();
  expect(api.releaseForegroundTunerBypass).not.toHaveBeenCalled();
  hook.unmount();
  expect(api.releaseForegroundTunerBypass).toHaveBeenCalledOnce();
});

it('does not begin a state request when startup finishes after the view closes', async () => {
  let ready!: (info: { apiUrl: string }) => void;
  api.ensureTunerServiceInfo.mockReturnValue(new Promise((resolve) => { ready = resolve; }));
  const hook = renderHook(() => useTunerRuntime());
  hook.unmount();
  await act(async () => ready({ apiUrl: 'http://tuner.local' }));
  expect(api.fetchTunerState).not.toHaveBeenCalled();
  expect(api.releaseForegroundTunerBypass).toHaveBeenCalledOnce();
});
