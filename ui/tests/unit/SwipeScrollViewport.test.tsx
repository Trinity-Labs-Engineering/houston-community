import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SwipeScrollViewport } from '../../src/components/views/models/manager/managerBrowser';
import { installRafController } from './rafController';

function renderHorizontalViewport() {
  render(
    <SwipeScrollViewport direction="horizontal">
      <button type="button">Swipeable card</button>
    </SwipeScrollViewport>,
  );
  const card = screen.getByRole('button', { name: 'Swipeable card' });
  const viewport = card.parentElement as HTMLDivElement;
  Object.defineProperties(viewport, {
    clientWidth: { configurable: true, value: 300 },
    scrollWidth: { configurable: true, value: 1200 },
  });
  return { card, viewport };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('SwipeScrollViewport', () => {
  it('coalesces drag writes and preserves release momentum after pointer capture is lost', () => {
    const raf = installRafController();
    let now = 0;
    vi.spyOn(window.performance, 'now').mockImplementation(() => now);
    const { card, viewport } = renderHorizontalViewport();

    fireEvent.pointerDown(card, {
      pointerId: 7,
      pointerType: 'mouse',
      isPrimary: true,
      clientX: 300,
      clientY: 100,
      button: 0,
    });

    now = 16;
    fireEvent.pointerMove(card, {
      pointerId: 7,
      pointerType: 'mouse',
      isPrimary: true,
      clientX: 220,
      clientY: 101,
    });
    fireEvent.lostPointerCapture(card, { pointerId: 7, pointerType: 'mouse' });
    expect(viewport.dataset.swiping).toBe('true');
    expect(raf.pending()).toBe(1);

    now = 32;
    fireEvent.pointerMove(card, {
      pointerId: 7,
      pointerType: 'mouse',
      isPrimary: true,
      clientX: 140,
      clientY: 101,
    });

    expect(raf.pending()).toBe(1);
    expect(viewport.scrollLeft).toBe(0);
    raf.flush(32);
    expect(viewport.scrollLeft).toBe(160);

    now = 48;
    fireEvent.pointerUp(card, {
      pointerId: 7,
      pointerType: 'mouse',
      isPrimary: true,
      clientX: 120,
      clientY: 101,
    });
    fireEvent.lostPointerCapture(viewport, { pointerId: 7, pointerType: 'mouse' });

    expect(viewport.scrollLeft).toBe(180);
    expect(raf.pending()).toBe(1);
    raf.flush(64);
    expect(viewport.scrollLeft).toBeGreaterThan(180);
  });

  it('does not start momentum after a cancelled gesture', () => {
    const raf = installRafController();
    const { card, viewport } = renderHorizontalViewport();

    fireEvent.pointerDown(card, {
      pointerId: 3,
      pointerType: 'mouse',
      isPrimary: true,
      clientX: 250,
      clientY: 100,
      button: 0,
    });
    fireEvent.pointerMove(card, {
      pointerId: 3,
      pointerType: 'mouse',
      isPrimary: true,
      clientX: 150,
      clientY: 100,
    });
    expect(raf.pending()).toBe(1);

    fireEvent.pointerCancel(card, {
      pointerId: 3,
      pointerType: 'mouse',
      isPrimary: true,
      clientX: 150,
      clientY: 100,
    });

    expect(raf.pending()).toBe(0);
    expect(viewport.dataset.swiping).toBe('false');
  });

  it('leaves horizontal touch gestures to native compositor scrolling', () => {
    const raf = installRafController();
    const { card, viewport } = renderHorizontalViewport();

    expect(viewport.dataset.nativeTouchScroll).toBe('true');
    expect(viewport.style.touchAction).toBe('pan-x');

    fireEvent.pointerDown(card, {
      pointerId: 9,
      pointerType: 'touch',
      isPrimary: true,
      clientX: 280,
      clientY: 100,
      button: 0,
    });
    fireEvent.pointerMove(card, {
      pointerId: 9,
      pointerType: 'touch',
      isPrimary: true,
      clientX: 80,
      clientY: 100,
    });
    fireEvent.pointerUp(card, {
      pointerId: 9,
      pointerType: 'touch',
      isPrimary: true,
      clientX: 80,
      clientY: 100,
    });

    expect(raf.pending()).toBe(0);
    expect(viewport.dataset.swiping).toBe('false');
  });
});
