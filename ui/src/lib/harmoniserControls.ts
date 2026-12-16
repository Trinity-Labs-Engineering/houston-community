import type { Pedal } from '../components/views/models/virtual-stack/types';

// Numeric order matches MODE_ENCODING.py and the native Guitarix plugins.
export const HARMONY_TONICS = ['A', 'A#', 'B', 'C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#'];
export const HARMONY_MODES = ['Major', 'Dorian', 'Phrygian', 'Lydian', 'Mixolydian', 'Minor', 'Locrian'];
export const HARMONY_INTERVALS = ['-12', '↓7th', '↓13th', '↓5th', '↓11th', '↓3rd', '↓9th', '-', '↑9th', '↑3rd', '↑11th', '↑5th', '↑13th', '↑7th', '+12'];

export function harmoniserValueFormatter(pedal: Pedal, key: string): ((value: number) => string) | undefined {
  const source = pedal.parameterDefs?.find((parameter) => parameter.key === key)?.gtx_name ?? '';
  if (!/^(dual_harmoniser|harmoniser)\./.test(source)) return undefined;
  const parameter = source.split('.')[1];
  if (parameter === 'tonic') return (value) => HARMONY_TONICS[Math.max(0, Math.min(11, Math.round(value)))];
  if (parameter === 'mode') return (value) => HARMONY_MODES[Math.max(0, Math.min(6, Math.round(value)))];
  if (['interval', 'voice1', 'voice2'].includes(parameter)) {
    return (value) => HARMONY_INTERVALS[Math.max(0, Math.min(14, Math.round(value) + 7))];
  }
  if (parameter === 'mix') return (value) => `${Math.round(value)}:${100 - Math.round(value)}`;
  return (value) => value <= 0 ? 'Off' : `${(20 * Math.log10(value / 50)).toFixed(1)} dB`;
}
