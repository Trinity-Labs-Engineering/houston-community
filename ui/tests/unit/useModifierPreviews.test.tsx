import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useModifierPreviews } from '../../src/lib/useModifierPreviews';
import { normaliseModifierAssignment } from '../../src/lib/parameterModifiers';
import { useBoundedVerticalControl } from '../../src/components/views/models/virtual-stack/useBoundedVerticalControl';
import type { Pedal } from '../../src/components/views/models/virtual-stack/types';

const api = vi.hoisted(() => ({ status: vi.fn() }));
vi.mock('../../src/lib/houstonApi', () => ({ connectHoustonApi: async () => ({ getRuntimeModifierStatus: api.status }) }));
const assignment = normaliseModifierAssignment({ source: 'modifier', kind: 'lfo' })!;
const pedal: Pedal = { id: 'drive', instanceId: 'saved-drive', name: 'Drive', type: 'drive', color: '#fff', shape: 'rounded',
  parameters: { gain: .4 }, metadata: { expression_assignments: { gain: assignment } } };
const target = (value: number | null, stackId = 'primary', overrides = {}) => ({
  stackId, instanceId: 'saved-drive', parameter: 'gain', kind: 'lfo', value, assignment, ...overrides,
});
const status = (...targets: ReturnType<typeof target>[]) => ({ ok: true, modifiers: { active: targets.length > 0, inputAvailable: false, targets } });
const advance = async (ms = 50) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };

beforeEach(() => { vi.useFakeTimers(); api.status.mockReset().mockResolvedValue(status(target(.8))); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

function Knob({ source = pedal, onCommit, onPreview }: { source?: Pedal; onCommit: (value: number) => void; onPreview: () => void }) {
  const handler = useRef<((value: number) => void) | null>(null);
  useModifierPreviews(source, 'loop1', [{ key: 'gain', value: .4 }], (_, value) => handler.current?.(value));
  const control = useBoundedVerticalControl({ value: .4, min: 0, max: 1, step: .01, onCommit, onPreview,
    registerExternalPreview: next => { handler.current = next; } });
  return <div role="slider" aria-label="Gain" aria-valuenow={control.renderedValue} {...control.pointerProps} />;
}

describe('Live modifier previews', () => {
  it('animates the visual control without writes, respects a touch, and restores the base on pause', async () => {
    const onCommit = vi.fn(), onPreview = vi.fn();
    const view = render(<Knob onCommit={onCommit} onPreview={onPreview} />);
    await advance(0);
    const knob = screen.getByRole('slider', { name: 'Gain' });
    expect(knob.getAttribute('aria-valuenow')).toBe('0.8');
    fireEvent.pointerDown(knob, { button: 0, pointerId: 1, isPrimary: true, clientY: 100 });
    // A manual gesture edits the saved base value; automation must not fight it.
    expect(knob.getAttribute('aria-valuenow')).toBe('0.4');
    api.status.mockResolvedValue(status(target(.1)));
    await advance();
    expect(knob.getAttribute('aria-valuenow')).toBe('0.4');
    fireEvent.pointerUp(knob, { button: 0, pointerId: 1, isPrimary: true, clientY: 100 });
    await advance();
    expect(knob.getAttribute('aria-valuenow')).toBe('0.1');
    view.rerender(<Knob source={{ ...pedal, metadata: { expression_assignments: { gain: { ...assignment, enabled: false } } } }}
      onCommit={onCommit} onPreview={onPreview} />);
    expect(knob.getAttribute('aria-valuenow')).toBe('0.4');
    expect(onCommit).not.toHaveBeenCalled();
    expect(onPreview).not.toHaveBeenCalled();
  });

  it('shares one request stream and scopes identical instance IDs to their loop', async () => {
    api.status.mockResolvedValue(status(target(.2), target(.9, 'secondary')));
    const first = vi.fn(), second = vi.fn();
    const one = renderHook(() => useModifierPreviews(pedal, 'loop1', [{ key: 'gain', value: .4 }], first));
    const two = renderHook(() => useModifierPreviews(pedal, 'loop2', [{ key: 'gain', value: .4 }], second));
    await advance(0);
    expect(api.status).toHaveBeenCalledTimes(1);
    expect(first).toHaveBeenLastCalledWith('gain', .2);
    expect(second).toHaveBeenLastCalledWith('gain', .9);
    one.unmount(); two.unmount();
    await advance(500);
    expect(api.status).toHaveBeenCalledTimes(1);
  });

  it('ignores unapplied, unrelated, stale-assignment and non-finite outputs', async () => {
    const preview = vi.fn();
    renderHook(() => useModifierPreviews(pedal, 'loop1', [{ key: 'gain', value: .4 }], preview));
    await advance(0);
    expect(preview).toHaveBeenLastCalledWith('gain', .8);
    for (const output of [target(null), target(.5, 'primary', { instanceId: 'another-pedal' }),
      target(.5, 'primary', { assignment: { ...assignment, inverted: true } }), target(NaN)]) {
      preview.mockClear(); api.status.mockResolvedValue(status(output));
      await advance();
      expect(preview.mock.calls.every(([, value]) => value === .4)).toBe(true);
    }
  });

  it('does not overlap slow requests and rejects a reply after changing views', async () => {
    let resolve!: (value: ReturnType<typeof status>) => void;
    api.status.mockReturnValueOnce(new Promise(done => { resolve = done; }));
    const first = vi.fn(), second = vi.fn();
    const one = renderHook(() => useModifierPreviews(pedal, 'loop1', [{ key: 'gain', value: .4 }], first));
    await advance(200);
    expect(api.status).toHaveBeenCalledTimes(1);
    one.unmount();
    renderHook(() => useModifierPreviews(pedal, 'loop1', [{ key: 'gain', value: .4 }], second));
    await advance(200);
    expect(api.status).toHaveBeenCalledTimes(1);
    await act(async () => resolve(status(target(.7))));
    expect(second).not.toHaveBeenCalled();
    await advance();
    expect(second).toHaveBeenLastCalledWith('gain', .8);
  });

  it('waits after a slow status reply and polls an idle engine less often', async () => {
    let resolve!: (value: ReturnType<typeof status>) => void;
    api.status.mockReturnValueOnce(new Promise(done => { resolve = done; }));
    renderHook(() => useModifierPreviews(pedal, 'loop1', [{ key: 'gain', value: .4 }], vi.fn()));
    await advance(200);
    api.status.mockResolvedValue(status());
    await act(async () => resolve(status(target(.8))));
    await advance(49);
    expect(api.status).toHaveBeenCalledTimes(1);
    await advance(1);
    expect(api.status).toHaveBeenCalledTimes(2);
    await advance(499);
    expect(api.status).toHaveBeenCalledTimes(2);
    await advance(1);
    expect(api.status).toHaveBeenCalledTimes(3);
  });

  it('stops while hidden, recovers after a failed request, and stays idle for local previews', async () => {
    let hidden = false;
    vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
    const preview = vi.fn();
    const view = renderHook(({ enabled }) => useModifierPreviews(pedal, 'loop1', [{ key: 'gain', value: .4 }], preview, enabled), { initialProps: { enabled: true } });
    await advance(0);
    hidden = true; fireEvent(document, new Event('visibilitychange'));
    expect(preview).toHaveBeenLastCalledWith('gain', .4);
    await advance(500);
    expect(api.status).toHaveBeenCalledTimes(1);
    api.status.mockRejectedValueOnce(new Error('disconnected'));
    hidden = false; fireEvent(document, new Event('visibilitychange'));
    await advance(0);
    await advance(500);
    expect(preview).toHaveBeenLastCalledWith('gain', .8);
    view.rerender({ enabled: false });
    const calls = api.status.mock.calls.length;
    await advance(500);
    expect(api.status).toHaveBeenCalledTimes(calls);
  });
});
