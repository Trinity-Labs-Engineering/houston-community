import type { NamPedalBypass } from '../../../../lib/namCompatibility';
import { useState, type ComponentProps } from 'react';
import { Cpu, Redo2, Undo2 } from 'lucide-react';
import { outputSourcesForRouting } from '../../../../lib/presetEditorState';
import { PROTOTYPE_POSITIONS, type PrototypeFolderPage, type PrototypeLoop, type PrototypeLoopId, type PrototypePosition } from '../../../../lib/prototypePresetState';
import type { PresetVirtualPositions } from '../../../../lib/presetVirtualLayout';
import type { Pedal } from '../virtual-stack/types';
import type { BeginPresetPointerDrag } from './usePresetPointerDrag';
import type { PresetSignalCanvas } from './PresetSignalCanvas';
import { LoopSlotDrawer } from './LoopSlotDrawer';
import { PrototypeSignalCanvas } from './PrototypeSignalCanvas';
import { PrototypeVirtualPosition } from './PrototypeVirtualPosition';
import { usePrototypeLoopDrag } from './usePrototypeLoopDrag';
import './prototypePresetEditor.css';
import type { SplitControls } from '../../../../lib/virtualSplits';

/** The prototype presentation uses the full editor's authoritative state and callbacks. */
export function PresetEditorSurface({ signal, drawer, folderPages, onFolderPageChange, positions, onPositionsChange, splitControls, history, warning, namBypasses, looperEnabled = false }: {
  splitControls?: SplitControls;
  signal: ComponentProps<typeof PresetSignalCanvas>;
  drawer: ComponentProps<typeof LoopSlotDrawer>;
  positions: PresetVirtualPositions;
  folderPages: Record<PrototypeLoopId, PrototypeFolderPage>;
  onFolderPageChange: (id: PrototypeLoopId, page: PrototypeFolderPage) => void;
  history: { canUndo: boolean; canRedo: boolean; busy: boolean; onUndo: () => void; onRedo: () => void };
  warning?: string;
  namBypasses?: Record<PrototypeLoopId, ReadonlyMap<string, NamPedalBypass>>;
  looperEnabled?: boolean;
  onPositionsChange: (positions: PresetVirtualPositions) => void;
}) {
  const [selectedLoop, setSelectedLoop] = useState<PrototypeLoopId | null>(null);
  const [placementTarget, setPlacementTarget] = useState<PrototypePosition | null>(null);
  const [message, setMessage] = useState('');
  const [dragPedal, setDragPedal] = useState<Pedal | null>(null);
  const pathBMode = signal.pathBMode ?? 'parallel';
  const loops: PrototypeLoop[] = [
    { id: 1, position: positions[1], enabled: signal.virtualLoop1Enabled, pedals: signal.virtualLoop1Stack },
    { id: 2, position: positions[2], enabled: signal.virtualLoop2Enabled, pedals: signal.virtualLoop2Stack },
  ];
  const clearSelection = () => { setSelectedLoop(null); setPlacementTarget(null); setMessage(''); };
  const moveLoop = (id: PrototypeLoopId, position: PrototypePosition | null) => {
    if (looperEnabled) return;
    if (position?.startsWith('B-') && pathBMode !== 'parallel') return;
    if (position && loops.some((loop) => loop.id !== id && loop.position === position)) {
      setMessage('Choose an empty virtual position.');
      return;
    }
    // The editor commits this insertion point to the firmware route.
    onPositionsChange({ ...positions, [id]: position });
    clearSelection();
    drawer.onRequestClose?.();
  };
  const loopDrag = usePrototypeLoopDrag(moveLoop, !looperEnabled);
  const selectLoop = (id: PrototypeLoopId) => {
    if (looperEnabled) {
      (id === 1 ? signal.onOpenVirtualLoop1 : signal.onOpenVirtualLoop2)();
      return;
    }
    if (placementTarget) { moveLoop(id, placementTarget); return; }
    setSelectedLoop(id);
    setMessage(`V${id} selected · tap an empty chip icon`);
    drawer.onRequestClose?.();
  };
  const drag = signal.activePointerDrag;
  const beginPhysicalDrag: BeginPresetPointerDrag = (event, item, onTap, intent) => {
    clearSelection();
    loopDrag.cancel();
    setDragPedal(item.kind === 'drawer' ? item.item.pedal : item.kind === 'slot' ? item.item
      : item.kind === 'virtual-library' ? item.pedal : null);
    signal.onPointerDragStart(event, item, onTap, intent);
  };
  const status = warning || message;
  const hint = <p className="prototype-gesture-hint">{looperEnabled
    ? 'Looper enabled · VL-1: Bus A post · VL-2: Bus B post · Tap to edit effects'
    : <><span className="prototype-gesture-action">Swipe</span> to Preview · <span className="prototype-gesture-action">Tap</span> to Edit · <span className="prototype-gesture-action">Hold</span> to Drag · <span className="prototype-gesture-action">Double Tap</span> to Bypass</>}</p>;
  const statusHint = status && <p role={warning ? 'alert' : 'status'} className={`prototype-gesture-hint ${warning ? 'rounded-lg border border-amber-400/40 bg-amber-950/90 px-4 py-2 !text-amber-100' : ''}`}>{status}</p>;
  const historyDisabled = history.busy || Boolean(drag || loopDrag.drag);

  return <>

    <PrototypeSignalCanvas
      {...signal}
      splits={splitControls && {
        ...splitControls, busy: splitControls.busy || Boolean(drag || loopDrag.drag),
        positions: {
          1: pathBMode !== 'parallel' && positions[1]?.startsWith('B-') ? null : positions[1],
          2: pathBMode !== 'parallel' && positions[2]?.startsWith('B-') ? null : positions[2],
        },
        enabled: { 1: signal.virtualLoop1Enabled, 2: signal.virtualLoop2Enabled },
      }}
      guidance={history.canUndo || history.canRedo ? <div className="prototype-history-guidance">
        <div className="prototype-history-controls" role="group" aria-label="Preset edit history">
          <button type="button" disabled={!history.canUndo || historyDisabled}
            onClick={() => { clearSelection(); history.onUndo(); }}><Undo2 aria-hidden="true" />Undo</button>
          <button type="button" disabled={!history.canRedo || historyDisabled}
            onClick={() => { clearSelection(); history.onRedo(); }}><Redo2 aria-hidden="true" />Redo</button>
        </div>
        {statusHint}
      </div> : statusHint || hint}
      fixedLoopsStereo={false}
      pathBMode={pathBMode}
      pathBModeLocked={looperEnabled}
      onPathBModeChange={(mode) => {
        if (looperEnabled) return;
        if (mode === pathBMode) return;
        clearSelection(); loopDrag.cancel();
        if (mode === 'choose') signal.onRemoveParallelBus?.();
        else if (mode === 'parallel' && pathBMode === 'choose') signal.onAddParallelBus?.();
        else signal.onPathBModeChange?.(mode);
      }}
      inputs={signal.busInputRouting}
      outputSources={outputSourcesForRouting(signal.busOutputRouting ?? { A: 1, B: 2 }, signal.outputBasePair ?? 'BUSA/BUSB')}
      onToggleBypassFixedStereo={() => {}}
      onSlotActivate={(bus, index) => { clearSelection(); signal.onSlotActivate(bus, index); }}
      onPointerDragStart={beginPhysicalDrag}
      isLoopDragging={Boolean(loopDrag.drag)} isLoopRemovalTarget={loopDrag.drag?.target === 'remove'}
      virtualPositions={loops.flatMap((loop) => loop.position ? [loop.position] : [])}
      dragPedal={dragPedal}
      renderVirtualPositions={(bus, placements) => PROTOTYPE_POSITIONS.filter((position) => position.bus === bus).map((position) => {
        const loop = loops.find((candidate) => candidate.position === position.id);
        if (looperEnabled && !loop) return null;
        return <PrototypeVirtualPosition key={position.id} position={position} placement={placements?.[position.id]}
          locked={looperEnabled}
          loop={loop} namBypasses={loop && namBypasses?.[loop.id]} selected={selectedLoop} page={folderPages[loop?.id ?? 1]}
          onPageChange={(id, page) => { clearSelection(); onFolderPageChange(id, page); }}
          pedalDrag={drag} dragPedal={dragPedal} movingLoop={loops.find((candidate) => candidate.id === (loopDrag.drag?.id ?? selectedLoop))}
          pedalPlacementArmed={false} drag={loopDrag.drag} beginDrag={loopDrag.begin}
          onBypass={(id) => signal.onToggleVirtualLoopBypass?.(id)}
          onBypassObject={(id, target) => signal.onToggleVirtualObjectBypass?.(id, target)}
          onEdit={(id, target) => { clearSelection(); (id === 1 ? signal.onOpenVirtualLoop1 : signal.onOpenVirtualLoop2)(target); }}
          footswitchSelected={signal.footswitchSelectedId === `preset-virtual-loop-${loop?.id}`}
          footswitchFineMode={signal.footswitchFineMode} footswitchExpressionPedal={signal.footswitchExpressionPedal}
          onPlace={() => {
            if (selectedLoop) { moveLoop(selectedLoop, position.id); return; }
            signal.onOpenDrawer();
            setPlacementTarget(position.id);
            setMessage('Choose V1 or V2 to place its folder.');
          }} />;
      })}
    />
    <LoopSlotDrawer {...drawer}
      floatingHandle compactHeader isSortedAlphabetically={false} showVirtualEffects={false} showFiltersAndSort={false} virtualLoopLayout="tiles"
      virtualLoopIcon={Cpu}
      placementKind={placementTarget ? 'virtual' : undefined}
      virtualLoopLocations={new Map(loops.flatMap((loop) => loop.position ? [[loop.id, `Bus ${loop.position.replace('-', ' · ')}`] as const] : []))}
      onVirtualLoopSelect={selectLoop}
      isDndActive={Boolean(drag || loopDrag.drag)}
      onRequestOpen={() => { clearSelection(); signal.onOpenDrawer(); }}
      onRequestClose={() => { clearSelection(); drawer.onRequestClose?.(); }}
      onLoopSelect={(id) => {
        if (placementTarget) return;
        clearSelection(); drawer.onLoopSelect?.(id);
      }}
      onPointerDragStart={(event, item, onTap, intent) => {
        if (item.kind === 'virtual-loop') {
          loopDrag.begin(event, item.loop, () => selectLoop(item.loop), () => { clearSelection(); drawer.onRequestClose?.(); });
        } else if (!placementTarget) {
          beginPhysicalDrag(event, item, onTap, intent);
        }
      }}
    />
  </>;
}
