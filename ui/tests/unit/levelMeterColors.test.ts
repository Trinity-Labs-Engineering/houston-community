import { describe, expect, it } from 'vitest';
import {
  LEVEL_METER_GRADIENT_HORIZONTAL,
  LEVEL_METER_GRADIENT_VERTICAL,
  levelMeterClipPath,
} from '../../src/components/views/models/audio/levelMeterColors';

describe('level meter colours', () => {
  it('keeps the green, yellow, and red bands fixed at 75% and 90%', () => {
    expect(LEVEL_METER_GRADIENT_HORIZONTAL).toContain('#22c55e 0% 75%');
    expect(LEVEL_METER_GRADIENT_HORIZONTAL).toContain('#facc15 75% 90%');
    expect(LEVEL_METER_GRADIENT_HORIZONTAL).toContain('#ef4444 90% 100%');
    expect(LEVEL_METER_GRADIENT_VERTICAL).toContain('#22c55e 0% 75%');
    expect(LEVEL_METER_GRADIENT_VERTICAL).toContain('#facc15 75% 90%');
    expect(LEVEL_METER_GRADIENT_VERTICAL).toContain('#ef4444 90% 100%');
  });

  it('clips the fixed scale from the unfilled end in either orientation', () => {
    expect(levelMeterClipPath(75, 'vertical')).toBe('inset(25% 0 0 0)');
    expect(levelMeterClipPath(75, 'horizontal')).toBe('inset(0 25% 0 0)');
    expect(levelMeterClipPath(-10, 'vertical')).toBe('inset(100% 0 0 0)');
    expect(levelMeterClipPath(110, 'horizontal')).toBe('inset(0 0% 0 0)');
  });
});
