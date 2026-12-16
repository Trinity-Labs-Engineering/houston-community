import { expect, it } from 'vitest';
import { PROTOTYPE_POSITIONS, type PrototypePosition } from '../../src/lib/prototypePresetState';
import { PROTOTYPE_CHAIN_WIDTH, PROTOTYPE_BOARD_WIDTH, PROTOTYPE_OUTPUT_COLUMN_WIDTH, physicalWireSpans, prototypeSignalLayout } from '../../src/components/views/models/preset-editor/prototypeSignalLayout';

const placements: PrototypePosition[][] = [[], ...PROTOTYPE_POSITIONS.map(({ id }) => [id]),
  ...PROTOTYPE_POSITIONS.flatMap((first, index) => PROTOTYPE_POSITIONS.slice(index + 1)
    .map((second) => [first.id, second.id]))];

it.each(placements.map((positions) => ({ positions })))('keeps a compact, non-overlapping Bus B with loops at $positions', ({ positions }) => {
  for (const boardWidth of [PROTOTYPE_BOARD_WIDTH, PROTOTYPE_BOARD_WIDTH + 133.3, PROTOTYPE_BOARD_WIDTH * 1.5]) {
    const { A, B: layout, preCentre } = prototypeSignalLayout(boardWidth, positions);
    const virtual = (id: 'B-pre' | 'B-mid' | 'B-post') => {
      const cell = layout.virtual[id]!;
      return { left: cell.left + 12, right: cell.left + cell.width - 12 };
    };
    const physical = layout.physical.map((left) => ({ left, right: left + PROTOTYPE_CHAIN_WIDTH }));
    for (const [lower, upper] of [[0, 0], [1, 2], [2, 3]]) {
      expect(layout.physical[lower]).toBeCloseTo((A.physical[upper] + A.physical[upper + 1]) / 2);
    }
    expect(prototypeSignalLayout(boardWidth, positions)).toEqual(prototypeSignalLayout(boardWidth, []));
    for (const position of ['pre', 'mid', 'post'] as const) {
      expect(layout.virtual[`B-${position}`]).toEqual(A.virtual[`A-${position}`]);
    }
    const items = [virtual('B-pre'), physical[0], virtual('B-mid'), physical[1], physical[2], virtual('B-post')];
    for (const [index, item] of items.entries()) {
      expect(Number.isFinite(item.left)).toBe(true);
      expect(item.left).toBeGreaterThanOrEqual((index ? items[index - 1].right : 0) + 12 - 1e-6);
    }
    expect(items[5].right).toBeLessThanOrEqual(boardWidth - PROTOTYPE_OUTPUT_COLUMN_WIDTH + 1e-6);
    expect((virtual('B-pre').left + virtual('B-pre').right) / 2).toBeCloseTo(preCentre);

    const upper = [...A.physical.map((left) => ({ left, right: left + PROTOTYPE_CHAIN_WIDTH })),
      ...Object.values(A.virtual).map((cell) => ({ left: cell.left + 12, right: cell.left + cell.width - 12 }))]
      .sort((a, b) => a.left - b.left);
    const gap = upper[1].left - upper[0].right;
    expect(gap).toBeGreaterThanOrEqual(24);
    upper.slice(1).forEach((item, index) => expect(item.left - upper[index].right).toBeCloseTo(gap));
    expect(upper[7].right).toBeCloseTo(boardWidth - PROTOTYPE_OUTPUT_COLUMN_WIDTH);
  }
});

it('joins consecutive bypasses and reconnects for a pedal, empty slot or assigned virtual insert', () => {
  const layout = prototypeSignalLayout(PROTOTYPE_BOARD_WIDTH, []);
  const off = { active: false };
  const on = { active: true };
  const run = (firstSlot: number, lastSlot: number, bus: 'A' | 'B' = 'A') => ({
    firstSlot, left: layout[bus].physical[firstSlot],
    right: layout[bus].physical[lastSlot] + PROTOTYPE_CHAIN_WIDTH, bypassed: true,
  });
  expect(physicalWireSpans(layout.A, [off, off, off, off, off], [])).toEqual([run(0, 4)]);
  expect(physicalWireSpans(layout.B, [off, off, off], ['B-mid'])).toEqual([run(0, 0, 'B'), run(1, 2, 'B')]);
  for (const middle of [on, null]) {
    expect(physicalWireSpans(layout.A, [off, off, middle, off, off], ['B-mid']))
      .toEqual([run(0, 1), { ...run(2, 2), bypassed: false }, run(3, 4)]);
  }
});
