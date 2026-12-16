import { describe, expect, it } from 'vitest';

import {
  SPECTRUM_MAX_FREQUENCY,
  SPECTRUM_MIN_FREQUENCY,
  normaliseSpectrumFrame,
  spectrumX,
} from '@artemis-os/waveforms';

describe('SpectrumAnalyzer data contract', () => {
  it('normalises independent native stereo frames', () => {
    const frame = normaliseSpectrumFrame({
      version: 2,
      sequence: 7,
      sample_rate: 96_000,
      fft_size: 8_192,
      min_frequency: 5,
      max_frequency: 40_000,
      frequencies: [5, 1_000, 40_000],
      left_magnitudes_db: [-96, -3, -72],
      right_magnitudes_db: [-90, -65, -4],
      left_peak_frequency_hz: 1_000,
      left_peak_db: -3,
      right_peak_frequency_hz: 40_000,
      right_peak_db: -4,
    });

    expect(frame).toMatchObject({
      sequence: 7,
      sampleRate: 96_000,
      fftSize: 8_192,
      left: { peakFrequencyHz: 1_000, peakDb: -3 },
      right: { peakFrequencyHz: 40_000, peakDb: -4 },
    });
  });

  it('keeps version 1 mono frames compatible with both displays', () => {
    const frame = normaliseSpectrumFrame({
      frequencies: [5, 1_000],
      magnitudes_db: [-96, -3],
      peak_frequency_hz: 1_000,
      peak_db: -3,
    });

    expect(frame?.left).toEqual(frame?.right);
  });

  it('maps the logarithmic frequency endpoints across the full canvas', () => {
    expect(spectrumX(5, 1_000)).toBe(0);
    expect(spectrumX(SPECTRUM_MAX_FREQUENCY, 1_000)).toBeCloseTo(1_000);
    expect(spectrumX(Math.sqrt(SPECTRUM_MIN_FREQUENCY * SPECTRUM_MAX_FREQUENCY), 1_000)).toBeCloseTo(500);
  });
});
