import { describe, expect, it } from 'vitest';

import { clampBrowserPerformanceSampleIntervalMs } from '../../src/lib/performanceTelemetry';

describe('browser performance telemetry', () => {
  it('keeps timer jitter inside the backend sample contract', () => {
    expect(clampBrowserPerformanceSampleIntervalMs(999.75)).toBe(1000);
    expect(clampBrowserPerformanceSampleIntervalMs(1200)).toBe(1200);
    expect(clampBrowserPerformanceSampleIntervalMs(300001)).toBe(300000);
  });
});
