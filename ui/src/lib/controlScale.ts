/** Knob position only. Stored values, RPCs and clock assignments stay in native units. */
export function controlPosition(value: number, min: number, max: number, logarithmic = false): number {
  if (max === min) return 0;
  const bounded = Math.max(Math.min(min, max), Math.min(Math.max(min, max), value));
  return logarithmic && min > 0 && max > min
    ? Math.log(bounded / min) / Math.log(max / min)
    : (bounded - min) / (max - min);
}

export function controlValue(position: number, min: number, max: number, logarithmic = false): number {
  const bounded = Math.max(0, Math.min(1, position));
  return logarithmic && min > 0 && max > min
    ? min * Math.pow(max / min, bounded)
    : min + bounded * (max - min);
}
