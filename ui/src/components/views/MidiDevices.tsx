import { ChoiceStepper } from '../../ChoiceStepper';
import { lazy, Suspense, useEffect, useState } from 'react';
import { Library, Plus, Trash2 } from 'lucide-react';
import { loadMyPedalboardState, loadMyPedalboardStateFromApi, saveMyPedalboardStateToApi, type MyPedalboardNumber, type StoredMyPedalboardState, type StoredPedal } from '../../lib/myPedalboardStorage';
import { MIDI_DEVICES_CHANGED, type LinkedMidiDevice, type MidiLibraryDevice } from '../../lib/midiLibrary';
const MidiLibrarian = lazy(() => import('./MidiLibrarian').then(module => ({ default: module.MidiLibrarian })));
import { MidiPage, midiButtonClass, midiInputClass, type MidiPageNavigation } from './models/midi/MidiPage';

export function MidiDevices({ boardNumber, initialLibraryOpen = false, ...navigation }: MidiPageNavigation & { boardNumber: MyPedalboardNumber; initialLibraryOpen?: boolean }) {
  const [state, setState] = useState<StoredMyPedalboardState | null>(() => loadMyPedalboardState(boardNumber));
  const [ready, setReady] = useState(false);
  const [libraryTarget, setLibraryTarget] = useState<string | 'new' | null>(initialLibraryOpen ? 'new' : null);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    void loadMyPedalboardStateFromApi(boardNumber).then((loaded) => { if (live) { if (loaded) setState(loaded); setReady(true); } });
    return () => { live = false; };
  }, [boardNumber]);
  const devices = state?.midiDevices ?? [];
  const persist = async (next: StoredMyPedalboardState) => {
    if ((next.midiDevices ?? []).some((device) => !device.name.trim())) { setError('Enter a name for every MIDI device.'); return; }
    setState(next); setBusy(true); setError(''); setStatus('');
    try {
      await saveMyPedalboardStateToApi(next, { progressIntent: 'background' }, boardNumber);
      setStatus('Saved');
    } catch (reason) { setError(String(reason)); }
    finally {
      // Awaited saves retain a local draft on transport errors; keep the mounted
      // board editor in sync so its next autosave cannot overwrite that draft.
      window.dispatchEvent(new CustomEvent(MIDI_DEVICES_CHANGED, { detail: { boardNumber } }));
      setBusy(false);
    }
  };
  const update = (id: string, patch: Partial<LinkedMidiDevice>) => {
    if (!state) return;
    const next = devices.map((device) => device.id === id ? { ...device, ...patch } : device);
    if (next.some((device, index) => next.some((other, otherIndex) => index !== otherIndex && device.channel === other.channel && device.port === other.port))) {
      setError('This MIDI channel already has a device. Choose a free channel.'); return;
    }
    // Linking a physical pedal explicitly elects it MIDI capable, independent of its user-given name.
    const updated = next.find((device) => device.id === id);
    const mapPedal = (pedal: StoredPedal | null) => pedal && updated?.pedalId === pedal.id
      ? { ...pedal, midiCapable: true, midiLibraryId: updated.libraryId } : pedal;
    void persist({ ...state, midiDevices: next, library: state.library.map((pedal) => mapPedal(pedal)!), slots: state.slots.map(mapPedal), fixedSlots: state.fixedSlots.map(mapPedal) });
  };
  const add = (libraryDevice?: MidiLibraryDevice) => {
    if (!state) return;
    const channel = Array.from({ length: 16 }, (_, i) => i + 1).find((n) => !devices.some((device) => device.channel === n && device.port === 'din'));
    if (!channel) { setError('All 16 MIDI output channels are assigned.'); return; }
    const device: LinkedMidiDevice = { id: crypto.randomUUID(), name: libraryDevice?.name ?? 'MIDI device', channel, libraryId: libraryDevice?.id, port: 'din' };
    void persist({ ...state, midiDevices: [...devices, device] });
  };
  const chooseLibrary = (device: MidiLibraryDevice) => {
    if (libraryTarget === 'new') add(device);
    else if (libraryTarget) update(libraryTarget, { libraryId: device.id, name: device.name });
    setLibraryTarget(null);
  };
  return <>
    <MidiPage {...navigation} title={`MIDI Devices · Board ${boardNumber}`} actions={[
      { key: 'library', icon: Library, label: 'MIDI Librarian', quickActionColor: '#ef4444', onClick: () => setLibraryTarget('new'), disabled: !ready || busy },
      { key: 'manual', icon: Plus, label: 'Add Unnamed MIDI Device', quickActionColor: '#F15025', onClick: () => add(), disabled: !ready || busy },
    ]}>
      {error && <p role="alert" className="mb-3 text-red-300">{error}</p>}
      <div role="status" className="mb-3 text-green-300">{busy ? 'Saving…' : status}</div>
      {!ready ? <p>Loading board…</p> : <div className="space-y-4">{devices.map((device) => <fieldset key={device.id} disabled={busy} className="rounded-2xl border border-white/15 bg-white/5 p-4">
        <div className="grid grid-cols-[minmax(0,2fr)_minmax(8rem,1fr)_minmax(0,2fr)_3.5rem] items-end gap-3">
          <label>Device Name<input className={midiInputClass} aria-label={`Device name channel ${device.channel}`} value={device.name} onChange={(e) => setState(state ? { ...state, midiDevices: devices.map((entry) => entry.id === device.id ? { ...entry, name: e.target.value } : entry) } : state)} onBlur={() => { if (state) void persist(state); }} /></label>
          <div>Channel<ChoiceStepper label={`Channel for ${device.name}`} value={String(device.channel)} onChange={value => update(device.id, { channel: Number(value) })}
            options={Array.from({ length: 16 }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }))} /></div>
          <div>Physical Pedal<ChoiceStepper label={`Physical Pedal for ${device.name}`} value={device.pedalId ?? ''} onChange={value => update(device.id, { pedalId: value || undefined })}
            options={[{ value: '', label: 'External Device / No Loop' }, ...(state?.library ?? []).map(pedal => ({ value: pedal.id, label: pedal.name }))]} /></div>
          <button className={midiButtonClass} aria-label={`Unlink ${device.name}`} onClick={() => state && void persist({ ...state, midiDevices: devices.filter((entry) => entry.id !== device.id) })}><Trash2 className="text-red-300" /></button>
        </div>
        <div className="mt-3 flex items-center justify-between gap-3"><span className="text-white/55">{device.port === 'bluetooth' ? 'Unavailable Port' : 'Artemis MIDI Out'}{device.libraryId ? ' · Library linked' : ' · Manual numbers'}</span><button className={midiButtonClass} onClick={() => setLibraryTarget(device.id)}><Library className="text-red-400" />{device.libraryId ? 'Change Library Device' : 'Choose Library Device'}</button></div>
      </fieldset>)}</div>}
      {ready && !devices.length && <section className="flex min-h-[22rem] flex-col items-center justify-center rounded-[2rem] border border-[#F15025]/35 bg-gradient-to-br from-[#F15025]/14 via-white/[0.045] to-transparent px-6 py-14 text-center shadow-[inset_0_1px_0_rgba(255,255,255,0.1),0_20px_60px_rgba(0,0,0,0.18)] md:min-h-[28rem] md:px-12" aria-labelledby="midi-devices-empty-title">
        <div className="flex h-20 w-20 items-center justify-center rounded-3xl border border-[#F15025]/40 bg-[#F15025]/15 shadow-[0_0_35px_rgba(241,80,37,0.18)] md:h-24 md:w-24">
          <Library className="h-10 w-10 text-[#ff9a76] md:h-12 md:w-12" aria-hidden="true" />
        </div>
        <h2 id="midi-devices-empty-title" className="mt-7 text-3xl font-black tracking-tight text-white md:text-5xl">No MIDI Devices Yet</h2>
        <p className="mx-auto mt-4 max-w-2xl text-lg leading-relaxed text-white/75 md:text-2xl">Add your first device to start sending MIDI from this pedalboard.</p>
        <p className="mt-6 max-w-xl text-base leading-relaxed text-white/50 md:text-lg">Choose <span className="font-semibold text-[#ff9a76]">MIDI Librarian</span> to browse named devices, or use <span className="font-semibold text-white/75">+</span> to enter a custom name.</p>
      </section>}
    </MidiPage>
    {libraryTarget && ready && <Suspense fallback={<div role="status">Loading MIDI librarian…</div>}><MidiLibrarian {...navigation} onBack={() => setLibraryTarget(null)} onSelect={chooseLibrary} /></Suspense>}
  </>;
}
