import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { Check, CirclePlus, Copy, X } from 'lucide-react';
import { presetDisplayColor, presetSurfaceStyle } from '../../../../lib/colorPalettes';
import { animatePressSpin } from '../../../../lib/pressAnimation';
import { FLAME_THEME_COLOR } from '../../../../lib/themeColorChoices';
import './presetSlotBoard.css';

export interface PresetSlotBoardItem {
  id: number;
  name: string;
  displayName?: string;
  description: string;
  tag?: string;
  displayTag?: string;
  displayIcon?: ReactNode;
  footerIndicators?: ReactNode[];
  stompboxActive?: boolean;
  stompboxLabel?: string;
  artwork?: ReactNode;
  utilityActive?: boolean;
  unavailable?: boolean;
  disabled?: boolean;
  stompboxLoopId?: number;
  color: string;
}

interface PresetSlotBoardProps {
  slots: PresetSlotBoardItem[];
  deletedSlots: Set<number>;
  activeSlotId: number | null;
  holdAction?: { slotIds: number[]; durationMs: number; run: (slot: number) => void };
  onSelectSlot?: (slotId: number) => void;
  onAddSlot?: (slotId: number) => void;
  onDeleteSlot?: (slotId: number) => void;
  onMoveSlot?: (sourceSlotId: number, targetSlotId: number) => void;
  addLabel?: string;
  inactiveEmptyLabel?: string;
  renderDeletedSlotsAsFilled?: boolean;
  inactiveSlotAppearance?: 'filled' | 'outline';
  isCopyMode?: boolean;
  copySourceSlotId?: number | null;
  copyTargetSlotIds?: Set<number>;
  renderDeleteAction?: (slot: PresetSlotBoardItem) => ReactNode;
  renderSlotModeAction?: (slot: PresetSlotBoardItem) => ReactNode;
  renderSlotAction?: (slot: PresetSlotBoardItem) => ReactNode;
  renderActivePanel?: (slot: PresetSlotBoardItem | null) => ReactNode;
}

const SLOT_LAYOUT: Record<number, string> = {
  1: 'col-start-1 row-start-1 col-span-2',
  2: 'col-start-1 row-start-2 col-span-2',
  3: 'col-start-1 row-start-3 col-span-2',
  4: 'col-start-3 row-start-3 col-span-2',
  5: 'col-start-5 row-start-3 col-span-2',
};

function ScrollingSlotTag({ text }: { text: string }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLSpanElement>(null);
  const [overflow, setOverflow] = useState(0);

  useEffect(() => {
    const container = containerRef.current;
    const label = textRef.current;
    if (!container || !label) return;
    let active = true;
    const measure = () => {
      if (active) setOverflow(Math.max(0, label.offsetWidth - container.clientWidth));
    };
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(container);
    observer?.observe(label);
    void document.fonts?.ready.then(measure);
    return () => { active = false; observer?.disconnect(); };
  }, [text]);

  return (
    <div ref={containerRef} className="preset-slot-tag-viewport" style={overflow > 0 ? { textAlign: 'left' } : undefined}>
      <span ref={textRef} className={overflow > 0 ? 'preset-slot-tag-scroll' : undefined}
        style={overflow > 0 ? {
          '--tag-overflow': `${overflow}px`,
          '--tag-duration': `${Math.max(4, overflow / 24 + 2)}s`,
        } as CSSProperties : undefined}>
        {text}
      </span>
    </div>
  );
}

function lcdEdgeCornerStyle(slotId: number): CSSProperties {
  if (slotId === 3) {
    return { borderBottomLeftRadius: '2.4rem' };
  }
  if (slotId === 5) {
    return { borderBottomRightRadius: '2.4rem' };
  }
  return {};
}

function DefaultActivePanel({ slot }: { slot: PresetSlotBoardItem | null }) {
  if (!slot) {
    return (
      <div
        className="backdrop-blur-xl rounded-2xl border h-full flex items-center justify-center text-center px-8"
        style={{
          backgroundColor: 'var(--app-surface-panel)',
          borderColor: 'var(--app-border)',
        }}
      >
        <div>
          <div className="text-[clamp(2rem,4vw,3rem)] font-bold leading-tight" style={{ color: 'rgba(255, 255, 255, 0.55)' }}>
            Select a Preset
          </div>
          <p className="text-sm mt-4" style={{ color: 'rgba(255, 255, 255, 0.3)' }}>Choose a slot to preview it here.</p>
        </div>
      </div>
    );
  }

  return (
    <div
      className="backdrop-blur-xl rounded-2xl border h-full relative overflow-hidden"
      style={{
        backgroundColor: 'var(--app-surface-panel)',
        borderColor: 'var(--app-border)',
      }}
    >
      <div className="h-full flex flex-col items-center justify-center text-center px-8 gap-2">
        <div className="text-[clamp(4rem,7vw,6.5rem)] font-bold leading-tight">{slot.name}</div>
        <div className="text-xl" style={{ color: 'var(--app-text-secondary)' }}>{slot.tag ?? ''}</div>
      </div>

      <div className="absolute bottom-4 left-4">
        <div className="w-14 h-14 rounded-full text-white font-bold text-lg flex items-center justify-center" style={presetSurfaceStyle(slot.color)}>
          {slot.id}
        </div>
      </div>
    </div>
  );
}

function PresetSlotTile({
  slot,
  isDeleted,
  isActive,
  onSelectSlot,
  onAddSlot,
  onDeleteSlot,
  addLabel,
  inactiveEmptyLabel,
  inactiveSlotAppearance,
  isCopyMode,
  isCopySource,
  isCopyTarget,
  dragEnabled,
  isDragSource,
  isDragTarget,
  onDragPointerDown,
  renderDeleteAction,
  renderSlotModeAction,
  renderSlotAction,
}: {
  slot: PresetSlotBoardItem;
  isDeleted: boolean;
  isActive: boolean;
  onSelectSlot?: (slotId: number) => void;
  onAddSlot?: (slotId: number) => void;
  onDeleteSlot?: (slotId: number) => void;
  addLabel: string;
  inactiveEmptyLabel: string;
  inactiveSlotAppearance: 'filled' | 'outline';
  isCopyMode: boolean;
  isCopySource: boolean;
  isCopyTarget: boolean;
  dragEnabled: boolean;
  isDragSource: boolean;
  isDragTarget: boolean;
  onDragPointerDown?: (slotId: number, event: ReactPointerEvent<HTMLButtonElement>) => void;
  renderDeleteAction?: (slot: PresetSlotBoardItem) => ReactNode;
  renderSlotModeAction?: (slot: PresetSlotBoardItem) => ReactNode;
  renderSlotAction?: (slot: PresetSlotBoardItem) => ReactNode;
}) {
  const slotModeAction = !isDeleted ? renderSlotModeAction?.(slot) : null;
  const hasSideActions = Boolean(onDeleteSlot || renderDeleteAction || renderSlotAction);
  const primaryLabel = slot.displayName ?? slot.name;
  const secondaryLabel = slot.displayTag ?? slot.tag ?? '';
  const functionHint = slot.displayIcon && slot.displayTag;
  const emptySlotLabel = slot.displayName ?? addLabel;
  const toggleActive = slot.utilityActive ?? slot.stompboxActive;
  const footerIndicators = slot.footerIndicators ?? [];
  const usesPresetOutline = inactiveSlotAppearance === 'outline'
    && (toggleActive === undefined ? !isActive : !toggleActive);
  const activeTileStyle: CSSProperties = {
    boxShadow: '0 14px 26px rgba(var(--app-highlight-rgb), 0.28)',
    ['--tw-ring-color' as '--tw-ring-color']: 'var(--app-highlight)',
  };

  const idleTileStyle: CSSProperties = {
    ['--tw-ring-color' as '--tw-ring-color']: 'rgba(255, 255, 255, 0.2)',
  };

  if (isDeleted) {
    if (isCopyMode) {
      return (
        <button
          type="button"
          onClick={() => onSelectSlot?.(slot.id)}
          className={`w-full h-full rounded-xl border border-dashed transition-all flex flex-col items-center justify-center gap-2 ${isCopyTarget ? 'ring-2 ring-emerald-300/90' : 'hover:ring-2'}`}
          title={`Copy Preset to Slot ${slot.id}`}
          aria-label={`Copy Preset to Slot ${slot.id}`}
          style={{
            backgroundColor: 'rgba(0, 0, 0, 0.12)',
            borderColor: isCopyTarget ? 'rgba(110, 231, 183, 0.9)' : 'rgba(255, 255, 255, 0.2)',
            ...lcdEdgeCornerStyle(slot.id),
          }}
        >
          <Copy className="h-7 w-7" style={{ color: FLAME_THEME_COLOR }} />
          <span className="scale-150 text-sm font-semibold text-white/75">Copy Here</span>
        </button>
      );
    }

    return (
      <div
        className={`group relative w-full h-full overflow-hidden rounded-xl backdrop-blur-sm border border-dashed flex items-center justify-center transition-[border-color,box-shadow,transform] duration-100 ${isDragTarget ? 'scale-[1.015] ring-4 ring-white/80 shadow-[0_0_28px_rgba(255,255,255,0.3)]' : ''}`}
        style={{
          backgroundColor: 'rgba(0, 0, 0, 0.12)',
          borderColor: 'rgba(255, 255, 255, 0.2)',
          ...lcdEdgeCornerStyle(slot.id),
        }}
      >
        {onAddSlot ? (
          <>
            <button
              type="button"
              data-preset-empty-slot-primary="true"
              onClick={() => onAddSlot(slot.id)}
              className="absolute inset-0 z-0 rounded-xl transition-colors hover:bg-white/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white/70"
              title={slot.displayName ? `${slot.displayName}; add a preset to this slot` : addLabel}
              aria-label={slot.displayName ? `${slot.displayName}; add a preset to slot ${slot.id}` : `${addLabel} to Slot ${slot.id}`}
            />
            <div className="pointer-events-none relative z-10 flex flex-col items-center justify-center gap-2.5 px-4 text-center" style={{ color: 'var(--app-topbar-text)' }}>
              <button
                type="button"
                data-preset-empty-slot-add="true"
                onPointerDown={(event) => {
                  animatePressSpin(event.currentTarget.querySelector('svg'));
                }}
                onClick={() => onAddSlot(slot.id)}
                className="pointer-events-auto flex h-16 w-16 items-center justify-center rounded-full transition-[background-color,transform] duration-150 hover:scale-105 hover:bg-white/10 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
                title={`${addLabel} to Slot ${slot.id}`}
                aria-label={`${addLabel} button for slot ${slot.id}`}
              >
                <CirclePlus className="h-12 w-12" style={{ color: FLAME_THEME_COLOR, transformOrigin: 'center' }} />
              </button>
              <span className="text-xl font-semibold leading-tight">{emptySlotLabel}</span>
            </div>
          </>
        ) : (
          <div className="px-6 py-3 text-center font-semibold" style={{ color: 'rgba(255, 255, 255, 0.35)' }}>
            {inactiveEmptyLabel}
          </div>
        )}
      </div>
    );
  }

  return (
    <button
      disabled={slot.disabled}
      onClick={() => onSelectSlot?.(slot.id)}
      aria-label={slot.stompboxLabel ?? (slot.utilityActive !== undefined ? slot.name : slot.stompboxActive === undefined ? undefined : `${slot.name}, ${slot.stompboxActive ? 'active' : 'bypassed'}. Toggle loop ${slot.stompboxLoopId ?? slot.id}`)}
      aria-pressed={toggleActive}
      aria-disabled={slot.disabled || slot.unavailable || undefined}
      onPointerDown={(event) => onDragPointerDown?.(slot.id, event)}
      aria-grabbed={dragEnabled ? isDragSource : undefined}
      className={`
        w-full h-full rounded-xl transition-all overflow-hidden relative text-left
        ${usesPresetOutline ? 'border-4' : ''}
        ${isActive || isCopyTarget ? 'ring-2 shadow-lg' : 'hover:ring-2'}
        ${dragEnabled ? 'cursor-grab active:cursor-grabbing' : ''}
        ${isDragSource ? 'scale-[0.975] opacity-55' : ''}
        ${isDragTarget && !isDragSource ? 'scale-[1.015] ring-4 ring-white/80 shadow-[0_0_28px_rgba(255,255,255,0.3)]' : ''}
      `}
      style={{
        ...(isCopyTarget
          ? {
            ...activeTileStyle,
            boxShadow: '0 0 0 3px rgba(110, 231, 183, 0.9), 0 14px 26px rgba(16, 185, 129, 0.26)',
            ['--tw-ring-color' as '--tw-ring-color']: 'rgba(110, 231, 183, 0.9)',
          }
          : isActive
            ? activeTileStyle
            : idleTileStyle),
        filter: slot.unavailable ? 'grayscale(1)' : undefined,
        opacity: slot.unavailable ? 0.4 : undefined,
        containerType: 'size',
        touchAction: dragEnabled ? 'none' : undefined,
        borderColor: usesPresetOutline ? presetDisplayColor(slot.color) : undefined,
        ...lcdEdgeCornerStyle(slot.id),
      }}
    >
      <div
        className="p-4 h-full flex flex-col justify-between relative"
        style={usesPresetOutline
          ? { backgroundColor: 'var(--app-surface-panel)', color: 'var(--app-text-primary)' }
          : presetSurfaceStyle(slot.color)}
      >
        {isCopySource || isCopyTarget ? (
          <div className={`absolute left-3 top-3 z-10 inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-lg font-bold tracking-wide ${isCopyTarget ? 'bg-emerald-300 text-black' : 'bg-black/45 text-white'}`}>
            {isCopyTarget ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" style={{ color: FLAME_THEME_COLOR }} />}
            {isCopyTarget ? 'Copy Here' : 'Source'}
          </div>
        ) : null}
        {slotModeAction ? (
          <div className="absolute right-20 bottom-0 z-20 h-1/2 w-20"
            data-preset-slot-action="true" onClick={event => event.stopPropagation()}>
            {slotModeAction}
          </div>
        ) : null}
        {(onDeleteSlot || renderDeleteAction || renderSlotAction) ? (
          <div className="absolute right-0 top-0 bottom-0 z-10 flex w-20 flex-col overflow-hidden">
            {renderDeleteAction ? (
              <div
                className="h-1/2 w-full"
                data-preset-slot-action="true"
                onClick={(event) => event.stopPropagation()}
              >
                {renderDeleteAction(slot)}
              </div>
            ) : onDeleteSlot ? (
              <button
                type="button"
                data-preset-slot-action="true"
                onClick={(event) => {
                  event.stopPropagation();
                  onDeleteSlot(slot.id);
                }}
                className="flex h-1/2 w-full items-center justify-center rounded-tr-xl border-b border-white/20 transition-all hover:brightness-110"
                style={{ backgroundColor: 'rgba(0, 0, 0, 0.4)' }}
                aria-label={`Delete Preset ${slot.id}`}
              >
                <X className="h-[2.1rem] w-[2.1rem]" />
              </button>
            ) : (
              <div className="h-1/2 w-full" aria-hidden="true" />
            )}
            {renderSlotAction ? (
              <div
                className="h-1/2 w-full"
                data-preset-slot-action="true"
                onClick={(event) => event.stopPropagation()}
              >
                {renderSlotAction(slot)}
              </div>
            ) : (
              <div className="h-1/2 w-full" aria-hidden="true" />
            )}
          </div>
        ) : null}

        {slot.artwork ? (
          <div className="absolute inset-2 flex justify-center pointer-events-none">
            <div className="h-full aspect-[168/220]">{slot.artwork}</div>
          </div>
        ) : slot.displayIcon ? (
          <div
            data-preset-function-slot="true"
            className={`absolute inset-0 -translate-x-2 flex flex-col items-center justify-center px-5 pb-2 text-center ${functionHint ? 'gap-1' : 'gap-3'}`}
          >
            <div className={`flex items-center justify-center drop-shadow-[0_5px_14px_rgba(0,0,0,0.34)] ${functionHint ? 'h-16 w-16 [&>svg]:h-14 [&>svg]:w-14' : 'h-20 w-20 [&>svg]:h-[4.5rem] [&>svg]:w-[4.5rem]'}`}>
              {slot.displayIcon}
            </div>
            <div className="max-w-full text-[clamp(1.25rem,2vw,1.8rem)] font-black leading-tight tracking-[0.06em]">
              {primaryLabel}
            </div>
            {functionHint && <span className="text-base leading-tight">{functionHint}</span>}
          </div>
        ) : (
          <div className={`max-h-[calc(100%-1.5rem)] overflow-hidden text-left ${hasSideActions ? 'pr-24' : ''} ${isCopySource || isCopyTarget ? 'pt-9' : ''}`}>
            <div
              data-preset-slot-name="true"
              data-preset-slot-has-mode={slotModeAction ? "true" : undefined}
              className="mb-1 break-words max-h-[2.3em] overflow-hidden pb-[0.14em] font-bold text-[clamp(2.625rem,3.75vw,3.375rem)] leading-[1.08]"
            >
              {primaryLabel}
            </div>
          </div>
        )}

        <div className="absolute bottom-0 left-0 right-0 flex h-10 items-center gap-2 pl-10"
          style={{ paddingRight: slotModeAction ? '11rem' : hasSideActions ? '6rem' : '0.75rem' }}>
          <div
            data-preset-slot-number="true"
            className="absolute bottom-0 left-0 h-10 w-10 rounded-tr-xl rounded-bl-xl flex items-center justify-center font-bold text-xl leading-none shrink-0"
          >
            {slot.id}
          </div>
          {footerIndicators.length > 0 ? (
            <div
              data-preset-slot-indicators="true"
              className={`absolute bottom-0 flex h-10 items-center justify-center ${footerIndicators.length > 5 ? '[&>*]:h-8 [&>*]:w-8' : '[&>*]:h-10 [&>*]:w-10'}`}
              style={{ left: '2.5rem', right: slotModeAction ? '10rem' : hasSideActions ? '5rem' : '0' }}
            >
              {footerIndicators}
            </div>
          ) : (
            <div
              data-preset-slot-tag="true"
              className={`min-w-0 max-h-10 overflow-hidden text-ellipsis whitespace-nowrap px-2 text-[1.3125rem] ${slot.stompboxLoopId !== undefined
                ? 'ml-auto text-right'
                : 'flex-1 text-center'}`}
            >
              {functionHint ? null : <ScrollingSlotTag text={secondaryLabel} />}
            </div>
          )}
        </div>
      </div>
    </button>
  );
}

export function PresetSlotBoard({
  slots,
  deletedSlots,
  activeSlotId,
  holdAction,
  onSelectSlot,
  onAddSlot,
  onDeleteSlot,
  onMoveSlot,
  addLabel = 'Add Preset',
  inactiveEmptyLabel = 'Empty Slot',
  renderDeletedSlotsAsFilled = false,
  inactiveSlotAppearance = 'filled',
  isCopyMode = false,
  copySourceSlotId = null,
  copyTargetSlotIds,
  renderDeleteAction,
  renderSlotModeAction,
  renderSlotAction,
  renderActivePanel,
}: PresetSlotBoardProps) {
  const dragSessionRef = useRef<{
    pointerId: number;
    sourceSlotId: number;
    targetSlotId: number | null;
    startX: number;
    startY: number;
    isDragging: boolean;
    captureElement: HTMLButtonElement;
  } | null>(null);
  const touchHold = useRef<{ slotId: number; pointer: number; started: number; x: number; y: number } | null>(null);
  const suppressClickUntilRef = useRef(0);
  const [dragVisual, setDragVisual] = useState<{
    sourceSlotId: number;
    targetSlotId: number | null;
    clientX: number;
    clientY: number;
    isDragging: boolean;
  } | null>(null);
  const activeSlot =
    activeSlotId !== null && !deletedSlots.has(activeSlotId)
      ? slots.find((slot) => slot.id === activeSlotId) ?? null
      : null;
  const draggedSlot = dragVisual
    ? slots.find((slot) => slot.id === dragVisual.sourceSlotId) ?? null
    : null;
  const dragEnabled = Boolean(onMoveSlot && !isCopyMode);

  const slotIdAtPoint = useCallback((clientX: number, clientY: number): number | null => {
    const hit = document.elementFromPoint?.(clientX, clientY);
    const slotElement = hit?.closest<HTMLElement>('[data-preset-slot-id]');
    const slotId = Number(slotElement?.dataset.presetSlotId);
    return Number.isInteger(slotId) && slots.some((slot) => slot.id === slotId)
      ? slotId
      : null;
  }, [slots]);

  const handleSlotPointerDown = useCallback((
    slotId: number,
    event: ReactPointerEvent<HTMLButtonElement>,
  ) => {
    if (holdAction?.slotIds.includes(slotId) && event.isPrimary && event.button === 0) {
      touchHold.current = { slotId, pointer: event.pointerId, started: performance.now(), x: event.clientX, y: event.clientY };
      event.currentTarget.setPointerCapture?.(event.pointerId);
      return;
    }
    if (
      !dragEnabled
      || dragSessionRef.current !== null
      || !event.isPrimary
      || (event.pointerType === 'mouse' && event.button !== 0)
      || deletedSlots.has(slotId)
      || (event.target instanceof Element && event.target.closest('[data-preset-slot-action="true"]'))
    ) {
      return;
    }

    dragSessionRef.current = {
      pointerId: event.pointerId,
      sourceSlotId: slotId,
      targetSlotId: slotId,
      startX: event.clientX,
      startY: event.clientY,
      isDragging: false,
      captureElement: event.currentTarget,
    };
    setDragVisual({
      sourceSlotId: slotId,
      targetSlotId: slotId,
      clientX: event.clientX,
      clientY: event.clientY,
      isDragging: false,
    });
    if (event.pointerType === 'mouse' && !event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.setPointerCapture(event.pointerId);
    }
  }, [deletedSlots, dragEnabled, holdAction]);

  const handlePointerMove = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    const press = touchHold.current;
    if (press?.pointer === event.pointerId && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 12) touchHold.current = null;
    const session = dragSessionRef.current;
    if (!session || session.pointerId !== event.pointerId) {
      return;
    }

    const distance = Math.hypot(event.clientX - session.startX, event.clientY - session.startY);
    if (!session.isDragging && distance < 8) {
      return;
    }

    event.preventDefault();
    session.isDragging = true;
    session.targetSlotId = slotIdAtPoint(event.clientX, event.clientY);
    suppressClickUntilRef.current = performance.now() + 240;
    setDragVisual({
      sourceSlotId: session.sourceSlotId,
      targetSlotId: session.targetSlotId,
      clientX: event.clientX,
      clientY: event.clientY,
      isDragging: true,
    });
  }, [slotIdAtPoint]);

  const finishDrag = useCallback((event: ReactPointerEvent<HTMLDivElement>, cancelled = false) => {
    const press = touchHold.current;
    if (press?.pointer === event.pointerId) {
      touchHold.current = null;
      if (!cancelled && holdAction && performance.now() - press.started >= holdAction.durationMs) {
        suppressClickUntilRef.current = performance.now() + 350;
        holdAction.run(press.slotId);
      }
    }
    const session = dragSessionRef.current;
    if (!session || session.pointerId !== event.pointerId) return;
    const resolvedTargetSlotId = session.isDragging
      ? slotIdAtPoint(event.clientX, event.clientY) ?? session.targetSlotId
      : null;
    if (session.isDragging) {
      suppressClickUntilRef.current = performance.now() + 240;
    }
    dragSessionRef.current = null;
    setDragVisual(null);
    if (session.captureElement.hasPointerCapture(event.pointerId)) {
      session.captureElement.releasePointerCapture(event.pointerId);
    }

    if (
      !cancelled
      && session.isDragging
      && resolvedTargetSlotId !== null
      && resolvedTargetSlotId !== session.sourceSlotId
    ) {
      onMoveSlot?.(session.sourceSlotId, resolvedTargetSlotId);
    }
  }, [holdAction, onMoveSlot, slotIdAtPoint]);

  const handleClickCapture = useCallback((event: ReactMouseEvent<HTMLDivElement>) => {
    if (performance.now() < suppressClickUntilRef.current) {
      event.preventDefault();
      event.stopPropagation();
    }
  }, []);

  return (
    <div
      className="flex-1 grid min-h-0 grid-cols-6 grid-rows-3 gap-2.5"
      data-preset-slot-board="true"
      onClickCapture={handleClickCapture}
      onPointerMove={handlePointerMove}
      onPointerUp={(event) => finishDrag(event)}
      onPointerCancel={(event) => finishDrag(event, true)}
      onLostPointerCapture={(event) => finishDrag(event, true)}
    >
      {slots.map((slot) => (
        <div
          key={slot.id}
          data-preset-slot-id={slot.id}
          data-preset-slot-drag-source={dragVisual?.isDragging && dragVisual.sourceSlotId === slot.id ? 'true' : undefined}
          data-preset-slot-drag-target={dragVisual?.isDragging && dragVisual.targetSlotId === slot.id ? 'true' : undefined}
          className={SLOT_LAYOUT[slot.id] ?? ''}
        >
          <PresetSlotTile
            slot={slot}
            isDeleted={deletedSlots.has(slot.id)
              && !renderDeletedSlotsAsFilled
              && !(isCopyMode && copyTargetSlotIds?.has(slot.id))}
            isActive={activeSlotId === slot.id}
            onSelectSlot={onSelectSlot}
            onAddSlot={onAddSlot}
            onDeleteSlot={onDeleteSlot}
            addLabel={addLabel}
            inactiveEmptyLabel={inactiveEmptyLabel}
            inactiveSlotAppearance={inactiveSlotAppearance}
            isCopyMode={isCopyMode}
            isCopySource={copySourceSlotId === slot.id}
            isCopyTarget={Boolean(copyTargetSlotIds?.has(slot.id))}
            dragEnabled={dragEnabled && !deletedSlots.has(slot.id)}
            isDragSource={Boolean(dragVisual?.isDragging && dragVisual.sourceSlotId === slot.id)}
            isDragTarget={Boolean(dragVisual?.isDragging && dragVisual.targetSlotId === slot.id)}
            onDragPointerDown={handleSlotPointerDown}
            renderDeleteAction={renderDeleteAction}
            renderSlotModeAction={renderSlotModeAction}
            renderSlotAction={renderSlotAction}
          />
        </div>
      ))}

      <div data-preset-active-panel="true" className="col-start-3 row-start-1 row-span-2 col-span-4">
        {renderActivePanel ? renderActivePanel(activeSlot) : <DefaultActivePanel slot={activeSlot} />}
      </div>

      {dragVisual?.isDragging && draggedSlot ? (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed left-0 top-0 z-[420] max-w-[20rem] -translate-x-1/2 -translate-y-1/2 truncate rounded-xl border border-white/35 px-5 py-3 text-xl font-bold text-white shadow-2xl backdrop-blur-md"
          style={{
            transform: `translate3d(${dragVisual.clientX}px, ${dragVisual.clientY}px, 0) translate(-50%, -50%)`,
            ...presetSurfaceStyle(draggedSlot.color),
          }}
        >
          {draggedSlot.name}
        </div>
      ) : null}
    </div>
  );
}
