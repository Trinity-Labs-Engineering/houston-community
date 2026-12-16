import {
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import {
  markBrowserInteractionEnd,
  markBrowserInteractionStart,
} from '../../../../lib/performanceTelemetry';
import { controlPosition, controlValue } from '../../../../lib/controlScale';

export const FOCUS_PREVIEW_INTERVAL_MS = 50;
const POINTER_DRAG_THRESHOLD_PX = 4;
let interactionSequence = 0;

function nextInteractionId(prefix: string): string {
  interactionSequence += 1;
  return `${prefix}-${Date.now()}-${interactionSequence}`;
}

function clamp(value: number, min: number, max: number): number {
  const low = Math.min(min, max);
  const high = Math.max(min, max);
  return Math.max(low, Math.min(high, value));
}

interface BoundedVerticalControlOptions {
  value: number;
  min: number;
  max: number;
  step?: number;
  logarithmic?: boolean;
  orientation?: 'horizontal' | 'vertical';
  interactionPrefix?: string;
  onCommit: (value: number) => void;
  onPreview?: (value: number, interactionId: string, sequence: number) => void;
  registerExternalPreview?: (handler: ((value: number) => void) | null) => void;
}

function quantize(value: number, min: number, max: number, step?: number): number {
  const bounded = clamp(value, min, max);
  if (!step || !Number.isFinite(step) || step <= 0) {
    return bounded;
  }
  const low = Math.min(min, max);
  return clamp(low + (Math.round((bounded - low) / step) * step), min, max);
}

/**
 * Bounded Pointer Events gesture used by virtual-pedal faders.
 *
 * Motion only updates this control's local preview once per animation frame.
 * Audible previews are latest-value and limited to 20 Hz; authoritative state
 * is committed exactly once when capture ends normally. A cancelled gesture
 * commits the starting value only when a preview may already be audible.
 */
export function useBoundedVerticalControl({
  value,
  min,
  max,
  step,
  logarithmic = false,
  orientation = 'vertical',
  interactionPrefix = 'fader',
  onCommit,
  onPreview,
  registerExternalPreview,
}: BoundedVerticalControlOptions) {
  const [isDragging, setIsDragging] = useState(false);
  const [previewValue, setPreviewValue] = useState(() => clamp(value, min, max));
  const [hasExternalPreview, setHasExternalPreview] = useState(false);
  const hasExternalPreviewRef = useRef(false);
  const pointerIdRef = useRef<number | null>(null);
  const startPositionRef = useRef(0);
  const latestPositionRef = useRef(0);
  const startValueRef = useRef(clamp(value, min, max));
  const renderedValueRef = useRef(clamp(value, min, max));
  const lastPreviewValueRef = useRef(clamp(value, min, max));
  const lastPreviewAtRef = useRef(Number.NEGATIVE_INFINITY);
  const interactionIdRef = useRef('');
  const sequenceRef = useRef(0);
  const frameIdRef = useRef<number | null>(null);
  const previewTimerRef = useRef<number | null>(null);
  const previewSentRef = useRef(false);
  const onCommitRef = useRef(onCommit);
  const onPreviewRef = useRef(onPreview);

  useEffect(() => {
    onCommitRef.current = onCommit;
    onPreviewRef.current = onPreview;
  }, [onCommit, onPreview]);

  useEffect(() => {
    if (pointerIdRef.current !== null) {
      return;
    }
    const nextValue = clamp(value, min, max);
    hasExternalPreviewRef.current = false;
    setHasExternalPreview(false);
    renderedValueRef.current = nextValue;
    lastPreviewValueRef.current = nextValue;
    setPreviewValue(nextValue);
  }, [max, min, value]);

  useEffect(() => {
    if (!registerExternalPreview) {
      return undefined;
    }
    registerExternalPreview((nextValue) => {
      if (pointerIdRef.current !== null) {
        return;
      }
      const next = quantize(nextValue, min, max, step);
      if (hasExternalPreviewRef.current && next === renderedValueRef.current) {
        return;
      }
      hasExternalPreviewRef.current = true;
      renderedValueRef.current = next;
      setPreviewValue(next);
      setHasExternalPreview(true);
    });
    return () => registerExternalPreview(null);
  }, [max, min, registerExternalPreview, step]);

  const dispatchLatestPreview = useCallback(() => {
    previewTimerRef.current = null;
    const preview = onPreviewRef.current;
    const nextValue = renderedValueRef.current;
    if (!preview || pointerIdRef.current === null || nextValue === lastPreviewValueRef.current) {
      return;
    }
    lastPreviewValueRef.current = nextValue;
    lastPreviewAtRef.current = window.performance.now();
    sequenceRef.current += 1;
    previewSentRef.current = true;
    preview(nextValue, interactionIdRef.current, sequenceRef.current);
  }, []);

  const applyLatestPointer = useCallback((previewEnabled = true) => {
    const rawDelta = (startPositionRef.current - latestPositionRef.current) * (orientation === 'horizontal' ? -1 : 1);
    const effectiveDelta = Math.abs(rawDelta) <= POINTER_DRAG_THRESHOLD_PX
      ? 0
      : rawDelta - (Math.sign(rawDelta) * POINTER_DRAG_THRESHOLD_PX);
    const nextValue = effectiveDelta === 0 ? startValueRef.current : quantize(
      controlValue(controlPosition(startValueRef.current, min, max, logarithmic) + effectiveDelta / 200, min, max, logarithmic),
      min,
      max,
      step,
    );
    if (nextValue !== renderedValueRef.current) {
      renderedValueRef.current = nextValue;
      setPreviewValue(nextValue);
    }

    if (!previewEnabled || !onPreviewRef.current || nextValue === lastPreviewValueRef.current) {
      return;
    }
    const elapsed = window.performance.now() - lastPreviewAtRef.current;
    if (elapsed >= FOCUS_PREVIEW_INTERVAL_MS) {
      if (previewTimerRef.current !== null) {
        window.clearTimeout(previewTimerRef.current);
        previewTimerRef.current = null;
      }
      dispatchLatestPreview();
      return;
    }
    if (previewTimerRef.current === null) {
      previewTimerRef.current = window.setTimeout(
        dispatchLatestPreview,
        Math.max(0, FOCUS_PREVIEW_INTERVAL_MS - elapsed),
      );
    }
  }, [dispatchLatestPreview, logarithmic, max, min, orientation, step]);

  const schedulePointerFrame = useCallback(() => {
    if (frameIdRef.current !== null) {
      return;
    }
    frameIdRef.current = window.requestAnimationFrame(() => {
      frameIdRef.current = null;
      applyLatestPointer();
    });
  }, [applyLatestPointer]);

  const onPointerDown = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (
      pointerIdRef.current !== null
      || !event.isPrimary
      || (event.pointerType === 'mouse' && event.button !== 0)
    ) {
      return;
    }
    event.preventDefault();
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      return;
    }
    const currentValue = clamp(value, min, max);
    pointerIdRef.current = event.pointerId;
    startPositionRef.current = orientation === 'horizontal' ? event.clientX : event.clientY;
    latestPositionRef.current = startPositionRef.current;
    startValueRef.current = currentValue;
    renderedValueRef.current = currentValue;
    lastPreviewValueRef.current = currentValue;
    lastPreviewAtRef.current = Number.NEGATIVE_INFINITY;
    interactionIdRef.current = nextInteractionId(interactionPrefix);
    sequenceRef.current = 0;
    previewSentRef.current = false;
    hasExternalPreviewRef.current = false;
    setHasExternalPreview(false);
    setPreviewValue(currentValue);
    setIsDragging(true);
    markBrowserInteractionStart(interactionIdRef.current, interactionPrefix);
  }, [interactionPrefix, max, min, orientation, value]);

  const onKeyDown = useCallback((event: ReactKeyboardEvent<HTMLElement>) => {
    if (pointerIdRef.current !== null) {
      return;
    }
    const low = Math.min(min, max);
    const high = Math.max(min, max);
    const increment = step && Number.isFinite(step) && step > 0 ? step : (high - low) / 100;
    const currentValue = hasExternalPreviewRef.current ? renderedValueRef.current : clamp(value, min, max);
    let nextValue: number | null = null;
    if (event.key === 'ArrowUp' || event.key === 'ArrowRight') {
      nextValue = currentValue + increment;
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowLeft') {
      nextValue = currentValue - increment;
    } else if (event.key === 'PageUp') {
      nextValue = currentValue + (increment * 10);
    } else if (event.key === 'PageDown') {
      nextValue = currentValue - (increment * 10);
    } else if (event.key === 'Home') {
      nextValue = low;
    } else if (event.key === 'End') {
      nextValue = high;
    }
    if (nextValue === null) {
      return;
    }
    event.preventDefault();
    const next = quantize(nextValue, min, max, step);
    // Retain the keyboard-adjusted value until its committed parent value is
    // returned. This also lets consecutive key presses build on each other.
    hasExternalPreviewRef.current = true;
    setHasExternalPreview(true);
    renderedValueRef.current = next;
    setPreviewValue(next);
    if (next === currentValue) {
      return;
    }
    const interactionId = nextInteractionId(`${interactionPrefix}-keyboard`);
    markBrowserInteractionStart(interactionId, `${interactionPrefix}-keyboard`);
    onCommitRef.current(next);
    markBrowserInteractionEnd(interactionId, 'commit');
  }, [interactionPrefix, max, min, step, value]);

  const onPointerMove = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (pointerIdRef.current !== event.pointerId) {
      return;
    }
    event.preventDefault();
    latestPositionRef.current = orientation === 'horizontal' ? event.clientX : event.clientY;
    schedulePointerFrame();
  }, [orientation, schedulePointerFrame]);

  const finishPointer = useCallback((event: ReactPointerEvent<HTMLDivElement>, cancelled: boolean) => {
    if (pointerIdRef.current !== event.pointerId) {
      return;
    }
    latestPositionRef.current = orientation === 'horizontal' ? event.clientX : event.clientY;
    if (frameIdRef.current !== null) {
      window.cancelAnimationFrame(frameIdRef.current);
      frameIdRef.current = null;
    }
    if (previewTimerRef.current !== null) {
      window.clearTimeout(previewTimerRef.current);
      previewTimerRef.current = null;
    }
    if (!cancelled) {
      applyLatestPointer(false);
    }

    const finalValue = cancelled ? startValueRef.current : renderedValueRef.current;
    const mustRestorePreview = previewSentRef.current && (cancelled || finalValue !== lastPreviewValueRef.current);
    pointerIdRef.current = null;
    previewSentRef.current = false;
    renderedValueRef.current = finalValue;
    lastPreviewValueRef.current = finalValue;
    setPreviewValue(finalValue);
    setIsDragging(false);
    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch {
      // Capture may already have been released by cancellation/navigation.
    }

    const valueChanged = finalValue !== startValueRef.current;
    if ((!cancelled && valueChanged) || mustRestorePreview) {
      onCommitRef.current(finalValue);
    }
    markBrowserInteractionEnd(interactionIdRef.current, cancelled ? 'cancel' : 'commit');
  }, [applyLatestPointer, orientation]);

  useEffect(() => () => {
    if (frameIdRef.current !== null) {
      window.cancelAnimationFrame(frameIdRef.current);
    }
    if (previewTimerRef.current !== null) {
      window.clearTimeout(previewTimerRef.current);
    }
    if (pointerIdRef.current !== null && previewSentRef.current) {
      onCommitRef.current(startValueRef.current);
    }
    if (pointerIdRef.current !== null) {
      markBrowserInteractionEnd(interactionIdRef.current, 'cancel');
    }
    pointerIdRef.current = null;
  }, []);

  return {
    isDragging,
    resetValue: (requestedValue: number) => {
      if (pointerIdRef.current !== null) return;
      const next = quantize(requestedValue, min, max, step);
      const previous = hasExternalPreviewRef.current ? renderedValueRef.current : value;
      hasExternalPreviewRef.current = true;
      setHasExternalPreview(true);
      renderedValueRef.current = next;
      lastPreviewValueRef.current = next;
      setPreviewValue(next);
      if (next !== previous) onCommitRef.current(next);
    },
    renderedValue: isDragging || hasExternalPreview ? previewValue : value,
    keyboardProps: {
      tabIndex: 0,
      onKeyDown,
    },
    pointerProps: {
      onPointerDown,
      onPointerMove,
      onPointerUp: (event: ReactPointerEvent<HTMLDivElement>) => finishPointer(event, false),
      onPointerCancel: (event: ReactPointerEvent<HTMLDivElement>) => finishPointer(event, true),
      onLostPointerCapture: (event: ReactPointerEvent<HTMLDivElement>) => finishPointer(event, true),
    },
  };
}
