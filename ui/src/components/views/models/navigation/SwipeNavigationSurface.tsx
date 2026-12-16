import { type PointerEvent as ReactPointerEvent, type ReactNode, useRef } from 'react';

interface SwipeNavigationSurfaceProps {
  children: ReactNode;
  className?: string;
  onSwipeLeft?: () => void;
  onSwipeRight?: () => void;
  swipeThreshold?: number;
}

function shouldIgnoreSwipeStart(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }

  return Boolean(
    target.closest(
      '[data-no-swipe="true"], button, input, textarea, select, option, a, [role="button"], [role="link"]',
    ),
  );
}

export function SwipeNavigationSurface({
  children,
  className = '',
  onSwipeLeft,
  onSwipeRight,
  swipeThreshold = 56,
}: SwipeNavigationSurfaceProps) {
  const activePointerIdRef = useRef<number | null>(null);
  const pointerStartRef = useRef<{ x: number; y: number } | null>(null);
  const isSwipingRef = useRef(false);
  const ignoreSwipeRef = useRef(false);

  const resetPointerState = () => {
    activePointerIdRef.current = null;
    pointerStartRef.current = null;
    isSwipingRef.current = false;
    ignoreSwipeRef.current = false;
  };

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) {
      return;
    }

    activePointerIdRef.current = event.pointerId;
    pointerStartRef.current = { x: event.clientX, y: event.clientY };
    isSwipingRef.current = false;
    ignoreSwipeRef.current = shouldIgnoreSwipeStart(event.target);
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (
      activePointerIdRef.current !== event.pointerId ||
      !pointerStartRef.current ||
      ignoreSwipeRef.current
    ) {
      return;
    }

    const deltaX = event.clientX - pointerStartRef.current.x;
    const deltaY = event.clientY - pointerStartRef.current.y;
    const primaryDelta = Math.abs(deltaX);
    const secondaryDelta = Math.abs(deltaY);

    if (!isSwipingRef.current && primaryDelta >= 16 && primaryDelta > secondaryDelta + 8) {
      isSwipingRef.current = true;
      if (!event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.setPointerCapture(event.pointerId);
      }
    }

    if (isSwipingRef.current) {
      event.preventDefault();
    }
  };

  const handlePointerRelease = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (activePointerIdRef.current !== event.pointerId) {
      return;
    }

    const start = pointerStartRef.current;
    const deltaX = start ? event.clientX - start.x : 0;
    const deltaY = start ? event.clientY - start.y : 0;

    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }

    if (
      !ignoreSwipeRef.current &&
      Math.abs(deltaX) >= swipeThreshold &&
      Math.abs(deltaX) > Math.abs(deltaY) + 10
    ) {
      if (deltaX <= -swipeThreshold) {
        onSwipeLeft?.();
      } else if (deltaX >= swipeThreshold) {
        onSwipeRight?.();
      }
    }

    resetPointerState();
  };

  return (
    <div
      className={className}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerRelease}
      onPointerCancel={handlePointerRelease}
      onLostPointerCapture={resetPointerState}
      style={{ touchAction: 'none' }}
    >
      {children}
    </div>
  );
}
