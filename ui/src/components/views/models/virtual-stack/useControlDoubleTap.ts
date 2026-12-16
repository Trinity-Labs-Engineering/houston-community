import { useRef, type PointerEvent, type MouseEvent } from 'react';

type PointerHandlers = {
  onPointerDown: (event: PointerEvent<HTMLDivElement>) => void;
  onPointerMove: (event: PointerEvent<HTMLDivElement>) => void;
  onPointerUp: (event: PointerEvent<HTMLDivElement>) => void;
  onPointerCancel: (event: PointerEvent<HTMLDivElement>) => void;
  onLostPointerCapture: (event: PointerEvent<HTMLDivElement>) => void;
};

/** Recognise taps from pointer events, including touch browsers without dblclick. */
export function useControlDoubleTap(handlers: PointerHandlers, onReset: () => void, enabled = true) {
  const contact = useRef<{ id: number; x: number; y: number; time: number; moved: boolean } | null>(null);
  const lastTap = useRef<{ x: number; y: number; time: number } | null>(null);
  const suppressDoubleClickUntil = useRef(0);
  const cancel = () => {
    contact.current = null;
    lastTap.current = null;
    suppressDoubleClickUntil.current = performance.now() + 350;
  };
  return {
    onPointerDown(event: PointerEvent<HTMLDivElement>) {
      if (enabled && event.isPrimary && event.button === 0 && !contact.current) {
        contact.current = { id: event.pointerId, x: event.clientX, y: event.clientY, time: performance.now(), moved: false };
      }
      handlers.onPointerDown(event);
    },
    onPointerMove(event: PointerEvent<HTMLDivElement>) {
      const start = contact.current;
      if (start?.id === event.pointerId && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 4) {
        start.moved = true;
        lastTap.current = null;
      }
      handlers.onPointerMove(event);
    },
    onPointerUp(event: PointerEvent<HTMLDivElement>) {
      const start = contact.current;
      const now = performance.now();
      const isTap = enabled && start?.id === event.pointerId && !start.moved
        && now - start.time <= 300 && Math.hypot(event.clientX - start.x, event.clientY - start.y) <= 4;
      const previous = lastTap.current;
      const isDoubleTap = isTap && previous && now - previous.time <= 300
        && Math.hypot(event.clientX - previous.x, event.clientY - previous.y) <= 24;
      // Finish capture and any drag preview before committing a reset.
      handlers.onPointerUp(event);
      contact.current = null;
      if (isDoubleTap) {
        lastTap.current = null;
        suppressDoubleClickUntil.current = now + 350;
        onReset();
      } else {
        lastTap.current = isTap ? { x: event.clientX, y: event.clientY, time: now } : null;
        if (!isTap) suppressDoubleClickUntil.current = now + 350;
      }
    },
    onPointerCancel(event: PointerEvent<HTMLDivElement>) {
      if (contact.current?.id === event.pointerId) cancel();
      handlers.onPointerCancel(event);
    },
    onLostPointerCapture(event: PointerEvent<HTMLDivElement>) {
      if (contact.current?.id === event.pointerId) cancel();
      handlers.onLostPointerCapture(event);
    },
    onDoubleClick(event: MouseEvent<HTMLDivElement>) {
      if (!enabled || contact.current || performance.now() < suppressDoubleClickUntil.current) return;
      event.preventDefault();
      lastTap.current = null;
      onReset();
    },
  };
}
