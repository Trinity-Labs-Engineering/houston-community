import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { PrototypeLoopId, PrototypePosition } from '../../../../lib/prototypePresetState';
import { nearbyDropTarget } from '../../../../lib/nearbyDropTarget';

interface LoopDrag {
  id: PrototypeLoopId;
  x: number;
  y: number;
  target: PrototypePosition | 'remove' | null;
}

const HOLD_TO_DRAG_MS = 250;

function createLoopGhost(source: HTMLElement, startX: number, startY: number) {
  const preview = source.closest<HTMLElement>('[data-prototype-chain]')
    ?? source.querySelector<HTMLElement>('[data-preset-drag-preview]') ?? source;
  const rect = preview.getBoundingClientRect();
  const clone = preview.cloneNode(true) as HTMLElement;
  // A preview must never become a second drop target or footswitch destination.
  for (const element of [clone, ...clone.querySelectorAll('*')]) {
    for (const attribute of Array.from(element.attributes)) {
      if (attribute.name.startsWith('data-')) element.removeAttribute(attribute.name);
    }
  }
  clone.classList.remove('is-dragging');
  const styles = getComputedStyle(preview);
  const ghost = document.createElement('div');
  ghost.className = 'prototype-drag-ghost';
  ghost.setAttribute('aria-hidden', 'true');
  ghost.inert = true;
  // Keep the editor theme when portalling outside the scaled/clipped canvas.
  for (const property of Array.from(styles)) {
    if (property.startsWith('--')) ghost.style.setProperty(property, styles.getPropertyValue(property));
  }
  Object.assign(ghost.style, { width: `${rect.width}px`, height: `${rect.height}px`, color: styles.color, font: styles.font });
  Object.assign(clone.style, {
    width: `${preview.offsetWidth || rect.width}px`, height: `${preview.offsetHeight || rect.height}px`,
    margin: '0', transformOrigin: 'top left',
    transform: `scale(${preview.offsetWidth ? rect.width / preview.offsetWidth : 1}, ${preview.offsetHeight ? rect.height / preview.offsetHeight : 1})`,
  });
  ghost.appendChild(clone);
  document.body.appendChild(ghost);
  return { element: ghost, width: rect.width, height: rect.height, offsetX: startX - rect.left, offsetY: startY - rect.top };
}

/** UI-only pointer handling. It deliberately has no routing or runtime dependencies. */
export function usePrototypeLoopDrag(onDrop: (id: PrototypeLoopId, position: PrototypePosition | null) => void, canMove = true) {
  const [drag, setDrag] = useState<LoopDrag | null>(null);
  const dropRef = useRef(onDrop);
  dropRef.current = onDrop;
  const cleanupRef = useRef<(() => void) | null>(null);
  const releaseClickCleanupRef = useRef<(() => void) | null>(null);
  const cancel = useCallback(() => {
    cleanupRef.current?.();
    cleanupRef.current = null;
    setDrag(null);
  }, []);
  useEffect(() => () => { cleanupRef.current?.(); releaseClickCleanupRef.current?.(); }, []);

  const begin = useCallback((event: ReactPointerEvent<HTMLElement>, id: PrototypeLoopId, onTap: () => void, onStart: () => void,
    onSwipe?: (direction: -1 | 1) => void) => {
    if (event.button !== 0 || event.isPrimary === false) return;
    cancel();
    event.preventDefault();
    const pointerId = event.pointerId;
    const startX = event.clientX;
    const startY = event.clientY;
    let started = false;
    let swipeCandidate = false;
    let interactionStarted = false;
    const canSwipe = Boolean(onSwipe) && event.pointerType !== 'mouse';
    const sourceElement = event.currentTarget;
    const source = event.currentTarget.getBoundingClientRect();
    const swipeDistance = Math.max(24, Math.min(48, source.width * .22));
    let holdTimer: number | null = null;
    let x = startX;
    let y = startY;
    let frame = 0;
    let ghost: ReturnType<typeof createLoopGhost> | null = null;
    let snappedTarget: { key: PrototypePosition; rect: DOMRect; previewRect: DOMRect } | null = null;
    const viewport = event.currentTarget.closest('[data-preset-signal-scroll-viewport]');
    const targetAt = (): LoopDrag['target'] => {
      const bin = document.querySelector('[data-preset-removal-bin]')?.getBoundingClientRect();
      if (bin && x >= bin.left && x <= bin.right && y >= bin.top && y <= bin.bottom) {
        snappedTarget = null;
        return 'remove';
      }
      // The whole insertion cell is the drop area, not just its small orb.
      const targets = Array.from(document.querySelectorAll<HTMLElement>('[data-prototype-position]'))
        .filter((element) => !element.closest('[data-prototype-chain]'))
        .map((element) => ({
          key: element.dataset.prototypePosition as PrototypePosition,
          rect: (element.closest('.prototype-insert') ?? element).getBoundingClientRect(),
          previewRect: element.getBoundingClientRect(),
        }));
      snappedTarget = nearbyDropTarget(targets, snappedTarget?.key, x, y);
      return snappedTarget?.key ?? null;
    };
    const tick = () => {
      if (viewport) {
        const rect = viewport.getBoundingClientRect();
        const dx = x < rect.left + 44 ? -10 : x > rect.right - 44 ? 10 : 0;
        const dy = y < rect.top + 44 ? -10 : y > rect.bottom - 44 ? 10 : 0;
        viewport.scrollBy(dx, dy);
      }
      const target = targetAt();
      if (ghost) {
        const rect = snappedTarget?.previewRect;
        const left = rect ? rect.left + (rect.width - ghost.width) / 2 : x - ghost.offsetX;
        const top = rect ? rect.top + (rect.height - ghost.height) / 2 : y - ghost.offsetY;
        ghost.element.style.transform = `translate3d(${left}px, ${top}px, 0)`;
      }
      setDrag((current) => current?.id === id && current.x === x && current.y === y && current.target === target
        ? current : { id, x, y, target });
      frame = requestAnimationFrame(tick);
    };
    const stopHold = () => {
      if (holdTimer !== null) window.clearTimeout(holdTimer);
      holdTimer = null;
    };
    const startDrag = () => {
      stopHold();
      if (!canMove) {
        if (!interactionStarted) onStart();
        interactionStarted = true;
        swipeCandidate = false;
        return;
      }
      started = true;
      swipeCandidate = false;
      // Snapshot before onStart can close the drawer or dim the source.
      ghost = createLoopGhost(sourceElement, startX, startY);
      if (!interactionStarted) onStart();
      interactionStarted = true;
      tick();
    };
    const updateGesture = () => {
      if (started) return;
      const dx = Math.abs(x - startX);
      const dy = Math.abs(y - startY);
      // Only a quick, nearly horizontal release is a page swipe. Keep the hold
      // timer running during sideways movement so a sustained horizontal drag
      // can pick up without first lifting vertically. Diagonals pick up directly.
      if (Math.hypot(dx, dy) >= (canSwipe ? 10 : 6)) {
        if (canSwipe && dx > dy * 2.5) {
          swipeCandidate = true;
          if (!interactionStarted) onStart();
          interactionStarted = true;
        } else startDrag();
      }
    };
    const move = (next: PointerEvent) => {
      if (next.pointerId !== pointerId) return;
      next.preventDefault();
      x = next.clientX;
      y = next.clientY;
      updateGesture();
    };
    const up = (next: PointerEvent) => {
      if (next.pointerId !== pointerId) return;
      next.preventDefault();
      x = next.clientX;
      y = next.clientY;
      updateGesture();
      const target = targetAt();
      cancel();
      // Closing the drawer on pointerup can retarget its synthetic click to the
      // signal chain underneath. Consume that click, but allow the next gesture.
      releaseClickCleanupRef.current?.();
      const clearReleaseClick = () => {
        window.clearTimeout(timeout);
        window.removeEventListener('click', ignoreReleaseClick, true);
        window.removeEventListener('pointerdown', clearReleaseClick, true);
        releaseClickCleanupRef.current = null;
      };
      const ignoreReleaseClick = (click: MouseEvent) => {
        if (click.detail === 0) return;
        if (Math.hypot(click.clientX - x, click.clientY - y) < 8) {
          click.preventDefault();
          click.stopImmediatePropagation();
        }
        clearReleaseClick();
      };
      const timeout = window.setTimeout(clearReleaseClick, 500);
      releaseClickCleanupRef.current = clearReleaseClick;
      window.addEventListener('click', ignoreReleaseClick, true);
      window.addEventListener('pointerdown', clearReleaseClick, true);
      if (swipeCandidate) {
        if (Math.abs(x - startX) >= swipeDistance) onSwipe?.(x < startX ? 1 : -1);
      } else if (started) {
        if (target) dropRef.current(id, target === 'remove' ? null : target);
      } else if (!interactionStarted) onTap();
    };
    const abort = (next: PointerEvent) => { if (next.pointerId === pointerId) cancel(); };
    const key = (next: KeyboardEvent) => { if (next.key === 'Escape') cancel(); };
    window.addEventListener('pointermove', move, { passive: false });
    window.addEventListener('pointerup', up, { passive: false });
    window.addEventListener('pointercancel', abort);
    window.addEventListener('blur', cancel);
    window.addEventListener('keydown', key);
    if (onSwipe && canMove) holdTimer = window.setTimeout(startDrag, HOLD_TO_DRAG_MS);
    cleanupRef.current = () => {
      stopHold();
      cancelAnimationFrame(frame);
      ghost?.element.remove();
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', abort);
      window.removeEventListener('blur', cancel);
      window.removeEventListener('keydown', key);
    };
  }, [cancel, canMove]);

  return { drag, begin, cancel };
}
