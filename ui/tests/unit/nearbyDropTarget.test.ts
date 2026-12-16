import { describe, expect, it } from 'vitest';
import { nearbyDropTarget } from '../../src/lib/nearbyDropTarget';

const slot = (key: string, left: number, top = 100) => ({
  key, rect: { left, top, right: left + 100, bottom: top + 100, width: 100, height: 100 },
});

describe('nearby drop targets', () => {
  const first = slot('first', 100);
  const second = slot('second', 250);
  it('chooses the nearest eligible slot in the gap', () => {
    expect(nearbyDropTarget([second, first], null, 215, 150)).toBe(first);
    expect(nearbyDropTarget([first, second], null, 235, 150)).toBe(second);
  });
  it('keeps its target through small movements but switches on direct entry', () => {
    expect(nearbyDropTarget([first, second], 'first', 240, 150)).toBe(first);
    expect(nearbyDropTarget([first, second], 'first', 251, 150)).toBe(second);
  });
  it('releases beyond the outer margin and ignores missing or hidden targets', () => {
    expect(nearbyDropTarget([first], 'first', 25, 150)).toBe(first);
    expect(nearbyDropTarget([first], 'first', 23, 150)).toBeNull();
    expect(nearbyDropTarget([first], null, 25, 150)).toBeNull();
    expect(nearbyDropTarget([], 'first', 150, 150)).toBeNull();
    expect(nearbyDropTarget([{ ...first, rect: { ...first.rect, width: 0 } }], 'first', 150, 150)).toBeNull();
  });
  it('uses fresh geometry after a scroll or layout change', () => {
    const moved = slot('first', 500);
    expect(nearbyDropTarget([moved], 'first', 150, 150)).toBeNull();
    expect(nearbyDropTarget([moved], 'first', 480, 150)).toBe(moved);
  });
});
