import { createRoot } from 'react-dom/client';
import { PresetSlotBoard } from '../../src/components/views/models/presets/PresetSlotBoard';
import '../../src/index.css';

const slots = [
  { id: 1, name: 'A Very Long Preset Name', tag: 'Rock, Lead, Ambient, A long preset tag that needs to travel slowly across the available slot width', description: '', color: '#826AED' },
  { id: 2, name: 'Short', tag: 'Rock', description: '', color: '#826AED' },
  ...[3, 4, 5].map(id => ({ id, name: `Preset ${id}`, description: '', color: '#826AED' })),
];

createRoot(document.getElementById('root')!).render(
  <div style={{ height: '500px', display: 'flex', flexDirection: 'column' }}><PresetSlotBoard slots={slots} deletedSlots={new Set()} activeSlotId={null} onSelectSlot={id => { document.body.dataset.selected = String(id); }} /></div>,
);
