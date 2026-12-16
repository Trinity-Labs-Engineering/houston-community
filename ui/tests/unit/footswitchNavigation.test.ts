import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useFootswitchNavigation, valueFromExpression } from '../../src/lib/footswitchNavigation';
import type { ExpressionRuntimeEvent } from '../../src/lib/houstonApi';

const subscribeExpression = vi.hoisted(() => vi.fn((_receive: (event: ExpressionRuntimeEvent) => void) => () => {}));
vi.mock('../../src/lib/houstonApi', () => ({
  connectHoustonApi: async () => ({
    subscribeFootswitchEvents: () => () => {},
    subscribeExpressionEvents: subscribeExpression,
  }),
}));

describe('empty manager footswitch navigation', () => {
  it('clears selection once when the last tile is deleted', () => {
    const onFineModeChange = vi.fn();
    const hook = renderHook(({ empty }) => useFootswitchNavigation({
      items: empty ? [] : [{ id: 'song', row: 0, col: 0, onSelect: () => {} }],
      onFineModeChange,
    }), { initialProps: { empty: false } });
    hook.rerender({ empty: true });
    expect(hook.result.current.selectedId).toBeNull();
    const resetCount = onFineModeChange.mock.calls.length;
    hook.rerender({ empty: true });
    expect(onFineModeChange).toHaveBeenCalledTimes(resetCount);
  });
});

describe('valueFromExpression', () => {
  it('commits the current direction when inversion changes during an expression gesture', async () => {
    const commit = vi.fn();
    const hook = renderHook(({ inverted }) => useFootswitchNavigation({
      items: [{
        id: 'gain', row: 0, col: 0, assignedExpressionPedal: 1,
        onIncrement: () => {}, onExpressionPedalChange: () => {},
        onExpressionCommit: value => commit(inverted ? 127 - value : value),
      }],
    }), { initialProps: { inverted: false } });
    act(() => hook.result.current.selectId('gain', true));
    await waitFor(() => expect(subscribeExpression).toHaveBeenCalled());
    act(() => subscribeExpression.mock.lastCall![0]({ pedal: 1, value: 100, sequence: 1 }));
    hook.rerender({ inverted: true });
    await waitFor(() => expect(commit).toHaveBeenCalledExactlyOnceWith(27));
  });

  it('scales a library range across all 128 expression-pot positions', () => {
    expect(valueFromExpression(0, 0.5, 1)).toBe(0.5);
    expect(valueFromExpression(64, 0.5, 1)).toBeCloseTo(0.5 + 0.5 * 64 / 127, 8);
    expect(valueFromExpression(127, 0.5, 1)).toBe(1);
    expect(valueFromExpression(128, 0.5, 1)).toBe(1);
  });
});
