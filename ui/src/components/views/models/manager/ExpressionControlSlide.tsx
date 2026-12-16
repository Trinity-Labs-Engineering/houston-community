import { ExpressionCalibration } from './ExpressionCalibration';
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { ChevronLeft, ChevronRight, GripVertical, Power } from 'lucide-react';
import {
  connectHoustonApi,
  type ExpressionRuntimeEvent,
  type HoustonApi,
} from '../../../../lib/houstonApi';
import {
  EXPRESSION_CURVE_OPTIONS,
  EXPRESSION_SMOOTHING_MAX_MS,
  EXPRESSION_SMOOTHING_MIN_MS,
  EXPRESSION_VALUE_MAX,
  EXPRESSION_VALUE_MIN,
  loadExpressionControlConfig,
  saveExpressionControlConfig,
  processExpressionValue,
  sanitiseExpressionControlConfig,
  type ExpressionControlConfig,
  type ExpressionPedalConfig,
} from '../../../../lib/expressionControlConfig';
import { SettingsSlider } from './SettingsSlider';
import './expressionSettings.css';

interface ExpressionRuntimeSnapshot {
  rawValue: number | null;
  averagedValue: number | null;
  sampleCount: number;
  jitter: number;
  lastSeenAt: number | null;
  line: string;
}

interface ExpressionSample {
  timeMs: number;
  value: number;
}

type ExpressionPedalIndex = 0 | 1;
type ExpressionRuntimeSnapshots = [ExpressionRuntimeSnapshot, ExpressionRuntimeSnapshot];

const EMPTY_RUNTIME: ExpressionRuntimeSnapshots = [
  { rawValue: null, averagedValue: null, sampleCount: 0, jitter: 0, lastSeenAt: null, line: '' },
  { rawValue: null, averagedValue: null, sampleCount: 0, jitter: 0, lastSeenAt: null, line: '' },
];

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function formatValue(value: number | null): string {
  return typeof value === 'number' && Number.isFinite(value) ? String(Math.round(value)) : '--';
}

function expressionSourceLabel(index: number): string {
  return String(index + 1);
}

function valuePercent(value: number | null): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return 0;
  }
  return (clamp(value, EXPRESSION_VALUE_MIN, EXPRESSION_VALUE_MAX) / EXPRESSION_VALUE_MAX) * 100;
}

function updateSamples(
  samples: ExpressionSample[],
  value: number,
  nowMs: number,
  smoothingWindowMs: number,
): { samples: ExpressionSample[]; averagedValue: number; jitter: number } {
  const nextSamples = [
    ...samples.filter((sample) => smoothingWindowMs > 0 && sample.timeMs >= nowMs - smoothingWindowMs),
    { timeMs: nowMs, value },
  ];
  const activeSamples = smoothingWindowMs <= 0
    ? nextSamples.slice(-1)
    : nextSamples;
  const values = activeSamples.map((sample) => sample.value);
  const total = values.reduce((sum, entry) => sum + entry, 0);
  const averagedValue = values.length > 0 ? total / values.length : value;
  const min = values.length > 0 ? Math.min(...values) : value;
  const max = values.length > 0 ? Math.max(...values) : value;

  return {
    samples: activeSamples,
    averagedValue,
    jitter: max - min,
  };
}

type ExpressionRangeField = 'min' | 'max';

function ExpressionReporter({
  config,
  outputValue,
  onRangeChange,
}: {
  config: ExpressionPedalConfig;
  outputValue: number | null;
  onRangeChange: (field: ExpressionRangeField, value: number) => void;
}) {
  const axisRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ pointerId: number; field: ExpressionRangeField; startX: number; startValue: number; width: number } | null>(null);
  const [draggingField, setDraggingField] = useState<ExpressionRangeField | null>(null);

  const startDrag = (field: ExpressionRangeField, event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || dragRef.current) return;
    const width = axisRef.current?.getBoundingClientRect().width ?? 0;
    if (width <= 0) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.focus({ preventScroll: true });
    dragRef.current = { pointerId: event.pointerId, field, startX: event.clientX, startValue: config[field], width };
    setDraggingField(field);
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const moveDrag = (event: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    event.preventDefault();
    event.stopPropagation();
    const value = Math.round(drag.startValue + ((event.clientX - drag.startX) / drag.width) * EXPRESSION_VALUE_MAX);
    onRangeChange(drag.field, value);
  };

  const endDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.pointerId !== event.pointerId) return;
    dragRef.current = null;
    setDraggingField(null);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const changeFromKeyboard = (field: ExpressionRangeField, event: KeyboardEvent<HTMLDivElement>) => {
    let value: number;
    switch (event.key) {
      case 'ArrowLeft':
      case 'ArrowDown': value = config[field] - 1; break;
      case 'ArrowRight':
      case 'ArrowUp': value = config[field] + 1; break;
      case 'PageDown': value = config[field] - 10; break;
      case 'PageUp': value = config[field] + 10; break;
      case 'Home': value = field === 'min' ? EXPRESSION_VALUE_MIN : config.min; break;
      case 'End': value = field === 'max' ? EXPRESSION_VALUE_MAX : config.max; break;
      default: return;
    }
    event.preventDefault();
    event.stopPropagation();
    onRangeChange(field, value);
  };

  return (
    <section className="expression-settings-reporter" data-expression-reporter="true" data-enabled={config.enabled} aria-label="Expression range and live signal">
      <div className="expression-settings-range-bar" data-no-swipe="true">
        <div ref={axisRef} className="expression-settings-range-axis" data-expression-range-axis="true">
          <div className="expression-settings-calibrated-range" style={{ left: `${valuePercent(config.min)}%`, width: `${valuePercent(config.max - config.min)}%` }} aria-hidden="true" />
          <div className="expression-settings-live-meter" role="meter" aria-label="Expression output" aria-valuemin={config.min} aria-valuemax={config.max}
            aria-valuenow={outputValue ?? config.min} aria-valuetext={outputValue === null ? 'No signal' : formatValue(outputValue)}>
            <div className="expression-settings-live-fill" style={{ marginLeft: `${valuePercent(config.min)}%`, width: `${valuePercent(outputValue === null ? null : outputValue - config.min)}%` }} />
            {outputValue !== null ? <span className="expression-settings-live-marker" style={{ left: `${valuePercent(outputValue)}%` }} /> : null}
          </div>
          {(['min', 'max'] as const).map((field) => (
            <div
              key={field}
              role="slider"
              tabIndex={0}
              data-no-swipe="true"
              data-expression-range-handle={field}
              data-dragging={draggingField === field}
              className={`expression-settings-range-handle expression-settings-range-handle-${field}`}
              style={{ left: `${valuePercent(config[field])}%` }}
              aria-label={field === 'min' ? 'Expression minimum' : 'Expression maximum'}
              aria-orientation="horizontal"
              aria-valuemin={field === 'min' ? EXPRESSION_VALUE_MIN : config.min}
              aria-valuemax={field === 'max' ? EXPRESSION_VALUE_MAX : config.max}
              aria-valuenow={config[field]}
              onPointerDown={(event) => startDrag(field, event)}
              onPointerMove={moveDrag}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
              onLostPointerCapture={endDrag}
              onKeyDown={(event) => changeFromKeyboard(field, event)}
            >
              <span className="expression-settings-range-value" aria-hidden="true"><span>{field.toUpperCase()}</span><output>{config[field]}</output></span>
              <GripVertical aria-hidden="true" />
            </div>
          ))}
        </div>
      </div>
      <div className="expression-settings-range-scale" aria-hidden="true"><span>0</span><span>127</span></div>
    </section>
  );
}

function Toggle({ enabled, onToggle, title }: { enabled: boolean; onToggle: () => void; title: string }) {
  return (
    <button type="button" data-no-swipe="true" className="expression-settings-enable" onClick={onToggle}
      aria-label={`Enable ${title}`} aria-pressed={enabled} title={enabled ? 'Enabled' : 'Disabled'}>
      <Power aria-hidden="true" />
      <span className="expression-settings-enable-copy"><span className="expression-settings-label">{title}</span><strong>{enabled ? 'On' : 'Off'}</strong></span>
      <span className="expression-settings-switch" aria-hidden="true"><span /></span>
    </button>
  );
}

export function ExpressionControlSlide() {
  const [config, setConfig] = useState<ExpressionControlConfig>(() => {
    const loaded = loadExpressionControlConfig();
    return sanitiseExpressionControlConfig({
      ...loaded,
      pedals: loaded.pedals.map((pedal) => ({ ...pedal, min: Math.min(pedal.min, pedal.max), max: Math.max(pedal.min, pedal.max) })),
    });
  });
  const [selectedPedal, setSelectedPedal] = useState<ExpressionPedalIndex>(0);
  const [runtime, setRuntime] = useState<ExpressionRuntimeSnapshots>(EMPTY_RUNTIME);
  const apiClientRef = useRef<HoustonApi | null>(null);
  const configRef = useRef(config);
  const samplesRef = useRef<Record<1 | 2, ExpressionSample[]>>({ 1: [], 2: [] });

  useEffect(() => {
    configRef.current = config;
    saveExpressionControlConfig(config);
  }, [config]);

  const getApiClient = useCallback(async (): Promise<HoustonApi | null> => {
    if (apiClientRef.current) {
      return apiClientRef.current;
    }

    const api = await connectHoustonApi();
    apiClientRef.current = api;
    return api;
  }, []);

  const updatePedalConfig = useCallback((index: number, patch: Partial<ExpressionPedalConfig>) => {
    setConfig((current) => sanitiseExpressionControlConfig({
      ...current,
      pedals: current.pedals.map((pedal, pedalIndex) => (
        pedalIndex === index ? { ...pedal, ...patch } : pedal
      )),
    }));
  }, []);

  const updateRangeValue = useCallback((field: ExpressionRangeField, value: number) => {
    setConfig((current) => {
      const pedal = current.pedals[selectedPedal];
      const lowerBound = field === 'max' ? pedal.min : EXPRESSION_VALUE_MIN;
      const upperBound = field === 'min' ? pedal.max : EXPRESSION_VALUE_MAX;
      const boundedValue = clamp(Math.round(value), lowerBound, upperBound);
      return sanitiseExpressionControlConfig({
        ...current,
        pedals: current.pedals.map((entry, index) => index === selectedPedal ? { ...entry, [field]: boundedValue } : entry),
      });
    });
  }, [selectedPedal]);

  const stepPedalCurve = useCallback((direction: -1 | 1) => {
    const pedal = config.pedals[selectedPedal];
    const currentIndex = EXPRESSION_CURVE_OPTIONS.findIndex((option) => option.id === pedal.curve);
    const safeIndex = currentIndex >= 0 ? currentIndex : 0;
    const nextIndex = (safeIndex + direction + EXPRESSION_CURVE_OPTIONS.length) % EXPRESSION_CURVE_OPTIONS.length;
    updatePedalConfig(selectedPedal, {
      curve: EXPRESSION_CURVE_OPTIONS[nextIndex]?.id ?? 'linear',
    });
  }, [config.pedals, selectedPedal, updatePedalConfig]);

  useEffect(() => {
    if (!config.pedals.some((pedal) => pedal.enabled)) {
      return undefined;
    }

    let unsubscribe: (() => void) | null = null;
    let cancelled = false;

    const handleExpressionEvent = (event?: ExpressionRuntimeEvent | null) => {
      if (!event) {
        return;
      }
      const pedal = event.pedal;
      if (pedal === 'bt') {
        return;
      }
      const index = pedal - 1;
      const pedalConfig = configRef.current.pedals[index];
      if (!pedalConfig?.enabled) {
        return;
      }

      const nowMs = Date.now();
      const value = clamp(event.value, EXPRESSION_VALUE_MIN, EXPRESSION_VALUE_MAX);
      const next = updateSamples(
        event.calibrationChanged ? [] : samplesRef.current[pedal],
        value,
        nowMs,
        pedalConfig.smoothingWindowMs,
      );
      samplesRef.current[pedal] = next.samples;
      setRuntime((current) => {
        const nextRuntime = [...current] as ExpressionRuntimeSnapshots;
        nextRuntime[index] = {
          rawValue: event.rawValue ?? value,
          averagedValue: next.averagedValue,
          sampleCount: next.samples.length,
          jitter: next.jitter,
          lastSeenAt: nowMs,
          line: event.line ?? `EXP${expressionSourceLabel(index)} ${value}`,
        };
        return nextRuntime;
      });
    };

    void (async () => {
      const api = await getApiClient();
      if (!api || cancelled) {
        return;
      }
      unsubscribe = api.subscribeExpressionEvents(handleExpressionEvent, { replayLatest: true });
    })();

    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [config.pedals, getApiClient]);

  const selectedConfig = config.pedals[selectedPedal];
  const selectedRuntime = runtime[selectedPedal];
  const selectedOutputValue = processExpressionValue(
    selectedRuntime.averagedValue ?? selectedRuntime.rawValue,
    selectedConfig,
  );
  const selectedCurveLabel = EXPRESSION_CURVE_OPTIONS.find((option) => option.id === selectedConfig.curve)?.label ?? 'Linear';

  return (
    <section
      aria-label="Expression settings"
      className="settings-surface expression-settings"
    >
      <div className="expression-settings-layout">
        <div className="expression-settings-toolbar">
          <div className="expression-settings-source-selector" role="group" aria-label="Expression source">
            {config.pedals.map((_, index) => (
              <button key={`select-exp-${index}`} type="button" data-no-swipe="true"
                onClick={() => setSelectedPedal(index as ExpressionPedalIndex)} aria-pressed={selectedPedal === index}
                aria-label={`Edit expression source ${expressionSourceLabel(index)}`}>
                EXP {expressionSourceLabel(index)}
              </button>
            ))}
          </div>
          <ExpressionCalibration key={selectedPedal} pedal={selectedPedal === 0 ? 1 : 2} getApi={getApiClient} />
          <div className="expression-settings-live-values">
            <span>In <output aria-label="Expression input value">{formatValue(selectedRuntime.rawValue)}</output></span>
            <span>Out <output aria-label="Expression output value">{formatValue(selectedOutputValue)}</output></span>
          </div>
          <Toggle title={`EXP ${expressionSourceLabel(selectedPedal)}`} enabled={selectedConfig.enabled}
            onToggle={() => updatePedalConfig(selectedPedal, { enabled: !selectedConfig.enabled })} />
        </div>
        <ExpressionReporter key={selectedPedal} config={selectedConfig}
          outputValue={selectedOutputValue} onRangeChange={updateRangeValue} />
        <div className="expression-settings-controls">
          <div className="expression-settings-smoothing">
            <div className="expression-settings-smoothing-label">
              <span className="expression-settings-label">Smooth</span>
              <output>{selectedConfig.smoothingWindowMs} ms</output>
            </div>
            <SettingsSlider data-no-swipe="true" aria-label="Expression smoothing"
              min={EXPRESSION_SMOOTHING_MIN_MS} max={EXPRESSION_SMOOTHING_MAX_MS} step={1}
              value={[selectedConfig.smoothingWindowMs]}
              onValueChange={([value]) => updatePedalConfig(selectedPedal, { smoothingWindowMs: value })} />
          </div>
          <div className="expression-settings-curve">
            <button type="button" data-no-swipe="true" onClick={() => stepPedalCurve(-1)} aria-label="Previous curve"><ChevronLeft aria-hidden="true" /></button>
            <div><span className="expression-settings-label">Curve</span><strong>{selectedCurveLabel}</strong></div>
            <button type="button" data-no-swipe="true" onClick={() => stepPedalCurve(1)} aria-label="Next curve"><ChevronRight aria-hidden="true" /></button>
          </div>
        </div>
      </div>
    </section>
  );
}
