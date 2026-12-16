import type { ParameterAssignmentChange } from '../../lib/presetExpressionAssignments';
import { useModifierPreviews } from '../../lib/useModifierPreviews';
import { pedalPotValueFormatter } from '../../lib/potValueDisplay';
import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Gauge } from 'lucide-react';

import { connectHoustonApi } from '@project/lib/houstonApi';
import type { LoopId } from './VirtualLoopEditor';
import type { Pedal, PedalParameterDefinition } from './models/virtual-stack/types';
import type { EditorNavigationBarItem } from './models/navigation/EditorNavigationBar';
import type { FocusChainNavigation } from './models/navigation/FocusChainNavigation';
import { FocusNavigationBar } from './models/navigation/FocusNavigationBar';
import { FocusVariantBar } from './models/virtual-stack/FocusVariantBar';
import { FocusExpressionToggle } from './models/virtual-stack/FocusExpressionToggle';
import { FocusExpressionMenu } from './models/virtual-stack/FocusExpressionMenu';
import { ExpressionAssignmentPanel } from './models/virtual-stack/ExpressionAssignmentPanel';
import { FootswitchSelectionOverlay, useFootswitchNavigation, type FootswitchNavItem } from '../../lib/footswitchNavigation';
import { expressionAssignmentPedal, parameterExpressionAssignments, parameterExpressionRange } from '../../lib/presetExpressionAssignments';
import './compressorFocus.css';
import { compressorModelId, compressorModels } from '../../lib/compressorModelControls';
import { SvgKnobControl } from './models/pedals/SvgKnobControl';
import { VirtualPedalArtwork, virtualPedalControlPlacements } from './models/pedals/VirtualPedalArtwork';

const CURVE_MIN_DB = -96;
const CURVE_MAX_DB = 12;
const DEFAULT_FRAME: CompressorTelemetryFrame = {
  version: 1,
  sequence: 0,
  sampleRate: 0,
  blockSamples: 0,
  inputLevelDb: CURVE_MIN_DB,
  outputLevelDb: CURVE_MIN_DB,
  gainReductionDb: 0,
};

export interface CompressorTelemetryFrame {
  version: number;
  sequence: number;
  sampleRate: number;
  blockSamples: number;
  inputLevelDb: number;
  outputLevelDb: number;
  gainReductionDb: number;
}

type CompressorValues = Record<string, number>;
type CompressorDefinitions = Record<string, PedalParameterDefinition>;

interface CompressorPageProps {
  pedal: Pedal;
  loopId: LoopId;
  onBack: () => void;
  backLabel?: string;
  soloAction?: EditorNavigationBarItem;
  mixerAction?: EditorNavigationBarItem;
  chainNavigation?: FocusChainNavigation;
  onToggleEnabled?: () => void;
  onParameterChange: (paramName: string, value: number) => void;
  onParameterPreview?: (
    paramName: string,
    value: number,
    interactionId: string,
    sequence: number,
  ) => void;
  onExpressionAssignmentChange?: ParameterAssignmentChange;
  endpoint?: string;
  loopEnabled?: boolean;
  runtimeEnabled?: boolean;
}

let compressorInteractionIdSequence = 0;

function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}

export function compressorOutputDb(
  inputDb: number,
  thresholdDb: number,
  ratio: number,
  kneeDb: number,
): number {
  const safeRatio = Math.max(1, ratio);
  const safeKnee = Math.max(0, kneeDb);
  // Match guitarix's Faust gain computer: the knee spans threshold-knee to
  // threshold, and blends the effective ratio (rather than a symmetric
  // quadratic curve). The epsilon is the value used by compressor.dsp.
  const levelAboveKneeStart = Math.max(0, safeKnee + inputDb - thresholdDb);
  const kneeProgress = clamp(levelAboveKneeStart / (safeKnee + 0.001), 0, 1);
  const effectiveRatio = 1 - kneeProgress + kneeProgress * safeRatio;
  const gainDb = levelAboveKneeStart * (1 - effectiveRatio) / effectiveRatio;
  return inputDb + gainDb;
}

export function normaliseCompressorFrame(payload: unknown): CompressorTelemetryFrame | null {
  if (!payload || typeof payload !== 'object') return null;
  const raw = payload as Record<string, unknown>;
  const sequence = finite(raw.sequence, -1);
  const inputLevelDb = finite(raw.input_level_db, Number.NaN);
  const outputLevelDb = finite(raw.output_level_db, Number.NaN);
  const gainReductionDb = finite(raw.gain_reduction_db, Number.NaN);
  if (sequence < 0 || !Number.isFinite(inputLevelDb) || !Number.isFinite(outputLevelDb) || !Number.isFinite(gainReductionDb)) {
    return null;
  }
  return {
    version: finite(raw.version, 1),
    sequence,
    sampleRate: finite(raw.sample_rate, 0),
    blockSamples: finite(raw.block_samples, 0),
    inputLevelDb,
    outputLevelDb,
    gainReductionDb: Math.max(0, gainReductionDb),
  };
}

function gtxToken(definition: PedalParameterDefinition): string {
  return String(definition.gtx_name || '').trim().toLowerCase();
}

function dynamicsModel(pedal: Pedal): string | undefined {
  const legacy = pedal.parameterDefs?.map(gtxToken).map(token => token.split('.')[0])
    .find(prefix => prefix === 'compressor' || prefix === 'expander');
  return legacy ?? compressorModelId(pedal);
}

export function isCompressorPedal(pedal: Pedal): boolean {
  return Boolean(dynamicsModel(pedal));
}

function resolveDefinitions(pedal: Pedal, model?: string): CompressorDefinitions | null {
  if (!model) return null;
  const entries = (pedal.parameterDefs ?? []).filter(def => !def.hidden && gtxToken(def).startsWith(model + '.'))
    .map(def => [gtxToken(def).split('.')[1], def] as const);
  return entries.length ? Object.fromEntries(entries) : null;
}

function valueFor(pedal: Pedal, definition: PedalParameterDefinition): number {
  const value = pedal.parameters?.[definition.key];
  return typeof value === 'number' && Number.isFinite(value)
    ? clamp(value, Math.min(definition.min, definition.max), Math.max(definition.min, definition.max))
    : definition.default_value ?? definition.min + (definition.max - definition.min) / 2;
}

function readValues(pedal: Pedal, definitions: CompressorDefinitions): CompressorValues {
  return Object.fromEntries(Object.entries(definitions).map(([key, def]) => [key, valueFor(pedal, def)]));
}

function levelPercent(db: number): number {
  return clamp((db - CURVE_MIN_DB) / (CURVE_MAX_DB - CURVE_MIN_DB), 0, 1) * 100;
}

function controlStep(key: string, definition: PedalParameterDefinition): number {
  if (definition.step && definition.step > 0) return definition.step;
  const [model, control] = gtxToken(definition).split('.');
  const pot = compressorModels.find(entry => entry.id === model)?.pots.find(item => item.key === control);
  if (pot?.step) return pot.step;
  if (key === 'threshold') return 0.5;
  return key === 'attack' || key === 'release' ? 0.01 : 0.1;
}

// Reference response for a settled input level. The live overlay always comes
// from the running DSP, including attack, recovery, colour and parallel mix.
function steadyOutputDb(model: string, inputDb: number, v: CompressorValues): number {
  const { threshold, knee, ratio } = v;
  if (model === 'compressor') return compressorOutputDb(inputDb, threshold, ratio, knee);
  if (model === 'expander') {
    const depth = Math.max(0, threshold + knee - inputDb);
    return inputDb - depth * Math.min(1, depth / (knee + 0.001)) * (ratio - 1);
  }
  const dry = 10 ** (inputDb / 20);
  let wetDb: number;
  if (model === 'fet_compressor') {
    // Invert the feedback detector's steady-state gain equation in its knee.
    const r = [4, 8, 12, 20][clamp(Math.round(ratio), 0, 3)];
    const width = 3 / r;
    const input = inputDb + v.input;
    const depth = input - (-18 - width / 2);
    wetDb = depth <= 0 ? input : input >= -18 + r * width / 2 ? -18 + (input + 18) / r
      : -18 - width / 2 + 2 * depth / (1 + Math.sqrt(1 + 2 * (r - 1) * depth / width));
  } else {
    const width = model === 'opto_compressor' ? 6 : knee;
    const above = inputDb - threshold;
    const over = above <= -width / 2 ? 0 : above >= width / 2 ? above : (above + width / 2) ** 2 / (2 * width);
    wetDb = inputDb - (1 - 1 / ratio) * over;
  }
  let wet = 10 ** (wetDb / 20);
  if (v.colour !== undefined) {
    const colour = v.colour / 100;
    wet *= 1 - colour + colour / Math.sqrt(1 + (wet * (1 + 3 * colour)) ** 2);
  }
  wet *= 10 ** ((v.makeup ?? v.output ?? 0) / 20);
  return 20 * Math.log10(dry + v.mix / 100 * (wet - dry));
}

const TransferCurve = memo(function TransferCurve({ model, values }: { model: string; values: CompressorValues }) {
  const geometry = useMemo(() => {
    const points = Array.from({ length: 181 }, (_, index) => {
      const input = CURVE_MIN_DB + ((CURVE_MAX_DB - CURVE_MIN_DB) * index / 180);
      const output = steadyOutputDb(model, input, values);
      return {
        x: levelPercent(input) * 8,
        y: 600 - levelPercent(output) * 6,
      };
    });
    const line = points.map((point, index) => `${index === 0 ? 'M' : 'L'} ${point.x.toFixed(2)} ${point.y.toFixed(2)}`).join(' ');
    const fill = `${line} L 800 0 L 0 600 Z`;
    return { line, fill };
  }, [values, model]);
  const thresholdPercent = levelPercent(values.threshold ?? -18 - values.input);

  return (
    <svg
      viewBox="0 0 800 600"
      preserveAspectRatio="none"
      className="absolute inset-0 h-full w-full overflow-visible"
      aria-label="Compressor input to output transfer curve"
      data-testid="compressor-static-curve"
    >
      <defs>
        <filter id="compressor-curve-glow" x="-20%" y="-20%" width="140%" height="140%">
          <feGaussianBlur stdDeviation="4" result="blur" />
          <feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge>
        </filter>
      </defs>
      {[0, 1, 2, 3, 4, 5, 6].map((line) => (
        <g key={line}>
          <line x1={line * 800 / 6} y1="0" x2={line * 800 / 6} y2="600" stroke="rgba(255,255,255,0.07)" />
          <line x1="0" y1={line * 600 / 6} x2="800" y2={line * 600 / 6} stroke="rgba(255,255,255,0.07)" />
        </g>
      ))}
      <line x1="0" y1="600" x2="800" y2="0" stroke="rgba(255,255,255,0.2)" strokeDasharray="8 10" />
      <path d={geometry.fill} fill="#22d3ee" fillOpacity="0.08" />
      <path d={geometry.line} fill="none" stroke="#67e8f9" strokeWidth="4" vectorEffect="non-scaling-stroke" filter="url(#compressor-curve-glow)" />
      <line
        x1={thresholdPercent * 8}
        y1="600"
        x2={thresholdPercent * 8}
        y2="0"
        stroke="rgba(103,232,249,0.25)"
        strokeDasharray="4 8"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
});

function LiveMarker({ frame, active }: { frame: CompressorTelemetryFrame; active: boolean }) {
  const left = levelPercent(frame.inputLevelDb);
  const top = 100 - levelPercent(frame.outputLevelDb);
  return (
    <div
      className="pointer-events-none absolute z-20 h-5 w-5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-amber-100 bg-amber-300 shadow-[0_0_7px_2px_rgba(252,211,77,0.9),0_0_24px_8px_rgba(245,158,11,0.4)] transition-[left,top,opacity] duration-75 ease-out"
      style={{ left: `${left}%`, top: `${top}%`, opacity: active ? 1 : 0.24 }}
      aria-hidden="true"
      data-testid="compressor-live-marker"
    >
      <span className="absolute left-1/2 top-[-0.55rem] h-[2.1rem] w-px -translate-x-1/2 bg-amber-100/75" />
      <span className="absolute left-[-0.55rem] top-1/2 h-px w-[2.1rem] -translate-y-1/2 bg-amber-100/75" />
    </div>
  );
}

function GainReductionMeter({ reductionDb }: { reductionDb: number }) {
  const bounded = clamp(reductionDb, 0, 24);
  const fill = bounded / 24 * 100;
  return (
    <aside className="compressor-focus-reduction">
      <Gauge className="h-6 w-6 text-amber-200/80" />
      <div className="compressor-focus-reduction-title">Gain Reduction</div>
      <div className="relative my-4 min-h-0 w-7 flex-1 overflow-hidden rounded-full border border-white/12 bg-black/70">
        <div
          className="absolute inset-x-0 top-0 rounded-full bg-amber-400 shadow-[0_0_18px_rgba(251,191,36,0.45)] transition-[height] duration-75 ease-out"
          style={{ height: `${fill}%` }}
        />
        {[6, 12, 18].map((tick) => (
          <span key={tick} className="absolute inset-x-0 border-t border-black/55" style={{ top: `${tick / 24 * 100}%` }} />
        ))}
      </div>
      <output className="text-xl font-black tabular-nums text-amber-200" aria-label="Current gain reduction">
        {reductionDb.toFixed(1)}
      </output>
      <span className="compressor-focus-reduction-unit">dB</span>
    </aside>
  );
}

export function CompressorPage({
  pedal,
  loopId,
  onBack,
  chainNavigation,
  backLabel = 'Back to Virtual Loop Editor',
  soloAction,
  mixerAction,
  onToggleEnabled,
  onParameterChange,
  onParameterPreview,
  onExpressionAssignmentChange,
  endpoint,
  loopEnabled = true,
  runtimeEnabled = true,
}: CompressorPageProps) {
  const model = dynamicsModel(pedal);
  const definitions = useMemo(() => resolveDefinitions(pedal, model), [pedal, model]);
  const artworkPedal = useMemo(() => (model === 'compressor' || model === 'expander'
    ? { ...pedal, name: model === 'compressor' ? 'Compressor' : 'Expander' } : pedal), [pedal, model]);
  const artworkPlacements = useMemo(() => new Map(virtualPedalControlPlacements(artworkPedal)
    .map(placement => [placement.parameterKey, placement])), [artworkPedal]);
  const initialValues = useMemo(() => definitions ? readValues(pedal, definitions) : null, [definitions, pedal]);
  const [values, setValues] = useState<CompressorValues | null>(initialValues);
  const valuesRef = useRef(values);
  const interactionsRef = useRef(new Map<string, { id: string; sequence: number }>());
  const [trail, setTrail] = useState<CompressorTelemetryFrame[]>([]);
  const [startupError, setStartupError] = useState<string | null>(null);
  const [frame, setFrame] = useState(DEFAULT_FRAME);
  const [connected, setConnected] = useState(false);
  const [expressionOpen, setExpressionOpen] = useState(false);
  const [assignmentMode, setAssignmentMode] = useState<'expression' | 'modifiers'>('expression');
  const assignments = useMemo(() => parameterExpressionAssignments(pedal.metadata), [pedal.metadata]);
  const externalPreviews = useRef(new Map<string, (value: number) => void>());
  const controls = useMemo(() => definitions ? Object.keys(definitions) as Array<string> : [], [definitions]);
  const previewRegistrations = useMemo(() => Object.fromEntries(controls.map(key => [key, (handler: ((value: number) => void) | null) => {
    if (handler) externalPreviews.current.set(key, handler);
    else externalPreviews.current.delete(key);
  }])), [controls]);

  useModifierPreviews(pedal, loopId, controls.map(key => ({ key, parameter: definitions![key].key, value: initialValues![key] })),
    (key, value) => externalPreviews.current.get(key as string)?.(value), runtimeEnabled);

  useEffect(() => { setExpressionOpen(false); }, [pedal.instanceId, pedal.id]);

  useEffect(() => {
    if (initialValues) {
      valuesRef.current = initialValues;
      setValues(initialValues);
    }
  }, [initialValues]);

  useEffect(() => {
    setFrame(DEFAULT_FRAME);
    setTrail([]);
    setConnected(false);
    setStartupError(null);
    if (!runtimeEnabled || !loopEnabled || !model || pedal.enabled === false) return;
    const controller = new AbortController();
    let timer = 0;
    let url = endpoint;
    let wasActive = false;
    async function poll() {
      try {
        if (!url) {
          const api = await connectHoustonApi();
          const result = await api?.guitarixSpectrum(loopId);
          if (!result?.ok || typeof result.spectrum?.apiUrl !== 'string') throw new Error('Guitarix unavailable');
          url = `${result.spectrum.apiUrl}/dynamics/${model}`;
        }
        const response = await fetch(url, { cache: 'no-store', signal: controller.signal });
        if (!response.ok) throw new Error(`Guitarix HTTP ${response.status}`);
        const payload = await response.json();
        const next = normaliseCompressorFrame(payload);
        if (!next) throw new Error('Invalid Guitarix meter frame');
        if (controller.signal.aborted) return;
        const active = payload.active === true;
        if (active) {
          setFrame(next);
          setTrail(history => [...history.slice(-29), next]);
        } else if (wasActive) {
          setFrame(DEFAULT_FRAME);
          setTrail([]);
        }
        if (active !== wasActive) setConnected(active);
        wasActive = active;
        setStartupError(null);
        timer = window.setTimeout(poll, active ? 33 : 100);
      } catch (error) {
        if (controller.signal.aborted) return;
        wasActive = false;
        setConnected(false);
        setFrame(DEFAULT_FRAME);
        setTrail([]);
        setStartupError(error instanceof Error ? error.message : String(error));
        timer = window.setTimeout(poll, 1000);
      }
    }
    void poll();
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [endpoint, loopEnabled, loopId, model, pedal.enabled, runtimeEnabled]);

  const previewControl = useCallback((key: string, value: number) => {
    if (!definitions) return;
    const definition = definitions[key];
    const next = clamp(value, Math.min(definition.min, definition.max), Math.max(definition.min, definition.max));
    valuesRef.current = { ...(valuesRef.current ?? readValues(pedal, definitions)), [key]: next };
    setValues(valuesRef.current);
    let interaction = interactionsRef.current.get(key);
    if (!interaction) {
      compressorInteractionIdSequence += 1;
      interaction = {
        id: `compressor-${pedal.instanceId ?? pedal.id}-${compressorInteractionIdSequence}`,
        sequence: 0,
      };
      interactionsRef.current.set(key, interaction);
    }
    interaction.sequence += 1;
    onParameterPreview?.(
      definition.key,
      next,
      interaction.id,
      interaction.sequence,
    );
  }, [definitions, onParameterPreview, pedal]);

  const commitControl = useCallback((key: string, value: number) => {
    if (!definitions) return;
    const definition = definitions[key];
    const next = clamp(value, Math.min(definition.min, definition.max), Math.max(definition.min, definition.max));
    interactionsRef.current.delete(key);
    setValues(current => {
      const updated = current && current[key] !== next ? { ...current, [key]: next } : current;
      valuesRef.current = updated;
      return updated;
    });
    onParameterChange(definition.key, next);
  }, [definitions, onParameterChange]);

  const displayControlValue = useCallback((key: string, value: number) => {
    setValues(current => {
      const next = current && current[key] !== value ? { ...current, [key]: value } : current;
      valuesRef.current = next;
      return next;
    });
  }, []);
  const displayExpressionValue = useCallback((key: string, value: number) => {
    externalPreviews.current.get(key)?.(value);
    displayControlValue(key, value);
  }, [displayControlValue]);
  const expressionValue = useCallback((key: string, value: number) => {
    if (!definitions) return value;
    const definition = definitions[key];
    const assignment = assignments[definition.key];
    const range = parameterExpressionRange(assignment, Math.min(definition.min, definition.max), Math.max(definition.min, definition.max));
    const inverted = assignment && 'inverted' in assignment && assignment.inverted;
    // Match the persisted expression mapper: MIDI endpoints are 0 and 127,
    // and only an explicit definition step quantizes the assigned range.
    const position = clamp(Math.trunc(value), 0, 127) / 127;
    let result = range.minimum + (range.maximum - range.minimum) * (inverted ? 1 - position : position);
    const step = Math.abs(Number(definition.step));
    if (Number.isFinite(step) && step > 0) {
      const steps = (result - range.minimum) / step;
      const lower = Math.floor(steps);
      const nearest = steps - lower === 0.5 ? lower + (lower % 2) : Math.round(steps);
      result = range.minimum + nearest * step;
    }
    return clamp(result, range.minimum, range.maximum);
  }, [assignments, definitions]);
  const navItems = useMemo<FootswitchNavItem[]>(() => definitions ? controls.map((key, index) => {
    const definition = definitions[key];
    const adjust = (direction: number) => {
      const value = clamp((valuesRef.current?.[key] ?? valueFor(pedal, definition)) + direction * controlStep(key, definition),
        Math.min(definition.min, definition.max), Math.max(definition.min, definition.max));
      displayExpressionValue(key, value);
      commitControl(key, value);
    };
    return {
      id: `compressor-control-${key}`, row: Math.round((artworkPlacements.get(definition.key)?.y ?? 0) * 10), col: Math.round((artworkPlacements.get(definition.key)?.x ?? index) * 10),
      label: definition.label, selectEntersFineMode: true,
      onIncrement: () => adjust(1), onDecrement: () => adjust(-1),
      onExpressionPreview: value => displayExpressionValue(key, expressionValue(key, value)),
      onExpressionAudiblePreview: (value, _event, interaction) => onParameterPreview?.(definition.key,
        expressionValue(key, value), interaction.interactionId, interaction.sequence),
      onExpressionCommit: value => commitControl(key, expressionValue(key, value)),
      assignedExpressionPedal: expressionAssignmentPedal(assignments[definition.key]),
      onExpressionPedalChange: onExpressionAssignmentChange ? source => {
        const previous = assignments[definition.key];
        onExpressionAssignmentChange(definition.key, source === null ? null : {
          ...(previous && 'pedal' in previous ? previous : {}), pedal: source,
        });
      } : undefined,
    };
  }) : [], [artworkPlacements, assignments, commitControl, controls, definitions, displayExpressionValue, expressionValue, onExpressionAssignmentChange, onParameterPreview, pedal]);
  const navigation = useFootswitchNavigation({ active: runtimeEnabled && !expressionOpen, items: navItems,
    initialSelectedId: `compressor-control-${definitions?.threshold ? 'threshold' : controls[0]}`, selectionScope: `compressor-${pedal.instanceId ?? pedal.id}` });
  const selectedKey = controls.find(key => navigation.isSelected(`compressor-control-${key}`)) ?? controls[0];
  const selectControl = (key: string) => {
    navigation.selectId(`compressor-control-${key}`, true);
    navigation.setExpressionPedal(expressionAssignmentPedal(definitions ? assignments[definitions[key].key] : null));
  };
  const header = <FocusNavigationBar title={pedal.name}
    onBack={onBack} backLabel={backLabel} soloAction={soloAction} mixerAction={mixerAction} chainNavigation={chainNavigation}
    enabled={pedal.enabled !== false} onToggleEnabled={onToggleEnabled}
    toggleLabel={`${pedal.enabled === false ? 'Enable' : 'Bypass'} ${pedal.name}`} />;

  if (!definitions || !values || !model) return <div className="compressor-focus" data-compressor-focus>
    {header}<div className="compressor-focus-empty">No Dynamics Controls Available</div>
  </div>;

  const assignmentDefinition = definitions[selectedKey];
  return (
    <div className="compressor-focus" data-compressor-focus>
      {header}
      <div className="compressor-focus-body" data-no-swipe="true">
        {expressionOpen && onExpressionAssignmentChange ? (
          <FocusExpressionMenu mode={assignmentMode} id="compressor-expression-row" side="right" aria-label="Compressor expression controls"
            className="compressor-focus-expression" data-compressor-expression data-no-swipe="true">
            <ExpressionAssignmentPanel mode={assignmentMode}
              className="expression-assignment-inline"
              key={`${pedal.instanceId ?? pedal.id}:${assignmentDefinition.key}`}
              runtimeEnabled={runtimeEnabled}
              control={{ label: assignmentDefinition.label, value: values[selectedKey],
                min: Math.min(assignmentDefinition.min, assignmentDefinition.max), max: Math.max(assignmentDefinition.min, assignmentDefinition.max),
                step: controlStep(selectedKey, assignmentDefinition) }}
              assignment={assignments[assignmentDefinition.key] ?? null}
              onValuePreview={value => displayExpressionValue(selectedKey, value)}
              onAssignmentChange={assignment => {
                navigation.setExpressionPedal(expressionAssignmentPedal(assignment));
                onExpressionAssignmentChange(assignmentDefinition.key, assignment);
              }} />
          </FocusExpressionMenu>
        ) : null}
        <main className="compressor-focus-main" data-focus-dismiss-area>
          <section className="compressor-focus-controls" aria-label="Compressor parameters" data-focus-dismiss-area>
            <div className="compressor-focus-artwork" data-compressor-control-surface>
              <VirtualPedalArtwork pedal={artworkPedal} interactive bypassed={pedal.enabled === false}
                previewParameters={Object.fromEntries(controls.map(key => [definitions[key].key, values[key]]))}
                className="absolute inset-0 h-full w-full" />
              {controls.map(key => {
                const position = artworkPlacements.get(definitions[key].key);
                if (!position) return null;
                return <div key={key} className="compressor-focus-control" data-compressor-control={key}
                  data-parameter-control={definitions[key].key} data-control-kind={position.kind}
                  {...navigation.selectableProps(`compressor-control-${key}`)}
                  style={{ left: `${position.x * 100}%`, top: `${position.y * 100}%`,
                    width: `${position.width * 100}%`, height: `${position.height * 100}%` }}
                  onPointerDownCapture={() => selectControl(key)} onFocusCapture={() => selectControl(key)}>
                  <SvgKnobControl value={values[key]} defaultValue={definitions[key].default_value}
                    min={Math.min(definitions[key].min, definitions[key].max)} max={Math.max(definitions[key].min, definitions[key].max)}
                    step={controlStep(key, definitions[key])} label={definitions[key].label}
                    valueFormatter={pedalPotValueFormatter(pedal, definitions[key])}
                    renderArtwork={false}
                    registerExternalPreview={previewRegistrations[key]}
                    onRenderedValueChange={value => displayControlValue(key, value)}
                    onPreview={value => previewControl(key, value)} onChange={value => commitControl(key, value)} />
                  <FootswitchSelectionOverlay selected={navigation.isSelected(`compressor-control-${key}`)} fineMode={navigation.fineMode}
                    persistExpressionBadge expressionPedal={expressionAssignmentPedal(assignments[definitions[key].key])} radius="50%" />
                </div>;
              })}
            </div>
          </section>
          <section className="compressor-focus-graph" aria-label="Compressor transfer curve">
            <span className="compressor-focus-output-axis">Output dB</span>
            <span className="compressor-focus-input-axis">Input dB</span>
            <div className="compressor-focus-plot">
              <TransferCurve model={model} values={values} />
              <svg className="absolute inset-0 h-full w-full" viewBox="0 0 100 100" preserveAspectRatio="none" aria-label="Measured Input and Output">
                {trail.map((point, i) => <circle key={i} cx={levelPercent(point.inputLevelDb)} cy={100 - levelPercent(point.outputLevelDb)}
                  r="0.65" fill="#67e8f9" opacity={(i + 1) / trail.length} />)}
              </svg>
              <LiveMarker frame={frame} active={connected} />
            </div>
          </section>
          <GainReductionMeter reductionDb={frame.gainReductionDb} />
        </main>
      </div>
      <footer className="compressor-focus-footer" data-compressor-footer data-no-swipe="true">
        <FocusVariantBar label="Compressor Controls">
          <div className="compressor-focus-live" role="status" aria-label="Compressor meter status">
            <span className={connected ? 'is-live' : ''} aria-hidden="true" />{connected ? 'Live' : 'Meter'}
          </div>
          <div className="compressor-focus-level"><span>Input</span><output>{frame.inputLevelDb.toFixed(1)} dB</output></div>
          <div className="compressor-focus-level"><span>Output</span><output>{frame.outputLevelDb.toFixed(1)} dB</output></div>
          <div className="compressor-focus-notice">{startupError ? <span role="status" title={startupError}>Meter retrying: {startupError}</span> : null}</div>
          <FocusExpressionToggle metadata={pedal.metadata} onChange={onExpressionAssignmentChange}
            mode={assignmentMode} onModeChange={setAssignmentMode} open={expressionOpen} disabled={!onExpressionAssignmentChange} controlsId="compressor-expression-row"
            onToggle={() => setExpressionOpen(open => !open)} />
        </FocusVariantBar>
      </footer>
    </div>
  );
}
