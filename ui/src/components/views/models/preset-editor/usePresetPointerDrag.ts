import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import type {
  BusId,
  LoopDrawerDragItem,
  SlotDragItem,
} from '../../../../lib/presetEditorState';
import type { Pedal } from '../virtual-stack/types';
import {
  markBrowserInteractionEnd,
  markBrowserInteractionStart,
} from '../../../../lib/performanceTelemetry';
import { pedalDrawerGestureIntent } from '../pedals/pedalDrawerGesture';
import { nearbyDropTarget } from '../../../../lib/nearbyDropTarget';

const DROP_TARGET_SELECTOR = [
  '[data-preset-drop-bus][data-preset-drop-index]',
  '[data-preset-drop-virtual-loop]',
  '[data-preset-removal-bin]',
].join(',');
const TARGET_HYSTERESIS_PX = 10;
const DRAG_START_DISTANCE_PX = 6;
let presetPointerInteractionSequence = 0;

function nextPresetPointerInteractionId(): string {
  presetPointerInteractionSequence += 1;
  return `preset-dnd-${Date.now()}-${presetPointerInteractionSequence}`;
}

export type PresetPointerDropLocation =
  | { kind: 'remove' }
  | {
      kind: 'hardware';
      bus: BusId;
      index: number;
    }
  | {
      kind: 'virtual-loop';
      loop: 1 | 2;
    };

export type PresetPointerDropTarget = PresetPointerDropLocation & {
  allowed: boolean;
};

export type PresetPointerDragItem =
  | { kind: 'virtual-loop'; sourceKey: string; label: string; loop: 1 | 2 }
  | {
      kind: 'drawer';
      sourceKey: string;
      label: string;
      item: LoopDrawerDragItem;
    }
  | {
      kind: 'slot';
      sourceKey: string;
      label: string;
      item: SlotDragItem;
    }
  | {
      kind: 'virtual-library';
      sourceKey: string;
      label: string;
      pedal: Pedal;
    };

/** Return the unique physical-loop id represented by a hardware drag. */
export function physicalLoopIdForPresetDrag(drag: PresetPointerDragItem): string | null {
  if (drag.kind === 'slot') {
    return drag.item.loopId ?? null;
  }
  if (drag.kind === 'drawer' && drag.item.pedal) {
    return drag.item.loopId;
  }
  return null;
}

export interface ActivePresetPointerDrag {
  kind: PresetPointerDragItem['kind'];
  sourceKey: string;
  target: PresetPointerDropTarget | null;
  targets?: readonly PresetPointerDropTarget[];
}

export type BeginPresetPointerDrag = (
  event: ReactPointerEvent<HTMLElement>,
  drag: PresetPointerDragItem,
  onTap?: () => void,
  activationIntent?: 'immediate' | 'threshold' | 'drawer-card',
) => void;

type CachedDropTarget = PresetPointerDropTarget & {
  key: string;
  rect: DOMRect;
};

interface DragSession {
  interactionId: string;
  pointerId: number;
  drag: PresetPointerDragItem;
  captureElement: HTMLElement;
  targets: CachedDropTarget[];
  x: number;
  y: number;
  startX: number;
  startY: number;
  activationIntent: 'immediate' | 'threshold' | 'drawer-card';
  started: boolean;
  onTap?: () => void;
  target: CachedDropTarget | null;
  frameId: number;
  dropRequested: boolean;
  ghost: HTMLDivElement | null;
  ghostOffsetX: number;
  ghostOffsetY: number;
  onPointerMove: (event: PointerEvent) => void;
  onPointerUp: (event: PointerEvent) => void;
  onPointerCancel: (event: PointerEvent) => void;
  onWindowBlur: () => void;
  onWindowKeyDown: (event: KeyboardEvent) => void;
}

function publicDropTarget(target: CachedDropTarget): PresetPointerDropTarget {
  return {
    ...publicDropLocation(target),
    allowed: target.allowed,
  };
}

function publicDropLocation(target: CachedDropTarget): PresetPointerDropLocation {
  if (target.kind === 'remove') return { kind: 'remove' };
  if (target.kind === 'hardware') {
    return { kind: 'hardware', bus: target.bus, index: target.index };
  }
  return { kind: 'virtual-loop', loop: target.loop };
}

function dropTargetKey(target: PresetPointerDropLocation): string {
  if (target.kind === 'remove') return 'remove';
  if (target.kind === 'hardware') {
    return `${target.bus}:${target.index}`;
  }
  return `virtual-loop:${target.loop}`;
}

interface UsePresetPointerDragOptions {
  canDrop: (drag: PresetPointerDragItem, target: PresetPointerDropLocation) => boolean;
  onDrop: (drag: PresetPointerDragItem, target: PresetPointerDropLocation) => void;
  onRejectedDrop?: (drag: PresetPointerDragItem, target: PresetPointerDropLocation) => void;
  onDragStart?: (drag: PresetPointerDragItem) => void;
  onDragEnd?: (result: 'drop' | 'cancel') => void;
}

function containsPoint(rect: DOMRect, x: number, y: number, padding = 0): boolean {
  return (
    x >= rect.left - padding &&
    x <= rect.right + padding &&
    y >= rect.top - padding &&
    y <= rect.bottom + padding
  );
}

function findDropTarget(session: DragSession): CachedDropTarget | null {
  const { targets, target: current, x, y } = session;
  const removal = targets.find((target) => target.kind === 'remove' && target.allowed && containsPoint(target.rect, x, y));
  if (removal) return removal;
  if (session.drag.kind === 'virtual-library') {
    const folders = targets.filter((target) => target.kind === 'virtual-loop' && target.allowed);
    const nearby = nearbyDropTarget(folders, current?.key, x, y);
    if (nearby) return nearby;
  }
  if (current && current.kind !== 'remove' && containsPoint(current.rect, x, y, TARGET_HYSTERESIS_PX)) return current;
  return targets.find((target) => containsPoint(target.rect, x, y)) ?? null;
}

function readDropTargets(
  drag: PresetPointerDragItem,
  canDrop: UsePresetPointerDragOptions['canDrop'],
  scope: ParentNode,
): CachedDropTarget[] {
  return Array.from(scope.querySelectorAll<HTMLElement>(DROP_TARGET_SELECTOR)).flatMap((element) => {
    if (element.hasAttribute('data-preset-removal-bin')) {
      const location = { kind: 'remove' as const };
      return canDrop(drag, location)
        ? [{ ...location, key: 'remove', allowed: true, rect: element.getBoundingClientRect() }]
        : [];
    }
    const virtualLoop = Number.parseInt(element.dataset.presetDropVirtualLoop ?? '', 10);
    if (virtualLoop === 1 || virtualLoop === 2) {
      const location = { kind: 'virtual-loop' as const, loop: virtualLoop };
      return [{
        ...location,
        key: dropTargetKey(location),
        allowed: canDrop(drag, location),
        rect: element.getBoundingClientRect(),
      }];
    }

    const busValue = element.dataset.presetDropBus;
    const index = Number.parseInt(element.dataset.presetDropIndex ?? '', 10);
    if ((busValue !== 'A' && busValue !== 'B') || !Number.isInteger(index)) {
      return [];
    }
    const bus: BusId = busValue;
    const location = { kind: 'hardware' as const, bus, index };
    return [{
      ...location,
        key: dropTargetKey(location),
      allowed: canDrop(drag, location),
      rect: element.getBoundingClientRect(),
    }];
  });
}

function findDragPreview(source: HTMLElement): HTMLElement | null {
  let candidate: HTMLElement | null = source;
  while (candidate) {
    if (candidate.matches('[data-preset-drag-preview="true"]')) {
      return candidate;
    }
    const nestedPreview = candidate.querySelector<HTMLElement>('[data-preset-drag-preview="true"]');
    if (nestedPreview) {
      return nestedPreview;
    }
    candidate = candidate.parentElement;
  }
  return null;
}

function createGhost(
  drag: PresetPointerDragItem,
  source: HTMLElement,
  pointerX: number,
  pointerY: number,
): { element: HTMLDivElement; offsetX: number; offsetY: number } {
  const preview = findDragPreview(source);
  const previewRect = preview?.getBoundingClientRect();
  const width = previewRect?.width ? Math.round(previewRect.width) : 168;
  const height = previewRect?.height ? Math.round(previewRect.height) : 220;
  const ghost = document.createElement('div');
  ghost.setAttribute('aria-hidden', 'true');
  ghost.dataset.presetDragGhost = 'true';
  Object.assign(ghost.style, {
    position: 'fixed',
    left: '0',
    top: '0',
    zIndex: '1000',
    width: `${width}px`,
    height: `${height}px`,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: '12px',
    boxShadow: '0 0 0 2px rgba(255, 255, 255, 0.45), 0 18px 38px rgba(0, 0, 0, 0.48)',
    opacity: '0.95',
    pointerEvents: 'none',
    visibility: 'hidden',
    willChange: 'transform',
  });

  if (preview) {
    const clone = preview.cloneNode(true) as HTMLElement;
    clone.removeAttribute('data-preset-drag-preview');
    clone.querySelectorAll<HTMLElement>('[data-footswitch-nav-id], [data-footswitch-selected], [data-footswitch-fine]')
      .forEach((element) => {
        element.removeAttribute('data-footswitch-nav-id');
        element.removeAttribute('data-footswitch-selected');
        element.removeAttribute('data-footswitch-fine');
      });
    Object.assign(clone.style, {
      position: 'relative',
      inset: 'auto',
      width: '100%',
      height: '100%',
      margin: '0',
      opacity: '1',
      transform: 'none',
    });
    ghost.appendChild(clone);
  } else {
    ghost.textContent = drag.label;
    Object.assign(ghost.style, {
      padding: '10px 14px',
      border: '2px solid rgba(var(--app-highlight-rgb), 0.9)',
      background: 'rgba(12, 12, 16, 0.92)',
      color: 'rgba(255, 255, 255, 0.94)',
      fontSize: '14px',
      fontWeight: '700',
      letterSpacing: '0.08em',
    });
  }

  document.body.appendChild(ghost);
  return {
    element: ghost,
    offsetX: drag.kind === 'virtual-library'
      ? width / 2
      : previewRect?.width ? pointerX - previewRect.left : width / 2,
    offsetY: drag.kind === 'virtual-library'
      ? height / 2
      : previewRect?.height ? pointerY - previewRect.top : height / 2,
  };
}

function detachSessionListeners(session: DragSession): void {
  window.removeEventListener('pointermove', session.onPointerMove, true);
  window.removeEventListener('pointerup', session.onPointerUp);
  window.removeEventListener('pointercancel', session.onPointerCancel);
  window.removeEventListener('blur', session.onWindowBlur);
  window.removeEventListener('keydown', session.onWindowKeyDown);
}

/**
 * Pointer-only sensor for preset hardware-loop and virtual-folder placement.
 *
 * Pointer movement updates a transform ghost and cached drop marker at most once
 * per animation frame. The caller's state/model callbacks are invoked only once,
 * after a successful pointer-up over an allowed target.
 */
export function usePresetPointerDrag(options: UsePresetPointerDragOptions): {
  activeDrag: ActivePresetPointerDrag | null;
  beginDrag: BeginPresetPointerDrag;
  cancelDrag: () => void;
} {
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const sessionRef = useRef<DragSession | null>(null);
  const [activeDrag, setActiveDrag] = useState<ActivePresetPointerDrag | null>(null);

  const updateActiveTarget = useCallback((session: DragSession, target: CachedDropTarget | null) => {
    const publicTarget: PresetPointerDropTarget | null = target
      ? publicDropTarget(target)
      : null;
    setActiveDrag((current) => {
      if (!current || current.sourceKey !== session.drag.sourceKey) {
        return current;
      }
      const currentKey = current.target ? dropTargetKey(current.target) : null;
      const nextKey = publicTarget ? dropTargetKey(publicTarget) : null;
      if (currentKey === nextKey && current.target?.allowed === publicTarget?.allowed) {
        return current;
      }
      return { ...current, target: publicTarget };
    });
  }, []);

  const disposeSession = useCallback((session: DragSession, releaseCapture = true) => {
    detachSessionListeners(session);
    if (session.frameId) {
      cancelAnimationFrame(session.frameId);
      session.frameId = 0;
    }
    try {
      if (releaseCapture && session.captureElement.hasPointerCapture(session.pointerId)) {
        session.captureElement.releasePointerCapture(session.pointerId);
      }
    } catch {
      // Capture may already have been released by pointer-up or the browser.
    }
    session.ghost?.remove();
    if (sessionRef.current === session) {
      sessionRef.current = null;
    }
  }, []);

  const finishSession = useCallback((session: DragSession, result: 'drop' | 'cancel') => {
    if (sessionRef.current !== session) {
      return;
    }
    const target = session.target;
    const didStart = session.started;
    const shouldCommit = didStart && result === 'drop' && Boolean(target?.allowed);
    disposeSession(session);
    setActiveDrag(null);
    if (shouldCommit && target) {
      optionsRef.current.onDrop(
        session.drag,
        publicDropLocation(target),
      );
    }
    if (didStart && result === 'drop' && target && !target.allowed) {
      optionsRef.current.onRejectedDrop?.(session.drag, publicDropLocation(target));
    }
    if (didStart) {
      optionsRef.current.onDragEnd?.(shouldCommit ? 'drop' : 'cancel');
      markBrowserInteractionEnd(session.interactionId, shouldCommit ? 'commit' : 'cancel');
    }
  }, [disposeSession]);

  const cancelDrag = useCallback(() => {
    const session = sessionRef.current;
    if (session) {
      finishSession(session, 'cancel');
    }
  }, [finishSession]);

  const processFrame = useCallback((session: DragSession) => {
    if (sessionRef.current !== session) {
      return;
    }
    session.frameId = 0;
    const ghost = session.ghost;
    if (!ghost) return;
    ghost.style.transform = `translate3d(${Math.round(session.x - session.ghostOffsetX)}px, ${Math.round(session.y - session.ghostOffsetY)}px, 0)`;

    const nextTarget = findDropTarget(session);
    if (nextTarget?.key !== session.target?.key || nextTarget?.allowed !== session.target?.allowed) {
      session.target = nextTarget;
      updateActiveTarget(session, nextTarget);
      ghost.style.boxShadow = nextTarget
        ? nextTarget.allowed
          ? '0 0 0 4px rgba(255, 255, 255, 0.9), 0 0 30px rgba(255, 255, 255, 0.28), 0 18px 38px rgba(0, 0, 0, 0.48)'
          : '0 0 0 4px rgba(248, 113, 113, 0.88), 0 0 30px rgba(239, 68, 68, 0.24), 0 18px 38px rgba(0, 0, 0, 0.48)'
        : '0 0 0 2px rgba(255, 255, 255, 0.45), 0 18px 38px rgba(0, 0, 0, 0.48)';
    }

    if (session.dropRequested) {
      finishSession(session, 'drop');
    }
  }, [finishSession, updateActiveTarget]);

  const scheduleFrame = useCallback((session: DragSession) => {
    if (!session.frameId) {
      session.frameId = requestAnimationFrame(() => processFrame(session));
    }
  }, [processFrame]);

  const beginDrag = useCallback<BeginPresetPointerDrag>((event, drag, onTap, activationIntent = 'immediate') => {
    if (sessionRef.current || !event.isPrimary || event.button !== 0) {
      return;
    }
    if (activationIntent !== 'drawer-card') {
      event.preventDefault();
      event.stopPropagation();
    }

    const source = event.currentTarget;
    const pointerId = event.pointerId;
    const pointerSurface = source.closest<HTMLElement>('[data-preset-pointer-surface]');
    const scope = pointerSurface ?? document;
    const stableCaptureElement = pointerSurface ?? source;
    const session: DragSession = {
      interactionId: nextPresetPointerInteractionId(),
      pointerId,
      drag,
      captureElement: activationIntent === 'drawer-card' ? source : stableCaptureElement,
      targets: [],
      x: event.clientX,
      y: event.clientY,
      startX: event.clientX,
      startY: event.clientY,
      activationIntent,
      started: false,
      onTap,
      target: null,
      frameId: 0,
      dropRequested: false,
      ghost: null,
      ghostOffsetX: 0,
      ghostOffsetY: 0,
      onPointerMove: (() => undefined) as (nativeEvent: PointerEvent) => void,
      onPointerUp: (() => undefined) as (nativeEvent: PointerEvent) => void,
      onPointerCancel: (() => undefined) as (nativeEvent: PointerEvent) => void,
      onWindowBlur: () => undefined,
      onWindowKeyDown: (() => undefined) as (nativeEvent: KeyboardEvent) => void,
    };

    const prepareDrag = () => {
      // Horizontal swipes and taps never need target layout reads or a cloned image.
      session.targets = readDropTargets(drag, optionsRef.current.canDrop, scope);
      const ghost = createGhost(drag, source, session.startX, session.startY);
      session.ghost = ghost.element;
      session.ghostOffsetX = ghost.offsetX;
      session.ghostOffsetY = ghost.offsetY;
      return ghost.element;
    };

    session.onPointerMove = (nativeEvent) => {
      if (nativeEvent.pointerId !== pointerId || session.dropRequested) {
        return;
      }
      session.x = nativeEvent.clientX;
      session.y = nativeEvent.clientY;
      if (!session.started) {
        if (session.activationIntent === 'drawer-card') {
          const intent = pedalDrawerGestureIntent(
            session.startX,
            session.startY,
            session.x,
            session.y,
          );
          if (intent === 'pending') {
            nativeEvent.preventDefault();
            nativeEvent.stopPropagation();
            return;
          }
          if (intent !== 'drag') {
            // Keep capture on the source until the event reaches the drawer
            // viewport, which then takes ownership of the horizontal swipe.
            disposeSession(session, false);
            return;
          }
          try {
            stableCaptureElement.setPointerCapture(pointerId);
            session.captureElement = stableCaptureElement;
          } catch {
            finishSession(session, 'cancel');
            return;
          }
        } else {
          const distance = Math.hypot(session.x - session.startX, session.y - session.startY);
          if (distance < DRAG_START_DISTANCE_PX) {
            return;
          }
        }
        nativeEvent.preventDefault();
        nativeEvent.stopPropagation();
        const ghost = prepareDrag();
        session.started = true;
        ghost.style.visibility = 'visible';
        markBrowserInteractionStart(session.interactionId, 'preset-dnd');
        setActiveDrag({
          kind: drag.kind,
          sourceKey: drag.sourceKey,
          target: null,
          targets: session.targets.map(publicDropTarget),
        });
        optionsRef.current.onDragStart?.(drag);
      }
      nativeEvent.preventDefault();
      scheduleFrame(session);
    };
    session.onPointerUp = (nativeEvent) => {
      if (nativeEvent.pointerId !== pointerId || session.dropRequested) {
        return;
      }
      nativeEvent.preventDefault();
      session.x = nativeEvent.clientX;
      session.y = nativeEvent.clientY;
      if (!session.started) {
        disposeSession(session);
        session.onTap?.();
        return;
      }
      session.dropRequested = true;
      detachSessionListeners(session);
      scheduleFrame(session);
    };
    session.onPointerCancel = (nativeEvent) => {
      if (nativeEvent.pointerId === pointerId) {
        finishSession(session, 'cancel');
      }
    };
    session.onWindowBlur = () => finishSession(session, 'cancel');
    session.onWindowKeyDown = (nativeEvent) => {
      if (nativeEvent.key === 'Escape') {
        nativeEvent.preventDefault();
        finishSession(session, 'cancel');
      }
    };

    sessionRef.current = session;
    window.addEventListener('pointermove', session.onPointerMove, { capture: true, passive: false });
    window.addEventListener('pointerup', session.onPointerUp, { passive: false });
    window.addEventListener('pointercancel', session.onPointerCancel);
    // The stable editor surface owns capture after drag intent is confirmed;
    // the drawer card itself is translated off-screen as the drawer collapses.
    // Capture loss is still deliberately non-terminal because the window-level
    // move, up, cancel, blur, and Escape listeners continue to own the session.
    window.addEventListener('blur', session.onWindowBlur);
    window.addEventListener('keydown', session.onWindowKeyDown);
    try {
      session.captureElement.setPointerCapture(pointerId);
    } catch {
      finishSession(session, 'cancel');
      return;
    }
    if (activationIntent !== 'drawer-card') {
      if (activationIntent !== 'immediate') {
        return;
      }
      const ghost = prepareDrag();
      session.started = true;
      ghost.style.visibility = 'visible';
      markBrowserInteractionStart(session.interactionId, 'preset-dnd');
      setActiveDrag({
        kind: drag.kind,
        sourceKey: drag.sourceKey,
        target: null,
        targets: session.targets.map(publicDropTarget),
      });
      optionsRef.current.onDragStart?.(drag);
      scheduleFrame(session);
    }

  }, [disposeSession, finishSession, scheduleFrame]);

  useEffect(() => () => {
    const session = sessionRef.current;
    if (session) {
      detachSessionListeners(session);
      if (session.frameId) {
        cancelAnimationFrame(session.frameId);
      }
      session.ghost?.remove();
      sessionRef.current = null;
      if (session.started) {
        markBrowserInteractionEnd(session.interactionId, 'cancel');
      }
    }
  }, []);

  return { activeDrag, beginDrag, cancelDrag };
}
