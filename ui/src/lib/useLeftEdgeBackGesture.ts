import { useEffect } from 'react';

const EDGE_WIDTH = 24;
const SWIPE_DISTANCE = 64;
const DIRECTION_SLOP = 12;
const BACK_SELECTOR = 'button[data-page-back="true"]';
const CONTROL_SELECTOR = 'button, a, input, textarea, select, [role="button"], [role="slider"], [contenteditable="true"], [data-no-swipe="true"]';

function isAvailable(button: HTMLButtonElement): boolean {
  if (!button.isConnected || button.disabled || button.getAttribute('aria-disabled') === 'true'
    || button.closest('[inert], [hidden], [aria-hidden="true"]')) return false;
  const bounds = button.getBoundingClientRect();
  if (bounds.width <= 0 || bounds.height <= 0) return false;
  // Hit testing excludes covered pages as well as controls outside the viewport.
  const hit = document.elementFromPoint(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2);
  return hit !== null && button.contains(hit);
}

function findBackButton(): HTMLButtonElement | undefined {
  // Nested editors are rendered after their enclosing page.
  return Array.from(document.querySelectorAll<HTMLButtonElement>(BACK_SELECTOR)).reverse().find(isAvailable);
}

/** Reserve the leftmost 24px of non-control content for touch back navigation. */
export function useLeftEdgeBackGesture() {
  useEffect(() => {
    let gesture: {
      pointerId: number;
      x: number;
      y: number;
      button: HTMLButtonElement;
      cancelled: boolean;
    } | null = null;
    let suppressedClick: { pointerId: number; until: number } | null = null;

    const consume = (event: PointerEvent) => {
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    const start = (event: PointerEvent) => {
      if (event.pointerType !== 'touch') return;
      if (gesture) {
        gesture.cancelled = true;
        return;
      }
      if (!event.isPrimary || event.clientX < 0 || event.clientX > EDGE_WIDTH) return;
      const button = findBackButton();
      if (!button) return;
      const control = event.target instanceof Element ? event.target.closest(CONTROL_SELECTOR) : null;
      if (control) return;
      gesture = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, button, cancelled: false };
      // Own this edge touch from the start so carousels and drag handlers cannot
      // also act on it. Other touches, mouse input, and controls keep their behavior.
      consume(event);
    };
    const move = (event: PointerEvent) => {
      if (!gesture || event.pointerId !== gesture.pointerId) return;
      const dx = event.clientX - gesture.x;
      const dy = Math.abs(event.clientY - gesture.y);
      if (dx < -DIRECTION_SLOP || (dy > DIRECTION_SLOP && dy > dx)) gesture.cancelled = true;
      consume(event);
    };
    const touchStart = (event: TouchEvent) => {
      if (!gesture) return;
      // Cancelling pointerdown does not prevent native panning inside a scroll
      // viewport. Pointerdown precedes touchstart in Chromium, so reserve only
      // the edge touch we already accepted before the compositor takes it over.
      // Otherwise pan-x/pan-y viewports issue pointercancel instead of pointerup.
      event.preventDefault();
    };
    const finish = (event: PointerEvent) => {
      if (!gesture || event.pointerId !== gesture.pointerId) return;
      const current = gesture;
      gesture = null;
      consume(event);
      suppressedClick = { pointerId: event.pointerId, until: Date.now() + 500 };
      const dx = event.clientX - current.x;
      const dy = Math.abs(event.clientY - current.y);
      if (event.type === 'pointercancel' || current.cancelled) return;
      if (dx < SWIPE_DISTANCE || dx < dy * 2) return;
      // Do not navigate if the page or an overlay changed during the gesture.
      if (findBackButton() === current.button) current.button.click();
    };
    const click = (event: MouseEvent) => {
      if (event.detail === 0 || !suppressedClick || Date.now() > suppressedClick.until) return;
      if ((event as PointerEvent).pointerId !== suppressedClick.pointerId) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      suppressedClick = null;
    };
    const reset = () => { gesture = null; };

    window.addEventListener('pointerdown', start, { capture: true, passive: false });
    window.addEventListener('touchstart', touchStart, { capture: true, passive: false });
    window.addEventListener('pointermove', move, { capture: true, passive: false });
    window.addEventListener('pointerup', finish, { capture: true, passive: false });
    window.addEventListener('pointercancel', finish, { capture: true, passive: false });
    window.addEventListener('click', click, true);
    window.addEventListener('blur', reset);
    return () => {
      window.removeEventListener('pointerdown', start, true);
      window.removeEventListener('touchstart', touchStart, true);
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', finish, true);
      window.removeEventListener('pointercancel', finish, true);
      window.removeEventListener('click', click, true);
      window.removeEventListener('blur', reset);
    };
  }, []);
}
