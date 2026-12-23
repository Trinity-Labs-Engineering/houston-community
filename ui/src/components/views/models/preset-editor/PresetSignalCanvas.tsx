import { DspRemovalBin } from './DspRemovalBin';
import type { VirtualLoopControlTarget } from '../../VirtualLoopEditor';
import { useEditorTap } from '../../../../lib/useEditorTap';
import { ArrowUpDown, Ban, CirclePlus, Link2, SlidersHorizontal, Unlink2, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useState, type ReactNode, type RefObject } from 'react';
import {
  outputSourcesForRouting,
  type BusId,
  type InputChannel,
  type OutputBasePair,
  type OutputChannel,
  type OutputSource,
  type OutputSourceRouting,
} from '../../../../lib/presetEditorState';
import {
  FootswitchSelectionOverlay,
  type ExpressionPedalId,
} from '../../../../lib/footswitchNavigation';
import type { Pedal } from '../virtual-stack/types';
import { HardwarePedalTile } from '../pedals/HardwarePedalTile';
import { splitVirtualStack } from '../../../../lib/ampUtilityPedal';
import { VirtualPedalArtwork } from '../pedals/VirtualPedalArtwork';
import {
  type VirtualLoopNumber,
} from './VirtualLoopGlyph';
import type {
  ActivePresetPointerDrag,
  BeginPresetPointerDrag,
} from './usePresetPointerDrag';
import { FLAME_THEME_COLOR } from '../../../../lib/themeColorChoices';
import { ParallelBusControls } from './ParallelBusControls';

const SLOT_WIDTH_PX = 168;
const SLOT_HEIGHT_PX = 168;
const CONTROL_SIZE_PX = 72;
const SIGNAL_COLOR = FLAME_THEME_COLOR;
export const PATH_A_SIGNAL_COLOR = '#FACC15';
export const PATH_B_SIGNAL_COLOR = '#3B82F6';
export const MIX_SIGNAL_COLOR = '#22C55E';
const SIGNAL_BOARD_GRID_TEMPLATE = [
  `${CONTROL_SIZE_PX}px`,
  '24px',
  `${SLOT_WIDTH_PX}px`,
  '40px',
  `${SLOT_WIDTH_PX}px`,
  '40px',
  `${SLOT_WIDTH_PX}px`,
  '40px',
  `${SLOT_WIDTH_PX}px`,
  '40px',
  `${SLOT_WIDTH_PX}px`,
  'minmax(40px, 1fr)',
  `${CONTROL_SIZE_PX}px`,
  '40px',
  `${SLOT_WIDTH_PX}px`,
  '24px',
  `${CONTROL_SIZE_PX}px`,
].join(' ');
export type PathBMode = 'choose' | 'parallel' | 'dry' | 'metronome' | 'backing';

interface VirtualLoopMarkerPlacement {
  bus: BusId;
  afterIndex: number;
}

interface PedalSlotProps {
  index: number;
  pedal: Pedal | null;
  bus: BusId;
  onToggleBypass: (index: number) => void;
  onEmptyClick?: () => void;
  onSlotActivate?: (bus: BusId, index: number) => void;
  isPlacementArmed?: boolean;
  label: string;
  showEmptySlotLabels?: boolean;
  emptySlotIconColor?: string;
  showRouteAnchor?: boolean;
  activePointerDrag: ActivePresetPointerDrag | null;
  onPointerDragStart: BeginPresetPointerDrag;
  footswitchId?: string;
  footswitchSelected?: boolean;
  footswitchFineMode?: boolean;
  footswitchExpressionPedal?: ExpressionPedalId | null;
}

export function PedalSlot({
  index,
  pedal,
  bus,
  onToggleBypass,
  onEmptyClick,
  onSlotActivate,
  isPlacementArmed = false,
  label,
  showEmptySlotLabels = true,
  emptySlotIconColor = FLAME_THEME_COLOR,
  showRouteAnchor = false,
  activePointerDrag,
  onPointerDragStart,
  footswitchId,
  footswitchSelected = false,
  footswitchFineMode = false,
  footswitchExpressionPedal = null,
}: PedalSlotProps) {
  const { tap, cancel } = useEditorTap(() => onSlotActivate?.(bus, index), () => onToggleBypass(index));
  useEffect(() => { if (activePointerDrag) cancel(); }, [activePointerDrag, cancel]);
  const target = activePointerDrag?.target;
  const isOver = target?.kind === 'hardware' && target.bus === bus && target.index === index;
  const canDrop = isOver && target.allowed;
  const isDragging = activePointerDrag?.sourceKey === `slot:${bus}:${index}`;
  const isVirtualPedalDrag = activePointerDrag?.kind === 'virtual-library';
  const registeredTarget = activePointerDrag?.targets?.find((candidate) => (
    candidate.kind === 'hardware' && candidate.bus === bus && candidate.index === index
  ));
  const isIllegalPhysicalLibraryTarget = (activePointerDrag?.kind === 'drawer' || activePointerDrag?.kind === 'virtual-loop') && (
    registeredTarget?.allowed === false || (isOver && target?.allowed === false)
  );
  const isRoutingDisabled = isVirtualPedalDrag || isIllegalPhysicalLibraryTarget;
  const isTapPlacementTarget = isPlacementArmed && !isOver && !isDragging && !isRoutingDisabled;
  const isPedalActive = pedal?.active !== false;
  const isVirtualAnchor = pedal?.metadata?.virtualOnlyRouteAnchor === true && !showRouteAnchor;

  return (
    <div
      data-preset-drop-bus={bus}
      data-preset-drop-index={index}
      data-preset-empty-slot={!pedal || isVirtualAnchor || undefined}
      data-preset-physical-slot-disabled={isRoutingDisabled || undefined}
      data-footswitch-nav-id={footswitchId}
      data-footswitch-selected={footswitchSelected || undefined}
      data-footswitch-fine={footswitchSelected && footswitchFineMode ? true : undefined}
      onClick={(event) => {
        if (isRoutingDisabled) {
          return;
        }
        if ((event.target as HTMLElement).closest('button')) {
          return;
        }
        onSlotActivate?.(bus, index);
      }}
      className={`relative bg-black/[0.12] backdrop-blur-sm border border-dashed rounded-xl transition-all duration-200 ${
        isDragging ? 'opacity-30 scale-95' :
        isRoutingDisabled ? 'border-slate-400/25 opacity-45 grayscale' :
        isTapPlacementTarget ? 'scale-[1.02]' :
        isOver && canDrop ? 'scale-[1.015] ring-4 ring-white/80 shadow-[0_0_28px_rgba(255,255,255,0.3)]' :
        isOver && !canDrop ? 'ring-4 ring-red-300/70 shadow-[0_0_24px_rgba(239,68,68,0.24)]' :
        'border-white/20'
      }`}
      style={{
        width: `${SLOT_WIDTH_PX}px`,
        height: `${SLOT_HEIGHT_PX}px`,
        ...(isTapPlacementTarget
            ? {
                borderColor: 'rgba(var(--app-highlight-rgb), 0.75)',
                backgroundColor: 'rgba(var(--app-highlight-rgb), 0.12)',
              }
            : {}),
      }}
    >
      {isOver && !isRoutingDisabled ? (
        <>
          <div
            data-preset-drop-highlight={canDrop ? 'allowed' : 'blocked'}
            className="pointer-events-none absolute inset-0 z-40 rounded-xl border-2"
            style={{
              borderColor: canDrop ? FLAME_THEME_COLOR : 'rgba(248, 113, 113, 0.9)',
              backgroundColor: canDrop ? 'rgba(241, 80, 37, 0.16)' : 'rgba(239, 68, 68, 0.12)',
            }}
          />
          <div
            className="pointer-events-none absolute -top-2 left-1/2 z-50 h-1.5 w-16 -translate-x-1/2 rounded-full shadow-lg"
            style={{ backgroundColor: canDrop ? FLAME_THEME_COLOR : 'rgb(248, 113, 113)' }}
            aria-hidden="true"
          />
        </>
      ) : null}
      {pedal && isRoutingDisabled ? (
        <div
          data-preset-physical-slot-blocked-overlay="true"
          className="pointer-events-none absolute inset-0 z-40 flex items-center justify-center rounded-xl bg-slate-950/35"
        >
          <Ban className="h-14 w-14" style={{ color: 'rgb(148, 163, 184)' }} aria-hidden="true" />
        </div>
      ) : null}
      {pedal && !isVirtualAnchor ? (
        <div className="relative h-full w-full">
          <div data-preset-drag-preview="true" className="absolute inset-0">
            <HardwarePedalTile
              name={pedal.name}
              category={pedal.type} colorClass={pedal.color}
              ledOn={isPedalActive}
              className="h-full w-full rounded-xl"
            />
          </div>

          <div data-preset-slot-label className="absolute left-4 top-4 rounded-full px-2.5 py-1 text-[11px] font-semibold uppercase tracking-[0.2em]" style={{ backgroundColor: 'rgba(0, 0, 0, 0.28)', color: 'rgba(255,255,255,0.72)' }}>
            {label}
          </div>

          <button
            type="button"
            className="touch-none absolute inset-0 z-30 cursor-grab rounded-xl active:cursor-grabbing"
            aria-label={`Move ${pedal.name} from ${label}. Press Enter to select it, then activate a target slot.`}
            title={`Drag ${pedal.name} to move or remove; double tap to toggle bypass`}
            onClick={(event) => {
              event.stopPropagation();
              if (event.detail === 0) {
                onSlotActivate?.(bus, index);
              }
            }}
            onPointerDown={(event) => onPointerDragStart(
              event,
              {
                kind: 'slot',
                sourceKey: `slot:${bus}:${index}`,
                label: `${label} · ${pedal.name}`,
                item: { ...pedal, sourceBus: bus, sourceIndex: index },
              },
              tap,
              'threshold',
            )}
          />
        </div>
      ) : (
        <>
          <button
            type="button"
            data-preset-empty-slot-primary="true"
            onClick={(event) => {
              event.stopPropagation();
              if (isRoutingDisabled) {
                return;
              }
              if (onSlotActivate) {
                onSlotActivate(bus, index);
                return;
              }
              onEmptyClick?.();
            }}
            className="absolute inset-0 z-0 rounded-xl transition-colors hover:bg-white/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white/70"
            title={isRoutingDisabled ? `${label} Cannot Accept This Pedal` : `Add Pedal to ${label}`}
            aria-label={isRoutingDisabled ? `${label} unavailable for this pedal` : `Add Pedal to ${label}`}
            aria-disabled={isRoutingDisabled || undefined}
          />
          <div className="pointer-events-none relative z-10 flex h-full flex-col items-center justify-center gap-2.5 px-4 text-center">
            {isRoutingDisabled ? (
              <Ban
                data-preset-physical-slot-blocked-icon="true"
                className="h-12 w-12"
                style={{ color: 'rgb(148, 163, 184)' }}
                aria-hidden="true"
              />
            ) : (
              <CirclePlus
                className="h-12 w-12"
                style={{ color: emptySlotIconColor, transformOrigin: 'center' }}
                aria-hidden="true"
              />
            )}
            {showEmptySlotLabels && <div
              className="text-xl font-semibold leading-tight"
              style={{
                color: isRoutingDisabled
                  ? 'rgb(148, 163, 184)'
                  : isTapPlacementTarget || canDrop
                    ? FLAME_THEME_COLOR
                    : 'rgba(255, 255, 255, 0.78)',
              }}
            >
              {label}
            </div>}
            {showEmptySlotLabels && !isRoutingDisabled && (isTapPlacementTarget || canDrop) ? (
              <div className="text-sm font-semibold" style={{ color: FLAME_THEME_COLOR }}>
                Drop Here
              </div>
            ) : null}
          </div>
        </>
      )}
      <FootswitchSelectionOverlay
        selected={footswitchSelected}
        fineMode={footswitchFineMode}
        expressionPedal={footswitchExpressionPedal}
      />
    </div>
  );
}

function FixedPedalSlot({
  label,
  pedal,
  onToggleBypass,
  footswitchId,
  footswitchSelected = false,
  footswitchFineMode = false,
  footswitchExpressionPedal = null,
}: {
  label: string;
  pedal: Pedal | null;
  onToggleBypass: () => void;
  footswitchId?: string;
  footswitchSelected?: boolean;
  footswitchFineMode?: boolean;
  footswitchExpressionPedal?: ExpressionPedalId | null;
}) {
  const { tap } = useEditorTap(() => {}, onToggleBypass);
  const isPedalActive = pedal?.active !== false;
  const isVirtualAnchor = pedal?.metadata?.virtualOnlyRouteAnchor === true;

  return (
    <div
      data-footswitch-nav-id={footswitchId}
      data-footswitch-selected={footswitchSelected || undefined}
      data-footswitch-fine={footswitchSelected && footswitchFineMode ? true : undefined}
      className="relative rounded-[1.4rem] border-2 border-solid"
      style={{
        width: `${SLOT_WIDTH_PX}px`,
        height: `${SLOT_HEIGHT_PX}px`,
        borderColor: 'rgba(var(--app-highlight-rgb), 0.28)',
        backgroundColor: 'rgba(0, 0, 0, 0.12)',
      }}
    >
      {pedal ? (
        <div className="relative h-full flex items-center justify-center">
          <button type="button" className="absolute inset-0 z-10 touch-none rounded-xl"
            aria-label="Double tap to toggle bypass"
            onClick={(event) => { if (event.detail === 0) onToggleBypass(); }}
            onPointerUp={(event) => { event.preventDefault(); tap(); }} />
          <HardwarePedalTile
            name={pedal.name}
            category={pedal.type} colorClass={pedal.color}
            ledOn={isPedalActive}
            className="h-full w-full rounded-[1.25rem]"
          />
          <div data-preset-slot-label className="absolute left-4 top-4 rounded-full px-2.5 py-1 text-[11px] font-semibold uppercase tracking-[0.2em]" style={{ backgroundColor: 'rgba(0, 0, 0, 0.28)', color: 'rgba(255,255,255,0.72)' }}>
            {label}
          </div>
        </div>
      ) : (
        <div className="flex h-full flex-col px-4 py-4 text-left">
          <span data-preset-slot-label className="rounded-full px-2.5 py-1 text-[11px] font-semibold uppercase tracking-[0.2em] w-fit" style={{ backgroundColor: 'rgba(0, 0, 0, 0.22)', color: 'rgba(255,255,255,0.72)' }}>
            {label}
          </span>
          <div className="mt-3 text-[1.12rem] font-semibold text-white/82">Fixed Slot</div>
          <div data-preset-fixed-slot-description className="mt-auto text-[12px] leading-relaxed text-white/46">Set this pedal in My Pedalboard</div>
        </div>
      )}
      <FootswitchSelectionOverlay
        selected={footswitchSelected}
        fineMode={footswitchFineMode}
        expressionPedal={footswitchExpressionPedal}
      />
    </div>
  );
}

export function RoutingCircle({
  value,
  ariaLabel,
  controlLabel,
  detailLabel,
  detailLabelColor,
  labelSide,
  outlineColor = SIGNAL_COLOR,
  highContrast = false,
  pressed,
  onClick,
  footswitchId,
  footswitchSelected = false,
  footswitchFineMode = false,
  footswitchExpressionPedal = null,
}: {
  value: string;
  ariaLabel: string;
  controlLabel: string;
  detailLabel: string;
  detailLabelColor?: string;
  labelSide?: 'left' | 'right';
  outlineColor?: string;
  highContrast?: boolean;
  pressed?: boolean;
  onClick?: () => void;
  footswitchId: string;
  footswitchSelected?: boolean;
  footswitchFineMode?: boolean;
  footswitchExpressionPedal?: ExpressionPedalId | null;
}) {
  const labelPosition = labelSide === 'left' ? { right: 'calc(100% + 12px)' }
    : labelSide === 'right' ? { left: 'calc(100% + 12px)' } : undefined;
  return (
    <div
      className="relative z-20 flex shrink-0 items-center justify-center"
      style={{ width: `${CONTROL_SIZE_PX}px`, height: `${CONTROL_SIZE_PX}px` }}
    >
      {highContrast && labelSide ? <span data-preset-routing-label aria-hidden="true" className="pointer-events-none absolute top-1/2 flex -translate-y-1/2 items-center gap-2 whitespace-nowrap text-[24px] font-bold text-white"
        style={labelPosition}>{controlLabel} <span style={{ color: detailLabelColor }}>{detailLabel}</span></span> : null}
      <span
        hidden={!controlLabel || (highContrast && Boolean(labelSide))}
        aria-hidden="true"
        className={`pointer-events-none absolute ${labelSide ? 'top-0' : '-top-9'} whitespace-nowrap rounded-full bg-black/55 px-3.5 py-1 text-[17px] font-black uppercase tracking-[0.14em] text-white/82`}
        style={labelPosition}
      >
        {controlLabel}
      </span>
      <button
        type="button"
        data-preset-routing-circle="true"
        data-preset-routing-value={value}
        data-footswitch-nav-id={footswitchId}
        data-footswitch-selected={footswitchSelected || undefined}
        data-footswitch-fine={footswitchSelected && footswitchFineMode ? true : undefined}
        onClick={onClick}
        disabled={!onClick}
        aria-label={ariaLabel}
        aria-pressed={pressed}
        className="relative z-20 flex shrink-0 items-center justify-center rounded-full border-[3px] text-center font-black shadow-lg transition-[filter,transform,box-shadow] hover:scale-[1.04] hover:brightness-110 active:scale-[0.98] disabled:cursor-default disabled:opacity-100"
        style={{
          width: `${CONTROL_SIZE_PX}px`,
          height: `${CONTROL_SIZE_PX}px`,
          borderColor: outlineColor,
          backgroundColor: highContrast ? (value === '2' || value === 'R' ? outlineColor : '#262626') : 'transparent',
          color: highContrast ? (value === '2' || value === 'R' ? '#262626' : outlineColor) : SIGNAL_COLOR,
          boxShadow: '0 8px 22px rgba(0, 0, 0, 0.24)',
          fontSize: value === 'MIX' ? '1.05rem' : '1.75rem',
          lineHeight: 1,
        }}
      >
        {value}
        <FootswitchSelectionOverlay
          selected={footswitchSelected}
          fineMode={footswitchFineMode}
          expressionPedal={footswitchExpressionPedal}
          radius="9999px"
        />
      </button>
      <span
        aria-hidden="true"
        data-preset-routing-detail="true"
        hidden={!detailLabel || (highContrast && Boolean(labelSide))}
        className={`pointer-events-none absolute ${labelSide ? 'bottom-0' : '-bottom-9'} whitespace-nowrap rounded-full bg-black/55 px-3.5 py-1 text-[16px] font-black uppercase tracking-[0.08em] text-white/78`}
        style={{ ...labelPosition, color: detailLabelColor }}
      >
        {detailLabel}
      </span>
    </div>
  );
}

export function SquareSignalButton({
  ariaLabel,
  onClick,
  children,
  footswitchId,
  footswitchSelected = false,
  footswitchFineMode = false,
  footswitchExpressionPedal = null,
  accent = false,
}: {
  ariaLabel: string;
  onClick?: () => void;
  children: ReactNode;
  footswitchId: string;
  footswitchSelected?: boolean;
  footswitchFineMode?: boolean;
  footswitchExpressionPedal?: ExpressionPedalId | null;
  accent?: boolean;
}) {
  return (
    <button
      type="button"
      data-footswitch-nav-id={footswitchId}
      data-footswitch-selected={footswitchSelected || undefined}
      data-footswitch-fine={footswitchSelected && footswitchFineMode ? true : undefined}
      onClick={onClick}
      disabled={!onClick}
      aria-label={ariaLabel}
      className="relative z-30 flex items-center justify-center rounded-xl border-2 bg-black/35 text-white/90 shadow-xl backdrop-blur-sm transition-transform hover:scale-[1.04] active:scale-[0.98] disabled:cursor-default disabled:opacity-100"
      style={{
        width: `${CONTROL_SIZE_PX}px`,
        height: `${CONTROL_SIZE_PX}px`,
        borderColor: accent ? SIGNAL_COLOR : 'rgba(255,255,255,0.32)',
      }}
    >
      {children}
      <FootswitchSelectionOverlay
        selected={footswitchSelected}
        fineMode={footswitchFineMode}
        expressionPedal={footswitchExpressionPedal}
        radius="0.75rem"
      />
    </button>
  );
}

function SignalRail({
  gridColumn,
  gridRow,
  bus,
}: {
  gridColumn: string | number;
  gridRow: string | number;
  bus: BusId | 'MIX';
}) {
  return (
    <div
      aria-hidden="true"
      data-signal-wire-bus={bus}
      data-signal-wire-kind="rail"
      className="z-0 h-[3px] self-center"
      style={{
        gridColumn,
        gridRow,
        backgroundColor: bus === 'MIX'
          ? MIX_SIGNAL_COLOR
          : bus === 'A'
            ? PATH_A_SIGNAL_COLOR
            : PATH_B_SIGNAL_COLOR,
      }}
    />
  );
}

function MixerInputSignalPath({
  gridColumn,
  rowHeight,
  inlineInsert,
}: {
  gridColumn: number;
  rowHeight: number;
  inlineInsert: boolean;
}) {
  const middleY = rowHeight + 32;
  const paths = [
    `M 0 ${rowHeight / 2} H ${inlineInsert ? 100 : 58} V ${middleY - 15} H 100`,
    `M 0 ${rowHeight * 1.5 + 64} H ${inlineInsert ? 100 : 72} V ${middleY + 15} H 100`,
  ];

  return (
    <svg
      aria-hidden="true"
      className="pointer-events-none z-0 h-full w-full overflow-visible"
      style={{ gridColumn, gridRow: '1 / 4' }}
      viewBox={`0 0 100 ${rowHeight * 2 + 64}`}
      preserveAspectRatio="none"
    >
      {paths.map((path, index) => {
        const bus: BusId = index === 0 ? 'A' : 'B';
        return (
          <path
            key={path}
            data-signal-wire-bus={bus}
            data-signal-wire-kind="orthogonal"
            d={path}
            fill="none"
            stroke={bus === 'A' ? PATH_A_SIGNAL_COLOR : PATH_B_SIGNAL_COLOR}
            strokeWidth="3"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
        );
      })}
    </svg>
  );
}

function MixerOutputSignalPath({
  gridColumn,
  outputSources,
  destinationMode,
  rowHeight,
}: {
  gridColumn: number;
  outputSources: OutputSourceRouting;
  destinationMode: 'mono' | 'stereo';
  rowHeight: number;
}) {
  const mixedOutputs = ([1, 2] as InputChannel[]).filter((output) => outputSources[output] === 'MIX');
  if (mixedOutputs.length === 0) {
    return null;
  }

  const middleY = rowHeight + 32;
  const destinationY = (output: InputChannel) => {
    if (destinationMode === 'stereo') {
      return middleY + (output === 1 ? -15 : 15);
    }
    return output === 1 ? rowHeight / 2 : rowHeight * 1.5 + 64;
  };
  const path = mixedOutputs.length === 2
    ? `M 0 ${middleY} H 50 V ${destinationY(1)} H 100 M 50 ${middleY} V ${destinationY(2)} H 100`
    : `M 0 ${middleY} H ${mixedOutputs[0] === 1 ? 46 : 54} V ${destinationY(mixedOutputs[0])} H 100`;
  const output = mixedOutputs.length === 2 ? 'both' : mixedOutputs[0] === 1 ? 'L' : 'R';

  return (
    <svg
      aria-hidden="true"
      className="pointer-events-none z-0 h-full w-full overflow-visible"
      style={{ gridColumn, gridRow: '1 / 4' }}
      viewBox={`0 0 100 ${rowHeight * 2 + 64}`}
      preserveAspectRatio="none"
    >
      <path
        data-signal-wire-bus="MIX"
        data-signal-wire-kind="mixer-output"
        data-signal-wire-output={output}
        d={path}
        fill="none"
        stroke={MIX_SIGNAL_COLOR}
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

function DirectMixerOutputSignalPath({
  outputSources,
  destinationMode,
  rowHeight,
}: {
  outputSources: OutputSourceRouting;
  destinationMode: 'mono' | 'stereo';
  rowHeight: number;
}) {
  const directOutputs = ([1, 2] as InputChannel[]).filter((output) => outputSources[output] !== 'MIX');
  if (directOutputs.length === 0) {
    return null;
  }

  return (
    <svg
      aria-hidden="true"
      className="pointer-events-none z-0 h-full w-full overflow-visible"
      style={{ gridColumn: '13 / 15', gridRow: '1 / 4' }}
      viewBox={`0 0 112 ${rowHeight * 2 + 64}`}
      preserveAspectRatio="none"
    >
      {directOutputs.map((output) => {
        const bus: BusId = outputSources[output] === 'BUSA' ? 'A' : 'B';
        const middleY = rowHeight + 32;
        const mixerY = middleY + (bus === 'A' ? -36 : 36);
        const destinationY = destinationMode === 'stereo'
          ? middleY + (output === 1 ? -15 : 15)
          : (output === 1 ? rowHeight / 2 : rowHeight * 1.5 + 64);
        const path = destinationMode === 'stereo'
          ? `M 36 ${mixerY} H ${output === 1 ? 88 : 94} V ${destinationY} H 112`
          : `M 36 ${mixerY} V ${destinationY} H 112`;
        return (
          <path
            key={output}
            data-signal-wire-bus={bus}
            data-signal-wire-kind="direct"
            data-signal-wire-output={output === 1 ? 'L' : 'R'}
            d={path}
            fill="none"
            stroke={bus === 'A' ? PATH_A_SIGNAL_COLOR : PATH_B_SIGNAL_COLOR}
            strokeWidth="3"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
        );
      })}
    </svg>
  );
}

function SelectedOutputSignalPath({
  gridColumn,
  mode,
  outputSources,
  rowHeight,
}: {
  gridColumn: number;
  mode: 'mono' | 'stereo';
  outputSources: OutputSourceRouting;
  rowHeight: number;
}) {
  return (
    <svg
      aria-hidden="true"
      className="pointer-events-none z-0 h-full w-full overflow-visible"
      style={{ gridColumn, gridRow: '1 / 4' }}
      viewBox={`0 0 100 ${rowHeight * 2 + 64}`}
      preserveAspectRatio="none"
    >
      {([1, 2] as InputChannel[]).map((output) => {
        const source = outputSources[output];
        const mixed = source === 'MIX';
        const bus: BusId = source === 'BUSB' ? 'B' : 'A';
        const destinationY = output === 1 ? rowHeight / 2 : rowHeight * 1.5 + 64;
        const sourceY = rowHeight + 32 + (output === 1 ? -15 : 15);
        const elbowX = output === 1 ? 42 : 58;
        const path = mode === 'stereo'
          ? `M 0 ${sourceY} H ${elbowX} V ${destinationY} H 100`
          : `M 0 ${destinationY} H 100`;
        return (
          <path
            key={output}
            data-signal-wire-bus={mixed ? 'MIX' : bus}
            data-signal-wire-kind="output"
            data-signal-wire-output={output === 1 ? 'L' : 'R'}
            d={path}
            fill="none"
            stroke={mixed ? MIX_SIGNAL_COLOR : bus === 'A' ? PATH_A_SIGNAL_COLOR : PATH_B_SIGNAL_COLOR}
            strokeWidth="3"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
        );
      })}
    </svg>
  );
}

function VirtualLoopFolder({
  loop,
  stack,
  enabled,
  onOpen,
  onToggleBypass,
  onPointerDragStart,
  anchor,
  placement,
  activePointerDrag,
  footswitchSelected,
  footswitchFineMode,
  footswitchExpressionPedal,
}: {
  loop: VirtualLoopNumber;
  stack: Pedal[];
  enabled: boolean;
  onOpen: () => void;
  onToggleBypass: () => void;
  onPointerDragStart: BeginPresetPointerDrag;
  anchor: Pedal;
  placement: VirtualLoopMarkerPlacement;
  activePointerDrag: ActivePresetPointerDrag | null;
  footswitchSelected: boolean;
  footswitchFineMode: boolean;
  footswitchExpressionPedal: ExpressionPedalId | null;
}) {
  const { tap, cancel } = useEditorTap(onOpen, onToggleBypass);
  const footswitchId = `preset-virtual-loop-${loop}`;
  const title = `Virtual Loop ${loop}`;
  const previewPedals = splitVirtualStack(stack).pedalStack;
  const visiblePreviews = previewPedals.slice(0, 4);
  useEffect(() => { if (activePointerDrag) cancel(); }, [activePointerDrag, cancel]);
  const target = activePointerDrag?.target;
  const isOver = target?.kind === 'virtual-loop' && target.loop === loop;
  const canDrop = isOver && target.allowed;
  const isEmpty = previewPedals.length === 0;
  const isVirtualPedalDrag = activePointerDrag?.kind === 'virtual-library';
  const isPhysicalLibraryDrag = activePointerDrag?.kind === 'drawer' || activePointerDrag?.kind === 'virtual-loop';

  return (
    <div
      style={{ opacity: activePointerDrag?.sourceKey === `slot:${placement.bus}:${placement.afterIndex}` ? 0.3 : undefined }}
      data-preset-drop-virtual-loop={loop}
      data-preset-virtual-drag-target={isVirtualPedalDrag || undefined}
      data-preset-virtual-slot-disabled={isPhysicalLibraryDrag || undefined}
      data-footswitch-nav-id={footswitchId}
      data-footswitch-selected={footswitchSelected || undefined}
      data-footswitch-fine={footswitchSelected && footswitchFineMode ? true : undefined}
      className={`relative z-30 flex h-[92px] w-[96px] items-center justify-center justify-self-center self-center transition-transform ${
        isVirtualPedalDrag || (isOver && !isPhysicalLibraryDrag) ? 'scale-105' : ''
      }`}
    >
      <button
        type="button"
        onClick={(event) => { if (event.detail === 0) onOpen(); }}
        onPointerDown={(event) => onPointerDragStart(event, {
          kind: 'slot',
          sourceKey: `slot:${placement.bus}:${placement.afterIndex}`,
          label: title,
          item: { ...anchor, sourceBus: placement.bus, sourceIndex: placement.afterIndex },
        }, tap, 'threshold')}
        title="Tap to open; double tap to toggle bypass; drag to move or remove"
        data-preset-drag-preview="true"
        aria-label={`Open ${title}${isEmpty ? ', empty' : `, ${previewPedals.length} pedals`}${enabled ? '' : ', bypassed'}`}
        data-preset-virtual-loop-enabled={enabled}
        className="touch-none cursor-grab active:cursor-grabbing relative z-10 flex h-[82px] w-[88px] flex-col overflow-hidden rounded-[1.2rem] border-2 p-1 text-left shadow-xl backdrop-blur-md transition-all hover:scale-[1.04] active:scale-[0.98]"
        style={{
          borderColor: isPhysicalLibraryDrag
            ? 'rgb(100, 116, 139)'
            : isVirtualPedalDrag
              ? FLAME_THEME_COLOR
            : canDrop
              ? 'rgba(var(--app-highlight-rgb), 0.98)'
            : isOver
              ? 'rgba(248, 113, 113, 0.9)'
              : '#D8B4FE',
          backgroundColor: isPhysicalLibraryDrag
            ? 'rgba(71, 85, 105, 0.18)'
            : isVirtualPedalDrag
              ? 'rgba(241, 80, 37, 0.2)'
            : canDrop
              ? 'rgba(var(--app-highlight-rgb), 0.25)'
            : 'rgba(0, 0, 0, 0.4)',
          boxShadow: isPhysicalLibraryDrag
            ? '0 14px 28px rgba(0, 0, 0, 0.24)'
            : isVirtualPedalDrag
              ? '0 0 0 3px rgba(241, 80, 37, 0.24), 0 0 24px rgba(241, 80, 37, 0.28), 0 16px 34px rgba(0, 0, 0, 0.38)'
            : canDrop
              ? '0 0 0 3px rgba(var(--app-highlight-rgb), 0.2), 0 16px 34px rgba(0, 0, 0, 0.38)'
            : '0 14px 28px rgba(0, 0, 0, 0.34)',
          opacity: isPhysicalLibraryDrag ? 0.52 : 1,
          filter: isPhysicalLibraryDrag ? 'grayscale(1)' : undefined,
        }}
      >
        {isPhysicalLibraryDrag ? (
          <span
            data-preset-virtual-slot-blocked-icon="true"
            className="pointer-events-none absolute inset-0 flex items-center justify-center"
            style={{ color: 'rgb(148, 163, 184)' }}
            aria-hidden="true"
          >
            <Ban className="h-12 w-12" strokeWidth={2.25} />
          </span>
        ) : isVirtualPedalDrag || isEmpty ? (
          <span
            data-preset-virtual-drop-signifier="true"
            className="pointer-events-none absolute inset-0 flex items-center justify-center"
            style={{ color: FLAME_THEME_COLOR }}
            aria-hidden="true"
          >
            <CirclePlus className="h-12 w-12" strokeWidth={2.25} />
          </span>
        ) : (
          <span className={`grid min-h-0 w-full flex-1 gap-0.5 ${visiblePreviews.length === 1 ? 'grid-cols-1 grid-rows-1' : visiblePreviews.length === 2 ? 'grid-cols-2 grid-rows-1' : 'grid-cols-2 grid-rows-2'}`} aria-hidden="true">
            {visiblePreviews.map((pedal, index) => (
              <span
                key={`${pedal.instanceId ?? pedal.id}-${index}`}
                className="flex min-h-0 items-center justify-center"
                title={pedal.name}
              >
                <VirtualPedalArtwork
                  showToneBlock={false}
                  pedal={pedal}
                  bypassed={pedal.enabled === false}
                  className="h-full max-w-full"
                />
              </span>
            ))}
          </span>
        )}
        {!enabled && !isEmpty && !activePointerDrag ? (
          <span
            data-preset-virtual-loop-bypassed="true"
            className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center bg-black/30"
            aria-hidden="true"
          >
            <X
              className="h-16 w-16 drop-shadow-[0_3px_5px_rgba(0,0,0,0.9)]"
              style={{ color: FLAME_THEME_COLOR }}
              strokeWidth={2.4}
            />
          </span>
        ) : null}
      </button>
      <FootswitchSelectionOverlay
        selected={footswitchSelected}
        fineMode={footswitchFineMode}
        expressionPedal={footswitchExpressionPedal}
        radius="0.75rem"
      />
    </div>
  );
}

function StereoFixedPedalSlot({
  pedals,
  onToggleBypass,
  onUnlink,
  footswitchId,
  footswitchSelected = false,
  footswitchFineMode = false,
  footswitchExpressionPedal = null,
}: {
  pedals: [Pedal | null, Pedal | null];
  onToggleBypass: () => void;
  onUnlink?: () => void;
  footswitchId?: string;
  footswitchSelected?: boolean;
  footswitchFineMode?: boolean;
  footswitchExpressionPedal?: ExpressionPedalId | null;
}) {
  const { tap } = useEditorTap(() => {}, onToggleBypass);
  const populatedPedals = pedals.filter((pedal): pedal is Pedal => Boolean(pedal));
  const representative = populatedPedals[0] ?? null;
  const samePedal = populatedPedals.length === 2 && populatedPedals[0].name === populatedPedals[1].name;
  const title = samePedal
    ? populatedPedals[0].name
    : populatedPedals.length === 2
      ? `${populatedPedals[0].name} / ${populatedPedals[1].name}`
      : representative?.name ?? 'Fixed Stereo Slot';
  const isActive = populatedPedals.length > 0 && populatedPedals.every((pedal) => pedal.active !== false);

  return (
    <div
      data-footswitch-nav-id={footswitchId}
      data-footswitch-selected={footswitchSelected || undefined}
      data-footswitch-fine={footswitchSelected && footswitchFineMode ? true : undefined}
      className="relative z-20 rounded-[1.4rem] border-2 border-solid"
      style={{
        width: `${SLOT_WIDTH_PX}px`,
        height: `${SLOT_HEIGHT_PX}px`,
        borderColor: 'rgba(var(--app-highlight-rgb), 0.4)',
        backgroundColor: 'rgba(0, 0, 0, 0.12)',
      }}
    >
      {representative ? (
        <div className="relative flex h-full items-center justify-center">
          <button type="button" className="absolute inset-0 z-10 touch-none rounded-xl"
            aria-label="Double tap to toggle bypass"
            onClick={(event) => { if (event.detail === 0) onToggleBypass(); }}
            onPointerUp={(event) => { event.preventDefault(); tap(); }} />
          <HardwarePedalTile
            name={title}
            category={representative.type} colorClass={representative.color}
            ledOn={isActive}
            className="h-full w-full rounded-[1.25rem]"
          />
          <div className="absolute left-4 top-4 rounded-full bg-black/30 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-white/76">
            L6/7
          </div>
        </div>
      ) : (
        <div className="flex h-full flex-col px-4 py-4 text-left">
          <span className="w-fit rounded-full bg-black/25 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-white/76">
            L6/7
          </span>
          <div className="mt-3 text-[1.12rem] font-semibold text-white/82">Fixed Stereo Slot</div>
          <div data-preset-fixed-slot-description className="mt-auto text-[12px] leading-relaxed text-white/46">Set this pedal in My Pedalboard</div>
        </div>
      )}
      <button
        type="button"
        onClick={onUnlink}
        disabled={!onUnlink}
        className="absolute right-3 top-3 z-40 flex h-10 w-10 items-center justify-center rounded-lg border bg-black/65 text-white/85 shadow-lg disabled:cursor-default"
        style={{ borderColor: 'rgba(255,255,255,0.24)' }}
        aria-label="Use L6 and L7 as separate mono loops"
        title="Unlink L6/L7"
      >
        <Unlink2 className="h-5 w-5" />
      </button>
      <FootswitchSelectionOverlay
        selected={footswitchSelected}
        fineMode={footswitchFineMode}
        expressionPedal={footswitchExpressionPedal}
      />
    </div>
  );
}

function outputSourceLabel(value: OutputSource): string {
  if (value === 'MIX') {
    return 'MIX';
  }
  return value === 'BUSA' ? 'L' : 'R';
}

function findVirtualLoopPlacement(
  loopId: 'L1' | 'L2',
  slotsA: (Pedal | null)[],
  slotsB: (Pedal | null)[],
): VirtualLoopMarkerPlacement | null {
  const busAIndex = slotsA.findIndex((pedal) => pedal?.loopId === loopId);
  if (busAIndex >= 0) {
    return { bus: 'A', afterIndex: busAIndex };
  }
  const busBIndex = slotsB.findIndex((pedal) => pedal?.loopId === loopId);
  if (busBIndex >= 0) {
    return { bus: 'B', afterIndex: busBIndex };
  }
  return null;
}

function markerGridColumn(afterIndex: number): number {
  return 4 + (Math.max(0, afterIndex) * 2);
}

interface PresetSignalCanvasProps {
  fitToViewport?: boolean;
  /** Alternate virtual insert UI, independent of the hardware loop anchors. */
  virtualPositionContent?: ReactNode;
  /** Column widths and row height reserved for inline virtual chains. */
  signalLayout?: { columns: number[]; rowHeight: number };
  containerRef: RefObject<HTMLDivElement | null>;
  slotsA: (Pedal | null)[];
  slotsB: (Pedal | null)[];
  fixedSlots: (Pedal | null)[];
  activePointerDrag: ActivePresetPointerDrag | null;
  onPointerDragStart: BeginPresetPointerDrag;
  onRemoveBusASlot: (index: number) => void;
  onRemoveBusBSlot: (index: number) => void;
  onToggleBypassBusASlot: (index: number) => void;
  onToggleBypassBusBSlot: (index: number) => void;
  onToggleBypassFixedSlot: (index: number) => void;
  onOpenDrawer: () => void;
  onSlotActivate: (bus: BusId, index: number) => void;
  hasSelectedLoop: boolean;
  busInputRouting?: Record<BusId, InputChannel>;
  busOutputRouting?: Record<BusId, OutputChannel>;
  outputBasePair?: OutputBasePair;
  onCycleBusInput?: (bus: BusId) => void;
  onCycleOutput?: (output: InputChannel) => void;
  onSwapOutputs?: () => void;
  pathBMode?: PathBMode;
  onAddParallelBus?: () => void;
  onRemoveParallelBus?: () => void;
  onPathBModeChange?: (mode: 'dry' | 'parallel') => void;
  onOpenMixer?: () => void;
  fixedLoopsStereo?: boolean;
  onToggleFixedLoopsStereo?: () => void;
  onToggleBypassFixedStereo?: () => void;
  virtualLoop1Enabled: boolean;
  virtualLoop2Enabled: boolean;
  virtualLoop1Stack: Pedal[];
  virtualLoop2Stack: Pedal[];
  onToggleVirtualLoopBypass?: (loop: 1 | 2) => void;
  onToggleVirtualObjectBypass?: (loop: 1 | 2, target: import('../../VirtualLoopEditor').VirtualLoopControlTarget) => void;
  onOpenVirtualLoop1: (target?: VirtualLoopControlTarget) => void;
  onOpenVirtualLoop2: (target?: VirtualLoopControlTarget) => void;
  footswitchSelectedId?: string | null;
  footswitchFineMode?: boolean;
  footswitchExpressionPedal?: ExpressionPedalId | null;
}

export function PresetSignalCanvas({
  fitToViewport = false,
  virtualPositionContent,
  signalLayout,
  containerRef,
  slotsA,
  slotsB,
  fixedSlots,
  activePointerDrag,
  onPointerDragStart,
  onToggleBypassBusASlot,
  onToggleBypassBusBSlot,
  onToggleBypassFixedSlot,
  onOpenDrawer,
  onSlotActivate,
  hasSelectedLoop,
  busInputRouting = { A: 1, B: 2 },
  busOutputRouting = { A: 1, B: 2 },
  outputBasePair = 'BUSA/BUSB',
  onCycleBusInput,
  onCycleOutput,
  onSwapOutputs,
  pathBMode = 'parallel',
  onAddParallelBus,
  onRemoveParallelBus,
  onPathBModeChange,
  onOpenMixer,
  fixedLoopsStereo = false,
  onToggleFixedLoopsStereo,
  onToggleBypassFixedStereo,
  virtualLoop1Enabled,
  virtualLoop2Enabled,
  virtualLoop1Stack,
  virtualLoop2Stack,
  onToggleVirtualLoopBypass,
  onOpenVirtualLoop1,
  onOpenVirtualLoop2,
  footswitchSelectedId = null,
  footswitchFineMode = false,
  footswitchExpressionPedal = null,
}: PresetSignalCanvasProps) {
  const [viewportSize, setViewportSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const viewport = containerRef.current;
    if (!fitToViewport || !viewport) return;
    const measure = () => {
      const width = viewport.clientWidth;
      const height = viewport.clientHeight;
      setViewportSize((current) => current.width === width && current.height === height ? current : { width, height });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(viewport);
    return () => observer.disconnect();
  }, [containerRef, fitToViewport]);
  const rowHeight = Math.max(SLOT_HEIGHT_PX, signalLayout?.rowHeight ?? SLOT_HEIGHT_PX);
  const boardHeight = rowHeight * 2 + 64;
  const boardWidth = signalLayout?.columns.reduce((sum, width) => sum + width, 0) ?? 1720;
  const boardScale = Math.max(0.01, Math.min((viewportSize.width - 24) / boardWidth, (viewportSize.height - 24) / boardHeight));
  const visibleSlotsA = Array.from({ length: 5 }, (_, index) => slotsA[index] ?? null);
  const visibleSlotsB = Array.from({ length: 3 }, (_, index) => slotsB[index] ?? null);
  const virtualLoop1Placement = findVirtualLoopPlacement(
    'L1',
    slotsA,
    slotsB,
  );
  const virtualLoop2Placement = findVirtualLoopPlacement(
    'L2',
    slotsA,
    slotsB,
  );
  const virtualLoopMarkers = [
    {
      loop: 1 as const,
      placement: virtualLoop1Placement,
      enabled: virtualLoop1Enabled,
      stack: virtualLoop1Stack,
      onOpen: onOpenVirtualLoop1,
      footswitchId: 'preset-virtual-loop-1',
    },
    {
      loop: 2 as const,
      placement: virtualLoop2Placement,
      enabled: virtualLoop2Enabled,
      stack: virtualLoop2Stack,
      onOpen: onOpenVirtualLoop2,
      footswitchId: 'preset-virtual-loop-2',
    },
  ];
  const toggleFixedStereoBypass = () => {
    if (onToggleBypassFixedStereo) {
      onToggleBypassFixedStereo();
      return;
    }
    onToggleBypassFixedSlot(0);
    onToggleBypassFixedSlot(1);
  };
  const fixedLoopIndices = outputBasePair === 'BUSB/BUSA'
    ? ([1, 0] as const)
    : ([0, 1] as const);
  const outputSources = outputSourcesForRouting(pathBMode === 'choose' ? { A: 'MIX', B: 'MIX' } : busOutputRouting, outputBasePair);
  const hasParallelBus = pathBMode === 'parallel' || pathBMode === 'dry';
  const isSinglePath = pathBMode === 'choose';
  const showStereoLoop = fixedLoopsStereo;
  const pathAGridRow = pathBMode === 'choose' ? 2 : 1;

  return (
    <div
      data-preset-signal-scroll-viewport="true"
      className="absolute inset-x-0 top-28 bottom-8 overflow-auto"
      style={fitToViewport ? { overflow: 'hidden' } : undefined}
      ref={containerRef}
    >
      <DspRemovalBin variant="preset" label="Remove Pedal" active={activePointerDrag?.kind === 'slot'}
        highlighted={activePointerDrag?.target?.kind === 'remove'} />
      <div className={fitToViewport ? 'absolute inset-0 overflow-hidden' : 'flex min-h-full min-w-full items-center px-4 py-6'}>
        <div
          data-preset-signal-board-frame="true"
          data-preset-board-scale={fitToViewport ? boardScale : undefined}
          className={fitToViewport ? 'absolute left-1/2 top-1/2' : 'relative mx-auto w-full min-w-[1520px] max-w-[1720px] shrink-0'}
          style={{
            height: `${boardHeight}px`,
            ...(fitToViewport ? {
              width: `${boardWidth}px`,
              transform: `translate(-50%, -50%) scale(${boardScale})`,
              transformOrigin: 'center',
              visibility: viewportSize.width && viewportSize.height ? 'visible' : 'hidden',
            } as const : {}),
          }}
        >
          <div
            data-preset-physical-signal-board="true"
            data-preset-physical-board-position="center"
            className="absolute left-0 right-0 grid w-full items-center"
            style={{
              top: 0,
              height: `${boardHeight}px`,
              gridTemplateColumns: signalLayout?.columns.map((width) => `${width}px`).join(' ') ?? SIGNAL_BOARD_GRID_TEMPLATE,
              gridTemplateRows: `${rowHeight}px 64px ${rowHeight}px`,
            }}
          >
          <div className="z-20 flex items-center justify-center" style={{ gridColumn: 1, gridRow: pathAGridRow }}>
            <RoutingCircle
              value={String(busInputRouting.A)}
              ariaLabel={`Path A input ${busInputRouting.A}. Select next input`}
              controlLabel="IN"
              detailLabel="PATH A"
              outlineColor={PATH_A_SIGNAL_COLOR}
              onClick={onCycleBusInput ? () => onCycleBusInput('A') : undefined}
              footswitchId="preset-input-A"
              footswitchSelected={footswitchSelectedId === 'preset-input-A'}
              footswitchFineMode={footswitchFineMode}
              footswitchExpressionPedal={footswitchExpressionPedal}
            />
          </div>
          <SignalRail gridColumn={2} gridRow={pathAGridRow} bus="A" />

          {pathBMode === 'choose' && onAddParallelBus ? (
            <div className="z-30 flex items-end justify-center pb-4" style={{ gridColumn: '3 / 12', gridRow: 3, height: '100%' }}>
              <ParallelBusControls mode={pathBMode} onAdd={onAddParallelBus} disabled={Boolean(activePointerDrag)}
                footswitchSelectedId={footswitchSelectedId} footswitchFineMode={footswitchFineMode} footswitchExpressionPedal={footswitchExpressionPedal} />
            </div>
          ) : null}
          {hasParallelBus && onRemoveParallelBus ? (
            <div className="z-30 flex h-full items-start justify-center gap-3 pt-2" style={{ gridColumn: '8 / 12', gridRow: 3 }}>
              <ParallelBusControls mode={pathBMode} onRemove={onRemoveParallelBus} onModeChange={onPathBModeChange}
                disabled={Boolean(activePointerDrag)} footswitchSelectedId={footswitchSelectedId}
                footswitchFineMode={footswitchFineMode} footswitchExpressionPedal={footswitchExpressionPedal} />
            </div>
          ) : null}

          {hasParallelBus ? (
            <>
              <div className="z-20 flex items-center justify-center" style={{ gridColumn: 1, gridRow: 3 }}>
                <RoutingCircle
                  value={String(busInputRouting.B)}
                  ariaLabel={`Path B input ${busInputRouting.B}. Select next input`}
                  controlLabel="IN"
                  detailLabel={pathBMode === 'dry' ? 'DRY' : 'PATH B'}
                  outlineColor={PATH_B_SIGNAL_COLOR}
                  onClick={pathBMode !== 'dry' && onCycleBusInput ? () => onCycleBusInput('B') : undefined}
                  footswitchId="preset-input-B"
                  footswitchSelected={footswitchSelectedId === 'preset-input-B'}
                  footswitchFineMode={footswitchFineMode}
                  footswitchExpressionPedal={footswitchExpressionPedal}
                />
              </div>
              <SignalRail gridColumn={2} gridRow={3} bus="B" />
            </>
          ) : null}

          {visibleSlotsA.map((pedal, index) => (
            <div
              key={`bus-a-${index}`}
              className="z-10 flex items-center justify-center"
              style={{ gridColumn: 3 + (index * 2), gridRow: pathAGridRow }}
            >
              <PedalSlot
                index={index}
                pedal={pedal}
                bus="A"
                onToggleBypass={onToggleBypassBusASlot}
                onEmptyClick={onOpenDrawer}
                onSlotActivate={onSlotActivate}
                isPlacementArmed={hasSelectedLoop}
                label={`A${index + 1}`}
                activePointerDrag={activePointerDrag}
                onPointerDragStart={onPointerDragStart}
                footswitchId={`preset-slot-A-${index}`}
                footswitchSelected={footswitchSelectedId === `preset-slot-A-${index}`}
                footswitchFineMode={footswitchFineMode}
                footswitchExpressionPedal={footswitchExpressionPedal}
              />
            </div>
          ))}
          {Array.from({ length: 4 }, (_, index) => (
            <SignalRail key={`bus-a-rail-${index}`} gridColumn={4 + (index * 2)} gridRow={pathAGridRow} bus="A" />
          ))}

          {pathBMode === 'parallel' ? (
            <>
              {visibleSlotsB.map((pedal, index) => (
                <div
                  key={`bus-b-${index}`}
                  className="z-10 flex items-center justify-center"
                  style={{ gridColumn: 3 + (index * 2), gridRow: 3 }}
                >
                  <PedalSlot
                    index={index}
                    pedal={pedal}
                    bus="B"
                    onToggleBypass={onToggleBypassBusBSlot}
                    onEmptyClick={onOpenDrawer}
                    onSlotActivate={onSlotActivate}
                    isPlacementArmed={hasSelectedLoop}
                    label={`B${index + 1}`}
                    activePointerDrag={activePointerDrag}
                    onPointerDragStart={onPointerDragStart}
                    footswitchId={`preset-slot-B-${index}`}
                    footswitchSelected={footswitchSelectedId === `preset-slot-B-${index}`}
                    footswitchFineMode={footswitchFineMode}
                    footswitchExpressionPedal={footswitchExpressionPedal}
                  />
                </div>
              ))}
              {Array.from({ length: 2 }, (_, index) => (
                <SignalRail key={`bus-b-rail-${index}`} gridColumn={4 + (index * 2)} gridRow={3} bus="B" />
              ))}
              <SignalRail gridColumn="8 / 12" gridRow={3} bus="B" />
            </>
          ) : null}

          {pathBMode === 'dry' ? <SignalRail gridColumn="3 / 12" gridRow={3} bus="B" /> : null}

          {virtualPositionContent ?? virtualLoopMarkers.map(({ loop, placement, enabled, stack, onOpen, footswitchId }) => (
            placement && (placement.bus !== 'B' || pathBMode === 'parallel') ? (
              <div
                key={`virtual-loop-${loop}`}
                className="z-30 flex items-center justify-center"
                style={{
                  gridColumn: markerGridColumn(placement.afterIndex),
                  gridRow: placement.bus === 'A' ? pathAGridRow : 3,
                  justifyContent: placement.afterIndex >= 4 ? 'flex-start' : 'center',
                }}
              >
                <VirtualLoopFolder
                  loop={loop}
                  stack={stack}
                  enabled={enabled}
                  onOpen={onOpen}
                  onToggleBypass={() => onToggleVirtualLoopBypass?.(loop)}
                  onPointerDragStart={onPointerDragStart}
                  anchor={(placement.bus === 'A' ? slotsA : slotsB)[placement.afterIndex]!}
                  placement={placement}
                  activePointerDrag={activePointerDrag}
                  footswitchSelected={footswitchSelectedId === footswitchId}
                  footswitchFineMode={footswitchFineMode}
                  footswitchExpressionPedal={footswitchExpressionPedal}
                />
              </div>
            ) : null
          ))}

          {pathBMode === 'choose' ? (
            <SignalRail gridColumn={12} gridRow={pathAGridRow} bus="A" />
          ) : (
            <MixerInputSignalPath gridColumn={12} rowHeight={rowHeight} inlineInsert={Boolean(virtualPositionContent)} />
          )}
          <DirectMixerOutputSignalPath
              rowHeight={rowHeight}
              outputSources={outputSources}
              destinationMode={showStereoLoop ? 'stereo' : 'mono'}
            />
          <div className="z-30 flex items-center justify-center" style={{ gridColumn: 13, gridRow: 2 }}>
            <SquareSignalButton
              ariaLabel="Open Mixer"
              onClick={onOpenMixer}
              footswitchId="preset-mixer"
              footswitchSelected={footswitchSelectedId === 'preset-mixer'}
              footswitchFineMode={footswitchFineMode}
              footswitchExpressionPedal={footswitchExpressionPedal}
            >
              <SlidersHorizontal className="h-9 w-9" />
            </SquareSignalButton>
          </div>
          <MixerOutputSignalPath
              rowHeight={rowHeight}
              gridColumn={14}
              outputSources={outputSources}
              destinationMode={showStereoLoop ? 'stereo' : 'mono'}
            />

          {showStereoLoop ? (
            <>
              <div className="z-20 flex items-center justify-center" style={{ gridColumn: 15, gridRow: '1 / 4' }}>
              <StereoFixedPedalSlot
                pedals={[fixedSlots[0] ?? null, fixedSlots[1] ?? null]}
                onToggleBypass={toggleFixedStereoBypass}
                onUnlink={onToggleFixedLoopsStereo}
                footswitchId="preset-fixed-stereo"
                footswitchSelected={footswitchSelectedId === 'preset-fixed-stereo'}
                footswitchFineMode={footswitchFineMode}
                footswitchExpressionPedal={footswitchExpressionPedal}
              />
              </div>
              <SelectedOutputSignalPath
                rowHeight={rowHeight}
                gridColumn={16}
                mode="stereo"
                outputSources={outputSources}
              />
            </>
          ) : (
            <>
              {fixedLoopIndices.map((index, row) => (
                <div key={`fixed-loop-${index}`} className="z-10 flex items-center justify-center" style={{ gridColumn: 15, gridRow: row === 0 ? 1 : 3 }}>
                  <FixedPedalSlot
                    label={index === 0 ? 'L6' : 'L7'}
                    pedal={fixedSlots[index] ?? null}
                    onToggleBypass={() => onToggleBypassFixedSlot(index)}
                    footswitchId={`preset-fixed-${index === 0 ? 'l6' : 'l7'}`}
                    footswitchSelected={footswitchSelectedId === `preset-fixed-${index === 0 ? 'l6' : 'l7'}`}
                    footswitchFineMode={footswitchFineMode}
                    footswitchExpressionPedal={footswitchExpressionPedal}
                  />
                </div>
              ))}
              {onToggleFixedLoopsStereo && <div className="z-30 flex items-center justify-center" style={{ gridColumn: 15, gridRow: 2 }}>
                <button
                  type="button"
                  onClick={onToggleFixedLoopsStereo}
                  disabled={!onToggleFixedLoopsStereo}
                  className="flex h-11 w-11 items-center justify-center rounded-lg border bg-black/65 text-white/88 shadow-lg transition-transform hover:scale-105 active:scale-95 disabled:cursor-default disabled:opacity-45"
                  style={{ borderColor: 'rgba(255,255,255,0.28)' }}
                  aria-label="Use L6 and L7 as one stereo loop"
                  title="Link L6/L7 as Stereo"
                >
                  <Link2 className="h-5 w-5" />
                </button>
              </div>}
              <SelectedOutputSignalPath
                gridColumn={16}
                mode="mono"
                rowHeight={rowHeight}
                outputSources={outputSources}
              />
            </>
          )}

          <div className="z-20 flex items-center justify-center" style={{ gridColumn: 17, gridRow: 1 }}>
            <RoutingCircle
              value={outputSourceLabel(outputSources[1])}
              ariaLabel={`Left Output Source ${outputSourceLabel(outputSources[1])}. Select Next Source`}
              controlLabel="OUT"
              detailLabel="LEFT"
              outlineColor={outputSources[1] === 'MIX' ? MIX_SIGNAL_COLOR : outputSources[1] === 'BUSA' ? PATH_A_SIGNAL_COLOR : PATH_B_SIGNAL_COLOR}
              pressed={outputSources[1] === 'MIX'}
              onClick={onCycleOutput ? () => onCycleOutput(1) : undefined}
              footswitchId="preset-output-L"
              footswitchSelected={footswitchSelectedId === 'preset-output-L'}
              footswitchFineMode={footswitchFineMode}
              footswitchExpressionPedal={footswitchExpressionPedal}
            />
          </div>
          <>
              {!isSinglePath && <div className="z-30 flex items-center justify-center" style={{ gridColumn: 17, gridRow: 2 }}>
                <SquareSignalButton
                  ariaLabel="Swap Left and Right Output Sources"
                  onClick={onSwapOutputs}
                  footswitchId="preset-output-swap"
                  footswitchSelected={footswitchSelectedId === 'preset-output-swap'}
                  footswitchFineMode={footswitchFineMode}
                  footswitchExpressionPedal={footswitchExpressionPedal}
                  accent
                >
                  <ArrowUpDown className="h-8 w-8" style={{ color: SIGNAL_COLOR }} />
                </SquareSignalButton>
              </div>}
              <div className="z-20 flex items-center justify-center" style={{ gridColumn: 17, gridRow: 3 }}>
                <RoutingCircle
                  value={outputSourceLabel(outputSources[2])}
                  ariaLabel={`Right Output Source ${outputSourceLabel(outputSources[2])}. Select Next Source`}
                  controlLabel="OUT"
                  detailLabel="RIGHT"
                  outlineColor={outputSources[2] === 'MIX' ? MIX_SIGNAL_COLOR : outputSources[2] === 'BUSA' ? PATH_A_SIGNAL_COLOR : PATH_B_SIGNAL_COLOR}
                  pressed={outputSources[2] === 'MIX'}
                  onClick={onCycleOutput ? () => onCycleOutput(2) : undefined}
                  footswitchId="preset-output-R"
                  footswitchSelected={footswitchSelectedId === 'preset-output-R'}
                  footswitchFineMode={footswitchFineMode}
                  footswitchExpressionPedal={footswitchExpressionPedal}
                />
              </div>
            </>
          </div>
        </div>
      </div>
    </div>
  );
}
