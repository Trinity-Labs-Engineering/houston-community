import { useCallback, useEffect, useRef } from 'react';

export const EXPRESSION_AUDIBLE_INTERVAL_MS = 50;
export const EXPRESSION_IDLE_COMMIT_MS = 140;

export interface BoundedExpressionInteraction {
  interactionId: string;
  sequence: number;
}

export interface BoundedExpressionTarget<TEvent> {
  key: string;
  onPreview?: (
    value: number,
    event: TEvent,
    interaction: BoundedExpressionInteraction,
  ) => void;
  onAudiblePreview?: (
    value: number,
    event: TEvent,
    interaction: BoundedExpressionInteraction,
  ) => void;
  onCommit: (
    value: number,
    event: TEvent,
    interaction: BoundedExpressionInteraction,
  ) => void;
}

interface ExpressionSample<TEvent> {
  target: BoundedExpressionTarget<TEvent>;
  value: number;
  event: TEvent;
}

interface ActiveExpression<TEvent> {
  key: string;
  target: BoundedExpressionTarget<TEvent>;
  interactionId: string;
  sequence: number;
  lastValue: number | null;
  lastEvent: TEvent | null;
  lastAudibleAt: number;
  pendingAudible: ExpressionSample<TEvent> | null;
  audibleTimer: number | null;
  idleTimer: number | null;
}

let expressionInteractionSequence = 0;

function nextExpressionInteractionId(key: string): string {
  expressionInteractionSequence += 1;
  const safeKey = key.replace(/[^a-zA-Z0-9_-]+/g, '-');
  return `expression-${safeKey}-${Date.now()}-${expressionInteractionSequence}`;
}

/**
 * Coalesces a high-rate expression/MIDI source into one visual update per
 * animation frame, no more than one audible preview every 50 ms, and one
 * authoritative commit after the input has been idle for a bounded interval.
 *
 * Only the latest sample is retained. Changing targets commits the previous
 * target before accepting the next one, so a selected control cannot lose its
 * final value during navigation or view teardown.
 */
export function useBoundedExpressionControl<TEvent>() {
  const activeRef = useRef<ActiveExpression<TEvent> | null>(null);
  const latestRef = useRef<ExpressionSample<TEvent> | null>(null);
  const frameRef = useRef<number | null>(null);
  const disposedRef = useRef(false);

  const dispatchAudible = useCallback((
    active: ActiveExpression<TEvent>,
    sample: ExpressionSample<TEvent>,
    sequence: number,
  ) => {
    if (!sample.target.onAudiblePreview) {
      return;
    }
    active.lastAudibleAt = window.performance.now();
    sample.target.onAudiblePreview(sample.value, sample.event, {
      interactionId: active.interactionId,
      sequence,
    });
  }, []);

  const applyLatestFrame = useCallback(() => {
    frameRef.current = null;
    const sample = latestRef.current;
    latestRef.current = null;
    const active = activeRef.current;
    if (!sample || !active || sample.target.key !== active.key) {
      return;
    }

    active.target = sample.target;
    active.lastEvent = sample.event;
    if (active.lastValue === sample.value) {
      return;
    }

    active.lastValue = sample.value;
    active.sequence += 1;
    const sequence = active.sequence;
    sample.target.onPreview?.(sample.value, sample.event, {
      interactionId: active.interactionId,
      sequence,
    });

    if (!sample.target.onAudiblePreview) {
      return;
    }
    active.pendingAudible = sample;
    const now = window.performance.now();
    const remaining = EXPRESSION_AUDIBLE_INTERVAL_MS - (now - active.lastAudibleAt);
    if (remaining <= 0) {
      active.pendingAudible = null;
      if (active.audibleTimer !== null) {
        window.clearTimeout(active.audibleTimer);
        active.audibleTimer = null;
      }
      dispatchAudible(active, sample, sequence);
      return;
    }
    if (active.audibleTimer !== null) {
      return;
    }
    active.audibleTimer = window.setTimeout(() => {
      active.audibleTimer = null;
      const current = activeRef.current;
      const pending = active.pendingAudible;
      active.pendingAudible = null;
      if (!current || current !== active || !pending || pending.target.key !== active.key) {
        return;
      }
      dispatchAudible(active, pending, active.sequence);
    }, Math.max(0, remaining));
  }, [dispatchAudible]);

  const flush = useCallback(() => {
    const active = activeRef.current;
    if (!active) {
      latestRef.current = null;
      return;
    }

    if (frameRef.current !== null) {
      window.cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
      applyLatestFrame();
    }
    if (active.audibleTimer !== null) {
      window.clearTimeout(active.audibleTimer);
      active.audibleTimer = null;
    }
    if (active.idleTimer !== null) {
      window.clearTimeout(active.idleTimer);
      active.idleTimer = null;
    }
    active.pendingAudible = null;
    activeRef.current = null;

    if (active.lastValue === null || active.lastEvent === null) {
      return;
    }
    active.sequence += 1;
    active.target.onCommit(active.lastValue, active.lastEvent, {
      interactionId: active.interactionId,
      sequence: active.sequence,
    });
  }, [applyLatestFrame]);

  const push = useCallback((
    target: BoundedExpressionTarget<TEvent>,
    value: number,
    event: TEvent,
  ) => {
    if (disposedRef.current || !target.key || !Number.isFinite(value)) {
      return;
    }
    if (activeRef.current && activeRef.current.key !== target.key) {
      flush();
    }

    let active = activeRef.current;
    if (!active) {
      active = {
        key: target.key,
        target,
        interactionId: nextExpressionInteractionId(target.key),
        sequence: 0,
        lastValue: null,
        lastEvent: null,
        lastAudibleAt: Number.NEGATIVE_INFINITY,
        pendingAudible: null,
        audibleTimer: null,
        idleTimer: null,
      };
      activeRef.current = active;
    } else {
      active.target = target;
    }

    latestRef.current = { target, value, event };
    if (frameRef.current === null) {
      frameRef.current = window.requestAnimationFrame(applyLatestFrame);
    }
    if (active.idleTimer !== null) {
      window.clearTimeout(active.idleTimer);
    }
    active.idleTimer = window.setTimeout(flush, EXPRESSION_IDLE_COMMIT_MS);
  }, [applyLatestFrame, flush]);

  useEffect(() => {
    disposedRef.current = false;
    return () => {
      flush();
      disposedRef.current = true;
    };
  }, [flush]);

  return { push, flush };
}
