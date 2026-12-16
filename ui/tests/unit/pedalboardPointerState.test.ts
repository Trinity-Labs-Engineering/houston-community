import { describe, expect, it } from 'vitest';
import { swapPedalboardPlacement } from '../../src/lib/pedalboardPointerState';

describe('swapPedalboardPlacement', () => {
  it('swaps occupied reorderable slots without losing either pedal', () => {
    const result = swapPedalboardPlacement(
      ['drive', 'delay'],
      ['loop-a', null],
      { kind: 'slot', index: 0 },
      { kind: 'slot', index: 1 },
    );

    expect(result.changed).toBe(true);
    expect(result.slots).toEqual(['delay', 'drive']);
    expect(result.fixedSlots).toEqual(['loop-a', null]);
  });

  it('swaps across reorderable and fixed pools without losing either pedal', () => {
    const result = swapPedalboardPlacement(
      ['drive', null],
      ['loop-a', 'loop-b'],
      { kind: 'slot', index: 0 },
      { kind: 'fixed', index: 1 },
    );

    expect(result.slots).toEqual(['loop-b', null]);
    expect(result.fixedSlots).toEqual(['loop-a', 'drive']);
  });

  it('moves into an empty destination', () => {
    const result = swapPedalboardPlacement(
      ['drive', null],
      [null, null],
      { kind: 'slot', index: 0 },
      { kind: 'fixed', index: 0 },
    );

    expect(result.slots).toEqual([null, null]);
    expect(result.fixedSlots).toEqual(['drive', null]);
  });
});
