import library from '@pytarix/pedals/lib/Delay.json';
import type { PedalParameterDefinition } from '../components/views/models/virtual-stack/types';

const times = new Map(library.flatMap(pedal => pedal.pots)
  .filter(pot => pot.gtx_name.endsWith('.bpm')).map(pot => [pot.gtx_name, pot]));
export const isDelayTime = (source?: string) => times.has(source ?? '');
export const delayMilliseconds = (bpm: number) => 60000 / Math.max(Number.EPSILON, bpm);
export const delayBpm = (milliseconds: number) => 60000 / Math.max(Number.EPSILON, milliseconds);
export const formatDelayMilliseconds = (milliseconds: number) => `${Math.round(milliseconds)} ms`;

export function delayTempoPanelControl<T extends { gtx_name?: string }>(control: T) {
  return isDelayTime(control.gtx_name) ? { ...control, label: 'Tempo (BPM)',
    valueFormatter: (value: number) => `${Number(value.toFixed(1))} BPM` } : control;
}

export function refreshDelayDefinitions(definitions?: PedalParameterDefinition[]) {
  return definitions?.map(definition => {
    const pot = times.get(definition.gtx_name ?? '');
    return pot ? { ...definition, min: pot.min_val, max: pot.max_val, step: pot.step,
      default_value: pot.default_val, label: pot.display_name, display_name: pot.display_name,
      pot_type: pot.pot_type } : definition;
  });
}

interface KnobProps {
  value: number; defaultValue?: number; min: number; max: number; step?: number;
  logarithmic?: boolean;
  valueFormatter?: (value: number) => string;
  onChange: (value: number) => void;
  onPreview?: (value: number, interactionId: string, sequence: number) => void;
  registerExternalPreview?: (handler: ((value: number) => void) | null) => void;
  onRenderedValueChange?: (value: number, dragging: boolean) => void;
}

/** Present and adjust time in ms; every commit/preview remains native BPM.
 * This also preserves saved expression bounds and clock assignments. */
export function delayTimeKnobProps<T extends KnobProps>(source: string | undefined, props: T): T {
  if (!isDelayTime(source)) return props;
  return { ...props, value: delayMilliseconds(props.value),
    defaultValue: props.defaultValue === undefined ? undefined : delayMilliseconds(props.defaultValue),
    min: delayMilliseconds(props.max), max: delayMilliseconds(props.min), step: 1,
    logarithmic: true, valueFormatter: formatDelayMilliseconds,
    onChange: value => props.onChange(delayBpm(value)),
    onPreview: props.onPreview ? (value, interaction, sequence) => props.onPreview!(delayBpm(value), interaction, sequence) : undefined,
    registerExternalPreview: props.registerExternalPreview ? handler => props.registerExternalPreview!(handler
      ? value => handler(delayMilliseconds(value)) : null) : undefined,
    onRenderedValueChange: props.onRenderedValueChange ? (value, dragging) => props.onRenderedValueChange!(delayBpm(value), dragging) : undefined,
  };
}

export function nudgeDelayTime(bpm: number, minimumBpm: number, maximumBpm: number, direction: number) {
  const ms = Math.max(delayMilliseconds(maximumBpm), Math.min(delayMilliseconds(minimumBpm),
    Math.round(delayMilliseconds(bpm)) + direction));
  return delayBpm(ms);
}
