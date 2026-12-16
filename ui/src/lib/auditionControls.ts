import driveLibrary from '@pytarix/pedals/lib/Drive.json';
import fuzzLibrary from '@pytarix/pedals/lib/Fuzz.json';
import type { Pedal } from '../components/views/models/virtual-stack/types';

const labelsBySource = new Map<string, string[]>(
  [...driveLibrary, ...fuzzLibrary].flatMap((pedal) => pedal.pots.flatMap((pot) =>
    'value_labels' in pot ? [[pot.gtx_name, pot.value_labels as string[]] as const] : [])),
);

// Resolve by the DSP control identity so the labels also work on hydrated presets.
export function auditionValueFormatter(pedal: Pedal, key: string): ((value: number) => string) | undefined {
  const source = pedal.parameterDefs?.find((definition) => definition.key === key)?.gtx_name ?? '';
  const labels = labelsBySource.get(source);
  return labels ? (value) => labels[Math.max(0, Math.min(labels.length - 1, Math.round(value)))] : undefined;
}
