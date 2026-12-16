import type { PrototypePosition } from '../../../../lib/prototypePresetState';

export const PROTOTYPE_CHAIN_WIDTH = 228;
export const PROTOTYPE_CHAIN_HEIGHT = PROTOTYPE_CHAIN_WIDTH;
export const PROTOTYPE_INSERT_DIAMETER = 108;
export const PROTOTYPE_ROW_HEIGHT = PROTOTYPE_CHAIN_HEIGHT + 16;
export const PROTOTYPE_BOARD_WIDTH = 2364;
export const PROTOTYPE_OUTPUT_COLUMN_WIDTH = 300;

export interface PrototypeInsertPlacement { left: number; width: number }
interface PrototypeRowLayout {
  physical: number[];
  virtual: Partial<Record<PrototypePosition, PrototypeInsertPlacement>>;
}

// Reserve a full block for every insert, so moving a folder never moves its neighbours.
export function prototypeSignalLayout(boardWidth: number, _positions: readonly PrototypePosition[]) {
  const items = ['A-pre', 0, 1, 'A-mid', 2, 3, 4, 'A-post'] as const;
  const start = 12;
  const gap = (boardWidth - PROTOTYPE_OUTPUT_COLUMN_WIDTH - start - items.length * PROTOTYPE_CHAIN_WIDTH) / (items.length - 1);
  const A: PrototypeRowLayout = { physical: [], virtual: {} };
  items.forEach((item, index) => {
    const left = start + index * (PROTOTYPE_CHAIN_WIDTH + gap);
    if (typeof item === 'number') A.physical.push(left);
    else A.virtual[item] = { left: left - 12, width: PROTOTYPE_CHAIN_WIDTH + 24 };
  });
  const B: PrototypeRowLayout = {
    // The lower slots bisect neighbouring upper slots: V before Mid, W after it.
    physical: [
      (A.physical[0] + A.physical[1]) / 2,
      (A.physical[2] + A.physical[3]) / 2,
      (A.physical[3] + A.physical[4]) / 2,
    ],
    virtual: { 'B-pre': A.virtual['A-pre'], 'B-mid': A.virtual['A-mid'], 'B-post': A.virtual['A-post'] },
  };
  return { A, B, preCentre: start + PROTOTYPE_CHAIN_WIDTH / 2 };
}

interface PhysicalWireSpan {
  firstSlot: number;
  left: number;
  right: number;
  bypassed: boolean;
}

/** Each span interrupts the straight bus wire. Bypassed neighbours share a detour. */
export function physicalWireSpans(row: PrototypeRowLayout, slots: readonly ({ active?: boolean } | null)[],
  occupiedPositions: readonly PrototypePosition[]): PhysicalWireSpan[] {
  const spans: PhysicalWireSpan[] = [];
  const inserts = occupiedPositions.flatMap(position => {
    const cell = row.virtual[position];
    return cell ? [cell.left + cell.width / 2] : [];
  });
  row.physical.forEach((left, index) => {
    const right = left + PROTOTYPE_CHAIN_WIDTH;
    const bypassed = slots[index]?.active === false;
    const previous = spans[spans.length - 1];
    if (bypassed && previous?.bypassed && !inserts.some(x => x > previous.right && x < left)) {
      previous.right = right;
    } else {
      spans.push({ firstSlot: index, left, right, bypassed });
    }
  });
  return spans;
}
