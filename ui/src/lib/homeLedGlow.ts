/** A gentle shared breath, scaled beneath the device's global brightness. */
export function homeLedGlowFrame(now: number, startedAt: number) {
  const phase = (Math.max(0, now - startedAt) % 2400) / 2400;
  const level = Math.round(64 + 191 * (1 - Math.cos(2 * Math.PI * phase)) / 2);
  return { rgb: [level, level, level] as [number, number, number], intervalMs: 80 };
}
