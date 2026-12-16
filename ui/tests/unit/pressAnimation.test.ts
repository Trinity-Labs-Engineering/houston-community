import { describe, expect, it, vi } from 'vitest';
import { animatePressSpin } from '../../src/lib/pressAnimation';

describe('press spin animation', () => {
  it('supports the Jam navigation-style y-axis spin', () => {
    const animate = vi.fn();
    const element = { animate, getAnimations: vi.fn(() => []) } as unknown as Element;

    animatePressSpin(element, 'y');

    expect(animate).toHaveBeenCalledWith(
      [
        { transform: 'rotateY(0deg)' },
        { transform: 'rotateY(360deg)' },
      ],
      { duration: 440, easing: 'ease-in-out' },
    );
  });

  it('uses a face-on spin for circular add glyphs', () => {
    const animate = vi.fn();
    const element = { animate, getAnimations: vi.fn(() => []) } as unknown as Element;

    animatePressSpin(element);

    expect(animate).toHaveBeenCalledWith(
      [
        { transform: 'rotate(0deg)' },
        { transform: 'rotate(360deg)' },
      ],
      { duration: 440, easing: 'ease-in-out' },
    );
  });
});
