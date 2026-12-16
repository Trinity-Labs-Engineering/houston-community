import { describe, expect, it } from 'vitest';
import { estimateMidiClockBpm } from '../../src/components/views/models/midi/MidiClockIndicator';

describe('estimateMidiClockBpm', () => {
  it('measures a 24 PPQN 120 BPM clock across a complete quarter note', () => {
    const tickSeconds = 60 / (120 * 24);
    const timestamps = Array.from({ length: 25 }, (_, index) => index * tickSeconds);

    expect(estimateMidiClockBpm(timestamps)).toBeCloseTo(120, 6);
  });

  it('returns no tempo until at least one clock interval is available', () => {
    expect(estimateMidiClockBpm([])).toBeNull();
    expect(estimateMidiClockBpm([10])).toBeNull();
    expect(estimateMidiClockBpm([10, 10])).toBeNull();
  });
});
