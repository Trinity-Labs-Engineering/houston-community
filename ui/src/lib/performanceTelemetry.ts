import {
  connectHoustonApi,
  takeHoustonRpcTelemetrySnapshot,
  type BrowserPerformanceSample,
} from './houstonApi';

const SAMPLE_INTERVAL_MS = 1000;
const MIN_SAMPLE_INTERVAL_MS = 1000;
const MAX_SAMPLE_INTERVAL_MS = 300000;
const FRAME_GAP_THRESHOLD_MS = 25;
const MAX_ACTIVE_INTERACTIONS = 64;
const NEXT_PAINT_BUCKET_UPPER_MS = [8, 12, 16, 20, 25, 30, 35, 40, 45, 49, 50, 55, 67, 100, 150, 250, 500, 1000] as const;

type InteractionOutcome = 'commit' | 'cancel';
type InteractionPaintPhase = 'start' | 'end';

interface MutableTelemetryWindow {
  longTaskCount: number;
  longTaskTotalMs: number;
  longTaskMaxMs: number;
  observedFrames: number;
  frameGapCount: number;
  frameGapTotalMs: number;
  frameGapMaxMs: number;
  reactCommitCount: number;
  reactCommitTotalMs: number;
  reactCommitMaxMs: number;
  interactionsStarted: number;
  interactionsCommitted: number;
  interactionsCancelled: number;
  nextPaintCount: number;
  nextPaintTotalMs: number;
  nextPaintMaxMs: number;
  nextPaintHistogram: Uint16Array;
  startToNextPaintCount: number;
  startToNextPaintTotalMs: number;
  startToNextPaintMaxMs: number;
  startToNextPaintHistogram: Uint16Array;
  endToNextPaintCount: number;
  endToNextPaintTotalMs: number;
  endToNextPaintMaxMs: number;
  endToNextPaintHistogram: Uint16Array;
}

function emptyWindow(): MutableTelemetryWindow {
  return {
    longTaskCount: 0,
    longTaskTotalMs: 0,
    longTaskMaxMs: 0,
    observedFrames: 0,
    frameGapCount: 0,
    frameGapTotalMs: 0,
    frameGapMaxMs: 0,
    reactCommitCount: 0,
    reactCommitTotalMs: 0,
    reactCommitMaxMs: 0,
    interactionsStarted: 0,
    interactionsCommitted: 0,
    interactionsCancelled: 0,
    nextPaintCount: 0,
    nextPaintTotalMs: 0,
    nextPaintMaxMs: 0,
    nextPaintHistogram: new Uint16Array(NEXT_PAINT_BUCKET_UPPER_MS.length + 1),
    startToNextPaintCount: 0,
    startToNextPaintTotalMs: 0,
    startToNextPaintMaxMs: 0,
    startToNextPaintHistogram: new Uint16Array(NEXT_PAINT_BUCKET_UPPER_MS.length + 1),
    endToNextPaintCount: 0,
    endToNextPaintTotalMs: 0,
    endToNextPaintMaxMs: 0,
    endToNextPaintHistogram: new Uint16Array(NEXT_PAINT_BUCKET_UPPER_MS.length + 1),
  };
}

function histogramP95Ms(
  histogram: Uint16Array,
  sampleCount: number,
  overflowValueMs: number,
): number {
  if (sampleCount <= 0) {
    return 0;
  }
  const rank = Math.max(1, Math.ceil(sampleCount * 0.95));
  let cumulative = 0;
  for (let index = 0; index < histogram.length; index += 1) {
    cumulative += histogram[index] ?? 0;
    if (cumulative < rank) {
      continue;
    }
    return index < NEXT_PAINT_BUCKET_UPPER_MS.length
      ? Math.min(NEXT_PAINT_BUCKET_UPPER_MS[index], overflowValueMs)
      : overflowValueMs;
  }
  return overflowValueMs;
}

export function clampBrowserPerformanceSampleIntervalMs(intervalMs: number): number {
  if (!Number.isFinite(intervalMs)) {
    return MIN_SAMPLE_INTERVAL_MS;
  }
  return Math.min(
    MAX_SAMPLE_INTERVAL_MS,
    Math.max(MIN_SAMPLE_INTERVAL_MS, intervalMs),
  );
}

let subscriberCount = 0;
let currentWindow = emptyWindow();
let windowStartedAtMs = 0;
let lastFrameAtMs: number | null = null;
let frameRequestId: number | null = null;
let reportTimerId: number | null = null;
let longTaskObserver: PerformanceObserver | null = null;
let reportInFlight = false;
let collectorGeneration = 0;
const activeInteractions = new Set<string>();
const nextPaintFrameIds = new Set<number>();

function observeFrame(nowMs: number): void {
  if (lastFrameAtMs !== null) {
    const intervalMs = Math.max(0, nowMs - lastFrameAtMs);
    currentWindow.observedFrames += 1;
    if (intervalMs > FRAME_GAP_THRESHOLD_MS) {
      currentWindow.frameGapCount += 1;
      currentWindow.frameGapTotalMs += intervalMs;
      currentWindow.frameGapMaxMs = Math.max(currentWindow.frameGapMaxMs, intervalMs);
    }
  }
  lastFrameAtMs = nowMs;
  frameRequestId = window.requestAnimationFrame(observeFrame);
}

function takeSample(nowMs: number): BrowserPerformanceSample {
  const aggregate = currentWindow;
  currentWindow = emptyWindow();
  const intervalMs = clampBrowserPerformanceSampleIntervalMs(nowMs - windowStartedAtMs);
  windowStartedAtMs = nowMs;
  return {
    schemaVersion: 1,
    browserTimeOriginMs: window.performance.timeOrigin,
    browserNowMs: nowMs,
    intervalMs,
    longTasks: {
      count: aggregate.longTaskCount,
      totalMs: aggregate.longTaskTotalMs,
      maxMs: aggregate.longTaskMaxMs,
    },
    frameGaps: {
      observedFrames: aggregate.observedFrames,
      count: aggregate.frameGapCount,
      totalMs: aggregate.frameGapTotalMs,
      maxMs: aggregate.frameGapMaxMs,
    },
    reactCommits: {
      count: aggregate.reactCommitCount,
      totalMs: aggregate.reactCommitTotalMs,
      maxMs: aggregate.reactCommitMaxMs,
    },
    interactions: {
      started: aggregate.interactionsStarted,
      committed: aggregate.interactionsCommitted,
      cancelled: aggregate.interactionsCancelled,
      nextPaintCount: aggregate.nextPaintCount,
      nextPaintTotalMs: aggregate.nextPaintTotalMs,
      nextPaintMaxMs: aggregate.nextPaintMaxMs,
      nextPaintP95Ms: histogramP95Ms(
        aggregate.nextPaintHistogram,
        aggregate.nextPaintCount,
        aggregate.nextPaintMaxMs,
      ),
      startToNextPaint: {
        count: aggregate.startToNextPaintCount,
        totalMs: aggregate.startToNextPaintTotalMs,
        maxMs: aggregate.startToNextPaintMaxMs,
        p95Ms: histogramP95Ms(
          aggregate.startToNextPaintHistogram,
          aggregate.startToNextPaintCount,
          aggregate.startToNextPaintMaxMs,
        ),
      },
      endToNextPaint: {
        count: aggregate.endToNextPaintCount,
        totalMs: aggregate.endToNextPaintTotalMs,
        maxMs: aggregate.endToNextPaintMaxMs,
        p95Ms: histogramP95Ms(
          aggregate.endToNextPaintHistogram,
          aggregate.endToNextPaintCount,
          aggregate.endToNextPaintMaxMs,
        ),
      },
    },
    rpc: takeHoustonRpcTelemetrySnapshot(),
  };
}

function reportWindow(): void {
  if (subscriberCount === 0 || reportInFlight) {
    return;
  }
  const sample = takeSample(window.performance.now());
  const generation = collectorGeneration;
  reportInFlight = true;
  void connectHoustonApi()
    .then((api) => api?.reportBrowserPerformanceSample(sample))
    .catch(() => undefined)
    .finally(() => {
      if (collectorGeneration === generation) {
        reportInFlight = false;
      }
    });
}

function handleVisibilityChange(): void {
  // A suspended/hidden page is not a rendering stall. Reset the frame clock
  // so the first visible frame does not report the entire hidden interval.
  lastFrameAtMs = null;
}

function startSingleton(): void {
  collectorGeneration += 1;
  currentWindow = emptyWindow();
  activeInteractions.clear();
  windowStartedAtMs = window.performance.now();
  lastFrameAtMs = null;
  frameRequestId = window.requestAnimationFrame(observeFrame);
  reportTimerId = window.setInterval(reportWindow, SAMPLE_INTERVAL_MS);
  document.addEventListener('visibilitychange', handleVisibilityChange);

  if (
    typeof PerformanceObserver !== 'undefined'
    && PerformanceObserver.supportedEntryTypes?.includes('longtask')
  ) {
    longTaskObserver = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        const durationMs = Math.max(0, entry.duration);
        currentWindow.longTaskCount += 1;
        currentWindow.longTaskTotalMs += durationMs;
        currentWindow.longTaskMaxMs = Math.max(currentWindow.longTaskMaxMs, durationMs);
      }
    });
    try {
      longTaskObserver.observe({ type: 'longtask', buffered: true });
    } catch {
      longTaskObserver.disconnect();
      longTaskObserver = null;
    }
  }
}

function stopSingleton(): void {
  collectorGeneration += 1;
  if (frameRequestId !== null) {
    window.cancelAnimationFrame(frameRequestId);
    frameRequestId = null;
  }
  if (reportTimerId !== null) {
    window.clearInterval(reportTimerId);
    reportTimerId = null;
  }
  for (const paintFrameId of nextPaintFrameIds) {
    window.cancelAnimationFrame(paintFrameId);
  }
  nextPaintFrameIds.clear();
  longTaskObserver?.disconnect();
  longTaskObserver = null;
  document.removeEventListener('visibilitychange', handleVisibilityChange);
  activeInteractions.clear();
  lastFrameAtMs = null;
  reportInFlight = false;
}

/** Start the singleton collector and return a reference-counted teardown. */
export function startBrowserPerformanceTelemetry(): () => void {
  subscriberCount += 1;
  if (subscriberCount === 1) {
    startSingleton();
  }
  let stopped = false;
  return () => {
    if (stopped) {
      return;
    }
    stopped = true;
    subscriberCount = Math.max(0, subscriberCount - 1);
    if (subscriberCount === 0) {
      stopSingleton();
    }
  };
}

/** Aggregate React commit cost without retaining component or interaction detail. */
export function recordReactCommit(actualDurationMs: number): void {
  if (
    subscriberCount === 0
    || !Number.isFinite(actualDurationMs)
    || actualDurationMs < 0
  ) {
    return;
  }
  currentWindow.reactCommitCount += 1;
  currentWindow.reactCommitTotalMs += actualDurationMs;
  currentWindow.reactCommitMaxMs = Math.max(currentWindow.reactCommitMaxMs, actualDurationMs);
}

/** Record one gesture boundary; pointer movement is deliberately never sampled. */
export function markBrowserInteractionStart(interactionId: string, _type: string): void {
  if (subscriberCount === 0 || !interactionId || activeInteractions.has(interactionId)) {
    return;
  }
  if (activeInteractions.size >= MAX_ACTIVE_INTERACTIONS) {
    const oldestId = activeInteractions.values().next().value as string | undefined;
    if (oldestId) {
      activeInteractions.delete(oldestId);
      currentWindow.interactionsCancelled += 1;
    }
  }
  activeInteractions.add(interactionId);
  currentWindow.interactionsStarted += 1;
  scheduleNextPaintMeasurement(window.performance.now(), 'start');
}

/** Record completion/cancellation and aggregate latency to the next animation frame. */
export function markBrowserInteractionEnd(
  interactionId: string,
  outcome: InteractionOutcome,
): void {
  if (subscriberCount === 0 || !activeInteractions.delete(interactionId)) {
    return;
  }
  if (outcome === 'commit') {
    currentWindow.interactionsCommitted += 1;
  } else {
    currentWindow.interactionsCancelled += 1;
  }
  scheduleNextPaintMeasurement(window.performance.now(), 'end');
}

function scheduleNextPaintMeasurement(
  measuredFromMs: number,
  phase: InteractionPaintPhase,
): void {
  const frameId = window.requestAnimationFrame((paintAtMs) => {
    nextPaintFrameIds.delete(frameId);
    if (subscriberCount === 0) {
      return;
    }
    const latencyMs = Math.max(0, paintAtMs - measuredFromMs);
    currentWindow.nextPaintCount += 1;
    currentWindow.nextPaintTotalMs += latencyMs;
    currentWindow.nextPaintMaxMs = Math.max(currentWindow.nextPaintMaxMs, latencyMs);
    const bucketIndex = NEXT_PAINT_BUCKET_UPPER_MS.findIndex((upperMs) => latencyMs <= upperMs);
    const resolvedBucketIndex = bucketIndex >= 0 ? bucketIndex : NEXT_PAINT_BUCKET_UPPER_MS.length;
    currentWindow.nextPaintHistogram[resolvedBucketIndex] =
      (currentWindow.nextPaintHistogram[resolvedBucketIndex] ?? 0) + 1;
    if (phase === 'start') {
      currentWindow.startToNextPaintCount += 1;
      currentWindow.startToNextPaintTotalMs += latencyMs;
      currentWindow.startToNextPaintMaxMs = Math.max(currentWindow.startToNextPaintMaxMs, latencyMs);
      currentWindow.startToNextPaintHistogram[resolvedBucketIndex] =
        (currentWindow.startToNextPaintHistogram[resolvedBucketIndex] ?? 0) + 1;
    } else {
      currentWindow.endToNextPaintCount += 1;
      currentWindow.endToNextPaintTotalMs += latencyMs;
      currentWindow.endToNextPaintMaxMs = Math.max(currentWindow.endToNextPaintMaxMs, latencyMs);
      currentWindow.endToNextPaintHistogram[resolvedBucketIndex] =
        (currentWindow.endToNextPaintHistogram[resolvedBucketIndex] ?? 0) + 1;
    }
  });
  nextPaintFrameIds.add(frameId);
}
