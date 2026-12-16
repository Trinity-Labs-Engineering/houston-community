import { ChevronRight, Radio } from 'lucide-react';
import './midiClockIndicator.css';
import { estimateMidiClockBpm, useMidiClock } from '../../../../lib/useMidiClockBpm';

export { estimateMidiClockBpm } from '../../../../lib/useMidiClockBpm';

interface MidiClockIndicatorProps {
  onClick?: () => void;
}

export function MidiClockIndicator({ onClick }: MidiClockIndicatorProps) {
  const display = useMidiClock();
  const detail = display.locked
    ? display.running ? 'Clock locked · Running' : 'Clock locked'
    : 'Waiting for MIDI clock';
  const content = <>
    <span className="midi-clock-indicator-signal" aria-hidden="true">
      {display.locked ? <span key={display.beat} className="midi-clock-indicator-beat" /> : null}
      <Radio />
    </span>
    <span className="midi-clock-indicator-copy">
      <span className="midi-clock-indicator-heading">
        <strong>MIDI Clock</strong>
        <span className="midi-clock-indicator-tempo">{display.bpm === null ? '--' : Math.round(display.bpm)} BPM</span>
      </span>
      <span className="midi-clock-indicator-detail">{detail}</span>
    </span>
    {onClick ? <span className="midi-clock-indicator-action" aria-hidden="true"><span>Open Clock</span><ChevronRight /></span> : null}
  </>;
  const className = 'midi-clock-indicator';
  const label = display.locked ? `MIDI Clock ${Math.round(display.bpm ?? 0)} Beats per Minute` : 'Waiting for MIDI Clock';

  return onClick ? (
    <button
      type="button"
      className={className}
      onClick={onClick}
      aria-label={`${label}. Open MIDI clock`}
      data-midi-clock-locked={display.locked ? 'true' : 'false'}
    >
      {content}
    </button>
  ) : (
    <div className={className} role="status" aria-live="polite" aria-label={label} data-midi-clock-locked={display.locked ? 'true' : 'false'}>
      {content}
    </div>
  );
}
