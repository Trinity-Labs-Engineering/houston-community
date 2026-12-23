import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { OnScreenKeyboard } from '@artemis-os/on-screen-keyboard';
import { NameEntryModal } from '../../src/components/views/models/manager/managerBrowser';
import { PresetSlotBoard } from '../../src/components/views/models/presets/PresetSlotBoard';
import '../../src/index.css';

function Harness() {
  const [open, setOpen] = useState(true);
  const [tag, setTag] = useState('');
  const slots = [1, 2, 3, 4, 5].map(id => ({ id, name: `Preset ${id}`, tag: id === 1 ? tag : '', description: '', color: '#826AED' }));
  return <>
    <div style={{ height: '500px', display: 'flex', flexDirection: 'column' }}><PresetSlotBoard slots={slots} deletedSlots={new Set()} activeSlotId={null} onSelectSlot={() => {}} /></div>
    <NameEntryModal open={open} title="Create Preset" subtitle="" nameLabel="Preset Name" confirmLabel="Create" initialName="New Preset" tagLabel="Tag"
      onClose={() => setOpen(false)} onConfirm={value => { setTag(value.tag); setOpen(false); }} />
    <OnScreenKeyboard />
  </>;
}
createRoot(document.getElementById('root')!).render(<Harness />);
