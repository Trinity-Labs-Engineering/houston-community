export const LEVEL_METER_GRADIENT_HORIZONTAL =
  'linear-gradient(to right, #22c55e 0% 75%, #facc15 75% 90%, #ef4444 90% 100%)';

export const LEVEL_METER_GRADIENT_VERTICAL =
  'linear-gradient(to top, #22c55e 0% 75%, #facc15 75% 90%, #ef4444 90% 100%)';

export function levelMeterClipPath(
  percent: number,
  orientation: 'horizontal' | 'vertical',
): string {
  const boundedPercent = Math.max(0, Math.min(100, Number.isFinite(percent) ? percent : 0));
  const hiddenPercent = 100 - boundedPercent;
  return orientation === 'vertical'
    ? `inset(${hiddenPercent}% 0 0 0)`
    : `inset(0 ${hiddenPercent}% 0 0)`;
}
