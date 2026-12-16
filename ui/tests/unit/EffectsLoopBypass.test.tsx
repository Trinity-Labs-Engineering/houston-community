import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useEffectsLoopBypass, type EffectsLoopBypassMemory } from '../../src/lib/useEffectsLoopBypass';
import { AmpStackTestHarness, ampStackCallbacks } from './ampStackTestHarness';
import { buildDefaultAmpInstance } from '../../src/components/views/VirtualLoopEditor';
import { mockAmpSvgFetch } from './ampSvgFetch';
import type { Pedal } from '../../src/components/views/models/virtual-stack/types';

const effect = (instanceId: string, enabled = true): Pedal => ({
  id: instanceId, instanceId, enabled, name: instanceId, type: 'delay', color: '#2563eb', shape: 'rounded',
});

beforeEach(mockAmpSvgFetch);

describe('effects loop bypass', () => {
  it('restores mixed individual states without changing the amp or rebuilding the stack', () => {
    const callbacks = ampStackCallbacks();
    render(<AmpStackTestHarness callbacks={callbacks} runtimeEnabled={false}
      initial={[effect('delay'), effect('reverb', false), buildDefaultAmpInstance('loop1')]} />);
    const header = screen.getByRole('button', { name: 'Bypass effects loop' });
    fireEvent.click(header, { detail: 1 });
    expect(callbacks.toggle).not.toHaveBeenCalled();
    fireEvent.click(header, { detail: 2 });
    expect(callbacks.toggle.mock.calls).toEqual([['delay', false, 1]]);
    expect(screen.getByRole('button', { name: 'Restore effects loop' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: /Expand delay/ }).hasAttribute('disabled')).toBe(true);
    expect(screen.getByRole('button', { name: 'Open Amp drawer for Virtual Loop 1' }).hasAttribute('disabled')).toBe(false);
    const restoreHeader = screen.getByRole('button', { name: 'Restore effects loop' });
    fireEvent.click(restoreHeader, { detail: 1 });
    expect(callbacks.toggle.mock.calls).toEqual([['delay', false, 1]]);
    fireEvent.click(restoreHeader, { detail: 2 });
    expect(callbacks.toggle.mock.calls).toEqual([['delay', false, 1], ['delay', true, 1]]);
    expect(callbacks.update).not.toHaveBeenCalled();
    expect(callbacks.stage).not.toHaveBeenCalled();
  });

  it('retains restore memory across editor remounts and keeps both loops independent', () => {
    const memory = { current: {} as EffectsLoopBypassMemory };
    const stacks = { loop1: [effect('first'), effect('off', false)], loop2: [effect('second')] };
    const toggles = { loop1: vi.fn(), loop2: vi.fn() };
    const first = renderHook(() => useEffectsLoopBypass('preset-a', memory, stacks, toggles));
    act(() => first.result.current.toggle('loop1'));
    act(() => first.result.current.toggle('loop2'));
    first.unmount();
    stacks.loop1 = stacks.loop1.map(pedal => ({ ...pedal, enabled: false }));
    stacks.loop2 = stacks.loop2.map(pedal => ({ ...pedal, enabled: false }));
    const reopened = renderHook(() => useEffectsLoopBypass('preset-a', memory, stacks, toggles));
    expect(reopened.result.current.bypassed).toEqual({ loop1: true, loop2: true });
    act(() => reopened.result.current.toggle('loop1'));
    expect(toggles.loop1.mock.calls).toEqual([['first', false], ['first', true]]);
    expect(reopened.result.current.bypassed).toEqual({ loop1: false, loop2: true });
    expect(toggles.loop2.mock.calls).toEqual([['second', false]]);
  });

  it('discards old restore memory on preset changes without sending any device commands', () => {
    const memory = { current: {} as EffectsLoopBypassMemory };
    const stacks = { loop1: [effect('reused-id')], loop2: [] };
    const toggles = { loop1: vi.fn(), loop2: vi.fn() };
    const { result, rerender } = renderHook(({ context }) => useEffectsLoopBypass(context, memory, stacks, toggles), {
      initialProps: { context: 'preset-a' },
    });
    act(() => result.current.toggle('loop1'));
    toggles.loop1.mockClear();
    rerender({ context: 'preset-b' });
    expect(result.current.bypassed.loop1).toBe(false);
    expect(toggles.loop1).not.toHaveBeenCalled();
    expect(toggles.loop2).not.toHaveBeenCalled();
  });

  it('restores only pedals that still exist, including after a reorder', () => {
    const stacks = { loop1: [effect('one'), effect('two', false), effect('removed')], loop2: [] };
    const toggles = { loop1: vi.fn(), loop2: vi.fn() };
    const { result, rerender } = renderHook(() => useEffectsLoopBypass('preset', undefined, stacks, toggles));
    act(() => result.current.toggle('loop1'));
    toggles.loop1.mockClear();
    stacks.loop1 = [effect('two', false), effect('one', false), effect('new', false)];
    rerender();
    act(() => result.current.toggle('loop1'));
    expect(toggles.loop1.mock.calls).toEqual([['one', true]]);
  });
});
