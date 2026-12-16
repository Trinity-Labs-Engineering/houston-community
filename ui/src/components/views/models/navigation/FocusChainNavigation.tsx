import { useRef, type PointerEvent, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

export interface FocusChainNavigation {
  previous?: string;
  next?: string;
  position: number;
  total: number;
  onNavigate: (direction: -1 | 1) => void;
}

const CONTROL_SELECTOR = 'button, input, select, textarea, a, [role="slider"], [role="switch"], [role="button"], [contenteditable="true"], [data-no-swipe], [data-focus-swipe-ignore]';

/** Only gestures begun on clear artwork/background can move along the chain. */
export function useFocusChainSwipe(navigation?: FocusChainNavigation, titleOnly = false) {
  const gesture = useRef<{ id: number; x: number; y: number; horizontal: boolean } | null>(null);
  const suppressClickUntil = useRef(0);
  const cancel = () => { gesture.current = null; };
  return {
    onPointerDownCapture: (event: PointerEvent<HTMLElement>) => {
      if (!event.isPrimary) { cancel(); return; }
      if (!navigation || event.button !== 0) return;
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest(CONTROL_SELECTOR) || (!titleOnly && target?.closest('[data-focus-chain-nav]'))) return;
      gesture.current = { id: event.pointerId, x: event.clientX, y: event.clientY, horizontal: false };
    },
    onPointerMoveCapture: (event: PointerEvent<HTMLElement>) => {
      const active = gesture.current;
      if (!active || active.id !== event.pointerId) return;
      const dx = event.clientX - active.x, dy = event.clientY - active.y;
      if (!active.horizontal && Math.abs(dy) > 20 && Math.abs(dy) >= Math.abs(dx)) { cancel(); return; }
      if (Math.abs(dx) > 24 && Math.abs(dx) > Math.abs(dy) * 1.4) {
        active.horizontal = true;
        event.currentTarget.setPointerCapture?.(event.pointerId);
        event.preventDefault();
        event.stopPropagation();
      }
    },
    onPointerUpCapture: (event: PointerEvent<HTMLElement>) => {
      const active = gesture.current;
      if (!active || active.id !== event.pointerId) return;
      cancel();
      const dx = event.clientX - active.x, dy = event.clientY - active.y;
      if (!active.horizontal) return;
      suppressClickUntil.current = performance.now() + 350;
      event.preventDefault();
      event.stopPropagation();
      if (event.currentTarget.hasPointerCapture?.(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
      if (Math.abs(dx) < 72 || Math.abs(dx) <= Math.abs(dy) * 1.4) return;
      const direction = dx < 0 ? 1 : -1;
      if (direction === 1 ? navigation?.next : navigation?.previous) navigation?.onNavigate(direction);
    },
    onPointerCancelCapture: cancel,
    onLostPointerCapture: (event: PointerEvent<HTMLElement>) => {
      // Taking implicit touch capture from a descendant emits a bubbling loss
      // on that descendant. Only loss of our own capture ends this swipe.
      if (event.target === event.currentTarget && gesture.current?.id === event.pointerId) cancel();
    },
    onClickCapture: (event: { preventDefault: () => void; stopPropagation: () => void }) => {
      if (performance.now() < suppressClickUntil.current) { event.preventDefault(); event.stopPropagation(); }
    },
  };
}

export function FocusChainTitle({ navigation, children }: { navigation?: FocusChainNavigation; children: ReactNode }) {
  const gestures = useFocusChainSwipe(navigation, true);
  return (
    <div data-focus-chain-nav={navigation ? 'true' : undefined}
      data-focus-chain-position={navigation?.position} data-focus-chain-length={navigation?.total} {...gestures}
      className="flex h-full w-full min-w-0 items-stretch" style={{ touchAction: navigation ? 'pan-y' : undefined }}>
      {navigation ? <button type="button" aria-label="Previous effect" title={navigation.previous ? `Previous: ${navigation.previous}` : 'Start of Signal Chain'}
        disabled={!navigation.previous} onClick={() => navigation.onNavigate(-1)}
        className="flex h-full w-20 shrink-0 items-center justify-center hover:bg-white/5 disabled:opacity-20"><ChevronLeft className="h-8 w-8" /></button> : null}
      <div className="flex min-w-0 flex-1 flex-col items-center justify-center overflow-hidden text-center">{children}</div>
      {navigation ? <button type="button" aria-label="Next effect" title={navigation.next ? `Next: ${navigation.next}` : 'End of Signal Chain'}
        disabled={!navigation.next} onClick={() => navigation.onNavigate(1)}
        className="flex h-full w-20 shrink-0 items-center justify-center hover:bg-white/5 disabled:opacity-20"><ChevronRight className="h-8 w-8" /></button> : null}
    </div>
  );
}
