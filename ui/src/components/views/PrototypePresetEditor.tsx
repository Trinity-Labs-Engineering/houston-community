import { useEffect, useRef, useState } from 'react';
import { SAMPLE_PEDALS, VIRTUAL_PEDALS } from '../../lib/presetPedalCatalog';
import { startHoustonRuntimeHeartbeat } from '../../lib/runtimeRecovery';
import {
  applyPrototypePedalboardAppearance, loadPrototypePreset, movePrototypeLoop, PROTOTYPE_POSITIONS, savePrototypePreset,
  type PrototypeBusBMode, type PrototypeFolderPage, type PrototypeLoopId, type PrototypePosition, type PrototypePreset,
} from '../../lib/prototypePresetState';
import { loadFixedLoopSlotsFromStorage, loadLoopDrawerItemsFromStorage, type BusId } from '../../lib/presetEditorState';
import type { Pedal } from './models/virtual-stack/types';
import { PrototypePresetNavigation } from './models/preset-editor/PrototypePresetNavigation';
import { PrototypeSignalCanvas } from './models/preset-editor/PrototypeSignalCanvas';
import { PrototypePedalDrawer } from './models/preset-editor/PrototypePedalDrawer';
import { PrototypeVirtualPosition } from './models/preset-editor/PrototypeVirtualPosition';
import { PrototypeVirtualStackEditor } from './models/preset-editor/PrototypeVirtualStackEditor';
import { usePrototypeHistory } from './models/preset-editor/usePrototypeHistory';
import { PrototypeEditFeedback } from './models/preset-editor/PrototypeEditFeedback';
import { usePrototypeLoopDrag } from './models/preset-editor/usePrototypeLoopDrag';
import { usePresetPointerDrag } from './models/preset-editor/usePresetPointerDrag';
import './models/preset-editor/prototypePresetEditor.css';

let prototypeInstanceSequence = 0;
const copyPedal = (pedal: Pedal): Pedal => ({
  ...pedal,
  instanceId: crypto.randomUUID?.() ?? `prototype-${Date.now()}-${++prototypeInstanceSequence}`,
  enabled: true,
  active: true,
});

export function createPrototypeDemo(): PrototypePreset {
  const effect = (name: string) => copyPedal(VIRTUAL_PEDALS.find((pedal) => pedal.name.toLowerCase() === name) ?? VIRTUAL_PEDALS[0]);
  return {
    name: 'Virtual playground',
    slotsA: [...SAMPLE_PEDALS.slice(0, 3).map(copyPedal), null, null],
    slotsB: [...SAMPLE_PEDALS.slice(3, 5).map(copyPedal), null],
    fixedSlots: SAMPLE_PEDALS.slice(5, 7).map(copyPedal),
    fixedLoopsStereo: false,
    pathBMode: 'parallel',
    loops: [
      { id: 1, position: null, enabled: true, pedals: [effect('compressor'), effect('tube screamer')] },
      { id: 2, position: null, enabled: true, pedals: [effect('digital delay'), effect('freeverb')] },
    ],
  };
}

/** A local playground: no Houston connection, firmware command, or preset save. */
export default function PrototypePresetEditor() {
  // Launchpad still supervises this page. This keep-alive sends no firmware commands.
  useEffect(() => startHoustonRuntimeHeartbeat(), []);
  const { state, setState, undo, undoLabel } = usePrototypeHistory(() => applyPrototypePedalboardAppearance(
    loadPrototypePreset(createPrototypeDemo),
    [...loadLoopDrawerItemsFromStorage().map((item) => item.pedal), ...loadFixedLoopSlotsFromStorage()]
      .filter((pedal): pedal is Pedal => Boolean(pedal)),
  ));
  const [dragPedal, setDragPedal] = useState<Pedal | null>(null);
  const pathBMode = state.pathBMode ?? 'parallel';
  const [selectedLoop, setSelectedLoop] = useState<PrototypeLoopId | null>(null);
  const [editingLoop, setEditingLoop] = useState<PrototypeLoopId | null>(null);
  const [folderPages, setFolderPages] = useState<Record<PrototypeLoopId, PrototypeFolderPage>>({ 1: 'pedals', 2: 'pedals' });
  const [drawerTarget, setDrawerTarget] = useState<
    { kind: 'physical'; bus: BusId; index: number } | { kind: 'virtual'; position: PrototypePosition } | null
  >(null);
  const [selectedPhysical, setSelectedPhysical] = useState<{ bus: BusId; index: number } | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [selectedDrawerPedal, setSelectedDrawerPedal] = useState<Pedal | null>(null);
  const [message, setMessage] = useState('');
  const containerRef = useRef<HTMLDivElement>(null);
  const currentRef = useRef(state);
  currentRef.current = state;

  useEffect(() => {
    if (!savePrototypePreset(state)) setMessage('Browser storage is unavailable; this prototype will last until you leave.');
  }, [state]);
  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => setMessage(''), 4000);
    return () => window.clearTimeout(timer);
  }, [message]);

  const moveLoop = (id: PrototypeLoopId, position: PrototypePosition | null) => {
    if (position?.startsWith('B-') && pathBMode !== 'parallel') {
      setMessage('Switch Bus B to Effects to place a virtual loop.');
      return;
    }
    const occupied = position && currentRef.current.loops.find((loop) => loop.id !== id && loop.position === position);
    if (occupied) {
      setMessage(`That position is occupied by V${occupied.id}. Choose an empty chip icon.`);
      return;
    }
    if (currentRef.current.loops.find((loop) => loop.id === id)?.position === position) return;
    setState((current) => movePrototypeLoop(current, id, position), position ? `Virtual loop moved to Bus ${position.replace('-', ' ')}` : 'Virtual loop removed');
    setSelectedLoop(null);
    setSelectedPhysical(null);
    setSelectedDrawerPedal(null);
    setDrawerTarget(null);
    setDrawerOpen(false);
    if (!position) setFolderPages((current) => ({ ...current, [id]: 'pedals' }));
    setMessage(position ? `V${id} moved to Bus ${position.replace('-', ' ')}.` : `V${id} removed and cleared.`);
  };
  const loopDrag = usePrototypeLoopDrag(moveLoop);
  const toggleLoop = (id: PrototypeLoopId) => setState((current) => ({
    ...current,
    loops: current.loops.map((loop) => loop.id === id ? { ...loop, enabled: !loop.enabled } : loop) as PrototypePreset['loops'],
  }), 'Virtual loop bypass changed');
  const selectLoop = (id: PrototypeLoopId) => {
    if (drawerTarget?.kind === 'physical') return;
    if (drawerTarget?.kind === 'virtual') { moveLoop(id, drawerTarget.position); return; }
    setSelectedPhysical(null);
    setSelectedDrawerPedal(null);
    setDrawerTarget(null);
    setDrawerOpen(false);
    setSelectedLoop((current) => current === id ? null : id);
    setMessage('');
  };
  const movePhysical = (from: { bus: BusId; index: number }, to: { bus: BusId; index: number } | null) => {
    if (to?.bus === from.bus && to.index === from.index) return;
    setState((current) => {
      const next = { ...current, slotsA: [...current.slotsA], slotsB: [...current.slotsB] };
      const source = from.bus === 'A' ? next.slotsA : next.slotsB;
      if (to) {
        const target = to.bus === 'A' ? next.slotsA : next.slotsB;
        [source[from.index], target[to.index]] = [target[to.index] ?? null, source[from.index] ?? null];
      } else source[from.index] = null;
      return next;
    }, to ? 'Pedal moved' : 'Pedal removed');
    setSelectedPhysical(null);
    setMessage('');
  };
  const placePhysical = (pedal: Pedal, target: { bus: BusId; index: number }) => {
    setState((current) => {
      const key = target.bus === 'A' ? 'slotsA' : 'slotsB';
      const slots = [...current[key]];
      slots[target.index] = copyPedal(pedal);
      return { ...current, [key]: slots };
    }, 'Pedal placed');
    setDrawerTarget(null);
    setSelectedDrawerPedal(null);
    setDrawerOpen(false);
    setMessage('');
  };
  const physicalDrag = usePresetPointerDrag({
    canDrop: (drag, target) => (drag.kind === 'slot' || drag.kind === 'drawer') && (target.kind === 'hardware' || drag.kind === 'slot' && target.kind === 'remove'),
    onDragStart: (drag) => {
      setDragPedal(drag.kind === 'drawer' ? drag.item.pedal ?? null : drag.kind === 'slot' ? drag.item : null);
      setSelectedLoop(null); setSelectedPhysical(null); setSelectedDrawerPedal(null);
      setDrawerTarget(null); setDrawerOpen(false); loopDrag.cancel(); setMessage('');
    },
    onDragEnd: () => setDragPedal(null),
    onDrop: (drag, target) => {
      if (drag.kind === 'drawer' && drag.item.pedal && target.kind === 'hardware') {
        placePhysical(drag.item.pedal, target);
        return;
      }
      if (drag.kind !== 'slot') return;
      const from = { bus: drag.item.sourceBus, index: drag.item.sourceIndex };
      if (target.kind === 'remove') movePhysical(from, null);
      else if (target.kind === 'hardware') movePhysical(from, target);
    },
  });
  const changeBusBMode = (mode: PrototypeBusBMode) => {
    physicalDrag.cancelDrag();
    loopDrag.cancel();
    setSelectedLoop(null); setSelectedPhysical(null); setSelectedDrawerPedal(null);
    setDrawerTarget(null); setDrawerOpen(false); setMessage('');
    // Keep the prototype's contents available when trying different layouts.
    setState((current) => (current.pathBMode ?? 'parallel') === mode ? current : { ...current, pathBMode: mode },
      `Bus B ${mode === 'choose' ? 'off' : mode === 'dry' ? 'dry' : 'effects'}`);
  };
  const togglePhysical = (key: 'slotsA' | 'slotsB' | 'fixedSlots', index: number) => setState((current) => ({
    ...current,
    [key]: current[key].map((pedal, i) => i === index && pedal ? { ...pedal, active: pedal.active === false } : pedal),
  }), 'Pedal bypass changed');
  const undoEdit = () => {
    physicalDrag.cancelDrag(); loopDrag.cancel();
    setSelectedLoop(null); setSelectedPhysical(null); setSelectedDrawerPedal(null);
    setDrawerTarget(null); setDrawerOpen(false); setMessage('');
    undo();
  };
  const activateSlot = (bus: BusId, index: number) => {
    setSelectedLoop(null);
    if (selectedDrawerPedal) {
      placePhysical(selectedDrawerPedal, { bus, index });
    } else if (selectedPhysical) {
      movePhysical(selectedPhysical, { bus, index });
    } else if ((bus === 'A' ? state.slotsA : state.slotsB)[index]) {
      setSelectedPhysical({ bus, index });
      setMessage('Pedal selected. Tap another slot to move it, or drag it to Remove.');
    } else {
      setDrawerTarget({ kind: 'physical', bus, index });
      setDrawerOpen(true);
    }
  };
  const activateVirtualPosition = (position: PrototypePosition) => {
    if (selectedLoop) { moveLoop(selectedLoop, position); return; }
    setSelectedPhysical(null);
    setSelectedDrawerPedal(null);
    setDrawerTarget({ kind: 'virtual', position });
    setDrawerOpen(true);
    setMessage('');
  };
  const openLoop = (id: PrototypeLoopId) => {
    setSelectedLoop(null);
    setDrawerOpen(false);
    setSelectedPhysical(null);
    setSelectedDrawerPedal(null);
    setEditingLoop(id);
  };
  const selectFolderPage = (id: PrototypeLoopId, page: PrototypeFolderPage) => {
    setFolderPages((pages) => ({ ...pages, [id]: page }));
    setSelectedLoop(null);
    setSelectedPhysical(null);
    setSelectedDrawerPedal(null);
    setDrawerOpen(false);
    setMessage('');
  };
  if (editingLoop) return <PrototypeVirtualStackEditor state={state} initialLoop={editingLoop}
    onChange={setState} onClose={() => setEditingLoop(null)} undoLabel={undoLabel} onUndo={undoEdit} />;

  return (
    <div className="prototype-preset-editor" data-preset-pointer-surface data-prototype-editor>
      <PrototypePresetNavigation title={state.name} />
      <p className="prototype-gesture-hint">Swipe to preview · Tap to edit · Hold to drag · Double tap to bypass</p>
      <PrototypeSignalCanvas containerRef={containerRef}
        slotsA={state.slotsA} slotsB={state.slotsB} fixedSlots={state.fixedSlots}
        pathBMode={pathBMode} onPathBModeChange={changeBusBMode} isLoopDragging={Boolean(loopDrag.drag)}
        isLoopRemovalTarget={loopDrag.drag?.target === 'remove'}
        virtualPositions={state.loops.flatMap((loop) => loop.position ? [loop.position] : [])}
        activePointerDrag={physicalDrag.activeDrag} dragPedal={dragPedal} onPointerDragStart={physicalDrag.beginDrag}
        onToggleBypassBusASlot={(index) => togglePhysical('slotsA', index)}
        onToggleBypassBusBSlot={(index) => togglePhysical('slotsB', index)}
        onToggleBypassFixedSlot={(index) => togglePhysical('fixedSlots', index)}
        onSlotActivate={activateSlot} hasSelectedLoop={Boolean(selectedPhysical || selectedDrawerPedal)}
        fixedLoopsStereo={state.fixedLoopsStereo}
        onToggleBypassFixedStereo={() => setState((current) => {
          const enabled = current.fixedSlots.some((pedal) => pedal?.active === false);
          return { ...current, fixedSlots: current.fixedSlots.map((pedal) => pedal ? { ...pedal, active: enabled } : null) };
        }, 'Fixed loop bypass changed')}
        renderVirtualPositions={(bus, placements) => PROTOTYPE_POSITIONS.filter((position) => position.bus === bus).map((position) => (
          <PrototypeVirtualPosition key={position.id} position={position} placement={placements?.[position.id]}
            loop={state.loops.find((loop) => loop.position === position.id)} selected={selectedLoop}
            page={folderPages[state.loops.find((loop) => loop.position === position.id)?.id ?? 1]} onPageChange={selectFolderPage}
            pedalDrag={physicalDrag.activeDrag} dragPedal={dragPedal}
            movingLoop={state.loops.find((loop) => loop.id === (loopDrag.drag?.id ?? selectedLoop))} pedalPlacementArmed={false}
            drag={loopDrag.drag} beginDrag={loopDrag.begin} onBypass={toggleLoop} onEdit={openLoop}
            onPlace={() => activateVirtualPosition(position.id)} />
        ))} />
      <PrototypePedalDrawer state={state} open={drawerOpen} placementKind={drawerTarget?.kind}
        onOpen={() => { setDrawerTarget(null); setDrawerOpen(true); setMessage(''); }}
        onClose={() => { setDrawerTarget(null); setDrawerOpen(false); }}
        selectedPedal={selectedDrawerPedal} activeDrag={physicalDrag.activeDrag} loopDragging={Boolean(loopDrag.drag)}
        onSelectPedal={(pedal) => {
          if (drawerTarget?.kind === 'virtual') return;
          if (drawerTarget?.kind === 'physical') { placePhysical(pedal, drawerTarget); return; }
          setSelectedDrawerPedal(pedal); setSelectedPhysical(null); setSelectedLoop(null);
          setDrawerOpen(false); setMessage('Tap a physical slot to place this pedal.');
        }}
        onSelectLoop={selectLoop}
        onPointerDragStart={(event, drag, onTap, intent) => {
          if (drag.kind === 'virtual-loop') {
            loopDrag.begin(event, drag.loop, () => selectLoop(drag.loop), () => {
              setDrawerOpen(false); setDrawerTarget(null); setSelectedLoop(null); setSelectedPhysical(null); setSelectedDrawerPedal(null);
            });
          } else physicalDrag.beginDrag(event, drag, onTap, intent);
        }} />
      <PrototypeEditFeedback message={message || (selectedLoop ? `V${selectedLoop} selected · tap an empty chip icon` : '')}
        undoLabel={undoLabel} onUndo={undoEdit} hidden={Boolean(loopDrag.drag || physicalDrag.activeDrag || drawerOpen)} />

    </div>
  );
}
