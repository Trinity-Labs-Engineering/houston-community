import { DspRemovalBin } from './DspRemovalBin';
import { useEffect, useLayoutEffect, useState, type CSSProperties, type ReactNode, type RefObject } from 'react';
import { ArrowLeftRight } from 'lucide-react';
import { useEditorTap } from '../../../../lib/useEditorTap';
import {
  nextOutputSourceRouting,
  type BusId,
  type InputChannel,
  type OutputSource,
  type OutputSourceRouting,
} from '../../../../lib/presetEditorState';
import { FootswitchSelectionOverlay, type ExpressionPedalId } from '../../../../lib/footswitchNavigation';
import type { PathBMode } from './PresetSignalCanvas';
import type { PrototypeBusBMode, PrototypePosition } from '../../../../lib/prototypePresetState';
import type { Pedal } from '../virtual-stack/types';
import { PedalSlot, RoutingCircle, PATH_A_SIGNAL_COLOR, PATH_B_SIGNAL_COLOR, MIX_SIGNAL_COLOR } from './PresetSignalCanvas';
import type { ActivePresetPointerDrag, BeginPresetPointerDrag } from './usePresetPointerDrag';
import { PROTOTYPE_CHAIN_WIDTH, PROTOTYPE_BOARD_WIDTH, physicalWireSpans, prototypeSignalLayout, PROTOTYPE_INSERT_DIAMETER, PROTOTYPE_OUTPUT_COLUMN_WIDTH, PROTOTYPE_ROW_HEIGHT, type PrototypeInsertPlacement } from './prototypeSignalLayout';
import { HardwarePedalTile } from '../pedals/HardwarePedalTile';
import { PhysicalPedalBypass, PHYSICAL_BYPASS_LEAD } from './PrototypeBypassBadge';
import { ParallelBusRequiredDialog } from './ParallelBusRequiredDialog';
import { VirtualSplitCables } from './VirtualSplitCables';
import type { SplitControls } from '../../../../lib/virtualSplits';
import type { PresetVirtualPositions } from '../../../../lib/presetVirtualLayout';

interface Props {
  splits?: SplitControls & { positions: PresetVirtualPositions; enabled: Record<1 | 2, boolean> };
  guidance?: ReactNode;
  containerRef: RefObject<HTMLDivElement | null>;
  slotsA: (Pedal | null)[];
  slotsB: (Pedal | null)[];
  fixedSlots: (Pedal | null)[];
  fixedLoopsStereo: boolean;
  pathBMode: PathBMode;
  inputs?: Record<BusId, InputChannel>;
  outputSources?: OutputSourceRouting;
  outputBasePair?: 'BUSA/BUSB' | 'BUSB/BUSA';
  onCycleBusInput?: (bus: BusId) => void;
  onCycleOutput?: (output: InputChannel) => void;
  onSwapOutputs?: () => void;
  onOpenMixer?: () => void;
  footswitchSelectedId?: string | null;
  footswitchFineMode?: boolean;
  footswitchExpressionPedal?: ExpressionPedalId | null;
  onPathBModeChange: (mode: PrototypeBusBMode) => void;
  pathBModeLocked?: boolean;
  isLoopDragging: boolean;
  isLoopRemovalTarget: boolean;
  virtualPositions: readonly PrototypePosition[];
  onToggleBypassFixedSlot: (index: number) => void;
  onToggleBypassFixedStereo: () => void;
  onToggleBypassBusASlot: (index: number) => void;
  onToggleBypassBusBSlot: (index: number) => void;
  onSlotActivate: (bus: BusId, index: number) => void;
  hasSelectedLoop: boolean;
  activePointerDrag: ActivePresetPointerDrag | null;
  dragPedal: Pedal | null;
  onPointerDragStart: BeginPresetPointerDrag;
  renderVirtualPositions: (bus: BusId, placements?: Partial<Record<PrototypePosition, PrototypeInsertPlacement>>) => ReactNode;
}

export function prototypeOutputLabel(source: OutputSource): 'L' | 'R' | 'MIX' {
  if (source === 'MIX') return 'MIX';
  return source === 'BUSA' ? 'L' : 'R';
}

export function prototypeOutputColor(source: OutputSource): string {
  if (source === 'MIX') return MIX_SIGNAL_COLOR;
  return source === 'BUSA' ? PATH_A_SIGNAL_COLOR : PATH_B_SIGNAL_COLOR;
}

function BusRoutingIcon({ mode }: { mode: PrototypeBusBMode }) {
  const effectsLane = <>
    <path d="M2 0H17 M27 0H40 M36 -4L40 0L36 4" />
    <rect x="17" y="-4.5" width="10" height="9" rx="2" />
  </>;
  return <svg viewBox="0 0 42 30" fill="none" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {mode === 'dry' && <path stroke="currentColor" d="M7 8V15Q7 23 15 23H40 M36 19L40 23L36 27" />}
    <g stroke={PATH_A_SIGNAL_COLOR} transform={mode === 'choose' ? 'translate(0 15)' : 'translate(0 8)'}>{effectsLane}</g>
    {mode === 'parallel' && <g stroke="currentColor" transform="translate(0 23)">{effectsLane}</g>}
  </svg>;
}

function FixedLoop({ label, pedals, stereo = false, onBypass, footswitchId, selected, fineMode, expressionPedal, signalColor, live = false }: {
  signalColor?: string; label: string; pedals: (Pedal | null)[]; stereo?: boolean; onBypass: () => void;
  live?: boolean; footswitchId?: string; selected?: boolean; fineMode?: boolean; expressionPedal?: ExpressionPedalId | null;
}) {
  const populated = pedals.filter((pedal): pedal is Pedal => Boolean(pedal));
  const bypassed = populated.length > 0 && populated.every((pedal) => pedal.active === false);
  const { tap } = useEditorTap(() => {}, onBypass);
  if (!populated.length) return null;
  return <button type="button" className={`prototype-corner-fixed ${populated.length ? 'has-pedals' : ''} ${bypassed ? 'bypassed' : ''}`}
    data-footswitch-nav-id={footswitchId} data-footswitch-selected={selected || undefined}
    data-prototype-fixed-loop={label} aria-label={live && populated[0] ? `${bypassed ? 'Enable' : 'Bypass'} ${populated[0].name}` : `${label} ${stereo ? 'stereo' : 'mono'} fixed loop${bypassed ? ', bypassed' : ''}. Double tap to bypass`}
    onPointerUp={(event) => { event.preventDefault(); tap(); }}
    onClick={(event) => { if (event.detail === 0) onBypass(); }}>
    {populated.length ? <span className={`prototype-fixed-pedals ${stereo ? 'is-stereo' : 'is-mono'}`}>
      {populated.map((pedal, index) => <span className="prototype-fixed-stereo-pedal" key={`${pedal.loopId ?? pedal.id}-${index}`}>
        <HardwarePedalTile name={pedal.name} category={pedal.type} colorClass={pedal.color} ledOn={pedal.active !== false} />
        <span className="prototype-fixed-stereo-channel" aria-hidden="true">{stereo ? `L${index + 6}` : label}</span>
      </span>)}
    </span> : null}
    {bypassed && <PhysicalPedalBypass color={signalColor} vertical />}
    <FootswitchSelectionOverlay selected={Boolean(selected)} fineMode={Boolean(fineMode)} expressionPedal={expressionPedal ?? null} />
  </button>;
}

/** Shared prototype geometry; the live editor supplies authoritative routing and actions. */
export function PrototypeSignalCanvas({ guidance, splits, containerRef, slotsA, slotsB, fixedSlots, fixedLoopsStereo, virtualPositions,
  pathBMode, onPathBModeChange, pathBModeLocked = false, isLoopDragging, isLoopRemovalTarget,
  onToggleBypassFixedSlot, onToggleBypassFixedStereo,
  onToggleBypassBusASlot, onToggleBypassBusBSlot, onSlotActivate, hasSelectedLoop,
  activePointerDrag, dragPedal, onPointerDragStart, renderVirtualPositions,
  inputs: controlledInputs, outputSources: controlledOutputs, outputBasePair = 'BUSA/BUSB',
  onCycleBusInput, onCycleOutput, onSwapOutputs,
  footswitchSelectedId, footswitchFineMode = false, footswitchExpressionPedal = null }: Props) {
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const [guidanceCenter, setGuidanceCenter] = useState<number | null>(null);
  const [busControlsLayout, setBusControlsLayout] = useState<{ center: number; scale: number } | null>(null);
  const [localInputs, setInputs] = useState({ A: 1, B: 2 });
  const inputs = controlledInputs ?? localInputs;
  const [selectedOutputSources, setSelectedOutputSources] = useState<OutputSourceRouting>({ 1: 'BUSA', 2: 'BUSB' });
  const [showOutputExplanation, setShowOutputExplanation] = useState(false);
  useLayoutEffect(() => {
    const node = containerRef.current;
    if (!node) return;
    const measure = () => setViewport((current) => current.width === node.clientWidth && current.height === node.clientHeight
      ? current : { width: node.clientWidth, height: node.clientHeight });
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [containerRef]);
  useEffect(() => {
    if (pathBMode !== 'parallel') setSelectedOutputSources({ 1: 'MIX', 2: 'MIX' });
  }, [pathBMode]);

  const rowHeight = PROTOTYPE_ROW_HEIGHT;
  const rowGap = 104;
  const chainHeight = rowHeight * 2 + rowGap;
  // Leave room between the rows and corner selectors for the external page
  // controls, including a folder directly above the Bus B input.
  const minimumHeight = chainHeight + 296;
  const scale = Math.max(.01, Math.min((viewport.width - 24) / PROTOTYPE_BOARD_WIDTH, (viewport.height - 24) / minimumHeight));
  const height = Math.max(minimumHeight, (viewport.height - 24) / scale);
  const chainTop = (height - chainHeight) / 2;
  // Stretch only the surrounding wires; the pedal and virtual-slot sizes stay fixed.
  const width = Math.max(PROTOTYPE_BOARD_WIDTH, (viewport.width - 24) / scale);
  const layout = prototypeSignalLayout(width, virtualPositions);
  const wireSpans = {
    A: physicalWireSpans(layout.A, slotsA, virtualPositions),
    B: physicalWireSpans(layout.B, slotsB, virtualPositions),
  };
  const { preCentre } = layout;
  const mixerY = height / 2;
  const hasBusB = pathBMode !== 'choose';
  const aY = hasBusB ? chainTop + rowHeight / 2 : mixerY;
  const bY = chainTop + rowHeight * 1.5 + rowGap;
  const cornerX = width - PROTOTYPE_OUTPUT_COLUMN_WIDTH;
  const outputX = width - PROTOTYPE_CHAIN_WIDTH / 2;
  const mixerX = outputX;
  const upperFixedTop = (108 + mixerY - 66 - PROTOTYPE_CHAIN_WIDTH) / 2;
  const lowerFixedTop = height - upperFixedTop - PROTOTYPE_CHAIN_WIDTH;
  const fixedLeftX = outputX - (fixedLoopsStereo ? 20 : 0);
  const fixedRightX = outputX + (fixedLoopsStereo ? 20 : 0);
  const outputSources: OutputSourceRouting = pathBMode === 'choose'
    ? { 1: 'MIX', 2: 'MIX' }
    : controlledOutputs ?? selectedOutputSources;
  const fixedIndex = (channel: 'L' | 'R') => (channel === 'L') === (outputBasePair === 'BUSA/BUSB') ? 0 : 1;
  const selection = (id: string) => ({ footswitchId: id, footswitchSelected: footswitchSelectedId === id,
    footswitchFineMode, footswitchExpressionPedal });
  const outputSourceForChannel = (channel: 'L' | 'R') => outputSources[channel === 'L' ? 1 : 2];
  const mixerLeftWire = fixedLoopsStereo
    ? `M ${fixedLeftX} ${mixerY + 66} V ${lowerFixedTop}`
    : `M ${mixerX} ${mixerY - 66} V ${upperFixedTop + PROTOTYPE_CHAIN_WIDTH}`;
  useLayoutEffect(() => {
    const viewport = containerRef.current;
    const frame = viewport?.querySelector('[data-preset-signal-board-frame]');
    const busControls = viewport?.querySelector<HTMLElement>('[data-prototype-bus-controls]');
    const handle = viewport?.closest('.prototype-preset-editor')?.querySelector('[data-preset-drawer-handle]');
    const inputLabel = viewport?.querySelector('[data-prototype-input="A"] [data-preset-routing-label]');
    const busLabel = viewport?.querySelector('[data-prototype-input="B"] [data-preset-routing-label]') ?? inputLabel;
    const outputLabel = viewport?.querySelector('[data-prototype-output="L"] [data-preset-routing-label]');
    if (!frame) return;
    const measure = () => {
      const frameBounds = frame.getBoundingClientRect();
      if (!frameBounds.width) return;
      if (busLabel && handle && busControls?.offsetWidth) {
        const left = busLabel.getBoundingClientRect().right;
        const right = handle.getBoundingClientRect().left;
        const toBoardUnits = width / frameBounds.width;
        const center = ((left + right) / 2 - frameBounds.left) * toBoardUnits;
        // Leave 8 screen pixels on either side for outlines and handle hover.
        const availableWidth = Math.max(0, right - left - 16) * toBoardUnits;
        const controlScale = Math.min(1, availableWidth / busControls.offsetWidth);
        setBusControlsLayout((current) => current?.center === center && current.scale === controlScale
          ? current : { center, scale: controlScale });
      }
      if (inputLabel && outputLabel) {
        const centre = (inputLabel.getBoundingClientRect().right + outputLabel.getBoundingClientRect().left) / 2;
        setGuidanceCenter((centre - frameBounds.left) * width / frameBounds.width);
      }
    };
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    [busLabel, busControls, handle, inputLabel, outputLabel].forEach(node => { if (node) observer?.observe(node); });
    return () => observer?.disconnect();
  }, [containerRef, width, height, scale, pathBMode]);

  const busWire = (bus: BusId) => {
    const y = bus === 'A' ? aY : bY;
    if (bus === 'B' && pathBMode === 'dry') {
      return `M ${preCentre} ${height - 108} V ${y} H ${cornerX + 24} V ${mixerY + 21} H ${mixerX - 66}`;
    }
    const preHeight = virtualPositions.includes(`${bus}-pre`) ? PROTOTYPE_CHAIN_WIDTH : PROTOTYPE_INSERT_DIAMETER;
    let path = `M ${preCentre} ${bus === 'A' ? 108 : height - 108} V ${y + (bus === 'A' ? -preHeight / 2 : preHeight / 2)} M ${preCentre} ${y}`;
    // Stop at each hardware tile so a wire never shows through an empty slot.
    for (const span of wireSpans[bus]) {
      const lead = span.bypassed ? PHYSICAL_BYPASS_LEAD : 0;
      path += ` H ${span.left - lead} M ${span.right + lead} ${y}`;
    }
    return !hasBusB ? `${path} H ${mixerX - 66}`
      : `${path} H ${cornerX + 24} V ${mixerY + (bus === 'A' ? -21 : 21)} H ${mixerX - 66}`;
  };

  return <div ref={containerRef} data-preset-signal-scroll-viewport className="prototype-signal-viewport">
    <DspRemovalBin variant="preset" label={isLoopDragging ? 'Remove Virtual Loop' : 'Remove Pedal'}
      active={activePointerDrag?.kind === 'slot' || Boolean(isLoopDragging)}
      highlighted={activePointerDrag?.target?.kind === 'remove' || Boolean(isLoopRemovalTarget)} />
    <div data-preset-signal-board-frame data-preset-board-scale={scale} className="prototype-signal-frame"
      style={{ '--prototype-block-size': `${PROTOTYPE_CHAIN_WIDTH}px`, '--prototype-board-scale': scale, width, height, transform: `translate(-50%, -50%) scale(${scale})`, visibility: viewport.width ? 'visible' : 'hidden' } as CSSProperties}>
      {guidance && <div className="prototype-signal-guidance absolute z-40 flex items-center justify-center" style={{ left: guidanceCenter ?? width / 2, transform: 'translate(-50%, -50%)' }}>{guidance}</div>}
      <svg data-prototype-signal-wires className="prototype-signal-wires" viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
        <path data-prototype-wire="input-A" d={busWire('A')} stroke={PATH_A_SIGNAL_COLOR} />
        {hasBusB && <path data-prototype-wire="input-B" d={busWire('B')} stroke={PATH_B_SIGNAL_COLOR} />}
        <path data-prototype-wire="mixer-fixed-L" data-prototype-output-source={outputSources[1]} d={mixerLeftWire} stroke={prototypeOutputColor(outputSources[1])} />
        <path data-prototype-wire="mixer-fixed-R" data-prototype-output-source={outputSources[2]} d={`M ${fixedRightX} ${mixerY + 66} V ${lowerFixedTop}`} stroke={prototypeOutputColor(outputSources[2])} />
        <path data-prototype-wire="fixed-output-L" d={fixedLoopsStereo
          ? `M ${fixedLeftX} ${lowerFixedTop + PROTOTYPE_CHAIN_WIDTH} V ${height - 111} H ${cornerX + 48} V 111 H ${outputX} V 108`
          : `M ${outputX} ${upperFixedTop} V 108`} data-prototype-output-source={outputSources[1]} stroke={prototypeOutputColor(outputSources[1])} />
        <path data-prototype-wire="fixed-output-R" data-prototype-output-source={outputSources[2]} d={`M ${fixedRightX} ${lowerFixedTop + PROTOTYPE_CHAIN_WIDTH} V ${height - 111} H ${outputX} V ${height - 108}`} stroke={prototypeOutputColor(outputSources[2])} />
        {(['L', 'R'] as const).map((channel) => {
          const populated = fixedLoopsStereo ? fixedSlots.some(Boolean) : Boolean(fixedSlots[fixedIndex(channel)]);
          if (populated) return null;
          const top = fixedLoopsStereo || channel === 'R' ? lowerFixedTop : upperFixedTop;
          const x = channel === 'L' ? fixedLeftX : fixedRightX;
          return <path key={channel} data-prototype-wire={`empty-fixed-${channel}`}
            d={`M ${x} ${top} V ${top + PROTOTYPE_CHAIN_WIDTH}`} stroke={prototypeOutputColor(outputSourceForChannel(channel))} />;
        })}
      </svg>

      {splits && <VirtualSplitCables key={`${splits.positions[1]}:${splits.positions[2]}`} {...splits}
        layout={layout} rowY={{ A: aY, B: bY }} scale={scale} />}
      <div data-preset-physical-signal-board className="prototype-physical-grid">
        {(['A', 'B'] as const).filter((bus) => bus === 'A' || pathBMode === 'parallel').map((bus) => <div key={bus} className="prototype-bus-grid" data-prototype-bus={bus}
          style={{ top: (bus === 'A' ? aY : bY) - rowHeight / 2, height: rowHeight, '--bypass-signal-color': bus === 'A' ? PATH_A_SIGNAL_COLOR : PATH_B_SIGNAL_COLOR } as CSSProperties}>
          {layout[bus].physical.map((left, index) => {
            const pedal = (bus === 'A' ? slotsA : slotsB)[index] ?? null;
            const bypass = wireSpans[bus].find(span => span.firstSlot === index && span.bypassed);
            const target = activePointerDrag?.target;
            const hovered = target?.kind === 'hardware' && target.bus === bus && target.index === index && target.allowed;
            const source = activePointerDrag?.sourceKey === `slot:${bus}:${index}`;
            const registeredTarget = activePointerDrag?.targets?.find((candidate) => candidate.kind === 'hardware' && candidate.bus === bus && candidate.index === index);
            const blocked = !source && registeredTarget?.allowed === false;
            const allowed = !source && !blocked && (activePointerDrag?.kind === 'slot' || activePointerDrag?.kind === 'drawer');
            const preview = allowed && hovered && dragPedal;
            return <div key={`${bus}-${index}`} className={`prototype-physical-slot ${pedal?.active === false ? 'is-bypassed' : ''}`}
              data-prototype-drop-state={blocked ? 'blocked' : allowed ? hovered ? 'hovered' : 'allowed' : undefined}
              style={{ position: 'absolute', left, top: (rowHeight - PROTOTYPE_CHAIN_WIDTH) / 2, color: bus === 'A' ? PATH_A_SIGNAL_COLOR : PATH_B_SIGNAL_COLOR }}>
              <div className="prototype-pedal-zoom">
                <PedalSlot bus={bus} index={index} label={`${bus}${index + 1}`} showEmptySlotLabels={false} pedal={pedal}
                  showRouteAnchor={Boolean(controlledInputs)}
                  emptySlotIconColor="#9c9c9c"
                  onToggleBypass={bus === 'A' ? onToggleBypassBusASlot : onToggleBypassBusBSlot} onSlotActivate={onSlotActivate}
                  isPlacementArmed={hasSelectedLoop} {...selection(`preset-slot-${bus}-${index}`)} activePointerDrag={activePointerDrag} onPointerDragStart={onPointerDragStart} />
              </div>
              {bypass && <PhysicalPedalBypass width={bypass.right - bypass.left} />}
              {pedal?.active === false && !bypass && <span role="img" aria-label="Bypassed" className="sr-only" />}
              {preview && <div className="prototype-drop-preview physical" data-prototype-drop-preview={dragPedal.name}>
                <HardwarePedalTile name={dragPedal.name} category={dragPedal.type} colorClass={dragPedal.color} ledOn={dragPedal.active !== false}
                  className="h-full w-full rounded-xl" />
                <span className="prototype-drop-caption">{pedal ? activePointerDrag?.kind === 'slot' ? 'Swap pedals' : 'Replace pedal' : 'Place here'}</span>
              </div>}
            </div>;
          })}
          {renderVirtualPositions(bus, layout[bus].virtual)}
        </div>)}
      </div>

      <div data-prototype-bus-controls role="group" aria-label="Bus B mode" className="prototype-bus-controls absolute z-40"
        style={{ left: busControlsLayout?.center ?? width / 3, top: height - 75, transform: `translate(-50%, -50%) scale(${busControlsLayout?.scale ?? 1})` }}>
        {([{ mode: 'choose', label: 'Off', help: 'Use Path A only' },
          { mode: 'dry', label: 'Dry', help: 'Split the input before effects for a dry Path B' },
          { mode: 'parallel', label: 'Effects', help: 'Run two independent effects chains in parallel' }] as const).map(({ mode, label, help }) =>
          <button key={mode} type="button" aria-pressed={pathBMode === mode} title={`${label} — ${help}`}
            aria-label={controlledInputs && mode === 'choose' ? 'Remove Parallel Bus B' : controlledInputs && mode === 'parallel' && pathBMode === 'choose' ? 'Add Parallel Bus B' : label}
            data-footswitch-nav-id={mode === 'choose' ? 'preset-remove-parallel-bus' : mode === 'parallel' && pathBMode === 'choose' ? 'preset-add-parallel-bus' : `preset-bus-b-${mode}`}
            data-footswitch-selected={footswitchSelectedId === (mode === 'choose' ? 'preset-remove-parallel-bus' : mode === 'parallel' && pathBMode === 'choose' ? 'preset-add-parallel-bus' : `preset-bus-b-${mode}`) || undefined}
            onClick={() => onPathBModeChange(mode)} disabled={pathBModeLocked || Boolean(activePointerDrag) || isLoopDragging}>
            <BusRoutingIcon mode={mode} />
          </button>)}
      </div>

      {(['A', 'B'] as const).filter((bus) => bus === 'A' || hasBusB).map((bus) => <div key={bus} data-prototype-input={bus}
        className="prototype-routing-control" style={{ left: preCentre - 54, top: bus === 'A' ? 0 : height - 108 }}>
        <RoutingCircle highContrast
          value={String(bus === 'B' && pathBMode === 'dry' ? inputs.A : inputs[bus])}
          ariaLabel={bus === 'B' && pathBMode === 'dry' ? `Bus B dry input ${inputs.A}` : `${controlledInputs ? 'Path' : 'Bus'} ${bus} input ${inputs[bus]}. Select next input`}
          controlLabel="IN" detailLabel={bus === 'B' && pathBMode === 'dry' ? 'DRY' : `PATH ${bus}`} labelSide="right"
          outlineColor={bus === 'A' ? PATH_A_SIGNAL_COLOR : PATH_B_SIGNAL_COLOR}
          onClick={bus === 'B' && pathBMode === 'dry' ? undefined : onCycleBusInput ? () => onCycleBusInput(bus) : () => setInputs((current) => ({ ...current, [bus]: current[bus] === 1 ? 2 : 1 }))}
          {...selection(`preset-input-${bus}`)} />
      </div>)}

      {(['L', 'R'] as const).map((channel) => <div key={channel} className="prototype-output-corner" data-prototype-output-corner={channel}
        style={{ left: outputX - PROTOTYPE_CHAIN_WIDTH / 2, top: 0, height }}>
        <div className="prototype-routing-control" data-prototype-output={channel} style={{ left: (PROTOTYPE_CHAIN_WIDTH - 108) / 2, top: channel === 'L' ? 0 : height - 108 }}>
          <RoutingCircle highContrast value={prototypeOutputLabel(outputSourceForChannel(channel))}
            ariaLabel={`${channel === 'L' ? 'Left' : 'Right'} output source ${controlledOutputs ? outputSourceForChannel(channel) : prototypeOutputLabel(outputSourceForChannel(channel))}. Select next source`}
            controlLabel="OUT" detailLabel={channel === 'L' ? 'LEFT' : 'RIGHT'} labelSide="left"
            outlineColor={prototypeOutputColor(outputSourceForChannel(channel))}
            pressed={outputSourceForChannel(channel) === 'MIX'}
            onClick={pathBMode === 'choose' ? () => setShowOutputExplanation(true) : () => {
              const output: InputChannel = channel === 'L' ? 1 : 2;
              if (onCycleOutput) onCycleOutput(output);
              else setSelectedOutputSources((current) => nextOutputSourceRouting(current, output));
            }}
            {...selection(`preset-output-${channel}`)} />
        </div>
        {(!fixedLoopsStereo || channel === 'R') && <div className="prototype-fixed-corner-slots" style={{ top: channel === 'L' ? upperFixedTop : lowerFixedTop }}>
          {fixedLoopsStereo ? <FixedLoop signalColor={prototypeOutputColor(outputSourceForChannel(channel))} label="L6/7" pedals={fixedSlots} stereo onBypass={onToggleBypassFixedStereo} />
            : <FixedLoop signalColor={prototypeOutputColor(outputSourceForChannel(channel))} label={fixedIndex(channel) === 0 ? 'L6' : 'L7'} pedals={[fixedSlots[fixedIndex(channel)] ?? null]}
                footswitchId={`preset-fixed-l${fixedIndex(channel) + 6}`} selected={footswitchSelectedId === `preset-fixed-l${fixedIndex(channel) + 6}`}
                fineMode={footswitchFineMode} expressionPedal={footswitchExpressionPedal} live={Boolean(controlledInputs)}
                onBypass={() => onToggleBypassFixedSlot(fixedIndex(channel))} />}
        </div>}
      </div>)}
      <button type="button" onClick={(event) => {
        if (pathBMode === 'choose') { setShowOutputExplanation(true); return; }
        const icon = event.currentTarget.querySelector('svg');
        if (!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
          icon?.getAnimations?.().forEach((animation) => animation.cancel());
          icon?.animate?.([{ transform: 'rotate(90deg)' }, { transform: 'rotate(450deg)' }],
            { duration: 420, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' });
        }
        onSwapOutputs?.();
      }}
        className="prototype-output-swap" aria-label="Swap Left and Right Output Sources" data-footswitch-nav-id="preset-output-swap"
        data-footswitch-selected={footswitchSelectedId === 'preset-output-swap' || undefined}
        style={{ left: mixerX - 66, top: mixerY - 66 }}>
        <ArrowLeftRight size={63} style={{ transform: 'rotate(90deg)' }} aria-hidden="true" />
        <FootswitchSelectionOverlay selected={footswitchSelectedId === 'preset-output-swap'} fineMode={footswitchFineMode} expressionPedal={footswitchExpressionPedal} />
      </button>
    </div>
    <ParallelBusRequiredDialog open={showOutputExplanation} onClose={() => setShowOutputExplanation(false)} reason="outputs" />
  </div>;
}
