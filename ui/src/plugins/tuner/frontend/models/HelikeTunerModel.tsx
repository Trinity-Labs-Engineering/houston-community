import type { TunerModelFaceProps } from './TunerModelFace';
import { clampTunerCents } from './TunerModelFace';

function HelikeBlockMeter({
  cents,
  detected,
  range,
  compact = false,
}: {
  cents: number;
  detected: boolean;
  range: number;
  compact?: boolean;
}) {
  const segments = compact ? 13 : 21;
  const centre = Math.floor(segments / 2);
  const offset = detected ? Math.round((clampTunerCents(cents, range) / range) * centre) : 0;
  const end = centre + offset;
  const activeStart = Math.min(centre, end);
  const activeEnd = Math.max(centre, end);

  return (
    <div data-tuner-helike-meter={compact ? 'fine' : 'main'} className="w-full">
      <div className={`grid w-full gap-[3px] ${compact ? 'h-7' : 'h-11 gap-1'}`} style={{ gridTemplateColumns: `repeat(${segments}, minmax(0, 1fr))` }}>
        {Array.from({ length: segments }).map((_, index) => {
          const isActive = detected && index >= activeStart && index <= activeEnd;
          return (
            <div
              key={index}
              className="rounded-sm transition-colors duration-100"
              style={{
                backgroundColor: isActive ? 'rgba(255,255,255,0.96)' : 'rgba(255,255,255,0.18)',
                boxShadow: isActive ? '0 0 12px rgba(255,255,255,0.26)' : 'none',
              }}
            />
          );
        })}
      </div>
    </div>
  );
}

/** A Helix-inspired, high-contrast block meter tuner face. */
export function HelikeTunerModel({
  display,
  isBypassEnabled,
  isBypassPending,
  onToggleBypass,
  compact = false,
}: TunerModelFaceProps) {
  const direction = !display.detected || display.inTune ? 'in tune' : display.cents < 0 ? 'tune up' : 'tune down';
  const leftActive = display.detected && !display.inTune && display.cents > 0;
  const rightActive = display.detected && !display.inTune && display.cents < 0;
  const arrowStyle = (active: boolean) => ({ color: active || display.inTune ? '#ffffff' : 'rgba(255,255,255,0.28)' });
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
    <div data-tuner-model="helike" className="flex h-full w-full max-w-5xl flex-col items-center justify-center gap-2 text-white">
      <div className="flex w-full flex-1 flex-col items-center justify-center gap-2">
        <div className="text-xs font-bold uppercase tracking-[0.21em]" style={{ color: isBypassEnabled ? '#ff9500' : 'rgba(255,255,255,0.72)' }}>
          {direction} · {isBypassPending ? 'busy' : 'tap note to bypass'}
        </div>
        <div className="flex items-center justify-center gap-6 sm:gap-10">
          <span className="text-[clamp(3.5rem,9vw,6rem)] font-light leading-none" style={arrowStyle(leftActive)} aria-hidden="true">&lt;</span>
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
            data-tuner-helike-note-button="true"
            className="grid min-w-[4.8rem] place-items-center rounded-xl border px-5 py-3 text-center text-[clamp(3.4rem,9vw,6.5rem)] font-black leading-none transition-all hover:brightness-110 disabled:cursor-wait disabled:opacity-60"
            style={noteButtonStyle}
          >
            {display.noteLabel}
          </button>
          <span className="text-[clamp(3.5rem,9vw,6rem)] font-light leading-none" style={arrowStyle(rightActive)} aria-hidden="true">&gt;</span>
        </div>
      </div>
      <div className="flex w-full flex-col items-center gap-1">
        <div className="w-[min(72vw,25rem)]">
          <HelikeBlockMeter cents={display.cents} detected={display.detected} range={3} compact />
        </div>
        <div className={compact ? 'w-full px-16 pb-0' : 'w-full max-w-4xl px-5 sm:px-10'}>
          <HelikeBlockMeter cents={display.cents} detected={display.detected} range={50} />
        </div>
      </div>
    </div>
  );
}
