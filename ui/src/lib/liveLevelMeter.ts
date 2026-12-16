import { useCallback, useEffect, useState } from 'react';
import { fetchCachedTunerState, getCachedTunerServiceInfo } from '@plugins/tuner/frontend/api';

export interface LiveMeterReading {
  peak: number;
  rms: number;
  db: number;
  available: boolean;
}

const MIN_DB = -24;
const DISPLAY_GAIN_DB = 12;

function clampUnit(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.max(0, Math.min(1, value));
}

function toDisplayDb(level: number): number {
  const bounded = clampUnit(level);
  if (bounded <= 0.000001) {
    return MIN_DB;
  }
  const dbfs = 20 * Math.log10(bounded);
  return Math.max(MIN_DB, Math.min(12, dbfs + DISPLAY_GAIN_DB));
}

export function meterFillPercent(db: number): number {
  const boundedDb = Math.max(MIN_DB, Math.min(12, db));
  return ((boundedDb - MIN_DB) / (12 - MIN_DB)) * 100;
}

export function formatMeterDb(db: number): string {
  if (!Number.isFinite(db) || db <= MIN_DB + 0.25) {
    return `${MIN_DB} dB`;
  }
  return `${db >= 0 ? '+' : ''}${db.toFixed(1)} dB`;
}

export function createSilentMeterReading(): LiveMeterReading {
  return {
    peak: 0,
    rms: 0,
    db: MIN_DB,
    available: false,
  };
}

export function useLiveLevelMeter() {
  const [reading, setReading] = useState<LiveMeterReading>(createSilentMeterReading);
  const [serviceReady, setServiceReady] = useState(false);

  const refreshState = useCallback(async () => {
    const nextState = await fetchCachedTunerState();
    const peak = clampUnit(nextState?.tuner?.peak_level ?? 0);
    const rms = clampUnit(nextState?.tuner?.rms_level ?? 0);
    setReading({
      peak,
      rms,
      db: toDisplayDb(Math.max(peak, rms)),
      available: true,
    });
  }, []);

  const initialise = useCallback(async () => {
    if (!getCachedTunerServiceInfo()) {
      setServiceReady(false);
      setReading(createSilentMeterReading());
      return;
    }

    try {
      setServiceReady(true);
      await refreshState();
    } catch {
      setServiceReady(false);
      setReading(createSilentMeterReading());
    }
  }, [refreshState]);

  useEffect(() => {
    void initialise();
  }, [initialise]);

  useEffect(() => {
    const intervalId = window.setInterval(() => {
      if (!serviceReady) {
        void initialise();
        return;
      }

      refreshState().catch(() => {
        setServiceReady(false);
        setReading(createSilentMeterReading());
      });
    }, serviceReady ? 120 : 1000);

    return () => window.clearInterval(intervalId);
  }, [initialise, refreshState, serviceReady]);

  return reading;
}
