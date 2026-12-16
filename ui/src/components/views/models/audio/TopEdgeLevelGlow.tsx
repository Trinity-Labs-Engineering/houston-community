import { meterFillPercent, type LiveMeterReading } from '../../../../lib/liveLevelMeter';

interface TopEdgeLevelGlowProps {
  reading: LiveMeterReading;
  className?: string;
}

function glowColorForDb(db: number, available: boolean) {
  if (!available) {
    return {
      rgb: '148,163,184',
      tailAlpha: 0.22,
      coreAlpha: 0.38,
      glowAlpha: 0.25,
    };
  }

  if (db > 8) {
    return {
      rgb: '239,68,68',
      tailAlpha: 0.38,
      coreAlpha: 0.94,
      glowAlpha: 0.55,
    };
  }

  if (db >= 0) {
    return {
      rgb: '251,191,36',
      tailAlpha: 0.34,
      coreAlpha: 0.9,
      glowAlpha: 0.5,
    };
  }

  return {
    rgb: '16,185,129',
    tailAlpha: 0.32,
    coreAlpha: 0.88,
    glowAlpha: 0.48,
  };
}

export function TopEdgeLevelGlow({ reading, className = '' }: TopEdgeLevelGlowProps) {
  const fillPercent = Math.max(0, Math.min(100, meterFillPercent(reading.db)));
  const visibleFillPercent = reading.available ? fillPercent : 0;
  const colors = glowColorForDb(reading.db, reading.available);

  return (
    <div className={`pointer-events-none absolute inset-x-0 top-0 z-20 h-8 ${className}`.trim()} aria-hidden="true">
      <div className="absolute inset-x-0 top-0 h-px bg-white/12" />

      <div
        className="absolute left-0 top-0 h-3 blur-md transition-[width,opacity,background] duration-150 ease-out"
        style={{
          width: `${visibleFillPercent}%`,
          opacity: reading.available ? 0.9 : 0.22,
          background: `linear-gradient(90deg, rgba(${colors.rgb}, 0.05) 0%, rgba(${colors.rgb}, ${colors.glowAlpha}) 100%)`,
        }}
      />

      <div
        className="absolute left-0 top-0 h-[3px] rounded-r-full transition-[width,opacity,background,box-shadow] duration-150 ease-out"
        style={{
          width: `${visibleFillPercent}%`,
          opacity: reading.available ? 1 : 0.4,
          background: `linear-gradient(90deg, rgba(${colors.rgb}, ${colors.tailAlpha}) 0%, rgba(${colors.rgb}, ${colors.coreAlpha}) 100%)`,
          boxShadow: `0 0 12px rgba(${colors.rgb}, ${colors.glowAlpha}), 0 0 24px rgba(${colors.rgb}, ${Math.max(0, colors.glowAlpha - 0.22)})`,
        }}
      />

      {visibleFillPercent > 1 ? (
        <div
          className="absolute top-0 h-[3px] w-10 -translate-x-1/2 rounded-full transition-[left,background,box-shadow] duration-100 ease-out"
          style={{
            left: `${visibleFillPercent}%`,
            backgroundColor: `rgba(${colors.rgb}, 0.98)`,
            boxShadow: `0 0 14px rgba(${colors.rgb}, ${Math.min(0.72, colors.glowAlpha + 0.14)})`,
          }}
        />
      ) : null}
    </div>
  );
}
