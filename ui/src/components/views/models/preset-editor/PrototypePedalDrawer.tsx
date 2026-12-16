import { useState } from 'react';
import { Cpu } from 'lucide-react';
import { SAMPLE_PEDALS } from '../../../../lib/presetPedalCatalog';
import { loadLoopDrawerItemsFromStorage } from '../../../../lib/presetEditorState';
import { PROTOTYPE_POSITIONS, type PrototypeLoopId, type PrototypePreset } from '../../../../lib/prototypePresetState';
import type { Pedal } from '../virtual-stack/types';
import { LoopSlotDrawer } from './LoopSlotDrawer';
import type { ActivePresetPointerDrag, BeginPresetPointerDrag } from './usePresetPointerDrag';

interface Props {
  state: PrototypePreset;
  open: boolean;
  placementKind?: 'physical' | 'virtual';
  onOpen: () => void;
  onClose: () => void;
  selectedPedal: Pedal | null;
  onSelectPedal: (pedal: Pedal) => void;
  onSelectLoop: (loop: PrototypeLoopId) => void;
  activeDrag: ActivePresetPointerDrag | null;
  loopDragging: boolean;
  onPointerDragStart: BeginPresetPointerDrag;
}

export function PrototypePedalDrawer({ state, open, placementKind, onOpen, onClose, selectedPedal,
  onSelectPedal, onSelectLoop, activeDrag, loopDragging, onPointerDragStart }: Props) {
  const [items] = useState(() => loadLoopDrawerItemsFromStorage().map((item, index) => ({
    ...item, pedal: item.pedal ?? SAMPLE_PEDALS[index] ?? null,
  })));
  const locations = new Map<string, string>();
  for (const bus of ['A', 'B'] as const) {
    (bus === 'A' ? state.slotsA : state.slotsB).forEach((pedal, index) => {
      if (pedal?.loopId) locations.set(pedal.loopId, `${bus}${index + 1}`);
    });
  }
  return <LoopSlotDrawer
    drawerHeight={open ? 1 : 0} floatingHandle runtimeAssetsEnabled={false} showPhysicalCapabilities={false}
    showVirtualEffects={false} virtualLoopLayout="tiles" showFiltersAndSort={false}
    placementKind={placementKind}
    isDndActive={Boolean(activeDrag) || loopDragging}
    onDragEnd={(_, info) => { if (info.offset.y > 50 || info.velocity.y > 300) onClose(); else onOpen(); }}
    onRequestOpen={onOpen} onRequestClose={onClose}
    loopDrawerItems={items} loopLocations={locations} selectedLoopId={selectedPedal?.loopId ?? null}
    onLoopSelect={(id) => { const pedal = items.find((item) => item.loopId === id)?.pedal; if (pedal) onSelectPedal(pedal); }}
    virtualLoopLocations={new Map(state.loops.flatMap((loop) => {
      const position = PROTOTYPE_POSITIONS.find((position) => position.id === loop.position);
      return position ? [[loop.id, `Bus ${position.bus} · ${position.label}`] as const] : [];
    }))}
    virtualLoopIcon={Cpu}
    onVirtualLoopSelect={onSelectLoop}
    virtualLibrary={[]} virtualLoop1Stack={state.loops[0].pedals} virtualLoop2Stack={state.loops[1].pedals}
    activePointerDrag={activeDrag} onPointerDragStart={onPointerDragStart}
    activeTab="physical" onActiveTabChange={() => {}}
  />;
}
