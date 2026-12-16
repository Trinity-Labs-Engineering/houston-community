import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  EXPRESSION_AUDIBLE_INTERVAL_MS,
  EXPRESSION_IDLE_COMMIT_MS,
  useBoundedExpressionControl,
  type BoundedExpressionTarget,
} from '../../src/lib/boundedExpressionControl';
import { installRafController } from './rafController';

interface ExpressionEvent {
  sample: number;
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('useBoundedExpressionControl', () => {
  it('retains only the latest of 1000 values and commits the final value once', () => {
    vi.useFakeTimers();
    const raf = installRafController();
    const onPreview = vi.fn();
    const onAudiblePreview = vi.fn();
    const onCommit = vi.fn();
    const target: BoundedExpressionTarget<ExpressionEvent> = {
      key: 'mixer:bus-a',
      onPreview,
      onAudiblePreview,
      onCommit,
    };
    const { result } = renderHook(() => useBoundedExpressionControl<ExpressionEvent>());

    act(() => {
      for (let index = 0; index < 1000; index += 1) {
        result.current.push(target, index / 999, { sample: index });
      }
    });

    expect(raf.pending()).toBe(1);
    expect(onPreview).not.toHaveBeenCalled();
    expect(onAudiblePreview).not.toHaveBeenCalled();
    expect(onCommit).not.toHaveBeenCalled();

    raf.flush();
    expect(onPreview).toHaveBeenCalledTimes(1);
    expect(onPreview).toHaveBeenLastCalledWith(1, { sample: 999 }, expect.any(Object));
    expect(onAudiblePreview).toHaveBeenCalledTimes(1);
    expect(onCommit).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(EXPRESSION_IDLE_COMMIT_MS);
    });
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith(1, { sample: 999 }, expect.any(Object));
  });

  it('limits audible previews to 20 Hz while visual previews remain frame-bounded', () => {
    vi.useFakeTimers();
    const raf = installRafController();
    const onAudiblePreview = vi.fn();
    const target: BoundedExpressionTarget<ExpressionEvent> = {
      key: 'virtual:gain',
      onAudiblePreview,
      onCommit: vi.fn(),
    };
    const { result } = renderHook(() => useBoundedExpressionControl<ExpressionEvent>());

    act(() => result.current.push(target, 0.1, { sample: 1 }));
    raf.flush();
    expect(onAudiblePreview).toHaveBeenCalledTimes(1);

    act(() => {
      vi.advanceTimersByTime(EXPRESSION_AUDIBLE_INTERVAL_MS - 1);
      result.current.push(target, 0.9, { sample: 2 });
    });
    raf.flush();
    expect(onAudiblePreview).toHaveBeenCalledTimes(1);

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(onAudiblePreview).toHaveBeenCalledTimes(2);
    expect(onAudiblePreview).toHaveBeenLastCalledWith(0.9, { sample: 2 }, expect.any(Object));
  });

  it('flushes the latest value once when the owning view unmounts', () => {
    vi.useFakeTimers();
    const raf = installRafController();
    const onCommit = vi.fn();
    const target: BoundedExpressionTarget<ExpressionEvent> = {
      key: 'amp:master',
      onCommit,
    };
    const { result, unmount } = renderHook(() => useBoundedExpressionControl<ExpressionEvent>());

    act(() => result.current.push(target, 0.75, { sample: 4 }));
    raf.flush();
    unmount();
    act(() => {
      vi.runAllTimers();
    });

    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith(0.75, { sample: 4 }, expect.any(Object));
  });
});
