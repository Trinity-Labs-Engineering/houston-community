import { potValueFormatter } from '../../../../lib/potValueDisplay';
import { useControlDoubleTap } from './useControlDoubleTap';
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

interface KnobControlProps {
  value: number;
  defaultValue?: number;
  onChange: (value: number) => void;
  previewIntervalMs?: number;
  onPreview?: (value: number, interactionId: string, sequence: number) => void;
  registerExternalPreview?: (handler: ((value: number) => void) | null) => void;
  min?: number;
  max?: number;
  step?: number;
  logarithmic?: boolean;
  label: string;
  color?: string;
  labelColor?: string;
  markerColor?: string;
  size?: number;
  showDetails?: boolean;
  showValue?: boolean;
  valueFormatter?: (value: number) => string;
  resetOnDoubleClick?: boolean;
}

const MARKER_COUNT = 16;
const SWEEP_START = -135;
const SWEEP_ARC = 270;
// Keep audible drag updates smooth without letting high-frequency pointer events
// turn into an unbounded stream of runtime RPC notifications.
const CONTROL_PREVIEW_INTERVAL_MS = 20;
let controlInteractionSequence = 0;

function nextControlInteractionId(): string {
  controlInteractionSequence += 1;
  return `control-${Date.now()}-${controlInteractionSequence}`;
}

function clampValue(value: number, min: number, max: number) {
  const low = Math.min(min, max);
  const high = Math.max(min, max);
  return Math.max(low, Math.min(high, value));
}

function applyStep(value: number, min: number, max: number, step?: number) {
  if (!step || !Number.isFinite(step) || step <= 0) {
    return clampValue(value, min, max);
  }
  const low = Math.min(min, max);
  const steppedIndex = Math.round((clampValue(value, min, max) - low) / step);
  return clampValue(low + (steppedIndex * step), min, max);
}

function polarPoint(cx: number, cy: number, radius: number, angleDegrees: number) {
  const angleRadians = (angleDegrees - 90) * (Math.PI / 180);
  return {
    x: cx + radius * Math.cos(angleRadians),
    y: cy + radius * Math.sin(angleRadians),
  };
}

function hexToRgba(hex: string, alpha: number) {
  const normalised = hex.replace('#', '').trim();
  if (normalised.length !== 6) {
    return `rgba(255,255,255,${alpha})`;
  }

  const red = Number.parseInt(normalised.slice(0, 2), 16);
  const green = Number.parseInt(normalised.slice(2, 4), 16);
  const blue = Number.parseInt(normalised.slice(4, 6), 16);
  return `rgba(${red}, ${green}, ${blue}, ${alpha})`;
}

export function KnobControl({
  value,
  onChange,
  onPreview,
  previewIntervalMs = CONTROL_PREVIEW_INTERVAL_MS,
  registerExternalPreview,
  min = 0,
  max = 1,
  step,
  logarithmic = false,
  label,
  color = '#ffffff',
  labelColor = '#efe2c7',
  markerColor = '#f2e3c5',
  size = 80,
  showDetails = true,
  showValue = false,
  valueFormatter,
  resetOnDoubleClick = false,
  defaultValue,
}: KnobControlProps) {
  const [isDragging, setIsDragging] = useState(false);
  const [previewValue, setPreviewValue] = useState(value);
  const [hasExternalPreview, setHasExternalPreview] = useState(false);
  const hasExternalPreviewRef = useRef(false);
  const startYRef = useRef(0);
  const startValueRef = useRef(0);
  const restoreValueRef = useRef(applyStep(value, min, max, step));
  const pointerIdRef = useRef<number | null>(null);
  const latestClientYRef = useRef(0);
  const frameIdRef = useRef<number | null>(null);
  const previewTimerRef = useRef<number | null>(null);
  const lastRenderedValueRef = useRef(value);
  const lastEmittedValueRef = useRef(value);
  const lastEmittedAtRef = useRef(Number.NEGATIVE_INFINITY);
  const interactionIdRef = useRef('');
  const interactionSequenceRef = useRef(0);
  const previewSentRef = useRef(false);
  const onChangeRef = useRef(onChange);
  const onPreviewRef = useRef(onPreview);

  useEffect(() => {
    onChangeRef.current = onChange;
    onPreviewRef.current = onPreview;
  }, [onChange, onPreview]);

  useEffect(() => {
    if (!isDragging) {
      hasExternalPreviewRef.current = false;
      setHasExternalPreview(false);
      setPreviewValue(value);
      lastRenderedValueRef.current = value;
      lastEmittedValueRef.current = value;
      restoreValueRef.current = applyStep(value, min, max, step);
    }
  }, [isDragging, max, min, step, value]);

  useEffect(() => {
    if (!registerExternalPreview) {
      return undefined;
    }
    registerExternalPreview((nextValue) => {
      if (pointerIdRef.current !== null) {
        return;
      }
      const next = applyStep(nextValue, min, max, step);
      if (hasExternalPreviewRef.current && next === lastRenderedValueRef.current) {
        return;
      }
      hasExternalPreviewRef.current = true;
      lastRenderedValueRef.current = next;
      setPreviewValue(next);
      setHasExternalPreview(true);
    });
    return () => registerExternalPreview(null);
  }, [max, min, registerExternalPreview, step]);

  useEffect(() => () => {
    if (frameIdRef.current !== null) {
      window.cancelAnimationFrame(frameIdRef.current);
    }
    if (previewTimerRef.current !== null) {
      window.clearTimeout(previewTimerRef.current);
    }
    if (
      pointerIdRef.current !== null
      && onPreviewRef.current
      && previewSentRef.current
    ) {
      onChangeRef.current(restoreValueRef.current);
    }
    if (!resetOnDoubleClick || pointerIdRef.current !== null) {
      markBrowserInteractionEnd(interactionIdRef.current, 'cancel');
    }
  }, []);

  const dispatchLatestPreview = useCallback(() => {
    previewTimerRef.current = null;
    const preview = onPreviewRef.current;
    const nextValue = lastRenderedValueRef.current;
    if (
      !preview
      || pointerIdRef.current === null
      || nextValue === lastEmittedValueRef.current
    ) {
      return;
    }
    lastEmittedValueRef.current = nextValue;
    lastEmittedAtRef.current = window.performance.now();
    interactionSequenceRef.current += 1;
    previewSentRef.current = true;
    preview(nextValue, interactionIdRef.current, interactionSequenceRef.current);
  }, []);

  const applyLatestPointer = useCallback((previewEnabled = true) => {
    const deltaY = startYRef.current - latestClientYRef.current;
    const nextValue = deltaY === 0 ? startValueRef.current : applyStep(controlValue(controlPosition(startValueRef.current, min, max, logarithmic) + deltaY / 200, min, max, logarithmic), min, max, step);
    if (nextValue !== lastRenderedValueRef.current) {
      lastRenderedValueRef.current = nextValue;
      setPreviewValue(nextValue);
    }
    if (!previewEnabled || !onPreviewRef.current || nextValue === lastEmittedValueRef.current) {
      return;
    }
    const elapsed = window.performance.now() - lastEmittedAtRef.current;
    if (elapsed >= previewIntervalMs) {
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
        Math.max(0, previewIntervalMs - elapsed),
      );
    }
  }, [dispatchLatestPreview, logarithmic, max, min, previewIntervalMs, step]);

  const schedulePointerFrame = useCallback(() => {
    if (frameIdRef.current !== null) {
      return;
    }
    frameIdRef.current = window.requestAnimationFrame(() => {
      frameIdRef.current = null;
      applyLatestPointer();
    });
  }, [applyLatestPointer]);

  const renderedValue = isDragging || hasExternalPreview ? previewValue : value;
  const normalisedValue = controlPosition(renderedValue, min, max, logarithmic);
  const rotation = -135 + (normalisedValue * 270);
  const activeMarker = Math.round(normalisedValue * (MARKER_COUNT - 1));

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (
      pointerIdRef.current !== null
      || !event.isPrimary
      || (event.pointerType === 'mouse' && event.button !== 0)
    ) {
      return;
    }
    setIsDragging(true);
    startYRef.current = event.clientY;
    latestClientYRef.current = event.clientY;
    startValueRef.current = renderedValue;
    restoreValueRef.current = applyStep(value, min, max, step);
    lastRenderedValueRef.current = renderedValue;
    lastEmittedValueRef.current = renderedValue;
    lastEmittedAtRef.current = Number.NEGATIVE_INFINITY;
    interactionIdRef.current = nextControlInteractionId();
    interactionSequenceRef.current = 0;
    previewSentRef.current = false;
    hasExternalPreviewRef.current = false;
    setHasExternalPreview(false);
    event.preventDefault();
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      setIsDragging(false);
      return;
    }
    pointerIdRef.current = event.pointerId;
    markBrowserInteractionStart(interactionIdRef.current, 'virtual-knob');
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (pointerIdRef.current !== null) {
      return;
    }
    const low = Math.min(min, max);
    const high = Math.max(min, max);
    const increment = step && Number.isFinite(step) && step > 0 ? step : (high - low) / 100;
    let nextValue: number | null = null;
    if (event.key === 'ArrowUp' || event.key === 'ArrowRight') {
      nextValue = renderedValue + increment;
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowLeft') {
      nextValue = renderedValue - increment;
    } else if (event.key === 'PageUp') {
      nextValue = renderedValue + (increment * 10);
    } else if (event.key === 'PageDown') {
      nextValue = renderedValue - (increment * 10);
    } else if (event.key === 'Home') {
      nextValue = low;
    } else if (event.key === 'End') {
      nextValue = high;
    }
    if (nextValue === null) {
      return;
    }
    event.preventDefault();
    const next = applyStep(nextValue, min, max, step);
    hasExternalPreviewRef.current = false;
    setHasExternalPreview(false);
    lastRenderedValueRef.current = next;
    setPreviewValue(next);
    if (next === renderedValue) {
      return;
    }
    const interactionId = nextControlInteractionId();
    markBrowserInteractionStart(interactionId, 'virtual-knob-keyboard');
    onChangeRef.current(next);
    markBrowserInteractionEnd(interactionId, 'commit');
  };

  const resetToDefault = () => {
    if (pointerIdRef.current !== null) {
      return;
    }
    const middleValue = applyStep(defaultValue ?? (min + max) / 2, min, max, step);
    hasExternalPreviewRef.current = true;
    setHasExternalPreview(true);
    lastRenderedValueRef.current = middleValue;
    lastEmittedValueRef.current = middleValue;
    setPreviewValue(middleValue);
    if (middleValue === renderedValue) {
      return;
    }
    const interactionId = nextControlInteractionId();
    markBrowserInteractionStart(interactionId, 'virtual-knob-reset');
    onChangeRef.current(middleValue);
    markBrowserInteractionEnd(interactionId, 'commit');
  };

  const finishPointer = (event: ReactPointerEvent<HTMLDivElement>, cancelled: boolean) => {
    if (pointerIdRef.current !== event.pointerId) {
      return;
    }
    latestClientYRef.current = event.clientY;
    if (frameIdRef.current !== null) {
      window.cancelAnimationFrame(frameIdRef.current);
      frameIdRef.current = null;
    }
    if (previewTimerRef.current !== null) {
      window.clearTimeout(previewTimerRef.current);
      previewTimerRef.current = null;
    }
    if (cancelled) {
      const restoredValue = restoreValueRef.current;
      if (onPreview && previewSentRef.current) {
        onChange(restoredValue);
      }
      lastEmittedValueRef.current = restoredValue;
      lastEmittedAtRef.current = window.performance.now();
      lastRenderedValueRef.current = restoredValue;
      setPreviewValue(restoredValue);
    } else {
      applyLatestPointer(false);
      if (lastRenderedValueRef.current !== restoreValueRef.current || lastRenderedValueRef.current !== lastEmittedValueRef.current) onChange(lastRenderedValueRef.current);
    }
    pointerIdRef.current = null;
    previewSentRef.current = false;
    setIsDragging(false);
    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch {
      // Capture may already have been released by cancellation/navigation.
    }
    markBrowserInteractionEnd(interactionIdRef.current, cancelled ? 'cancel' : 'commit');
  };

  const gestures = useControlDoubleTap({
    onPointerDown: handlePointerDown,
    onPointerMove: (event) => {
      if (pointerIdRef.current !== event.pointerId) return;
      event.preventDefault();
      latestClientYRef.current = event.clientY;
      schedulePointerFrame();
    },
    onPointerUp: (event) => finishPointer(event, false),
    onPointerCancel: (event) => finishPointer(event, true),
    onLostPointerCapture: (event) => finishPointer(event, true),
  }, resetToDefault, resetOnDoubleClick);

  const displayValue = (valueFormatter ?? potValueFormatter({ label, min, max }))(renderedValue);
  const accentGlow = hexToRgba(color, 0.32);
  const accentGlowSoft = hexToRgba(color, 0.16);
  const labelFontSize = Math.max(13, Math.min(18, size * 0.18));
  const labelWidth = size;

  return (
    <div data-no-swipe="true" className="flex flex-col items-center gap-2" style={{ width: labelWidth }}>
        <div
          className="relative cursor-ns-resize select-none"
          style={{ width: size, height: size, touchAction: 'none' }}
          role="slider"
          tabIndex={0}
          aria-label={label}
          aria-valuemin={Math.min(min, max)}
          aria-valuemax={Math.max(min, max)}
          aria-valuenow={renderedValue}
          aria-valuetext={displayValue}
          onKeyDown={handleKeyDown}
          {...gestures}
        >
        <svg
          className="absolute inset-0"
          viewBox="0 0 100 100"
          aria-hidden="true"
        >
          {Array.from({ length: MARKER_COUNT }, (_, index) => {
            const angle = SWEEP_START + ((SWEEP_ARC / (MARKER_COUNT - 1)) * index);
            const isMajorMarker = index % 4 === 0;
            const isActive = index <= activeMarker;
            const opacity = isActive ? 0.95 : 0.22;

            if (isMajorMarker) {
              const start = polarPoint(50, 50, 41, angle);
              const end = polarPoint(50, 50, 46, angle);
              return (
                <line
                  key={`marker-${index}`}
                  x1={start.x}
                  y1={start.y}
                  x2={end.x}
                  y2={end.y}
                  stroke={markerColor}
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  opacity={opacity}
                />
              );
            }

            const point = polarPoint(50, 50, 43.5, angle);
            return (
              <circle
                key={`marker-${index}`}
                cx={point.x}
                cy={point.y}
                r="1.55"
                fill={markerColor}
                opacity={opacity}
              />
            );
          })}
        </svg>

        <div
          className="absolute inset-0 rounded-full"
          style={{
            background: 'radial-gradient(circle at 38% 28%, rgba(255,255,255,0.12) 0%, rgba(255,255,255,0.04) 18%, rgba(6,8,14,0.96) 55%, rgba(0,0,0,1) 100%)',
            boxShadow: `0 ${Math.max(8, size * 0.14)}px ${Math.max(18, size * 0.26)}px rgba(0,0,0,0.52), inset 0 1px 0 rgba(255,255,255,0.06)`,
          }}
        >
          <div
            className="absolute rounded-full"
            style={{
              inset: Math.max(3, size * 0.08),
              border: `${Math.max(3, size * 0.06)}px solid ${color}`,
              boxShadow: `0 0 0 1px rgba(255,255,255,0.06), inset 0 1px 2px rgba(255,255,255,0.08), 0 0 ${Math.max(8, size * 0.18)}px ${accentGlowSoft}`,
            }}
          />
          <div
            className="absolute rounded-full"
            style={{
              inset: Math.max(10, size * 0.19),
              background: '#000000',
              border: '1px solid rgba(255,255,255,0.06)',
              boxShadow: 'inset 0 1px 1px rgba(255,255,255,0.05), inset 0 -6px 12px rgba(0,0,0,0.45)',
            }}
          />

          <div
            className="absolute top-1/2 left-1/2 origin-bottom"
            style={{
              width: Math.max(3, size * 0.045),
              height: size * 0.29,
              transform: `translate(-50%, -100%) rotate(${rotation}deg)`,
              transition: isDragging ? 'none' : 'transform 0.1s',
            }}
          >
            <div
              className="w-full h-full rounded-full"
              style={{
                background: `linear-gradient(180deg, rgba(255,255,255,0.28) 0%, ${color} 35%, ${color} 100%)`,
                boxShadow: `0 0 ${Math.max(8, size * 0.14)}px ${accentGlow}, inset 0 0 1px rgba(255,255,255,0.4)`,
              }}
            />
          </div>

          <div
            className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full"
            style={{
              width: Math.max(8, size * 0.13),
              height: Math.max(8, size * 0.13),
              background: '#000000',
              border: '1px solid rgba(255,255,255,0.1)',
              boxShadow: '0 0 0 1px rgba(0,0,0,0.5), inset 0 1px 2px rgba(255,255,255,0.08)',
            }}
          />
        </div>

        {isDragging ? (
          <div
            className="absolute inset-0 rounded-full blur-md opacity-60 animate-pulse"
            style={{ backgroundColor: accentGlow }}
          />
        ) : null}
      </div>

      {showDetails ? (
        <div className="text-center" style={{ width: labelWidth }}>
          <div
            className="font-semibold tracking-[0.18em] leading-tight truncate"
            style={{
              color: labelColor,
              fontSize: labelFontSize,
              textShadow: '0 1px 3px rgba(0,0,0,0.85)',
            }}
          >
            {label}
          </div>
          {showValue ? (
            <div
              className="mt-1 font-semibold"
              style={{
                color: labelColor,
                fontSize: Math.max(14, Math.min(20, size * 0.2)),
                textShadow: '0 1px 3px rgba(0,0,0,0.85)',
              }}
            >
              {displayValue}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
