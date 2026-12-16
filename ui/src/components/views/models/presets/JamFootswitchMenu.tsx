import { useEffect, useRef, type CSSProperties } from 'react';
import { ArrowDownToLine, ArrowUpFromLine, ArrowDownUp, Check, Timer, X } from 'lucide-react';
import { presetSurfaceStyle } from '../../../../lib/colorPalettes';
import type { JamFootswitchMode } from '../../../../lib/jamFootswitchMode';
import { FLAME_THEME_COLOR } from '../../../../lib/themeColorChoices';
import { jamShiftPresentation } from './jamShiftPresentation';
import './jamFootswitchMenu.css';

interface JamFootswitchMenuProps {
  slotId: number;
  presetName: string;
  presetColor: string;
  mode: JamFootswitchMode;
  holdAssignment: string;
  holdDurationSeconds: number;
  onModeChange: (mode: JamFootswitchMode) => void;
  onClose: () => void;
}

const choices = [
  { mode: 'press', title: 'Press', eyebrow: 'Activate on', icon: ArrowDownToLine, color: '#00C46E' },
  { mode: 'release', title: 'Release', eyebrow: 'Activate on', icon: ArrowUpFromLine, color: '#0EA5E9' },
  { mode: 'momentary', title: 'Momentary', eyebrow: 'While Held', icon: ArrowDownUp, color: '#A497F5' },
] as const;

export function JamFootswitchMenu({
  slotId, presetName, presetColor, mode, holdAssignment, holdDurationSeconds, onModeChange, onClose,
}: JamFootswitchMenuProps) {
  const selectedChoiceRef = useRef<HTMLButtonElement>(null);
  const hold = jamShiftPresentation(holdAssignment);

  useEffect(() => { selectedChoiceRef.current?.focus({ preventScroll: true }); }, []);
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  return (
    <section className="jam-footswitch-menu" id="jam-footswitch-menu" role="dialog" aria-labelledby="jam-footswitch-title" data-no-swipe="true">
      <div className="jam-footswitch-surface">
        <header className="jam-footswitch-header">
          <span className="jam-footswitch-slot" style={presetSurfaceStyle(presetColor)}>{slotId}</span>
          <div className="jam-footswitch-heading">
            <h2 id="jam-footswitch-title">Footswitch</h2>
            <p title={presetName}>{presetName}</p>
          </div>
          <button type="button" className="jam-footswitch-close" style={{ '--switch-flame': FLAME_THEME_COLOR } as CSSProperties} aria-label="Close footswitch options" onClick={onClose}>
            <X aria-hidden="true" />
          </button>
        </header>
        <div className="jam-footswitch-choices" role="group" aria-label={`Preset ${slotId} activation mode`}>
          {choices.map(({ mode: choice, title, eyebrow, icon: Icon, color }) => (
            <button key={choice} type="button" className="jam-footswitch-choice"
              ref={mode === choice ? selectedChoiceRef : undefined}
              aria-label={choice === 'momentary' ? 'Momentary' : `Activate on ${choice}`}
              aria-describedby={`jam-footswitch-${choice}-detail`}
              aria-pressed={mode === choice} style={{ '--switch-accent': color } as CSSProperties}
              onClick={() => onModeChange(choice)}>
              <span className="jam-footswitch-choice-check" aria-hidden="true">{mode === choice && <Check />}</span>
              <span className="jam-footswitch-choice-icon"><Icon aria-hidden="true" /></span>
              <span className="jam-footswitch-choice-title"><small>{eyebrow}</small><strong>{title}</strong></span>
              {choice === 'release' ? (
                <span id={`jam-footswitch-${choice}-detail`} className="jam-footswitch-detail jam-footswitch-hold">
                  <span><Timer aria-hidden="true" />Hold · {holdDurationSeconds}s</span>
                  <span className="jam-footswitch-hold-action" title={holdAssignment}>
                    <span className="jam-footswitch-hold-icon" aria-hidden="true">{hold.icon}</span>
                    <span>{hold.label}</span>
                  </span>
                </span>
              ) : (
                <span id={`jam-footswitch-${choice}-detail`} className="jam-footswitch-detail">{choice === 'press' ? 'Switch Immediately' : 'Release → Previous'}</span>
              )}
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}
