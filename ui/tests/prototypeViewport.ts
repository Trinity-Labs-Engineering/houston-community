import { vi } from 'vitest';
import { fireEvent } from '@testing-library/react';

/** jsdom has no layout; give the fitted signal canvas a hardware-sized viewport. */
export function mockPrototypeViewport() {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1560);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(640);
}

export function doubleTap(target: Element) {
  const pointer = { pointerId: 1, pointerType: 'mouse', button: 0, isPrimary: true, clientX: 10, clientY: 10 };
  for (let tap = 0; tap < 2; tap++) {
    fireEvent.pointerDown(target, pointer);
    fireEvent.pointerUp(window, pointer);
  }
}
