import type { PedalParameterDefinition } from '../components/views/models/virtual-stack/types';

/** Old catalog midpoint defaults put both feedback filters at 10,010 Hz. */
export function repairDigitalDelayDefaults(definitions: PedalParameterDefinition[] | undefined, parameters: Record<string, number>) {
  const high = definitions?.find((definition) => definition.gtx_name === 'dide.highpass')?.key;
  const low = definitions?.find((definition) => definition.gtx_name === 'dide.howpass')?.key;
  if (!high || !low) return parameters;
  const highAliases = ['dide.highpass', high, 'highpass'];
  const lowAliases = ['dide.howpass', low, 'howpass', 'lowpass'];
  const highValue = highAliases.map((key) => parameters[key]).find((value) => value !== undefined);
  const lowValue = lowAliases.map((key) => parameters[key]).find((value) => value !== undefined);
  if (highValue !== 10010 || lowValue !== 10010) return parameters;
  const result = { ...parameters };
  for (const [aliases, canonical, value] of [[highAliases, high, 120], [lowAliases, low, 12000]] as const) {
    aliases.forEach((key) => { if (key in result) result[key] = value; });
    result[canonical] = value;
  }
  return result;
}
