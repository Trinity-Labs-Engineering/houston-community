import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { OnScreenKeyboard } from '@artemis-os/on-screen-keyboard';
import { Library } from 'lucide-react';
import { MidiDevices } from '../../src/components/views/MidiDevices';
import { MidiClockPage } from '../../src/components/views/MidiClockPage';
import type { MidiMapEntry } from '../../src/lib/houstonApi';
import { MidiEditor } from '../../src/components/views/MidiEditor';
import { PedalboardEditor } from '../../src/components/views/PedalboardEditor';
import { TopNavigationBar } from '../../src/components/views/models/navigation/TopNavigationBar';
import { MidiPage } from '../../src/components/views/models/midi/MidiPage';
import type { MidiLibraryDevice } from '../../src/lib/midiLibrary';
import '../../src/index.css';

const pedal = { id: 'helix-pedal', name: 'My Helix', type: 'multi', color: '#2563EB', active: false, knobs: [] };
let state = { library: [pedal], slots: [pedal, null, null, null, null], fixedSlots: [null, null], midiDevices: [] };
let boards: any[] = [];
const devices: MidiLibraryDevice[] = [{ id: 'helix', manufacturer: 'Line 6', name: 'Helix LT', favourite: false, functionCount: 2, functions: [
  { id: 'snapshot', type: 'cc', controller: 69, name: 'Snapshot Select', displayName: 'Snapshot Select', min: 0, max: 127, defaultValue: 0, supported: true, usage: '0: Snapshot 1; 1: Snapshot 2; 2: Snapshot 3; 3: Snapshot 4', description: 'Selects a snapshot', section: 'Banks and presets' },
  { id: 'switch', type: 'cc', controller: 64, name: 'Footswitch', displayName: 'Footswitch', min: 0, max: 127, supported: true, usage: '0-63: Off; 64-127: On', description: '', section: 'Footswitches' },
] }, { id: 'other', manufacturer: 'Other', name: 'Other Device', favourite: false, functionCount: 0, functions: [] }];
if (new URLSearchParams(window.location.search).has('assignment-pages')) {
  devices[0].favourite = true;
  devices[1].favourite = true;
  devices.push(
    { id: 'third', manufacturer: 'Test', name: 'Third Device', favourite: true },
    { id: 'fourth', manufacturer: 'Test', name: 'Fourth Device', favourite: true },
    { id: 'fifth', manufacturer: 'Test', name: 'Fifth Device', favourite: true },
  );
  Object.assign(state, { midiDevices: [
    { id: 'a', name: 'Helix LT', libraryId: 'helix', channel: 13, port: 'din' },
    { id: 'b', name: 'Other Device', libraryId: 'other', channel: 2, port: 'din' },
    { id: 'c', name: 'Third Device', libraryId: 'third', channel: 7, port: 'din' },
  ] });
}
const query = new URLSearchParams(location.search);
const clockCalls: Array<{ method: string; bpm?: number }> = [];
let clockOutput = { running: false, bpm: 120, ticksSent: 0, droppedTicks: 0, sendErrors: 0, lastError: '' };
const clockHarness = { calls: clockCalls, failNext: false };
(window as any).__midiHarness = clockHarness;
const longMap: MidiMapEntry[] = [
  ...Array.from({ length: 128 }, (_, value): MidiMapEntry => ({ messageType: 'cc', controller: 0, value, action: 'set_selected_parameter', label: `Set Currently Selected Parameter To ${value}/127` })),
  ...Array.from({ length: 64 }, (_, index): MidiMapEntry => ({ messageType: 'cc', controller: index + 1, value: 127, label: `Control ${index + 1}: a detailed mapping description for the selected effect` })),
  ...Array.from({ length: 64 }, (_, program): MidiMapEntry => ({ messageType: 'pc', program, label: `Program ${program}: a detailed preset name for stage performance` })),
];
const api = {
  subscribeMidiEvents: (listener: (event: any) => void) => {
    const emit = () => listener({ kind: 'clock', source: 'system-clock', status: 248, bytes: [248], fields: { bpm: 120 }, timestamp: performance.now() / 1000 });
    emit();
    const timer = window.setInterval(emit, 200);
    return () => clearInterval(timer);
  },
  getMidiClockOutputStatus: async () => ({ ok: true, midiClock: clockOutput }),
  startMidiClockOutput: async (bpm: number) => {
    clockCalls.push({ method: 'start', bpm });
    if (clockHarness.failNext) { clockHarness.failNext = false; return { ok: false, error: 'Preview MIDI output unavailable. Try again.' }; }
    clockOutput = { ...clockOutput, running: true, bpm };
    return { ok: true, midiClock: clockOutput };
  },
  stopMidiClockOutput: async () => {
    clockCalls.push({ method: 'stop' });
    clockOutput = { ...clockOutput, running: false };
    return { ok: true, midiClock: clockOutput };
  },
  subscribeFootswitchEvents: () => () => undefined,
  subscribeRuntimeEvents: () => () => undefined,
  loadBoardLibrary: async () => ({ ok: true, boards }),
  saveBoardLibrary: async (next: any[]) => { boards = next; return { ok: true }; },
  loadMyPedalboardState: async () => ({ ok: true, pedalboardState: state }),
  saveMyPedalboardState: async (next: any) => { state = next; return { ok: true }; },
  listMidiLibrary: async () => ({ ok: true, midiDevices: devices }),
  getMidiLibraryDevice: async (id: string) => ({ ok: true, midiDevice: devices.find((device) => device.id === id) }),
  saveMidiLibraryDevice: async (device: MidiLibraryDevice) => {
    const saved = { ...device, id: device.id || 'local-new', functionCount: device.functions?.length ?? 0 };
    const index = devices.findIndex((entry) => entry.id === saved.id);
    if (index >= 0) devices[index] = saved; else devices.push(saved);
    return { ok: true, midiDevice: saved };
  },
  favouriteMidiLibraryDevice: async (id: string, favourite: boolean) => { const device = devices.find((entry) => entry.id === id)!; device.favourite = favourite; return { ok: true, midiDevice: device }; },
  sendPresetMidi: async (preset: any) => { (window as any).lastMidiSend = preset.midi.midi_out; return { ok: true, midi: { dryRun: true } }; },
};
window.__houstonApiState = { apiPromise: Promise.resolve(api as any) };
window.WebSocket = class { constructor() { throw new Error('MIDI test harness never connects to hardware'); } } as any;
window.localStorage.clear();
window.localStorage.setItem('figma-to-qml.pedalboard-storage-version', '2026-08-04-shared-real-pedal-library-v3');
window.localStorage.setItem('figma-to-qml.my-pedalboard-state', JSON.stringify(state));
function Harness() {
  const [page, setPage] = useState<'board' | 'devices' | 'send' | 'receive' | 'main' | 'clock'>(query.has('clock') ? 'clock' : new URLSearchParams(window.location.search).has('receive') ? 'receive' : new URLSearchParams(window.location.search).has('main') ? 'main' : 'board');
  const [libraryMode, setLibraryMode] = useState(false);
  const [midiInChannel, setMidiInChannel] = useState(1);
  const [midiInMode, setMidiInMode] = useState<'off' | 'receive' | 'thru'>('thru');
  const [initialLibraryOpen, setInitialLibraryOpen] = useState(false);
  return <div className="h-screen bg-[#141414] text-white">
    {query.has('keyboard') && <OnScreenKeyboard />}
    {query.has('touch-layout') && (page === 'receive' || page === 'clock') ? <>
      <TopNavigationBar currentView="midi" onViewChange={() => setPage('receive')} isTunerOpen={false} isMixerOpen={false} onMixerToggle={() => {}} showMidiBackButton onMidiBack={() => setPage('receive')} onMidiClockOpen={() => setPage('clock')} />
      <main style={{ height: 'calc(100dvh - 96px)', padding: '16px', paddingBottom: 'calc(16px + var(--osk-safe-area, 0px))', boxSizing: 'border-box' }}>
        {page === 'clock' ? <MidiClockPage /> : <MidiEditor initialSection="receive" midiInChannel={midiInChannel} onMidiInChannelChange={setMidiInChannel} midiInMode={midiInMode} onMidiInModeChange={setMidiInMode} midiMapEntries={longMap} />}
      </main>
    </> :
    page === 'receive' || page === 'main' ? <MidiPage title="MIDI" onBack={() => setPage('board')}><MidiEditor initialSection={page} midiInChannel={midiInChannel} onMidiInChannelChange={setMidiInChannel} midiInMode={midiInMode} onMidiInModeChange={setMidiInMode} midiMapEntries={[{ messageType: 'cc', controller: 12, value: 64, label: 'Toggle delay' }, { messageType: 'pc', program: 7, label: 'Load lead preset' }]} /></MidiPage> : page === 'devices' ? <MidiDevices boardNumber={1} initialLibraryOpen={initialLibraryOpen} onBack={() => setPage('board')} onSettings={() => setPage('board')} onJam={() => setPage('board')} /> : page === 'send'
      ? <MidiPage title="MIDI Send" onBack={() => setPage('board')} actions={[{ key: 'library', icon: Library, label: 'MIDI Library Mode', active: libraryMode, quickActionColor: '#ef4444', onClick: () => setLibraryMode(!libraryMode) }]}><MidiEditor initialSection="send" libraryMode={libraryMode} /></MidiPage>
      : <><TopNavigationBar currentView="pedalboard" onViewChange={(view) => { if (view === 'jam') setPage('send'); }} isTunerOpen={false} isMixerOpen={false} onMixerToggle={() => undefined} onMidiDevicesOpen={() => { setInitialLibraryOpen(false); setPage('devices'); }} />
        <div style={{ height: 'calc(100vh - 80px)', paddingBottom: 'var(--osk-safe-area, 0px)' }}><PedalboardEditor midiInChannel={midiInChannel} onMidiInChannelChange={setMidiInChannel} onOpenMidiLibrarian={() => { setInitialLibraryOpen(true); setPage('devices'); }} /></div>
</>}
  </div>;
}
createRoot(document.getElementById('root')!).render(<Harness />);
