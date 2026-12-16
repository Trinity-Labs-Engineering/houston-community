import { useEffect, useRef, type CSSProperties, type PointerEvent } from 'react';

const MIN_Q = .1, MAX_Q = 18;
const positionFor = (q: number) => Math.log(Math.max(MIN_Q, Math.min(MAX_Q, q)) / MIN_Q) / Math.log(MAX_Q / MIN_Q) * 1000;
const qFor = (position: number) => Number((MIN_Q * (MAX_Q / MIN_Q) ** (position / 1000)).toFixed(2));

interface Props {
  value: number;
  label: string;
  color: string;
  disabled: boolean;
  onValueChange: (value: number) => void;
  onCommit: (value: number) => void;
  onPreview: (value: number, interaction: string, sequence: number) => void;
  onInteracting: (active: boolean) => void;
}

/** Logarithmic travel gives low Q values as much editing room as high ones. */
export function ArtemisEqQSlider({ value, label, color, disabled, onValueChange, onCommit, onPreview, onInteracting }: Props) {
  const drag = useRef<{ pointer: number; original: number; latest: number; id: string; sequence: number; lastSent: number; cancelled?: boolean } | null>(null);
  const callbacks = useRef({ onCommit, onInteracting });
  callbacks.current = { onCommit, onInteracting };
  useEffect(() => () => {
    if (drag.current) {
      const active = drag.current;
      drag.current = null;
      callbacks.current.onInteracting(false);
      if (!active.cancelled) callbacks.current.onCommit(active.original);
    }
  }, []);

  const finish = (event: PointerEvent<HTMLInputElement>, cancelled = false) => {
    const active = drag.current;
    if (!active || active.pointer !== event.pointerId) return;
    drag.current = null;
    onInteracting(false);
    if (!active.cancelled) onCommit(cancelled ? active.original : active.latest);
    event.currentTarget.releasePointerCapture?.(event.pointerId);
  };

  return <input type="range" min={0} max={1000} step={1} value={positionFor(value)} disabled={disabled}
    aria-label={label} aria-valuemin={MIN_Q} aria-valuemax={MAX_Q} aria-valuenow={value} aria-valuetext={`Q ${value.toFixed(2)}`}
    className="artemis-eq-q-slider w-full touch-none disabled:opacity-30"
    style={{ '--eq-band-color': color, '--eq-q-progress': `${positionFor(value) / 10}%` } as CSSProperties}
    onPointerDown={event => {
      if (event.button !== 0 || disabled || drag.current) return;
      event.currentTarget.setPointerCapture?.(event.pointerId);
      drag.current = { pointer: event.pointerId, original: value, latest: value, id: `artemis-eq-q-${Date.now()}`, sequence: 0, lastSent: -Infinity };
      onInteracting(true);
    }}
    onChange={event => {
      const next = qFor(Number(event.target.value));
      const active = drag.current;
      if (active?.cancelled) return;
      if (!active) { onCommit(next); return; }
      active.latest = next;
      onValueChange(next);
      if (performance.now() - active.lastSent >= 20) {
        onPreview(next, active.id, ++active.sequence);
        active.lastSent = performance.now();
      }
    }}
    onPointerUp={event => finish(event)} onPointerCancel={event => finish(event, true)} onLostPointerCapture={event => finish(event, true)}
    onKeyDown={event => {
      if (event.key === 'Escape' && drag.current) {
        event.preventDefault();
        const active = drag.current;
        if (!active.cancelled) onCommit(active.original);
        // Keep capture until release, suppressing the native range input's
        // remaining drag events after the original value has been restored.
        active.cancelled = true;
      }
      // Rounded logarithmic positions can otherwise swallow arrow presses at
      // low Q. Keyboard edits always advance by at least one hundredth.
      const direction = ['ArrowRight', 'ArrowUp', 'PageUp'].includes(event.key) ? 1
        : ['ArrowLeft', 'ArrowDown', 'PageDown'].includes(event.key) ? -1 : 0;
      if (direction || event.key === 'Home' || event.key === 'End') {
        event.preventDefault();
        if (drag.current || disabled) return;
        const step = event.shiftKey ? .01 : Math.max(.01, value * .025) * (event.key.startsWith('Page') ? 10 : 1);
        const next = event.key === 'Home' ? MIN_Q : event.key === 'End' ? MAX_Q : Math.max(MIN_Q, Math.min(MAX_Q, value + direction * step));
        onCommit(Number(next.toFixed(2)));
      }
    }}
    onDoubleClick={() => { if (!disabled) onCommit(1); }} />;
}
