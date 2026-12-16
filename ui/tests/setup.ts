import { cleanup } from '@testing-library/react';
import { afterEach, beforeEach, vi } from 'vitest';

// Tests that exercise HTTP explicitly replace this stub. No unit test should
// accidentally poll the pedal's running meter or device services.
beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 503 })));
});

class TestPointerEvent extends MouseEvent {
  readonly pointerId: number;
  readonly pointerType: string;
  readonly isPrimary: boolean;

  constructor(type: string, init: PointerEventInit = {}) {
    super(type, init);
    this.pointerId = init.pointerId ?? 0;
    this.pointerType = init.pointerType ?? '';
    this.isPrimary = init.isPrimary ?? false;
  }
}

if (typeof window.PointerEvent === 'undefined') {
  Object.defineProperty(window, 'PointerEvent', {
    configurable: true,
    writable: true,
    value: TestPointerEvent,
  });
}

const capturedPointers = new WeakMap<Element, Set<number>>();

Object.defineProperties(HTMLElement.prototype, {
  scrollIntoView: {
    configurable: true,
    value() {
      // jsdom has no layout/scroll implementation; navigation tests only need
      // the method to exist.
    },
  },
  setPointerCapture: {
    configurable: true,
    value(pointerId: number) {
      const captured = capturedPointers.get(this) ?? new Set<number>();
      captured.add(pointerId);
      capturedPointers.set(this, captured);
    },
  },
  releasePointerCapture: {
    configurable: true,
    value(pointerId: number) {
      capturedPointers.get(this)?.delete(pointerId);
    },
  },
  hasPointerCapture: {
    configurable: true,
    value(pointerId: number) {
      return capturedPointers.get(this)?.has(pointerId) ?? false;
    },
  },
});

afterEach(() => {
  cleanup();
});
