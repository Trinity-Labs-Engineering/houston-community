import { describe, expect, it } from 'vitest';
import { pedalDrawerGestureIntent } from '../../src/components/views/models/pedals/pedalDrawerGesture';

describe('pedalDrawerGestureIntent', () => {
  it('keeps small movement pending', () => {
    expect(pedalDrawerGestureIntent(100, 100, 104, 103)).toBe('pending');
  });

  it('reserves horizontally dominant movement for drawer scrolling', () => {
    expect(pedalDrawerGestureIntent(100, 100, 150, 108)).toBe('scroll');
  });

  it('keeps an early ambiguous diagonal pending so it can become a drag', () => {
    expect(pedalDrawerGestureIntent(100, 100, 110, 95)).toBe('pending');
  });

  it('accepts a substantially sideways diagonal when it is moving toward the board', () => {
    expect(pedalDrawerGestureIntent(100, 100, 160, 75)).toBe('drag');
  });

  it('starts a drag only for upward intent', () => {
    expect(pedalDrawerGestureIntent(100, 100, 106, 60)).toBe('drag');
    expect(pedalDrawerGestureIntent(100, 100, 106, 140)).toBe('cancel');
  });
});
