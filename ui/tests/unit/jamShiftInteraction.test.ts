import { describe, expect, it } from 'vitest';
import { jamSlotTapIntent } from '../../src/components/views/models/presets/jamShiftInteraction';

describe('Jam shift touch interaction', () => {
  it('opens the shift menu when the active preset is tapped again', () => {
    expect(jamSlotTapIntent(3, 3, false)).toBe('open-shift-menu');
  });

  it('keeps a different preset tap as normal preset activation', () => {
    expect(jamSlotTapIntent(3, 4, false)).toBe('activate-preset');
  });

  it('runs the displayed shift action when any shift tile is tapped', () => {
    expect(jamSlotTapIntent(3, 1, true)).toBe('run-shift-action');
    expect(jamSlotTapIntent(3, 3, true)).toBe('run-shift-action');
    expect(jamSlotTapIntent(null, 5, true)).toBe('run-shift-action');
  });
});
