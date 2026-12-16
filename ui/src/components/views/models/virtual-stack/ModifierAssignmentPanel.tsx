import { Activity, ArrowDownUp, AudioLines, Dices, Pause, Play, Trash2, Waves } from 'lucide-react';
import { useEffect, useState } from 'react';
import { subscribeModifierRuntimeStatus } from '../../../../lib/modifierRuntimeStatus';
import { DEFAULT_MODIFIER_SETTINGS, MODIFIER_LABELS, isModifierAssignment, type ModifierKind, type ModifierSettings, type ModifierWaveform, type ParameterModifierAssignment } from '../../../../lib/parameterModifiers';
import { parameterExpressionRange, type ParameterExpressionAssignment } from '../../../../lib/presetExpressionAssignments';
import { potValueFormatter } from '../../../../lib/potValueDisplay';
import { ExpressionAssignmentRange } from './ExpressionAssignmentRange';
import type { ExpressionAssignmentControl } from './ExpressionAssignmentPanel';
import './modifierAssignmentPanel.css';

const ICONS = { lfo: Waves, envelope: Activity, pitch: AudioLines, random: Dices };
const SHORT_LABELS: Record<ModifierKind, string> = { lfo: 'LFO', envelope: 'Env', pitch: 'Pitch', random: 'Random' };
const WAVEFORMS: { value: ModifierWaveform; label: string; path: string }[] = [
  { value: 'sine', label: 'Sine', path: 'M2 16C10-2 14-2 24 16S38 34 46 16' },
  { value: 'triangle', label: 'Triangle', path: 'M2 16 13 3 35 29 46 16' },
  { value: 'square', label: 'Square', path: 'M2 27V5H24V27H46V5' },
  { value: 'saw', label: 'Sawtooth', path: 'M2 27 24 5V27L46 5' },
];

function WaveformPicker({ value, onChange }: { value: ModifierWaveform; onChange: (value: ModifierWaveform) => void }) {
  return <div className="modifier-waveforms" role="group" aria-label="LFO waveform">
    {WAVEFORMS.map(wave => <button type="button" key={wave.value} aria-label={`${wave.label} waveform`} title={wave.label}
      aria-pressed={value === wave.value} onClick={() => onChange(wave.value)}>
      <svg viewBox="0 0 48 32" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={wave.path} /></svg>
    </button>)}
  </div>;
}

function Setting({ label, value, min, max, step = 1, unit = '', onChange }: {
  label: string; value: number; min: number; max: number; step?: number; unit?: string; onChange: (value: number) => void;
}) {
  return <label className="modifier-setting">
    <span>{label === 'Sensitivity' ? 'Sense' : label === 'Smoothing' ? 'Smooth' : label}</span>
    <input type="range" aria-label={label} aria-orientation="vertical" min={min} max={max} step={step} value={value}
      onChange={event => onChange(Number(event.target.value))} />
    <output>{Number(value.toFixed(2))}{unit}</output>
  </label>;
}

export function ModifierAssignmentPanel({ control, assignment, onAssignmentChange, runtimeEnabled = true }: {
  control: ExpressionAssignmentControl;
  assignment: ParameterExpressionAssignment | null;
  onAssignmentChange: (assignment: ParameterExpressionAssignment | null) => void;
  runtimeEnabled?: boolean;
}) {
  const modifier = isModifierAssignment(assignment) ? assignment : null;
  const needsInput = Boolean(modifier?.enabled && (modifier.kind === 'envelope' || modifier.kind === 'pitch'));
  const [inputAvailable, setInputAvailable] = useState(false);
  useEffect(() => {
    setInputAvailable(false);
    if (!runtimeEnabled || !needsInput) return;
    return subscribeModifierRuntimeStatus(status => setInputAvailable(status?.inputAvailable === true));
  }, [needsInput, runtimeEnabled]);
  const low = Math.min(control.min, control.max), high = Math.max(control.min, control.max);
  const range = parameterExpressionRange(assignment, low, high);
  const format = control.valueFormatter ?? potValueFormatter(control);
  const update = (changes: Partial<ParameterModifierAssignment>) => {
    if (modifier) onAssignmentChange({ ...modifier, ...range, ...changes });
  };
  const settings = modifier?.settings ?? DEFAULT_MODIFIER_SETTINGS;
  const setting = (key: keyof ModifierSettings, value: number | string) => update({ settings: { ...settings, [key]: value } });
  return <section className="modifier-assignment-panel" aria-label="Modifier assignment" data-modifier-control={control.label}>
    <div className="modifier-target"><strong>{control.label}</strong>
      {needsInput && runtimeEnabled ? <span className="modifier-input-status" data-connected={inputAvailable} role="status"
        aria-label={inputAvailable ? 'Clean Input Connected' : 'Waiting for Clean Input'} title={inputAvailable ? 'Clean Input Connected' : 'Waiting for Clean Input'} /> : null}
    </div>
    <div className="modifier-sources" role="group" aria-label="Modifier source">
      {(Object.keys(MODIFIER_LABELS) as ModifierKind[]).map(kind => {
        const Icon = ICONS[kind];
        return <button type="button" key={kind} aria-label={MODIFIER_LABELS[kind]} aria-pressed={modifier?.kind === kind}
          onClick={() => onAssignmentChange({ source: 'modifier', kind, enabled: true, ...range,
            inverted: modifier?.inverted ?? false, settings: { ...(modifier?.settings ?? DEFAULT_MODIFIER_SETTINGS) } })}>
          <Icon aria-hidden="true" /><span>{SHORT_LABELS[kind]}</span>
        </button>;
      })}
    </div>
    {modifier ? <>
      <div className="modifier-settings" data-source={modifier.kind}>
        {modifier.kind === 'lfo' ? <WaveformPicker value={settings.waveform} onChange={value => setting('waveform', value)} /> : null}
        {modifier.kind === 'lfo' || modifier.kind === 'random' ? <Setting label="Rate" value={settings.rate_hz} min={.05} max={5} step={.05} unit=" Hz" onChange={value => setting('rate_hz', value)} /> : null}
        {modifier.kind === 'envelope' ? <>
          <Setting label="Attack" value={settings.attack_ms} min={1} max={2000} unit=" ms" onChange={value => setting('attack_ms', value)} />
          <Setting label="Release" value={settings.release_ms} min={10} max={5000} step={10} unit=" ms" onChange={value => setting('release_ms', value)} />
          <Setting label="Sensitivity" value={settings.sensitivity} min={.1} max={20} step={.1} unit="×" onChange={value => setting('sensitivity', value)} />
        </> : null}
        {modifier.kind === 'pitch' ? <>
          <Setting label="Low Note" value={settings.low_hz} min={20} max={settings.high_hz - 1} unit=" Hz" onChange={value => setting('low_hz', value)} />
          <Setting label="High Note" value={settings.high_hz} min={settings.low_hz + 1} max={2000} unit=" Hz" onChange={value => setting('high_hz', value)} />
        </> : null}
        {modifier.kind === 'pitch' || modifier.kind === 'random' ? <Setting label="Smoothing" value={settings.smoothing_ms} min={0} max={2000} step={10} unit=" ms" onChange={value => setting('smoothing_ms', value)} /> : null}
      </div>
      <div className="modifier-range" role="group" aria-label="Parameter range">
        <ExpressionAssignmentRange sourceLabel="modifier" showValue={false} key={control.key ?? control.label} low={low} high={high} minimum={range.minimum} maximum={range.maximum}
          step={control.step && control.step > 0 ? control.step : Math.max((high - low) / 100, .001)} value={control.value}
          valueFormatter={format} onChange={(field, value) => update({ [field]: value })} />
      </div>
      <div className="modifier-actions" role="group" aria-label="Modifier actions">
        <button type="button" aria-label="Inverted" aria-pressed={modifier.inverted} onClick={() => update({ inverted: !modifier.inverted })}>
          <ArrowDownUp aria-hidden="true" /><span>Invert</span>
        </button>
        <button type="button" aria-pressed={modifier.enabled} onClick={() => update({ enabled: !modifier.enabled })}>
          {modifier.enabled ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}<span>{modifier.enabled ? 'Pause' : 'Resume'}</span>
        </button>
        <button type="button" onClick={() => onAssignmentChange(null)}><Trash2 aria-hidden="true" /><span>Remove</span></button>
      </div>
    </> : null}
  </section>;
}
