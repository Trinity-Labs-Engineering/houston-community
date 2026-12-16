import { act } from '@testing-library/react';
import { vi } from 'vitest';

export interface RafController {
  pending: () => number;
  flush: (nowMs?: number) => void;
}

export function installRafController(): RafController {
  let nextFrameId = 1;
  const callbacks = new Map<number, FrameRequestCallback>();

  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    const frameId = nextFrameId;
    nextFrameId += 1;
    callbacks.set(frameId, callback);
    return frameId;
  });
  vi.stubGlobal('cancelAnimationFrame', (frameId: number) => {
    callbacks.delete(frameId);
  });

  return {
    pending: () => callbacks.size,
    flush: (nowMs = window.performance.now()) => {
      const current = Array.from(callbacks.values());
      callbacks.clear();
      act(() => {
        for (const callback of current) {
          callback(nowMs);
        }
      });
    },
  };
}
