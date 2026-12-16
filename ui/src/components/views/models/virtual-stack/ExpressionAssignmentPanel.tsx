import { potValueFormatter } from '../../../../lib/potValueDisplay';
import { availableTempoSubdivisions, effectiveTempoSubdivision, tempoTapHistory } from '../../../../lib/tempoSubdivisions';
import { useEffect, useRef, useState } from 'react';
import { connectHoustonApi } from '../../../../lib/houstonApi';
import { ExpressionAssignmentRange } from './ExpressionAssignmentRange';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { MidiNumberInput } from '../../MidiNumberInput';
import './expressionAssignmentPanel.css';
import { ModifierAssignmentPanel } from './ModifierAssignmentPanel';
import { isModifierAssignment, MODIFIER_LABELS } from '../../../../lib/parameterModifiers';
import {
  expressionAssignmentPedal,
  expressionAssignmentLabel,
  isMidiClockAssignment,
  parameterExpressionRange,
  type MidiClockSubdivision,
  type ParameterExpressionAssignment,
  type ParameterExpressionPedalAssignment,
} from '../../../../lib/presetExpressionAssignments';

export interface ExpressionAssignmentControl {
  key?: string;
  gtxName?: string;
  gtx_name?: string;
  potType?: string;
  pot_type?: string;
  valueFormatter?: (value: number) => string;
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
}

interface ExpressionAssignmentPanelProps {
  mode?: 'expression' | 'modifiers';
  control: ExpressionAssignmentControl;
  assignment: ParameterExpressionAssignment | null;
  runtimeEnabled?: boolean;
  clockEligible?: boolean;
  clockBpm?: number | null;
  className?: string;
  onManualTempoChange?: (bpm: number, subdivision: MidiClockSubdivision) => void;
  onValuePreview?: (value: number) => void;
  onAssignmentChange: (assignment: ParameterExpressionAssignment | null) => void;
}

function formattedValue(value: number): number {
  return Number.isInteger(value) ? value : Number(value.toPrecision(5));
}

const MIDI_CLOCK_SUBDIVISION_LABELS: Record<MidiClockSubdivision, string> = {
  .0625: '16 beats',
  .125: '8 beats',
  .25: 'Whole note',
  .5: 'Half note',
  1: 'Quarter note',
  2: '8th note',
  3: 'Quarter triplet',
  4: '16th note',
  6: '8th triplet',
  8: '32nd note',
  12: '16th triplet',
};

function SubdivisionPicker({ value, choices, onChange }: {
  value: MidiClockSubdivision | null;
  choices: MidiClockSubdivision[];
  onChange: (value: MidiClockSubdivision) => void;
}) {
  const index = value === null ? -1 : choices.indexOf(value);
  return (
    <div className="expression-assignment-subdivision mt-2 flex items-center gap-2" role="group" aria-label="Tempo subdivision">
      <button type="button" aria-label="Previous subdivision" disabled={index <= 0}
        onClick={() => onChange(choices[index - 1])}
        className="flex h-16 w-16 shrink-0 items-center justify-center rounded-xl border border-white/16 bg-white/6 disabled:opacity-25">
        <ChevronLeft size={32} />
      </button>
      <div className="min-w-0 flex-1 text-center text-orange-100" aria-live="polite">
        <div className="text-[25px] font-black leading-tight">{value === null ? 'Tempo out of range' : MIDI_CLOCK_SUBDIVISION_LABELS[value]}</div>
        <div className="text-[18px] font-bold opacity-70">{value === null ? 'No supported subdivision' : `${value}× tempo`}</div>
      </div>
      <button type="button" aria-label="Next subdivision" disabled={index < 0 || index >= choices.length - 1}
        onClick={() => onChange(choices[index + 1])}
        className="flex h-16 w-16 shrink-0 items-center justify-center rounded-xl border border-white/16 bg-white/6 disabled:opacity-25">
        <ChevronRight size={32} />
      </button>
    </div>
  );
}

function ManualTempoControl({ control, onApply }: {
  control: ExpressionAssignmentControl;
  onApply: (bpm: number, subdivision: MidiClockSubdivision) => void;
}) {
  const [bpm, setBpm] = useState(String(Math.round(control.value)));
  const [subdivision, setSubdivision] = useState<MidiClockSubdivision>(1);
  const taps = useRef<number[]>([]);
  const parsedBpm = bpm === '' ? NaN : Number(bpm);
  const choices = availableTempoSubdivisions(parsedBpm, control.min, control.max);
  const effective = effectiveTempoSubdivision(parsedBpm, subdivision, control.min, control.max);
  const valid = effective !== null;
  return (
    <div className="expression-assignment-manual mt-3 border-t border-white/12 pt-3">
      <div className="expression-assignment-manual-input flex items-center gap-3">
        <div className="min-w-0 flex-1 overflow-hidden rounded-xl border border-white/20 bg-white/6">
          <MidiNumberInput value={bpm} min={1} max={Math.max(1, Math.ceil(Math.max(control.min, control.max)))}
            deferMinClamp ariaLabel="Manual tempo BPM" onChange={setBpm} />
        </div>
        <span className="text-[24px] font-bold">BPM</span>
        <button type="button" disabled={!valid} data-osk-dismiss="true"
          onClick={() => { if (effective !== null) onApply(Number(bpm), effective); }}
          className="min-h-16 rounded-xl border border-orange-400 bg-orange-500/22 px-4 text-[24px] font-black text-orange-100 disabled:opacity-25">
          Apply
        </button>
      </div>
      <SubdivisionPicker value={effective} choices={choices} onChange={(next) => {
        setSubdivision(next);
        if (valid) onApply(Number(bpm), next);
      }} />
      <button type="button" className="mt-2 min-h-12 w-full rounded-xl border border-white/20 bg-white/6 text-[22px] font-bold"
        onClick={() => {
          taps.current = tempoTapHistory(taps.current, Date.now(), control.min);
          const intervals = taps.current.length - 1;
          const elapsed = taps.current[intervals] - taps.current[0];
          if (intervals < 1 || elapsed <= 0) return;
          const tempo = Number((60000 * intervals / elapsed).toFixed(1));
          const division = effectiveTempoSubdivision(tempo, subdivision, control.min, control.max);
          if (division === null) return;
          setBpm(String(tempo));
          onApply(tempo, division);
        }}>Tap Tempo</button>
      <div className="expression-assignment-help mt-2 text-[20px] leading-snug text-white/58">
        Only subdivisions within this effect's range are available.
      </div>
    </div>
  );
}

export function ExpressionAssignmentPanel(props: ExpressionAssignmentPanelProps) {
  return props.mode === 'modifiers' ? <ModifierAssignmentPanel {...props} /> : <ExpressionPedalAssignmentPanel {...props} />;
}

function ExpressionPedalAssignmentPanel({
  control,
  assignment,
  runtimeEnabled = true,
  clockEligible = false,
  clockBpm = null,
  className = '',
  onManualTempoChange,
  onValuePreview,
  onAssignmentChange,
}: ExpressionAssignmentPanelProps) {
  const formatControlValue = control.valueFormatter ?? potValueFormatter(control);
  const low = Math.min(control.min, control.max);
  const high = Math.max(control.min, control.max);
  const range = parameterExpressionRange(assignment, low, high);
  const sliderStep = Number.isFinite(control.step) && Number(control.step) > 0
    ? Number(control.step)
    : Math.max((high - low) / 100, 0.001);

  const expressionPedal = expressionAssignmentPedal(assignment);
  const [sample, setSample] = useState<{ pedal: 1 | 2; value: number } | null>(null);
  const liveInput = runtimeEnabled && sample && sample.pedal === expressionPedal ? sample.value : null;
  useEffect(() => {
    setSample(null);
    if (!runtimeEnabled || expressionPedal === null) return;
    let disposed = false;
    let unsubscribe: (() => void) | undefined;
    void connectHoustonApi().then(api => {
      if (!disposed && api) unsubscribe = api.subscribeExpressionEvents(event => {
        if (!disposed && event.pedal === expressionPedal && Number.isFinite(event.value)) {
          setSample({ pedal: expressionPedal, value: Math.max(0, Math.min(127, Math.trunc(event.value))) });
        }
      }, { replayLatest: true });
    }).catch(() => undefined);
    return () => { disposed = true; unsubscribe?.(); };
  }, [expressionPedal, runtimeEnabled]);
  const inverted = assignment && !isMidiClockAssignment(assignment) && assignment.inverted;
  const position = liveInput === null ? null : (inverted ? 127 - liveInput : liveInput) / 127;
  const mapped = position === null ? control.value : range.minimum + (range.maximum - range.minimum) * position;
  const liveValue = Math.max(range.minimum, Math.min(range.maximum, position !== null && control.step && control.step > 0
    ? range.minimum + Math.round((mapped - range.minimum) / control.step) * control.step : mapped));
  const preview = useRef(onValuePreview);
  preview.current = onValuePreview;
  useEffect(() => {
    if (position === null || !preview.current) return;
    // Controls can restore preset values and replace their preview handlers in
    // this same effect flush. Apply the held position once both have settled.
    let active = true;
    queueMicrotask(() => {
      if (active) preview.current?.(liveValue);
    });
    return () => { active = false; };
  }, [control.key, control.label, liveValue, position]);
  const clockActive = clockEligible && isMidiClockAssignment(assignment);
  const clockChoices = availableTempoSubdivisions(clockBpm, low, high);
  const clockSubdivision = effectiveTempoSubdivision(clockBpm, isMidiClockAssignment(assignment) ? assignment.subdivision : 1, low, high);
  const updateActiveAssignment = (updates: Partial<ParameterExpressionPedalAssignment>) => {
    if (expressionPedal === null || !assignment || isMidiClockAssignment(assignment)) {
      return;
    }
    onAssignmentChange({
      ...assignment,
      minimum: range.minimum,
      maximum: range.maximum,
      inverted: assignment.inverted === true,
      ...updates,
    });
  };

  return (
    <section
      className={`expression-assignment-panel rounded-2xl border border-white/16 bg-black/90 p-[16px] text-white shadow-2xl backdrop-blur-xl ${className}`}
      data-expression-control={control.label}
      data-clock-eligible={clockEligible}
      onClick={(event) => event.stopPropagation()}
      aria-label="Expression Assignment"
    >
      <div className="expression-assignment-control flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <div className="min-w-0 break-words text-[36px] font-black leading-tight text-white/94">{control.label}</div>
        <div className="text-[30px] font-semibold tabular-nums text-white/80">
          {formatControlValue(liveValue)}
        </div>
      </div>
      <div className={`expression-assignment-sources mt-3 grid ${clockEligible ? 'grid-cols-4' : 'grid-cols-3'} gap-2`}>
        {([null, 1, 2] as const).map((option) => {
          const active = !clockActive && !isModifierAssignment(assignment) && expressionPedal === option;
          return (
            <button
              key={option ?? 'none'}
              type="button"
              onClick={() => onAssignmentChange(option === null ? null : {
                pedal: option,
                minimum: range.minimum,
                maximum: range.maximum,
                inverted: Boolean(assignment && !isMidiClockAssignment(assignment) && assignment.inverted === true),
              })}
              aria-pressed={active}
              className={`min-h-[64px] rounded-xl border px-2 py-2 text-[30px] font-black transition-colors ${active ? 'border-white bg-white text-black' : 'border-white/16 bg-white/6 text-white/68 hover:bg-white/12'}`}
            >
              {expressionAssignmentLabel(option)}
            </button>
          );
        })}
        {clockEligible ? (
          <button
            type="button"
            onClick={() => onAssignmentChange({ source: 'clock', subdivision: 1 })}
            aria-pressed={clockActive}
            className={`min-h-[64px] rounded-xl border px-2 py-2 text-[30px] font-black transition-colors ${clockActive ? 'border-white bg-white text-black' : 'border-white/16 bg-white/6 text-white/68 hover:bg-white/12'}`}
          >
            Clock
          </button>
        ) : null}
      </div>
      {isModifierAssignment(assignment) ? <p className="expression-assignment-help mt-3">{MODIFIER_LABELS[assignment.kind]} assigned. Open Modifiers to edit it, or choose an expression source to replace it.</p> : clockActive ? (
        <div className="mt-3 border-t border-white/12 pt-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2 text-[24px] font-black leading-tight text-white/80">
            <span>Clock Subdivision</span>
            <span
              className={`tabular-nums ${clockBpm === null ? 'text-white/42' : 'text-[#00c46e]'}`}
              role="status"
            >
              {clockBpm === null ? 'Waiting for clock' : `${formattedValue(clockBpm)} BPM received`}
            </span>
          </div>
          <SubdivisionPicker value={clockSubdivision} choices={clockChoices}
            onChange={(subdivision) => onAssignmentChange({ source: 'clock', subdivision })} />
          <div className="expression-assignment-help mt-2 text-[20px] leading-snug text-white/58">
            Clock follows your selected subdivision within this effect's range.
          </div>
        </div>
      ) : assignment && !isMidiClockAssignment(assignment) ? (
        <div className="expression-assignment-range mt-3 border-t border-white/12 pt-2">
          <ExpressionAssignmentRange key={control.label} low={low} high={high} minimum={range.minimum} maximum={range.maximum}
            step={sliderStep} value={liveValue} valueFormatter={formatControlValue} onChange={(field, value) => updateActiveAssignment({ [field]: value })} />
          <div className="mt-2" role="group" aria-label="Expression direction">
            <div className="grid grid-cols-2 gap-2">
              {([false, true] as const).map((inverted) => (
                <button
                  key={String(inverted)}
                  type="button"
                  onClick={() => updateActiveAssignment({ inverted })}
                  aria-pressed={(assignment.inverted === true) === inverted}
                  className={`min-h-[64px] rounded-xl border px-3 py-2 text-[30px] font-black transition-colors ${(assignment.inverted === true) === inverted ? 'border-orange-400 bg-orange-500/22 text-orange-100' : 'border-white/16 bg-white/6 text-white/58 hover:bg-white/12'}`}
                >
                  {inverted ? 'Inverted' : 'Normal'}
                </button>
              ))}
            </div>
          </div>
        </div>
      ) : null}
      {clockEligible && !assignment && onManualTempoChange ? (
        <ManualTempoControl control={control} onApply={onManualTempoChange} />
      ) : null}
    </section>
  );
}
