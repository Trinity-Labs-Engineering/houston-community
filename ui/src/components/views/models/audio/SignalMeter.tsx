import { memo, useEffect, useRef } from 'react';

export type MeterSource = 'pre' | 'post';
export type MeterChannel = 'left' | 'right';
export type MeterOrientation = 'horizontal' | 'vertical';

interface MeterReading {
  available: boolean;
  peak: number;
  rms: number;
  clipped: boolean;
}

interface MeterApiState {
  meter?: {
    available?: boolean;
    peak_l?: number;
    peak_r?: number;
    rms_l?: number;
    rms_r?: number;
    clipped_l?: boolean;
    clipped_r?: boolean;
  };
}

interface SignalMeterProps {
  source: MeterSource;
  channel: MeterChannel;
  active?: boolean;
  orientation?: MeterOrientation;
  label?: string;
  className?: string;
}

interface LoopMeterPairProps {
  channel: MeterChannel;
  active?: boolean;
  className?: string;
}

const METER_PORTS: Record<MeterSource, number> = {
  pre: 7712,
  post: 7713,
};
const METER_FLOOR_DB = -60;
const METER_CEILING_DB = 0;
const METER_MAX_AMPLITUDE = 10 ** (METER_CEILING_DB / 20);
const LEVELS_POLL_INTERVAL_MS = 100;
const LEGACY_POLL_INTERVAL_MS = 1000;
const MAX_RETRY_INTERVAL_MS = 1000;
const FETCH_TIMEOUT_MS = 400;
const PEAK_BANDS = [
  { name: 'green', startDb: METER_FLOOR_DB, endDb: -12, color: '#22c55e' },
  { name: 'yellow', startDb: -12, endDb: -6, color: '#facc15' },
  { name: 'red', startDb: -6, endDb: METER_CEILING_DB, color: '#ef4444' },
] as const;

const SILENT_READING: MeterReading = Object.freeze({
  available: false,
  peak: 0,
  rms: 0,
  clipped: false,
});
const BYPASSED_READING: MeterReading = Object.freeze({
  available: true,
  peak: 0,
  rms: 0,
  clipped: false,
});

const snapshots: Record<MeterSource, Record<MeterChannel, MeterReading>> = {
  pre: { left: SILENT_READING, right: SILENT_READING },
  post: { left: SILENT_READING, right: SILENT_READING },
};
const listeners: Record<MeterSource, Set<() => void>> = {
  pre: new Set(),
  post: new Set(),
};
const pollTimers: Partial<Record<MeterSource, number>> = {};
const requestsInFlight: Partial<Record<MeterSource, boolean>> = {};
const requestControllers: Partial<Record<MeterSource, AbortController>> = {};
const meterEndpoints: Record<MeterSource, 'levels' | 'state'> = {
  pre: 'levels',
  post: 'levels',
};
const consecutiveFailures: Record<MeterSource, number> = {
  pre: 0,
  post: 0,
};
const visibilityListeners: Partial<Record<MeterSource, () => void>> = {};

function clampAmplitude(value: unknown): number {
  const numberValue = Number(value);
  if (!Number.isFinite(numberValue)) {
    return 0;
  }
  return Math.max(0, Math.min(METER_MAX_AMPLITUDE, numberValue));
}

function readingFromState(state: MeterApiState, channel: MeterChannel): MeterReading {
  const meter = state.meter;
  const suffix = channel === 'left' ? 'l' : 'r';
  return {
    available: meter?.available === true,
    peak: clampAmplitude(meter?.[`peak_${suffix}` as 'peak_l' | 'peak_r']),
    rms: clampAmplitude(meter?.[`rms_${suffix}` as 'rms_l' | 'rms_r']),
    clipped: meter?.[`clipped_${suffix}` as 'clipped_l' | 'clipped_r'] === true,
  };
}

function publish(source: MeterSource, state: MeterApiState | null) {
  const nextSnapshot = state
    ? {
        left: readingFromState(state, 'left'),
        right: readingFromState(state, 'right'),
      }
    : {
        left: SILENT_READING,
        right: SILENT_READING,
      };
  const currentSnapshot = snapshots[source];
  if (
    currentSnapshot.left.available === nextSnapshot.left.available
    && currentSnapshot.left.peak === nextSnapshot.left.peak
    && currentSnapshot.left.rms === nextSnapshot.left.rms
    && currentSnapshot.left.clipped === nextSnapshot.left.clipped
    && currentSnapshot.right.available === nextSnapshot.right.available
    && currentSnapshot.right.peak === nextSnapshot.right.peak
    && currentSnapshot.right.rms === nextSnapshot.right.rms
    && currentSnapshot.right.clipped === nextSnapshot.right.clipped
  ) {
    return;
  }
  snapshots[source] = nextSnapshot;
  listeners[source].forEach((listener) => listener());
}

function isPageVisible(): boolean {
  return document.visibilityState !== 'hidden';
}

function clearPollTimer(source: MeterSource) {
  if (pollTimers[source] !== undefined) {
    window.clearTimeout(pollTimers[source]);
    delete pollTimers[source];
  }
}

function schedulePoll(source: MeterSource, delayMs: number) {
  clearPollTimer(source);
  if (listeners[source].size === 0 || !isPageVisible()) {
    return;
  }
  pollTimers[source] = window.setTimeout(() => {
    delete pollTimers[source];
    void pollSource(source);
  }, delayMs);
}

async function pollSource(source: MeterSource) {
  if (requestsInFlight[source]) {
    return;
  }
  requestsInFlight[source] = true;
  const controller = new AbortController();
  requestControllers[source] = controller;
  const timeoutId = window.setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  let endpoint = meterEndpoints[source];
  let nextDelay = endpoint === 'levels' ? LEVELS_POLL_INTERVAL_MS : LEGACY_POLL_INTERVAL_MS;
  try {
    let response = await fetch(`http://127.0.0.1:${METER_PORTS[source]}/${endpoint}`, {
      cache: 'no-store',
      signal: controller.signal,
    });
    if (response.status === 404 && endpoint === 'levels') {
      // Older meter services do not expose the lightweight endpoint. Keep
      // their expensive diagnostic snapshot to 1 Hz until this view closes.
      meterEndpoints[source] = 'state';
      consecutiveFailures[source] = 0;
      endpoint = 'state';
      nextDelay = LEGACY_POLL_INTERVAL_MS;
      response = await fetch(`http://127.0.0.1:${METER_PORTS[source]}/${endpoint}`, {
        cache: 'no-store',
        signal: controller.signal,
      });
    }
    if (!response.ok) {
      throw new Error(`Meter HTTP ${response.status}`);
    }
    publish(source, await response.json() as MeterApiState);
    consecutiveFailures[source] = 0;
  } catch {
    if (isPageVisible() && listeners[source].size > 0) {
      publish(source, null);
      consecutiveFailures[source] += 1;
      const normalInterval = meterEndpoints[source] === 'levels'
        ? LEVELS_POLL_INTERVAL_MS
        : LEGACY_POLL_INTERVAL_MS;
      nextDelay = Math.min(
        MAX_RETRY_INTERVAL_MS,
        normalInterval * (2 ** consecutiveFailures[source]),
      );
    }
  } finally {
    window.clearTimeout(timeoutId);
    requestsInFlight[source] = false;
    delete requestControllers[source];
    schedulePoll(source, nextDelay);
  }
}

function subscribeToSource(source: MeterSource, listener: () => void) {
  listeners[source].add(listener);
  if (listeners[source].size === 1) {
    meterEndpoints[source] = 'levels';
    consecutiveFailures[source] = 0;
    const handleVisibilityChange = () => {
      if (isPageVisible()) {
        schedulePoll(source, 0);
      } else {
        clearPollTimer(source);
        requestControllers[source]?.abort();
      }
    };
    visibilityListeners[source] = handleVisibilityChange;
    document.addEventListener('visibilitychange', handleVisibilityChange);
    schedulePoll(source, 0);
  }
  return () => {
    listeners[source].delete(listener);
    if (listeners[source].size === 0) {
      clearPollTimer(source);
      requestControllers[source]?.abort();
      const visibilityListener = visibilityListeners[source];
      if (visibilityListener) {
        document.removeEventListener('visibilitychange', visibilityListener);
        delete visibilityListeners[source];
      }
      meterEndpoints[source] = 'levels';
      consecutiveFailures[source] = 0;
      snapshots[source] = { left: SILENT_READING, right: SILENT_READING };
    }
  };
}

function amplitudeToDb(amplitude: number): number {
  if (amplitude <= 0.001) {
    return METER_FLOOR_DB;
  }
  return Math.max(METER_FLOOR_DB, Math.min(METER_CEILING_DB, 20 * Math.log10(amplitude)));
}

function dbToMeterPercent(db: number): number {
  return ((db - METER_FLOOR_DB) / (METER_CEILING_DB - METER_FLOOR_DB)) * 100;
}

function fillPercent(amplitude: number): number {
  return dbToMeterPercent(amplitudeToDb(amplitude));
}

function formatDb(amplitude: number, available: boolean): string {
  if (!available) {
    return '—';
  }
  const db = amplitudeToDb(amplitude);
  return db <= METER_FLOOR_DB ? '−∞' : `${db > 0 ? '+' : ''}${db.toFixed(1)}`;
}

function scaleTransform(scale: number, isVertical: boolean): string {
  const boundedScale = Math.max(0, Math.min(1, Number.isFinite(scale) ? scale : 0));
  return isVertical
    ? `scale3d(1, ${boundedScale}, 1)`
    : `scale3d(${boundedScale}, 1, 1)`;
}

function setCompositorScale(
  element: HTMLElement | null,
  scale: number,
  isVertical: boolean,
): void {
  if (!element) {
    return;
  }
  const transform = scaleTransform(scale, isVertical);
  if (element.style.transform !== transform) {
    element.style.transform = transform;
  }
}

export const SignalMeter = memo(function SignalMeter({
  source,
  channel,
  active = true,
  orientation = 'horizontal',
  label = source,
  className = '',
}: SignalMeterProps) {
  const isVertical = orientation === 'vertical';
  const sourceLabel = label.trim() || source;
  const meterLabel = `${sourceLabel} ${channel} level`;
  const meterRef = useRef<HTMLDivElement | null>(null);
  const rmsRef = useRef<HTMLDivElement | null>(null);
  const peakBandRefs = useRef<Array<HTMLDivElement | null>>([]);
  const peakMarkerRef = useRef<HTMLDivElement | null>(null);
  const historyRef = useRef<HTMLDivElement | null>(null);
  const clippedRef = useRef<HTMLDivElement | null>(null);
  const valueRef = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    let lastAvailable: boolean | undefined;
    let lastClipped: boolean | undefined;

    const applyReading = () => {
      const reading = active ? snapshots[source][channel] ?? SILENT_READING : BYPASSED_READING;
      const peakPercent = reading.available ? fillPercent(reading.peak) : 0;
      const rmsPercent = reading.available ? fillPercent(reading.rms) : 0;

      setCompositorScale(rmsRef.current, rmsPercent / 100, isVertical);
      PEAK_BANDS.forEach((band, index) => {
        const bandStart = dbToMeterPercent(band.startDb);
        const bandEnd = dbToMeterPercent(band.endDb);
        const bandScale = (peakPercent - bandStart) / (bandEnd - bandStart);
        setCompositorScale(peakBandRefs.current[index], bandScale, isVertical);
      });
      setCompositorScale(peakMarkerRef.current, peakPercent / 100, isVertical);

      // The native clip flag is sticky. Only a live full-scale peak should
      // colour the whole meter, especially when the current value is −∞.
      const clipped = reading.available && reading.peak >= METER_MAX_AMPLITUDE;
      const history = reading.available && reading.clipped && !clipped;
      if (historyRef.current) historyRef.current.hidden = !history;
      if (clippedRef.current && clipped !== lastClipped) {
        clippedRef.current.style.opacity = clipped ? '1' : '0';
        clippedRef.current.classList.toggle('animate-pulse', clipped);
      }

      const formattedDb = formatDb(reading.peak, reading.available);
      const peakDb = amplitudeToDb(reading.peak);
      meterRef.current?.setAttribute('aria-valuenow', String(peakDb));
      meterRef.current?.setAttribute('aria-valuetext', reading.available ? `${formattedDb} dB${history ? ', previously clipped' : ''}` : 'Unavailable');
      if (valueRef.current) {
        if (valueRef.current.textContent !== formattedDb) {
          valueRef.current.textContent = formattedDb;
        }
        if (reading.available !== lastAvailable || clipped !== lastClipped) {
          valueRef.current.style.color = reading.available
            ? clipped
              ? 'rgb(252 165 165)'
              : 'rgba(255, 255, 255, 0.68)'
            : 'rgba(255, 255, 255, 0.3)';
        }
      }
      lastAvailable = reading.available;
      lastClipped = clipped;
    };

    applyReading();
    return active ? subscribeToSource(source, applyReading) : undefined;
  }, [active, channel, isVertical, source]);

  return (
    <div
      ref={meterRef}
      className={[
        'pointer-events-none flex min-h-0 min-w-0 text-white',
        isVertical ? 'h-full flex-col items-center gap-1.5' : 'w-full items-center gap-2',
        className,
      ].join(' ')}
      role="meter"
      aria-label={meterLabel}
      aria-valuemin={METER_FLOOR_DB}
      aria-valuemax={METER_CEILING_DB}
      aria-valuenow={METER_FLOOR_DB}
      aria-valuetext={active ? 'Unavailable' : '−∞ dB'}
      data-meter-active={active}
      data-meter-orientation={orientation}
    >
      <span className="shrink-0 text-[0.58rem] font-black uppercase tracking-[0.16em] text-white/62">
        {sourceLabel}
      </span>
      <div
        className={[
          'relative min-h-0 min-w-0 flex-1 overflow-hidden rounded-full border border-white/16 bg-black/72 shadow-[inset_0_0_8px_rgba(0,0,0,0.85)] [contain:paint]',
          isVertical ? 'w-3' : 'h-3',
        ].join(' ')}
      >
        <div
          ref={rmsRef}
          data-meter-layer="rms"
          className="absolute inset-0 bg-emerald-300/42 transition-transform duration-75 ease-linear"
          style={{
            transform: scaleTransform(0, isVertical),
            transformOrigin: isVertical ? 'center bottom' : 'left center',
            willChange: 'transform',
          }}
        />
        {PEAK_BANDS.map((band, index) => {
          const bandStart = dbToMeterPercent(band.startDb);
          const bandEnd = dbToMeterPercent(band.endDb);
          return (
            <div
              key={band.name}
              ref={(element) => {
                peakBandRefs.current[index] = element;
              }}
              data-meter-band={band.name}
              className="absolute transition-transform duration-75 ease-linear"
              style={{
                backgroundColor: band.color,
                ...(isVertical
                  ? {
                      bottom: `${bandStart}%`,
                      height: `${bandEnd - bandStart}%`,
                      left: 0,
                      right: 0,
                    }
                  : {
                      left: `${bandStart}%`,
                      width: `${bandEnd - bandStart}%`,
                      bottom: 0,
                      top: 0,
                    }),
                transform: scaleTransform(0, isVertical),
                transformOrigin: isVertical ? 'center bottom' : 'left center',
                willChange: 'transform',
              }}
            />
          );
        })}
        <div
          ref={peakMarkerRef}
          data-meter-layer="peak-marker"
          className="absolute inset-0 transition-transform duration-75 ease-linear"
          style={{
            transform: scaleTransform(0, isVertical),
            transformOrigin: isVertical ? 'center bottom' : 'left center',
            willChange: 'transform',
          }}
        >
          <div
            className={[
              'absolute bg-white/90 shadow-[0_0_5px_rgba(255,255,255,0.9)]',
              isVertical ? 'inset-x-0 top-0 h-px' : 'inset-y-0 right-0 w-px',
            ].join(' ')}
          />
        </div>
        <div
          ref={historyRef}
          hidden
          title="Previously Clipped"
          data-meter-layer="clip-history"
          className={isVertical ? 'absolute inset-x-0 top-0 h-1 bg-red-400' : 'absolute inset-y-0 right-0 w-1 bg-red-400'}
        />
        <div
          ref={clippedRef}
          data-meter-layer="clip"
          className="absolute inset-0 bg-red-500/32 opacity-0 transition-opacity duration-75"
          style={{ willChange: 'opacity' }}
        />
      </div>
      <span
        ref={valueRef}
        className={[
          'shrink-0 text-right text-[0.58rem] font-bold tabular-nums text-white/30',
          isVertical ? 'min-h-3' : 'w-9',
        ].join(' ')}
      >
        —
      </span>
    </div>
  );
});

export function LoopMeterPair({ channel, active = true, className = '' }: LoopMeterPairProps) {
  return (
    <div
      data-loop-meters-active={active}
      className={`pointer-events-none flex min-w-0 gap-4 transition-opacity ${active ? '' : 'opacity-45'} ${className}`.trim()}
    >
      <SignalMeter source="pre" channel={channel} active={active} label="Pre" className="flex-1" />
      <SignalMeter source="post" channel={channel} active={active} label="Post" className="flex-1" />
    </div>
  );
}

export function FocusOutputMeter({
  channel,
  active = true,
}: {
  channel: MeterChannel;
  active?: boolean;
}) {
  return (
    <SignalMeter source="post" channel={channel} active={active} orientation="vertical" label="Out" />
  );
}
