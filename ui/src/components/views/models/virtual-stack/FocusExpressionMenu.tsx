import { useCallback, useId, useLayoutEffect, useRef, useState, type HTMLAttributes, type KeyboardEvent, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { GripHorizontal } from 'lucide-react';
import {
  clampExpressionMenuPosition, expressionMenuViewport, loadExpressionMenuPosition, saveExpressionMenuPosition,
  type ExpressionMenuPosition,
} from '../../../../lib/focusExpressionMenuPosition';
import './focusExpressionMenu.css';

interface Props extends HTMLAttributes<HTMLElement> { side?: 'left' | 'right'; mode?: 'expression' | 'modifiers' }
interface Drag {
  pointer: number; x: number; y: number; origin: ExpressionMenuPosition;
  preferred: ExpressionMenuPosition | null; latest: ExpressionMenuPosition; moved: boolean;
}

export function FocusExpressionMenu({ side = 'left', mode = 'expression', className = '', children, style, ...props }: Props) {
  const menu = useRef<HTMLElement>(null);
  const dragHandle = useRef<HTMLDivElement>(null);
  const hintId = useId();
  const drag = useRef<Drag | null>(null);
  const [preferred, setPreferred] = useState(loadExpressionMenuPosition);
  const [viewport, setViewport] = useState(expressionMenuViewport);
  const [measured, setMeasured] = useState({ width: 390, height: 0 });
  const [dragging, setDragging] = useState(false);
  const width = Math.min(mode === 'modifiers' ? 360 : 390, Math.max(1, viewport.width - 16));
  const maxHeight = Math.max(Math.min(80, viewport.height), viewport.height - 16);
  const size = { width, height: Math.min(measured.height, maxHeight) };
  const position = clampExpressionMenuPosition(preferred ?? {
    x: side === 'right' ? viewport.x + viewport.width - width - 24 : viewport.x + 24,
    y: viewport.y + (viewport.height - size.height) / 2,
  }, size, viewport);
  const cancelDrag = useCallback(() => {
    const active = drag.current;
    if (!active) return;
    drag.current = null;
    setDragging(false);
    setPreferred(active.preferred);
    if (dragHandle.current?.hasPointerCapture(active.pointer)) dragHandle.current.releasePointerCapture(active.pointer);
  }, []);

  useLayoutEffect(() => {
    const element = menu.current;
    if (!element) return;
    const measure = () => {
      const nextViewport = expressionMenuViewport();
      setViewport(current => current.x === nextViewport.x && current.y === nextViewport.y
        && current.width === nextViewport.width && current.height === nextViewport.height ? current : nextViewport);
      const bounds = element.getBoundingClientRect();
      setMeasured(current => current.width === bounds.width && current.height === bounds.height ? current : { width: bounds.width, height: bounds.height });
    };
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(element);
    const rootObserver = new MutationObserver(measure);
    rootObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'class'] });
    window.addEventListener('resize', measure);
    window.addEventListener('blur', cancelDrag);
    window.visualViewport?.addEventListener('resize', measure);
    window.visualViewport?.addEventListener('scroll', measure);
    return () => {
      observer?.disconnect(); rootObserver.disconnect();
      window.removeEventListener('resize', measure);
      window.removeEventListener('blur', cancelDrag);
      window.visualViewport?.removeEventListener('resize', measure);
      window.visualViewport?.removeEventListener('scroll', measure);
    };
  }, [cancelDrag]);

  const start = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !event.isPrimary || drag.current) return;
    event.preventDefault();
    event.currentTarget.focus({ preventScroll: true });
    drag.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY, origin: position,
      preferred, latest: position, moved: false };
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragging(true);
  };
  const move = (event: PointerEvent<HTMLDivElement>) => {
    const active = drag.current;
    if (!active || active.pointer !== event.pointerId) return;
    event.preventDefault();
    const dx = event.clientX - active.x;
    const dy = event.clientY - active.y;
    active.moved ||= Math.hypot(dx, dy) >= 2;
    active.latest = clampExpressionMenuPosition({ x: active.origin.x + dx, y: active.origin.y + dy }, size, viewport);
    setPreferred(active.latest);
  };
  const end = (event: PointerEvent<HTMLDivElement>, cancelled = false) => {
    const active = drag.current;
    if (!active || active.pointer !== event.pointerId) return;
    if (!cancelled) move(event);
    drag.current = null;
    setDragging(false);
    if (cancelled || !active.moved) setPreferred(active.preferred);
    else saveExpressionMenuPosition(active.latest);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  };
  const keyboard = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape' && drag.current) { event.preventDefault(); cancelDrag(); return; }
    const step = event.shiftKey ? 64 : 16;
    const delta: [number, number] | undefined = ({ ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] } as Record<string, [number, number]>)[event.key];
    if (!delta || drag.current) return;
    event.preventDefault();
    const next = clampExpressionMenuPosition({ x: position.x + delta[0], y: position.y + delta[1] }, size, viewport);
    setPreferred(next); saveExpressionMenuPosition(next);
  };
  if (typeof document === 'undefined') return null;
  return createPortal(<aside {...props} ref={menu}
    className={`focus-expression-menu ${className}`} data-focus-expression-menu data-assignment-mode={mode} data-expression-side={side}
    data-expression-menu-dragging={dragging} data-no-swipe="true"
    style={{ ...style, position: 'fixed', left: position.x, top: position.y, width, maxHeight, zIndex: 2400 }}
    onPointerDown={event => { props.onPointerDown?.(event); event.stopPropagation(); }}
    onPointerMove={event => { props.onPointerMove?.(event); event.stopPropagation(); }}
    onPointerUp={event => { props.onPointerUp?.(event); event.stopPropagation(); }}
    onPointerCancel={event => { props.onPointerCancel?.(event); event.stopPropagation(); }}
    onLostPointerCapture={event => { props.onLostPointerCapture?.(event); event.stopPropagation(); }}
    onTouchStart={event => { props.onTouchStart?.(event); event.stopPropagation(); }}
    onTouchMove={event => { props.onTouchMove?.(event); event.stopPropagation(); }}
    onTouchEnd={event => { props.onTouchEnd?.(event); event.stopPropagation(); }}
    onTouchCancel={event => { props.onTouchCancel?.(event); event.stopPropagation(); }}
    onKeyDown={event => { props.onKeyDown?.(event); event.stopPropagation(); }}
    onKeyUp={event => { props.onKeyUp?.(event); event.stopPropagation(); }}
    onClick={event => { props.onClick?.(event); event.stopPropagation(); }}
    onDoubleClick={event => { props.onDoubleClick?.(event); event.stopPropagation(); }}
    onWheel={event => { props.onWheel?.(event); event.stopPropagation(); }}>
    <div ref={dragHandle} className="focus-expression-menu-handle" role="button" tabIndex={0} aria-label={mode === 'modifiers' ? 'Move modifiers menu' : 'Move expression menu'}
      aria-describedby={hintId} data-expression-drag-handle data-no-swipe="true"
      onPointerDown={start} onPointerMove={move} onPointerUp={event => end(event)}
      onPointerCancel={event => end(event, true)} onLostPointerCapture={event => end(event, true)} onKeyDown={keyboard} onBlur={cancelDrag}>
      <GripHorizontal aria-hidden="true" /><span>{mode === 'modifiers' ? 'Modifiers' : 'Expression'}</span>
      <span id={hintId} className="sr-only">Drag to move. Arrow keys move the menu; Shift moves it farther.</span>
    </div>
    <div className="focus-expression-menu-content" data-expression-menu-content>{children}</div>
  </aside>, document.body);
}
