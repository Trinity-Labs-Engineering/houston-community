import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { GripVertical } from 'lucide-react';
import './expressionAssignmentRange.css';

type Bound = 'minimum' | 'maximum';
interface Props {
  sourceLabel?: string;
  showValue?: boolean;
  low: number;
  high: number;
  minimum: number;
  maximum: number;
  step: number;
  value: number;
  valueFormatter?: (value: number) => string;
  onChange: (field: Bound, value: number) => void;
}
const format = (value: number) => String(Number(value.toPrecision(5)));

/** Two independent, non-overlapping grips around a shared parameter readout. */
export function ExpressionAssignmentRange({ low, high, minimum, maximum, step, value, valueFormatter = format, onChange, sourceLabel = 'expression', showValue = true }: Props) {
  const axis = useRef<HTMLDivElement>(null);
  const drag = useRef<{ pointer: number; field: Bound; x: number; value: number; width: number } | null>(null);
  const [dragging, setDragging] = useState<Bound | null>(null);
  const percent = (value: number) => high > low ? Math.max(0, Math.min(100, (value - low) / (high - low) * 100)) : 0;
  const boundedValue = Math.max(minimum, Math.min(maximum, value));
  const change = (field: Bound, value: number) => {
    const snapped = value <= low ? low : value >= high ? high : low + Math.round((value - low) / step) * step;
    onChange(field, Number(Math.max(field === 'minimum' ? low : minimum, Math.min(field === 'maximum' ? high : maximum, snapped)).toPrecision(12)));
  };
  const start = (field: Bound, event: PointerEvent<HTMLDivElement>) => {
    const width = axis.current?.getBoundingClientRect().width ?? 0;
    if (event.button !== 0 || drag.current || width <= 0) return;
    event.preventDefault(); event.stopPropagation();
    event.currentTarget.focus({ preventScroll: true });
    drag.current = { pointer: event.pointerId, field, x: event.clientX, value: field === 'minimum' ? minimum : maximum, width };
    setDragging(field);
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const move = (event: PointerEvent<HTMLDivElement>) => {
    const active = drag.current;
    if (!active || active.pointer !== event.pointerId) return;
    event.preventDefault(); event.stopPropagation();
    change(active.field, active.value + (event.clientX - active.x) / active.width * (high - low));
  };
  const end = (event: PointerEvent<HTMLDivElement>, cancelled = false) => {
    const active = drag.current;
    if (!active || active.pointer !== event.pointerId) return;
    drag.current = null; setDragging(null);
    if (cancelled) onChange(active.field, Math.max(active.field === 'minimum' ? low : minimum, Math.min(active.field === 'maximum' ? high : maximum, active.value)));
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    event.stopPropagation();
  };
  const key = (field: Bound, event: KeyboardEvent<HTMLDivElement>) => {
    let next = field === 'minimum' ? minimum : maximum;
    switch (event.key) {
      case 'ArrowLeft': case 'ArrowDown': next -= step; break;
      case 'ArrowRight': case 'ArrowUp': next += step; break;
      case 'PageDown': next -= step * 10; break;
      case 'PageUp': next += step * 10; break;
      case 'Home': next = field === 'minimum' ? low : minimum; break;
      case 'End': next = field === 'maximum' ? high : maximum; break;
      default: return;
    }
    event.preventDefault(); event.stopPropagation(); change(field, next);
  };
  return <div className="assignment-range-readout" data-assignment-range-readout data-no-swipe="true">
    <div className="assignment-range-axis" ref={axis} data-assignment-range-axis>
      <div className="assignment-range-span" style={{ left: `${percent(minimum)}%`, width: `${percent(maximum) - percent(minimum)}%` }} />
      {showValue ? <div className="assignment-range-meter" role="meter" aria-label={`Assigned ${sourceLabel} value`} aria-valuemin={minimum} aria-valuemax={maximum} aria-valuenow={boundedValue} aria-valuetext={String(valueFormatter(boundedValue))}>
        <div className="assignment-range-fill" style={{ marginLeft: `${percent(minimum)}%`, width: `${percent(boundedValue) - percent(minimum)}%` }} />
        <span className="assignment-range-marker" style={{ left: `${percent(boundedValue)}%` }} />
      </div> : null}
      {(['minimum', 'maximum'] as const).map(field => <div key={field} role="slider" tabIndex={0}
        className={`assignment-range-handle assignment-range-${field}`} data-dragging={dragging === field}
        data-expression-range-handle={field === 'minimum' ? 'min' : 'max'}
        style={{ left: `${percent(field === 'minimum' ? minimum : maximum)}%` }}
        aria-label={`${field === 'minimum' ? 'Minimum' : 'Maximum'} ${sourceLabel} value`} aria-orientation="horizontal"
        aria-valuemin={field === 'minimum' ? low : minimum} aria-valuemax={field === 'maximum' ? high : maximum}
        aria-valuenow={field === 'minimum' ? minimum : maximum}
        aria-valuetext={valueFormatter(field === 'minimum' ? minimum : maximum)}
        onPointerDown={event => start(field, event)} onPointerMove={move} onPointerUp={event => end(event)}
        onPointerCancel={event => end(event, true)} onLostPointerCapture={event => end(event, true)} onKeyDown={event => key(field, event)}>
        <span className="assignment-range-value" aria-hidden="true"><output>{valueFormatter(field === 'minimum' ? minimum : maximum)}</output></span>
        <span className="assignment-range-bound" aria-hidden="true">{field === 'minimum' ? 'Min' : 'Max'}</span>
        <GripVertical aria-hidden="true" />
      </div>)}
    </div>
  </div>;
}
