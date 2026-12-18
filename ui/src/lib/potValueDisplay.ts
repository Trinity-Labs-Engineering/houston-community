import { auditionValueFormatter } from './auditionControls';
import { harmoniserValueFormatter } from './harmoniserControls';
import { compressorModelValueFormatter } from './compressorModelControls';
import { modulationControl } from './modulationControls';
import { isDelayTime, delayMilliseconds, formatDelayMilliseconds } from './delayControls';
import type { Pedal } from '../components/views/models/virtual-stack/types';

interface PotDisplayControl {
  label: string;
  min: number;
  max: number;
  key?: string;
  gtxName?: string;
  gtx_name?: string;
  potType?: string;
  pot_type?: string;
}

const preciseNumber = (value: number) => String(Number(value.toPrecision(5)));

/** Presentation only: callers keep native values for gestures, persistence and DSP. */
export function potValueFormatter(control: PotDisplayControl, readout = false): (value: number) => string {
  if (/^(?:mnam_|ir_)?tone_(?:[ab]_)?(?:bass|middle|treble)$/.test(control.key ?? '')) {
    return value => `${value.toFixed(1)} dB`;
  }
  if (/^(smbPitchShift|dual_pitch|harmoniser|dual_harmoniser|virtual_capo)\.bass_mode$/.test(control.gtxName ?? control.gtx_name ?? '')) {
    return value => value >= 0.5 ? 'Bass' : 'Guitar';
  }
  if ((control.gtxName ?? control.gtx_name) === 'virtual_capo.semitone') {
    return value => `${value > 0 ? '+' : ''}${Math.round(value)}${readout ? ' st' : ''}`;
  }
  if (isDelayTime(control.gtxName ?? control.gtx_name)) {
    return value => formatDelayMilliseconds(delayMilliseconds(value));
  }
  const identity = `${control.label} ${(control.gtxName ?? control.gtx_name ?? control.key ?? '').split('.').pop()}`
    .replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_/()-]/g, ' ').toLowerCase();
  const fraction = (value: number) => control.max === control.min ? 0
    : Math.max(0, Math.min(1, (value - control.min) / (control.max - control.min)));
  const knobValue = (value: number) => (fraction(value) * 10).toFixed(readout ? 0 : 1);
  if (/\b(mix|wet|dry|drywet|wetdry|percent)\b/.test(identity)) {
    return value => `${Math.round(fraction(value) * 100)}%`;
  }
  const source = control.gtxName ?? control.gtx_name ?? '';
  if (source.startsWith('ltvir_dual.')) {
    const field = source.slice(11);
    if (field.startsWith('rate_')) return v => v.toFixed(2) + '×';
    if (field === 'bpm') return v => Math.round(v) + ' BPM';
    if (['p', 'q', 'beats'].includes(field)) return v => String(Math.round(v));
    if (field === 'offset') return v => v.toFixed(3) + ' cyc';
    return v => Number((100 * v).toFixed(1)) + '%';
  }
  if (source === 'ltvir.phase_position') return value => `${(value * 100).toFixed(1)}%`;
  if (source === 'spring_reverb.character') {
    return value => ['Tight', 'Wide', 'Balanced'][Math.max(0, Math.min(2, Math.round(value)))];
  }
  if (/^(axface|astrofuzz)\.Attack$/i.test(source) || source === 'plate_reverb.decay') {
    return knobValue;
  }
  const potType = String(control.potType ?? control.pot_type ?? '').toLowerCase();
  if (potType === 'toggle') {
    return value => fraction(value) >= .5 ? 'On' : 'Off';
  }
  if (readout && /\b(?:d ?b|threshold)\b/.test(identity)) {
    return value => `${Math.round(value)} dB`;
  }
  // Physical quantities and discrete choices retain their native units/values.
  if (['tap pot', 'stepped pot', 'integer pot'].includes(potType)
    || /\b(bpm|tempo|rate|speed|freq\w*|hz|khz|pitch|detune|semitone\w*|cent\w*|tonic|interval|voice[12]|octave\w*|tuning|time|delay|predelay|attack|release|relese|hold|decay|window|ms|seconds?|ratio|threshold|knee|q|bandwidth|highpass|lowpass|howpass|cutoff)\b/.test(identity)) {
    if (readout) {
      if (potType === 'tap pot' || /\b(?:\w*bpm|tempo)\b/.test(identity)) {
        return value => `${modulationControl(source) ? Number(value.toFixed(1)) : Math.round(value)} BPM`;
      }
      if (/\b(khz|hz|freq\w*|highpass|lowpass|howpass|cutoff)\b/.test(identity)) {
        const unit = /\bk ?hz\b/.test(identity) ? 'kHz' : 'Hz';
        return value => `${Number(value.toFixed(Math.abs(value) < 20 ? 2 : 0))} ${unit}`;
      }
      if (/\bms\b/.test(identity)) {
        return value => `${Number(value.toFixed(Math.abs(value) < 1 ? 2 : 0))} ms`;
      }
      if (/\b(?:s|seconds?)\b/.test(identity)) {
        return value => `${Number(value.toFixed(1))} s`;
      }
      return value => String(Number(value.toFixed(Math.abs(value) < 10 ? 2 : 0)));
    }
    return preciseNumber;
  }
  return knobValue;
}

export function pedalPotValueFormatter(pedal: Pedal, control: PotDisplayControl & { key: string }, readout = false): (value: number) => string {
  const definition = pedal.parameterDefs?.find(parameter => parameter.key === control.key);
  const displayControl = { ...definition, ...control };
  // Preserve named switch positions and musical intervals, while mix and level
  // controls use the same display scale as every other pedal.
  const source = definition?.gtx_name ?? '';
  return compressorModelValueFormatter(source)
    ?? auditionValueFormatter(pedal, control.key)
    ?? (/^(dual_harmoniser|harmoniser)\.(tonic|mode|interval|voice1|voice2)$/.test(source)
      ? harmoniserValueFormatter(pedal, control.key) : undefined)
    ?? potValueFormatter(displayControl, readout);
}
