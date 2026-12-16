import type { TunerModelFaceProps } from './TunerModelFace';
import { clampTunerCents } from './TunerModelFace';

/**
 * A Quad Cortex-inspired tuner face. It deliberately only consumes the
 * presentation contract so it can be swapped without changing tuner runtime.
 */
export function ContexTunerModel({
  display,
  isBypassEnabled,
  isBypassPending,
  onToggleBypass,
}: TunerModelFaceProps) {
  const indicatorPosition = Math.max(3, Math.min(97, 50 + clampTunerCents(display.cents, 50)));
  const indicatorColor = display.detected ? (display.inTune ? '#35d07f' : '#ff3b30') : 'rgba(255,255,255,0.3)';
  const noteButtonStyle = isBypassEnabled
    ? {
        borderColor: '#ff9500',
        background: 'linear-gradient(180deg, rgba(255,149,0,0.26) 0%, rgba(255,149,0,0.16) 100%)',
        color: '#ff9500',
        boxShadow: '0 10px 24px rgba(255,149,0,0.2)',
      }
    : {
        borderColor: 'rgba(255,255,255,0.82)',
        background: 'linear-gradient(180deg, rgba(255,255,255,0.18) 0%, rgba(255,255,255,0.08) 100%)',
        color: '#ffffff',
        boxShadow: '0 10px 24px rgba(255,255,255,0.2)',
      };

  return (
    <div data-tuner-model="contex" className="flex h-full w-full flex-col items-center justify-center gap-5 text-white">
      <div className="relative h-[clamp(13rem,36vw,25rem)] w-full max-w-5xl">
        <div className="absolute inset-x-4 top-1/2 z-0 h-[3px] -translate-y-1/2 rounded-full bg-white/20 shadow-[0_0_18px_rgba(255,255,255,0.12)] sm:inset-x-10" />
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            onToggleBypass();
          }}
          disabled={isBypassPending}
          aria-pressed={isBypassEnabled}
          aria-label={isBypassEnabled ? 'Disable tuner bypass' : 'Enable tuner bypass'}
          title={isBypassEnabled ? 'Bypass On' : 'Bypass Off'}
          data-tuner-contex-note-circle="true"
          className="absolute left-1/2 top-1/2 z-10 aspect-square w-[clamp(5.25rem,14vw,10.5rem)] -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] transition-all hover:brightness-110 disabled:cursor-wait disabled:opacity-60"
          style={noteButtonStyle}
        />
        <div
          data-tuner-contex-indicator="true"
          className="pointer-events-none absolute top-1/2 z-20 h-[clamp(4.5rem,9.75vw,7.875rem)] w-[clamp(4.5rem,9.75vw,7.875rem)] -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] border-white/85 transition-[left,background-color,box-shadow] duration-150"
          style={{ left: `${indicatorPosition}%`, backgroundColor: indicatorColor, boxShadow: `0 0 34px ${indicatorColor}` }}
          aria-label={display.statusLabel}
        />
        <span
          data-tuner-contex-note-label="true"
          className="pointer-events-none absolute inset-0 z-30 grid place-items-center text-center text-[clamp(3.6rem,10.4vw,7.2rem)] font-black leading-none"
          style={{ color: isBypassEnabled ? '#ff9500' : '#ffffff' }}
        >
          {display.noteLabel}
        </span>
      </div>
      <div className="text-center">
        <div className="text-sm font-bold uppercase tracking-[0.24em]" style={{ color: display.inTune ? '#35d07f' : 'rgba(255,255,255,0.62)' }}>{display.statusLabel}</div>
        <div className="mt-1 text-xs font-semibold uppercase tracking-[0.18em]" style={{ color: isBypassEnabled ? '#ff9500' : 'rgba(255,255,255,0.72)' }}>
          {isBypassPending ? 'Busy' : 'Tap note to bypass'}
        </div>
      </div>
    </div>
  );
}
