import { useRef } from 'react';
import { PhysicalPedalBypass } from '../preset-editor/PrototypeBypassBadge';
import { gateThreshold } from '../../../../lib/loopInputGate';
import { useEditorTap } from '../../../../lib/useEditorTap';
import { useBoundedVerticalControl } from './useBoundedVerticalControl';
import './captureSurface.css';
import './inputGatePedal.css';

interface Props {
  loopLabel: string;
  compact?: boolean;
  joinsNext?: boolean;
  enabled: boolean;
  disabled: boolean;
  threshold: number;
  onThreshold: (value: number) => void;
  onPreview?: (value: number, interaction: string, sequence: number) => void;
  onToggle: () => void;
}

export function InputGatePedal({ loopLabel, compact = false, joinsNext = false, enabled, disabled, threshold, onThreshold, onPreview, onToggle }: Props) {
  const { renderedValue, pointerProps, keyboardProps } = useBoundedVerticalControl({
    value: threshold, min: gateThreshold.min, max: gateThreshold.max, step: gateThreshold.step,
    interactionPrefix: 'input-gate', onCommit: onThreshold, onPreview,
  });
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const { tap, cancel } = useEditorTap(() => {}, onToggle);
  const fraction = (renderedValue - gateThreshold.min) / (gateThreshold.max - gateThreshold.min);
  // Guitarix compares the input RMS with one tenth of the native threshold.
  const db = (20 * Math.log10(renderedValue * .1)).toFixed(1) + ' dB';
  return <div className={compact ? 'input-gate-compact' : 'input-gate-pedal'} data-no-swipe="true" data-enabled={enabled}
    onPointerDown={event => {
      if (!compact && !disabled && event.isPrimary && event.button === 0) touchStart.current = { x: event.clientX, y: event.clientY };
    }}
    onPointerMove={event => {
      const start = touchStart.current;
      if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 4) {
        touchStart.current = null;
        cancel();
      }
    }}
    onPointerCancel={() => { touchStart.current = null; cancel(); }}
    onPointerUp={event => {
      if (touchStart.current && event.isPrimary && !disabled) tap();
      touchStart.current = null;
    }}>
    {compact && <strong>{loopLabel} Input Gate</strong>}
    <div role="slider" aria-label={loopLabel + ' Input Gate Threshold'} aria-orientation="vertical"
      aria-valuemin={gateThreshold.min} aria-valuemax={gateThreshold.max} aria-valuenow={renderedValue}
      aria-valuetext={db} aria-disabled={disabled} className="capture-tone-pot"
      {...(disabled ? {tabIndex: -1} : {...keyboardProps, ...pointerProps})}>
      <span className="capture-pot-pointer" style={{transform: `rotate(${-135 + 270 * fraction}deg)`}} />
    </div>
    <span className="input-gate-value">{compact ? db : 'Threshold ' + db}</span>
    <button type="button" disabled={disabled} aria-label={loopLabel + ' Input Gate'} aria-pressed={enabled}
      title={compact ? 'Toggle Input Gate' : 'Double Tap to Toggle Input Gate'}
      onPointerUp={event => { if (compact && !disabled && event.isPrimary && event.button === 0) onToggle(); }}
      onClick={event => { if (event.detail === 0) onToggle(); }}>
      <span>{compact ? (enabled ? 'On' : 'Bypassed') : 'Input Gate'}</span>
    </button>
    {!compact && !enabled && <PhysicalPedalBypass label="Input Gate Bypassed" width={168} height={220}
      color="var(--bypass-signal-color, #F15025)" joinsPrevious joinsNext={joinsNext} />}
  </div>;
}
