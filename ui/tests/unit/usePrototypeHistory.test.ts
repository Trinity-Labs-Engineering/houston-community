import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { usePrototypeHistory } from '../../src/components/views/models/preset-editor/usePrototypeHistory';
import { movePrototypeLoop, type PrototypePreset } from '../../src/lib/prototypePresetState';

const initial = (): PrototypePreset => ({
  name: 'History', slotsA: [], slotsB: [], fixedSlots: [], fixedLoopsStereo: false,
  loops: [
    { id: 1, position: 'A-pre', enabled: true, pedals: [], cab: { name: 'Cab', path: 'prototype://cab', enabled: true } },
    { id: 2, position: 'B-post', enabled: false, pedals: [] },
  ],
});

describe('prototype undo history', () => {
  it('undoes a later edit before a move, preserving loop contents and bypass', () => {
    const { result } = renderHook(() => usePrototypeHistory(initial));
    const original = result.current.state;
    act(() => result.current.setState((state) => movePrototypeLoop(state, 1, 'A-post'), 'Loop moved'));
    const moved = result.current.state;
    act(() => result.current.setState((state) => ({ ...state, pathBMode: 'choose' }), 'Bus B off'));
    act(() => result.current.undo());
    expect(result.current.state).toEqual(moved);
    expect(result.current.undoLabel).toBe('Loop moved');
    act(() => result.current.undo());
    expect(result.current.state).toEqual(original);
    expect(result.current.undoLabel).toBeUndefined();
  });

  it('does not add history for a rejected move or undo past the beginning', () => {
    const { result } = renderHook(() => usePrototypeHistory(initial));
    const original = result.current.state;
    act(() => result.current.setState((state) => movePrototypeLoop(state, 1, 'B-post'), 'Loop moved'));
    expect(result.current.undoLabel).toBeUndefined();
    act(() => result.current.undo());
    expect(result.current.state).toBe(original);
  });

  it('bounds retained snapshots and records a new edit after undo', () => {
    const { result } = renderHook(() => usePrototypeHistory(initial));
    for (let i = 1; i <= 40; i++) act(() => result.current.setState((state) => ({ ...state, name: `${i}` })));
    for (let i = 0; i < 35; i++) act(() => result.current.undo());
    expect(result.current.state.name).toBe('10');
    expect(result.current.undoLabel).toBeUndefined();
    act(() => result.current.setState((state) => ({ ...state, name: 'New edit' })));
    act(() => result.current.undo());
    expect(result.current.state.name).toBe('10');
  });
});
