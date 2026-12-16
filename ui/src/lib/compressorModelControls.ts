import compressionLibrary from '@pytarix/pedals/lib/Compression.json';
import type { Pedal } from '../components/views/models/virtual-stack/types';

const modelIds = new Set(['studio_compressor', 'fet_compressor', 'opto_compressor']);
const ratioLabels = compressionLibrary.find(model => model.id === 'fet_compressor')!
  .pots.find(pot => pot.gtx_name === 'fet_compressor.ratio')!.value_labels!;
const number = (value: number) => String(Number(value.toFixed(2)));

export const compressorModels = compressionLibrary.filter(model => model.id && modelIds.has(model.id));

export function compressorModelId(pedal: Pedal): string | undefined {
  return pedal.parameterDefs?.map(definition => definition.gtx_name?.split('.')[0])
    .find((prefix): prefix is string => Boolean(prefix && modelIds.has(prefix)));
}

/** Native units also apply to renamed/hydrated presets, using their DSP IDs. */
export function compressorModelValueFormatter(source: string): ((value: number) => string) | undefined {
  const [model, key] = source.split('.');
  if (!modelIds.has(model)) return undefined;
  if (key === 'ratio') {
    return model === 'fet_compressor'
      ? value => ratioLabels[Math.max(0, Math.min(3, Math.round(value)))]
      : value => `${number(value)}:1`;
  }
  if (key === 'attack') return value => `${number(value)} ${model === 'fet_compressor' ? 'µs' : 'ms'}`;
  if (key === 'release') return value => `${number(value)} ms`;
  if (key === 'recovery') return value => `${number(value)}×`;
  if (key === 'colour' || key === 'mix') return value => `${Math.round(value)}%`;
  if (['threshold', 'knee', 'makeup', 'input', 'output'].includes(key)) return value => `${number(value)} dB`;
  return undefined;
}
