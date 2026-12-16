import { ChoiceStepper } from '../../ChoiceStepper';
import { useModifierPreviews } from '../../lib/useModifierPreviews';
import { readArtemisBands } from '../../lib/artemisEqPedal';
import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { ARTEMIS_EQ_BANDS, artemisEqResponsePoints, artemisEqUsesGain, type ArtemisEqBand } from '@artemis-os/waveforms';
import { dismissOnScreenKeyboard } from '@artemis-os/on-screen-keyboard';
import { connectHoustonApi, type ExpressionRuntimeEvent } from '@project/lib/houstonApi';
import type { Pedal } from './models/virtual-stack/types';
import { ArtemisEqQSlider } from './ArtemisEqQSlider';
import { ExpressionAssignmentPanel } from './models/virtual-stack/ExpressionAssignmentPanel';
import { FocusExpressionMenu } from './models/virtual-stack/FocusExpressionMenu';
import { FootswitchSelectionOverlay } from '../../lib/footswitchNavigation';
import { expressionAssignmentPedal, parameterExpressionAssignments, parameterExpressionRange, type ParameterExpressionAssignment } from '../../lib/presetExpressionAssignments';
import './models/eq/eqFocus.css';

const SHAPES = ['Bell', 'Low Shelf', 'High Shelf', 'Low Cut', 'High Cut', 'Notch', '4x Low Cut', '4x High Cut'];
const SHAPE_OPTIONS = SHAPES.map((label, i) => ({ value: String(i), label }));
const COLORS = ['#67e8f9', '#fbbf24', '#c084fc', '#fb7185', '#86efac', '#93c5fd'];
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
const xFor = (f: number) => Math.log(clamp(f, 20, 20000) / 20) / Math.log(1000) * 100;
const frequencyAt = (x: number) => Math.round(20 * 1000 ** clamp(x, 0, 1));
const gainAt = (y: number) => Math.round(clamp(24 - y * 48, -24, 24) * 10) / 10;
const formatHz = (f: number) => f >= 1000 ? `${(f/1000).toFixed(2)} kHz` : `${Math.round(f)} Hz`;
const keyFor = (index: number, field: keyof ArtemisEqBand) => `b${index+1}_${field}`;

interface Props {
  loopId?: 'loop1' | 'loop2';
  runtimeEnabled?: boolean;
  pedal: Pedal;
  sampleRate: number;
  controlsVisible: boolean;
  expressionOpen?: boolean;
  assignmentMode?: 'expression' | 'modifiers';
  onExpressionAssignmentChange?: (key: string, assignment: ParameterExpressionAssignment | null) => void;
  onParameterChange: (key: string, value: number) => void;
  onParameterPreview?: (key: string, value: number, interaction: string, sequence: number) => void;
}
type AssignableField = 'frequency' | 'gain' | 'q';
const FIELD_LABELS = { frequency: 'Frequency', gain: 'Gain', q: 'Q' };
const ASSIGNABLE_FIELDS: AssignableField[] = ['frequency', 'gain', 'q'];
// Python's runtime mapper rounds exact half steps to the nearest even index.
const roundRuntimeStep = (value: number) => {
  const lower = Math.floor(value);
  return value - lower === .5 ? lower + (lower % 2) : Math.round(value);
};
const FIELD_BOUNDS = { frequency: { min: 20, max: 20000, step: 1 }, gain: { min: -24, max: 24, step: .1 }, q: { min: .1, max: 18, step: .01 } };
type Drag = { index: number; pointer: number; original: ArtemisEqBand; latest: ArtemisEqBand; id: string; sequence: number; lastSent: number };

function NumericField({ label, value, min, max, step, disabled = false, onCommit }: {
  label: string; value: number; min: number; max: number; step: number; disabled?: boolean; onCommit: (value: number) => void;
}) {
  const format = (next: number) => String(Number(next.toFixed(2)));
  const [draft, setDraft] = useState(format(value));
  const [editing, setEditing] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const focused = useRef(false);
  const dirty = useRef(false);
  useEffect(() => { if (!focused.current) setDraft(format(value)); }, [value]);
  const finish = () => {
    focused.current = false;
    setEditing(false);
    const parsed = Number(draft);
    const next = dirty.current && draft.trim() && Number.isFinite(parsed)
      ? clamp(min + Math.round((clamp(parsed, min, max) - min) / step) * step, min, max)
      : value;
    setDraft(format(next));
    const changed = dirty.current && next !== value;
    dirty.current = false;
    if (!disabled && changed) onCommit(Number(next.toFixed(2)));
  };
  const cancel = () => {
    dirty.current = false;
    setDraft(format(value));
    focused.current = false;
    setEditing(false);
    inputRef.current?.blur();
    dismissOnScreenKeyboard();
  };
  const insertAccessory = (next: string) => {
    dirty.current = true;
    setDraft(next);
    window.requestAnimationFrame(() => {
      if (focused.current) inputRef.current?.setSelectionRange(next.length, next.length);
    });
  };
  return <span className="eq-numeric-entry" data-osk-persistent="true" data-osk-keep-controls="true">
    <input ref={inputRef} aria-label={label} type="text" inputMode={step < 1 ? 'decimal' : 'numeric'}
      data-osk-mode="numpad" data-no-swipe="true" autoComplete="off" autoCapitalize="off" spellCheck={false}
      aria-valuemin={min} aria-valuemax={max} value={draft} disabled={disabled}
      onFocus={event => { focused.current = true; setEditing(true); event.currentTarget.select(); }}
      onChange={event => {
        const next = event.target.value;
        if (!(min < 0 ? /^-?\d*(?:\.\d*)?$/ : /^\d*(?:\.\d*)?$/).test(next)) return;
        dirty.current = true;
        setDraft(next);
      }}
      onBlur={finish}
      onKeyDown={event => {
        event.stopPropagation();
        if (event.key === 'Enter') { event.preventDefault(); finish(); event.currentTarget.blur(); dismissOnScreenKeyboard(); }
        if (event.key === 'Escape') { event.preventDefault(); cancel(); }
      }}
      className="w-24 rounded bg-white/10 p-2 disabled:opacity-30" />
    {editing && <span className="eq-numeric-accessories" role="group" aria-label={`${label} keypad controls`} data-no-swipe="true">
      <span className="eq-numeric-accessory-label">{label}</span>
      {min < 0 && <button type="button" aria-label={`Change ${label.toLowerCase()} sign`}
        onPointerDown={event => event.preventDefault()} onMouseDown={event => event.preventDefault()}
        onClick={() => insertAccessory(draft.startsWith('-') ? draft.slice(1) : draft === '0' ? '-' : `-${draft}`)}>±</button>}
      <button type="button" data-osk-dismiss="true" onPointerDown={event => event.preventDefault()}
        onMouseDown={event => event.preventDefault()} onClick={cancel}>Cancel</button>
      <button type="button" data-osk-dismiss="true" onPointerDown={event => event.preventDefault()}
        onMouseDown={event => event.preventDefault()} onClick={() => { finish(); inputRef.current?.blur(); dismissOnScreenKeyboard(); }}>Done</button>
    </span>}
  </span>;
}

export function ArtemisEqControls({ runtimeEnabled = true, pedal, loopId, sampleRate, controlsVisible, expressionOpen = false, assignmentMode = 'expression', onExpressionAssignmentChange, onParameterChange, onParameterPreview }: Props) {
  const external = useMemo(() => readArtemisBands(pedal), [pedal.parameters, pedal.parameterDefs]);
  const [bands, setBands] = useState(external);
  const [selected, setSelected] = useState<number | null>(null);
  const [selectedField, setSelectedField] = useState<AssignableField>('frequency');
  const assignments = useMemo(() => parameterExpressionAssignments(pedal.metadata), [pedal.metadata]);
  const chartRef = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const qInteracting = useRef(false);
  const changeRef = useRef(onParameterChange); changeRef.current = onParameterChange;
  const parameterKey = (i: number, field: keyof ArtemisEqBand) => pedal.parameterDefs?.find(d => d.gtx_name === `artemis_eq.${keyFor(i, field)}`)?.key ?? keyFor(i, field);
  useEffect(() => { if (!drag.current && !qInteracting.current) setBands(external); }, [external]);
  const modifierControls = external.flatMap((band, index) => ASSIGNABLE_FIELDS.map(field => ({
    key: `${index}:${field}`, parameter: parameterKey(index, field), value: band[field],
  })));
  useModifierPreviews(pedal, loopId, modifierControls, (key, value) => {
    if (drag.current || qInteracting.current) return;
    const [rawIndex, field] = key.split(':') as [string, AssignableField];
    const index = Number(rawIndex);
    setBands(current => current[index][field] === value ? current
      : current.map((band, i) => i === index ? { ...band, [field]: value } : band));
  }, runtimeEnabled);
  const expressionTargets = useMemo(() => Array.from({ length: ARTEMIS_EQ_BANDS }, (_, index) => (
    ASSIGNABLE_FIELDS.flatMap(field => {
      const definition = pedal.parameterDefs?.find(item => item.gtx_name === `artemis_eq.${keyFor(index, field)}`
        || item.key === keyFor(index, field));
      if (!definition) return [];
      const assignment = assignments[definition.key];
      if (!assignment || !('pedal' in assignment)) return [];
      const range = parameterExpressionRange(assignment, definition.min, definition.max);
      const step = Math.abs(Number(definition.step));
      return [{ index, field, assignment, range, definition, step: Number.isFinite(step) && step > 0 ? step : null }];
    })
  )).flat(), [assignments, pedal.parameterDefs]);

  useEffect(() => {
    if (!runtimeEnabled || expressionTargets.length === 0) return;
    let disposed = false;
    let unsubscribe: (() => void) | undefined;
    let frame: number | null = null;
    const pending = new Map<1 | 2, number>();
    const receive = (event: ExpressionRuntimeEvent) => {
      // The resident mapper owns sound. This listener only follows it visually;
      // direct graph and Q gestures keep their own preview until they finish.
      if (disposed || event.pedal === 'bt' || !Number.isFinite(event.value) || drag.current || qInteracting.current) return;
      pending.set(event.pedal, clamp(Math.trunc(event.value), 0, 127));
      if (frame !== null) return;
      frame = window.requestAnimationFrame(() => {
        frame = null;
        const samples = new Map(pending);
        pending.clear();
        if (disposed || drag.current || qInteracting.current) return;
        setBands(current => {
          const next = current.slice();
          let changed = false;
          for (const target of expressionTargets) {
            const raw = samples.get(target.assignment.pedal);
            if (raw === undefined) continue;
            const position = (target.assignment.inverted ? 127 - raw : raw) / 127;
            let value = target.range.minimum + (target.range.maximum - target.range.minimum) * position;
            if (target.step !== null) {
              value = target.range.minimum + roundRuntimeStep((value - target.range.minimum) / target.step) * target.step;
            }
            value = clamp(value, target.range.minimum, target.range.maximum);
            // Stepped engine controls also snap to the definition's grid.
            if (target.step !== null && ['stepped pot', 'integer pot'].includes(String(target.definition.pot_type).toLowerCase())) {
              const low = Math.min(target.definition.min, target.definition.max);
              value = low + roundRuntimeStep((value - low) / target.step) * target.step;
              value = clamp(value, low, Math.max(target.definition.min, target.definition.max));
            }
            if (next[target.index][target.field] !== value) {
              next[target.index] = { ...next[target.index], [target.field]: value };
              changed = true;
            }
          }
          return changed ? next : current;
        });
      });
    };
    void connectHoustonApi().then(api => {
      if (!disposed && api) unsubscribe = api.subscribeExpressionEvents(receive, { replayLatest: true });
    }).catch(() => undefined);
    return () => {
      disposed = true;
      unsubscribe?.();
      if (frame !== null) window.cancelAnimationFrame(frame);
      pending.clear();
    };
  }, [expressionTargets, runtimeEnabled]);

  useEffect(() => () => {
    const active = drag.current;
    if (active) {
      changeRef.current(parameterKey(active.index, 'frequency'), active.original.frequency);
      if (artemisEqUsesGain(active.original.shape)) changeRef.current(parameterKey(active.index, 'gain'), active.original.gain);
    }
  }, []);
  const commit = (i: number, patch: Partial<ArtemisEqBand>) => {
    setBands(current => current.map((b, n) => n === i ? { ...b, ...patch } : b));
    // Enable last so a reused slot never briefly plays stale settings.
    for (const field of Object.keys(patch) as (keyof ArtemisEqBand)[]) onParameterChange(parameterKey(i, field), patch[field]!);
  };
  const add = (frequency = 1000, gain = 0) => {
    const index = bands.findIndex(b => b.enabled < .5);
    if (index < 0) return;
    commit(index, { frequency, gain, q: 1, shape: 0, enabled: 1 });
    setSelected(index);
    setSelectedField('frequency');
  };
  const point = (event: { clientX: number; clientY: number }) => {
    const rect = chartRef.current!.getBoundingClientRect();
    return { frequency: frequencyAt((event.clientX - rect.left) / Math.max(1, rect.width)), gain: gainAt((event.clientY - rect.top) / Math.max(1, rect.height)) };
  };
  const move = (event: PointerEvent<HTMLButtonElement>) => {
    const active = drag.current;
    if (!active || active.pointer !== event.pointerId) return;
    const position = point(event);
    active.latest = { ...active.latest, frequency: position.frequency, gain: artemisEqUsesGain(active.latest.shape) ? position.gain : active.latest.gain };
    setBands(current => current.map((b, i) => i === active.index ? active.latest : b));
    // Keep audio previews bounded to 50 Hz, while the visual follows every move.
    if (performance.now() - active.lastSent >= 20) {
      const fields = artemisEqUsesGain(active.latest.shape) ? ['frequency', 'gain'] as const : ['frequency'] as const;
      for (const field of fields) onParameterPreview?.(parameterKey(active.index, field), active.latest[field], active.id, ++active.sequence);
      active.lastSent = performance.now();
    }
  };
  const finish = (event: PointerEvent<HTMLButtonElement>, cancelled = false) => {
    const active = drag.current;
    if (!active || active.pointer !== event.pointerId) return;
    drag.current = null;
    const value = cancelled ? active.original : active.latest;
    commit(active.index, artemisEqUsesGain(value.shape) ? { frequency: value.frequency, gain: value.gain } : { frequency: value.frequency });
    event.currentTarget.releasePointerCapture?.(event.pointerId);
  };
  const active = bands.map((band, index) => ({ band, index })).filter(({ band }) => band.enabled >= .5);
  const curve = (values: ArtemisEqBand[]) => artemisEqResponsePoints(values, sampleRate).map(({ hz, db }, i) => {
    return `${i ? 'L' : 'M'} ${xFor(hz)} ${clamp((24-db)/48*100, -100, 200)}`;
  }).join(' ');
  const response = useMemo(() => curve(bands), [bands, sampleRate]);
  const selectedBand = selected === null || bands[selected].enabled < .5 ? undefined : bands[selected];
  const selectedColor = selectedBand && selected !== null ? COLORS[selected%COLORS.length] : '#94a3b8';
  const assignmentField = selectedBand && !artemisEqUsesGain(selectedBand.shape) && selectedField === 'gain' ? 'frequency' : selectedField;
  const assignmentKey = selected === null ? null : parameterKey(selected, assignmentField);
  const definition = pedal.parameterDefs?.find(item => item.key === assignmentKey);
  const assignmentControl = selectedBand && selected !== null ? {
    label: `Band ${selected + 1} · ${FIELD_LABELS[assignmentField]}`,
    value: selectedBand[assignmentField],
    min: definition?.min ?? FIELD_BOUNDS[assignmentField].min,
    max: definition?.max ?? FIELD_BOUNDS[assignmentField].max,
    step: definition?.step ?? FIELD_BOUNDS[assignmentField].step,
  } : null;
  const assignedBandPorts = (index: number) => ([1, 2] as const).filter(port =>
    (['frequency', 'gain', 'q'] as const).some(field => expressionAssignmentPedal(assignments[parameterKey(index, field)]) === port));
  const fieldOverlay = (field: AssignableField) => selected === null ? null : (
    <FootswitchSelectionOverlay selected={assignmentField === field} fineMode={false}
      expressionPedal={expressionAssignmentPedal(assignments[parameterKey(selected, field)])}
      persistExpressionBadge inset="0px" radius="8px" zIndex={2} />
  );
  return <div className="pointer-events-none absolute inset-0 z-20 select-none" data-artemis-eq data-no-swipe="true">
    <div className="absolute left-0 right-0" style={{ top: 44, bottom: (controlsVisible ? 132 : 0) + 44 }} ref={chartRef}>
      <svg className="absolute inset-0 h-full w-full overflow-hidden" viewBox="0 0 100 100" preserveAspectRatio="none" aria-label="Artemis EQ response">
        {[20,50,100,200,500,1000,2000,5000,10000,20000].map(f => <line key={f} x1={xFor(f)} x2={xFor(f)} y1="0" y2="100" stroke="#ffffff15" vectorEffect="non-scaling-stroke" />)}
        {[-24,-12,0,12,24].map(g => <line key={g} x1="0" x2="100" y1={(24-g)/48*100} y2={(24-g)/48*100} stroke={g === 0 ? '#ffffff55' : '#ffffff15'} vectorEffect="non-scaling-stroke" />)}
        {controlsVisible && active.map(({ band, index }) => <path key={index} d={curve([band])} fill="none" stroke={COLORS[index%COLORS.length]} opacity={index === selected ? .7 : .25} strokeWidth="1" vectorEffect="non-scaling-stroke" />)}
        <path d={response} fill="none" stroke={pedal.enabled === false ? '#94a3b8' : '#fbbf24'} strokeWidth="3" vectorEffect="non-scaling-stroke" />
      </svg>
      {[20,50,100,200,500,1000,2000,5000,10000,20000].map(f => <span key={f} className="absolute top-full mt-1 text-xs text-white/50" style={{ left: `${xFor(f)}%`, transform: f === 20 ? undefined : f === 20000 ? 'translateX(-100%)' : 'translateX(-50%)' }}>{f >= 1000 ? `${f/1000}k` : f}</span>)}
      {controlsVisible && <div className="pointer-events-auto absolute inset-0 touch-none" role="application" aria-label="EQ graph: double click to add a band" onDoubleClick={event => { const p = point(event); add(p.frequency, p.gain); }}>
        {[24,12,0,-12,-24].map(g => <span key={g} className="pointer-events-none absolute right-2 text-xs text-white/50" style={{ top: `${(24-g)/48*100}%`, transform: 'translateY(-50%)' }}>{g > 0 ? '+' : ''}{g} dB</span>)}
        {active.map(({ band, index }) => <button type="button" key={index} aria-label={`Band ${index+1}: ${formatHz(band.frequency)}, ${artemisEqUsesGain(band.shape) ? `${band.gain.toFixed(1)} dB` : SHAPES[Math.round(band.shape)]?.toLowerCase()}`} aria-pressed={selected === index}
          className="eq-focus-graph-point absolute flex -translate-x-1/2 -translate-y-1/2 touch-none items-center justify-center rounded-full border-2 font-bold shadow-xl outline-none focus-visible:ring-4 focus-visible:ring-white"
          style={{ left: `clamp(40px, ${xFor(band.frequency)}%, calc(100% - 40px))`, top: `${(24-(artemisEqUsesGain(band.shape) ? clamp(band.gain,-24,24) : 0))/48*100}%`, color: '#020617', background: COLORS[index%COLORS.length], borderColor: selected === index ? 'white' : '#020617' }}
          onFocus={() => setSelected(index)} onClick={() => setSelected(index)}
          onDoubleClick={e => { e.stopPropagation(); if (artemisEqUsesGain(band.shape)) commit(index, { gain: 0 }); }}
          onPointerDown={e => { if (e.button !== 0) return; e.preventDefault(); setSelected(index); e.currentTarget.setPointerCapture?.(e.pointerId); drag.current = { index, pointer: e.pointerId, original: { ...band }, latest: { ...band }, id: `artemis-eq-${Date.now()}-${index}`, sequence: 0, lastSent: -Infinity }; }}
          onPointerMove={move} onPointerUp={e => finish(e)} onPointerCancel={e => finish(e, true)} onLostPointerCapture={e => finish(e, true)}
          onKeyDown={e => {
            const fine = e.shiftKey ? .1 : .5;
            if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); commit(index, { enabled: 0 }); }
            if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); if (artemisEqUsesGain(band.shape)) commit(index, { gain: Math.round(clamp(band.gain + (e.key === 'ArrowUp' ? fine : -fine), -24,24)*10)/10 }); }
            if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); commit(index, { frequency: Math.round(clamp(band.frequency * (2 ** ((e.key === 'ArrowRight' ? 1 : -1)/(e.shiftKey ? 120 : 12))),20,20000)) }); }
            if (e.key === 'Enter' || e.key === ' ') setSelected(index);
          }}><span className={assignedBandPorts(index).length ? 'eq-focus-point-number-assigned' : undefined}>{index+1}</span>
          <span className="eq-focus-point-assignments" aria-hidden="true" data-eq-band-assignment={index + 1}>
            {assignedBandPorts(index).map(port => <span key={port} data-expression-pedal={port}>EXP{port}</span>)}
          </span></button>)}
      </div>}
      {controlsVisible && active.length === 0 && <p className="absolute left-1/2 top-1/3 -translate-x-1/2 text-center text-lg text-white/70">Flat and transparent<br/><span className="text-sm">Double click the graph or add a band below</span></p>}
    </div>
    {expressionOpen && <FocusExpressionMenu mode={assignmentMode} id="eq-expression-assignment" data-eq-expression
      className="eq-expression-menu">
      {assignmentControl && assignmentKey ? <ExpressionAssignmentPanel mode={assignmentMode} key={assignmentKey} runtimeEnabled={runtimeEnabled}
        className="expression-assignment-inline"
        control={assignmentControl} assignment={assignments[assignmentKey] ?? null}
        onAssignmentChange={assignment => onExpressionAssignmentChange?.(assignmentKey, assignment)} />
        : <div className="eq-expression-empty">Select a band, then tap Frequency, Gain or Q to assign {assignmentMode === 'modifiers' ? 'a modifier' : 'expression'}.</div>}
    </FocusExpressionMenu>}
    <div className="eq-focus-editing pointer-events-auto absolute bottom-0 left-0 right-0" data-no-swipe="true">
      {controlsVisible && <div className="eq-focus-controls" data-eq-controls>
        <div className="eq-focus-band-actions">
          <button type="button" onClick={() => add()} disabled={active.length === ARTEMIS_EQ_BANDS}>Add Band</button>
          <button type="button" onClick={() => active.forEach(({ index, band }) => commit(index, artemisEqUsesGain(band.shape) ? { gain: 0 } : { enabled: 0 }))}>Flatten</button>
        </div>
        {selectedBand && selected !== null ? <>
          <label className="eq-focus-field" data-eq-parameter={parameterKey(selected, 'frequency')}
            onFocusCapture={() => setSelectedField('frequency')} onPointerDownCapture={() => setSelectedField('frequency')}>
            <span style={{ color: selectedColor }}>Band {selected + 1} · Hz</span>
            <NumericField key={`frequency-${selected}`} label="Band Frequency" min={20} max={20000} step={1}
              value={selectedBand.frequency} onCommit={frequency => commit(selected, { frequency })} />
            {fieldOverlay('frequency')}
          </label>
          <label className="eq-focus-field" data-eq-parameter={parameterKey(selected, 'gain')}
            title={!artemisEqUsesGain(selectedBand.shape) ? 'Adjust this shape with Frequency and Q.' : undefined}
            onFocusCapture={() => setSelectedField('gain')} onPointerDownCapture={() => { if (artemisEqUsesGain(selectedBand.shape)) setSelectedField('gain'); }}>
            <span style={{ color: selectedColor }}>Gain · dB</span>
            <NumericField key={`gain-${selected}`} label="Band Gain" min={-24} max={24} step={.1}
              value={selectedBand.gain} disabled={!artemisEqUsesGain(selectedBand.shape)} onCommit={gain => commit(selected, { gain })} />
            {fieldOverlay('gain')}
          </label>
          <div className="eq-focus-shape"><span>Shape</span>
            <ChoiceStepper label="Band Shape" value={String(selectedBand.shape)} onChange={value => commit(selected, { shape: Number(value) })}
              options={SHAPE_OPTIONS} />
          </div>
        </> : <div className="eq-focus-no-selection">Select a point to edit<br/><span>{active.length}/{ARTEMIS_EQ_BANDS} bands</span></div>}
        <div className="eq-focus-q" data-eq-parameter={selected === null ? undefined : parameterKey(selected, 'q')}
          onFocusCapture={() => setSelectedField('q')} onPointerDownCapture={() => setSelectedField('q')}>
          <div className="eq-focus-q-label" style={{ color: selectedColor }}>
            <span>{selectedBand && selected !== null ? `Band ${selected + 1} · Q` : 'Select a point to adjust Q'}</span>
            <span>{selectedBand ? selectedBand.q.toFixed(2) : '—'}</span>
          </div>
          <ArtemisEqQSlider key={selectedBand ? selected : 'none'} value={selectedBand?.q ?? 1}
            label={selectedBand && selected !== null ? `Band ${selected+1} Q` : 'Selected Band Q'} color={selectedColor} disabled={!selectedBand}
            onInteracting={value => { qInteracting.current = value; }}
            onValueChange={q => { if (selected !== null) setBands(current => current.map((band, index) => index === selected ? { ...band, q } : band)); }}
            onCommit={q => { if (selected !== null) commit(selected, { q }); }}
            onPreview={(q, interaction, sequence) => { if (selected !== null) onParameterPreview?.(parameterKey(selected,'q'),q,interaction,sequence); }} />
          {selectedBand ? fieldOverlay('q') : null}
        </div>
        {selectedBand && selected !== null ? <button type="button" className="eq-focus-remove" aria-label={`Remove band ${selected+1}`}
          onClick={() => { commit(selected, { enabled: 0 }); setSelected(null); }}>Remove</button> : null}
      </div>}
    </div>
  </div>;
}
