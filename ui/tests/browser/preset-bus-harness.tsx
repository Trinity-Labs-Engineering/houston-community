import { useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { PresetSignalCanvas, type PathBMode } from '../../src/components/views/models/preset-editor/PresetSignalCanvas';
import { ParallelBusRequiredDialog } from '../../src/components/views/models/preset-editor/ParallelBusRequiredDialog';
import type { Pedal } from '../../src/components/views/models/virtual-stack/types';
import '../../src/index.css';

const pedal = (name: string, color: string, loopId: string): Pedal => ({
  id: loopId, name, color, loopId, type: 'hardware-loop', shape: 'rounded', active: true,
});
const slotsA = [pedal('Tube Screamer', '#297b54', 'L3'), pedal('Rat', '#635270', 'L4'), pedal('Space Echo', '#2e6574', 'L5')];
const fixedSlots = [pedal('Fixed Stereo Slot', '#34465b', 'L6'), pedal('Fixed Stereo Slot', '#34465b', 'L7')];
const noop = () => {};

function PresetBusHarness() {
  const containerRef = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState<PathBMode>('choose');
  const [showExplanation, setShowExplanation] = useState(false);
  return <main className="relative h-screen w-screen bg-[#111111] text-white">
    <header className="flex h-20 items-center justify-center border-b border-white/10 bg-[#303030] text-3xl font-bold">Parallel playground</header>
    <PresetSignalCanvas
      containerRef={containerRef} slotsA={slotsA} slotsB={[]} fixedSlots={fixedSlots}
      activePointerDrag={null} onPointerDragStart={noop} hasSelectedLoop={false}
      onRemoveBusASlot={noop} onRemoveBusBSlot={noop} onToggleBypassBusASlot={noop}
      onToggleBypassBusBSlot={noop} onToggleBypassFixedSlot={noop} onOpenDrawer={noop} onSlotActivate={noop}
      busInputRouting={{ A: 1, B: 1 }} busOutputRouting={{ A: 'MIX', B: 'MIX' }}
      pathBMode={mode} onAddParallelBus={() => setMode('parallel')} onRemoveParallelBus={() => setMode('choose')}
      onPathBModeChange={setMode}
      onCycleBusInput={noop} onCycleOutput={() => setShowExplanation(mode === 'choose')} onSwapOutputs={noop} onOpenMixer={noop}
      fixedLoopsStereo={false}
      virtualLoop1Enabled={false} virtualLoop2Enabled={false} virtualLoop1Stack={[]} virtualLoop2Stack={[]}
      onOpenVirtualLoop1={noop} onOpenVirtualLoop2={noop}
    />
    <ParallelBusRequiredDialog open={showExplanation} onClose={() => setShowExplanation(false)} reason="outputs" />
  </main>;
}

createRoot(document.getElementById('root')!).render(<PresetBusHarness />);
