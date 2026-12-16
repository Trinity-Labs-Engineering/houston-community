import { ChoiceStepper } from '../../ChoiceStepper';
import { useState } from 'react';
import { Check, ExternalLink, Folder, Pencil, Plus, Search, Star, Trash2 } from 'lucide-react';
import { connectHoustonApi } from '../../lib/houstonApi';
import { MIDI_LIBRARY_CHANGED, useMidiLibrary, type MidiFunction, type MidiLibraryDevice } from '../../lib/midiLibrary';
import { MidiPage, midiButtonClass, midiInputClass, type MidiPageNavigation } from './models/midi/MidiPage';

function newFunction(): MidiFunction {
  return { id: `local-${crypto.randomUUID()}`, type: 'cc', name: 'New function', displayName: 'New function',
    controller: 0, min: 0, max: 127, usage: '', description: '', section: 'Custom', supported: true, local: true };
}

function metadataLabel(value?: string) {
  return value?.replaceAll('_', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function externalUrl(value?: string) {
  if (!value) return '';
  return /^https?:\/\//i.test(value) ? value : `https://${value}`;
}

export function MidiLibrarian({ onSelect, ...navigation }: MidiPageNavigation & { onSelect?: (device: MidiLibraryDevice) => void }) {
  const { devices, error: loadError, loading } = useMidiLibrary();
  const [query, setQuery] = useState('');
  const [manufacturer, setManufacturer] = useState<string | null>(null);
  const [favouritesOnly, setFavouritesOnly] = useState(false);
  const [editing, setEditing] = useState<MidiLibraryDevice | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [functionQuery, setFunctionQuery] = useState('');
  const [selectedFunction, setSelectedFunction] = useState<string | null>(null);
  const available = devices.filter((device) => !favouritesOnly || device.favourite);
  const manufacturers = [...new Set(available.map((device) => device.manufacturer))].sort((a, b) => a.localeCompare(b));
  const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const shown = available.filter((device) => (!manufacturer || query || device.manufacturer === manufacturer)
    && words.every((word) => `${device.manufacturer} ${device.name}`.toLowerCase().includes(word)))
    .sort((a, b) => a.manufacturer.localeCompare(b.manufacturer) || a.name.localeCompare(b.name));
  const updateFunction = (id: string, patch: Partial<MidiFunction>) => setEditing((current) => current ? {
    ...current, functions: current.functions?.map((fn) => fn.id === id ? { ...fn, ...patch } : fn),
  } : current);
  const open = async (device: MidiLibraryDevice) => {
    setBusy(true); setError('');
    try {
      const response = await (await connectHoustonApi()).getMidiLibraryDevice(device.id);
      if (!response.ok || !response.midiDevice) throw new Error(response.error || 'Could not open device');
      setEditing(response.midiDevice); setFunctionQuery(''); setSelectedFunction(null);
    } catch (reason) { setError(String(reason)); } finally { setBusy(false); }
  };
  const favourite = async (device: MidiLibraryDevice) => {
    setBusy(true); setError('');
    try {
      const response = await (await connectHoustonApi()).favouriteMidiLibraryDevice(device.id, !device.favourite);
      if (!response.ok) throw new Error(response.error || 'Could not save favourite');
      window.dispatchEvent(new Event(MIDI_LIBRARY_CHANGED));
    } catch (reason) { setError(String(reason)); } finally { setBusy(false); }
  };
  const save = async () => {
    if (!editing) return;
    setBusy(true); setError('');
    try {
      if (!editing.name.trim() || !editing.manufacturer.trim()) throw new Error('Enter a manufacturer and device name.');
      for (const fn of editing.functions ?? []) {
        if (!fn.name.trim() || !fn.displayName.trim()) throw new Error('Every function needs a name and display name.');
        if (!fn.local) continue;
        const number = fn.type === 'pc' ? fn.program : fn.controller;
        if (!Number.isInteger(number) || number! < 0 || number! > 127 || !Number.isInteger(fn.min)
          || !Number.isInteger(fn.max) || fn.min < 0 || fn.max > 127 || fn.min > fn.max)
          throw new Error('CC, program and range values must be 0–127; minimum must not exceed maximum.');
      }
      const response = await (await connectHoustonApi()).saveMidiLibraryDevice(editing);
      if (!response.ok) throw new Error(response.error || 'Could not save device');
      window.dispatchEvent(new Event(MIDI_LIBRARY_CHANGED));
      setEditing(null);
    } catch (reason) { setError(String(reason)); } finally { setBusy(false); }
  };
  const back = () => {
    if (editing) { setEditing(null); setError(''); }
    else if (manufacturer) setManufacturer(null);
    else navigation.onBack();
  };
  const activeFunction = editing?.functions?.find((fn) => fn.id === selectedFunction);
  const setup = editing ? [
    ['MIDI input', editing.midiIn], ['MIDI thru', editing.midiThru], ['MIDI clock', editing.midiClock],
    ['Phantom power', editing.phantomPower], ['Device type', metadataLabel(editing.deviceType)],
  ].filter((row): row is [string, string] => Boolean(row[1])) : [];
  return <MidiPage {...navigation} onBack={back} title={editing ? editing.name || 'New MIDI Device' : 'MIDI Librarian'} actions={editing ? [
    { key: 'save', icon: Check, label: 'Save Device', onClick: () => void save(), disabled: busy, quickActionColor: '#22C55E' },
    { key: 'add-function', icon: Plus, label: 'Add Function', onClick: () => {
      const fn = newFunction(); setEditing({ ...editing, functions: [...(editing.functions ?? []), fn] }); setSelectedFunction(fn.id);
    }, disabled: busy, quickActionColor: '#F15025' },
  ] : [
    { key: 'favourites', icon: Star, label: 'Favourites Only', active: favouritesOnly, onClick: () => setFavouritesOnly(!favouritesOnly), quickActionColor: '#FACC15' },
    { key: 'add-device', icon: Plus, label: 'New MIDI Device', onClick: () => { setEditing({ id: '', manufacturer: '', name: '', favourite: true, functions: [], local: true }); setError(''); }, quickActionColor: '#F15025' },
  ]}>
    {(error || loadError) && <p role="alert" className="mb-3 text-red-300">{error || loadError}</p>}
    {editing ? <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3">
        <label>Manufacturer<input aria-label="Manufacturer" disabled={!editing.local} className={midiInputClass} value={editing.manufacturer} onChange={(e) => setEditing({ ...editing, manufacturer: e.target.value })} /></label>
        <label>Device Name<input aria-label="Device Name" disabled={!editing.local} className={midiInputClass} value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} /></label>
      </div>
      {!editing.local && (setup.length > 0 || editing.channelInstructions || editing.programChangeDescription || editing.midiMapping || editing.instructions || editing.description || editing.url) && <section className="rounded-2xl border border-white/15 bg-white/5 p-4 space-y-3" aria-label="OpenMIDI device details">
        <div className="flex items-center justify-between gap-3"><h3 className="text-lg font-semibold">Device Setup</h3>{editing.url && <a className="flex items-center gap-2 text-[#F15025] hover:underline" href={externalUrl(editing.url)} target="_blank" rel="noreferrer">Manual <ExternalLink className="h-4 w-4" /></a>}</div>
        {setup.length > 0 && <dl className="grid grid-cols-2 gap-x-4 gap-y-2 lg:grid-cols-3">{setup.map(([label, value]) => <div key={label}><dt className="text-xs uppercase tracking-wide text-white/45">{label}</dt><dd>{value}</dd></div>)}</dl>}
        {editing.description && <p className="whitespace-pre-wrap text-sm text-white/75">{editing.description}</p>}
        {editing.instructions && <p className="whitespace-pre-wrap text-sm text-white/75"><span className="font-semibold text-white">Instructions: </span>{editing.instructions}</p>}
        {editing.channelInstructions && <p className="whitespace-pre-wrap text-sm text-white/75"><span className="font-semibold text-white">MIDI Channel: </span>{editing.channelInstructions}</p>}
        {editing.midiMapping && <p className="whitespace-pre-wrap text-sm text-white/75"><span className="font-semibold text-white">MIDI Mapping: </span>{editing.midiMapping}</p>}
        {editing.programChangeDescription && <p className="whitespace-pre-wrap text-sm text-white/75"><span className="font-semibold text-white">Program Changes: </span>{editing.programChangeDescription}</p>}
      </section>}
      <input aria-label="Search functions" placeholder="Search functions" className={midiInputClass} value={functionQuery} onChange={(e) => setFunctionQuery(e.target.value)} />
      {activeFunction && <div className="rounded-2xl border border-[#F15025]/60 bg-black/30 p-4 space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <label>Function Name<input aria-label="Function Name" disabled={!activeFunction.local} className={midiInputClass} value={activeFunction.name} onChange={(e) => updateFunction(activeFunction.id, { name: e.target.value })} /></label>
          <label>Display Name<input aria-label="Display Name" className={midiInputClass} value={activeFunction.displayName} maxLength={48} onChange={(e) => updateFunction(activeFunction.id, { displayName: e.target.value })} /></label>
        </div>
        {activeFunction.supported && <div className="grid grid-cols-4 gap-3">
          <div>Type<ChoiceStepper label="Function Type" disabled={!activeFunction.local} value={activeFunction.type} onChange={value => updateFunction(activeFunction.id, { type: value as 'cc' | 'pc', controller: 0, program: 0 })}
            options={[{ value: 'cc', label: 'CC' }, { value: 'pc', label: 'PC' }]} /></div>
          <label>{activeFunction.type === 'pc' ? 'Program' : 'Controller'}<input aria-label="Function number" disabled={!activeFunction.local} inputMode="numeric" data-osk-mode="numpad" className={midiInputClass} value={activeFunction.type === 'pc' ? activeFunction.program ?? 0 : activeFunction.controller ?? 0} onChange={(e) => updateFunction(activeFunction.id, { [activeFunction.type === 'pc' ? 'program' : 'controller']: Number(e.target.value) })} /></label>
          {(['min', 'max'] as const).map((key) => <label key={key}>{key === 'min' ? 'Minimum' : 'Maximum'}<input aria-label={key} disabled={!activeFunction.local} inputMode="numeric" data-osk-mode="numpad" className={midiInputClass} value={activeFunction[key]} onChange={(e) => updateFunction(activeFunction.id, { [key]: Number(e.target.value) })} /></label>)}
        </div>}
        {activeFunction.local && <label className="block">Value names (e.g. 0-63: Off; 64-127: On)<input aria-label="Value names" className={midiInputClass} value={activeFunction.usage} onChange={(e) => updateFunction(activeFunction.id, { usage: e.target.value })} /></label>}
        <label className="block">Description<input aria-label="Function description" disabled={!activeFunction.local} className={midiInputClass} value={activeFunction.description} onChange={(e) => updateFunction(activeFunction.id, { description: e.target.value })} /></label>
        <div className="flex gap-3"><button className={midiButtonClass} onClick={() => setSelectedFunction(null)}>Done Editing Function</button>
          {activeFunction.local && <button className={midiButtonClass} onClick={() => { setEditing({ ...editing, functions: editing.functions?.filter((fn) => fn.id !== activeFunction.id) }); setSelectedFunction(null); }}><Trash2 />Remove Function</button>}</div>
      </div>}
      <div className="grid grid-cols-2 gap-3">{(editing.functions ?? []).filter((fn) => `${fn.name} ${fn.displayName} ${fn.section} ${fn.description} ${fn.controller ?? fn.program ?? ''}`.toLowerCase().includes(functionQuery.toLowerCase())).map((fn) => <button key={fn.id} className={`${midiButtonClass} !justify-start text-left`} onClick={() => setSelectedFunction(fn.id)}>
        <Pencil className="h-5 w-5 shrink-0" /><span className="min-w-0"><span className="block">{fn.displayName || fn.name}</span><span className="text-sm text-white/50">{fn.section} · {fn.type.toUpperCase()} {fn.controller ?? fn.program ?? ''}{!fn.supported ? ' · Reference Only' : ''}</span></span>
      </button>)}</div>
      {!editing.functions?.length && <p className="text-white/60">Use + to add your first function.</p>}
    </div> : <>
      <div className="mb-4 flex items-center gap-3"><Search className="shrink-0" /><input aria-label="Search MIDI devices" placeholder="Search manufacturer or device" className={midiInputClass} value={query} onChange={(e) => setQuery(e.target.value)} /></div>
      {manufacturer && !query && <button className={`${midiButtonClass} mb-4`} onClick={() => setManufacturer(null)}>All Manufacturers / {manufacturer}</button>}
      {loading ? <p>Loading MIDI library…</p> : !query && !manufacturer && !favouritesOnly ? <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">{manufacturers.map((name) => <button className={`${midiButtonClass} !min-h-16 !justify-start`} key={name} onClick={() => setManufacturer(name)}><Folder className="h-7 w-7 shrink-0 text-[#F15025]" />{name}</button>)}</div> : <div className="grid grid-cols-2 gap-4 lg:grid-cols-3">{shown.map((device) => <article key={device.id} className="overflow-hidden rounded-2xl border border-white/15 bg-white/5">
        <button className="flex min-h-32 w-full flex-col items-start justify-center gap-2 p-4 text-left hover:bg-white/5" onClick={() => onSelect ? onSelect(device) : void open(device)} disabled={busy} aria-label={onSelect ? `Link ${device.name}` : `Open ${device.name}`}><span className="text-sm text-white/50">{device.manufacturer}</span><span className="text-2xl font-semibold">{device.name}</span><span className="text-sm text-white/50">{device.functionCount ?? 0} mappings{device.deviceType ? ` · ${metadataLabel(device.deviceType)}` : ''}</span></button>
        <div className="grid grid-cols-2 border-t border-white/15"><button className="flex h-14 items-center justify-center hover:bg-white/10" aria-label={`Edit ${device.name}`} onClick={() => void open(device)} disabled={busy}><Pencil /></button><button className="flex h-14 items-center justify-center border-l border-white/15 hover:bg-white/10" aria-label={`Favourite ${device.name}`} aria-pressed={device.favourite} onClick={() => void favourite(device)} disabled={busy}><Star className={device.favourite ? 'fill-yellow-400 text-yellow-400' : ''} /></button></div>
      </article>)}</div>}
      {!loading && (query || manufacturer || favouritesOnly) && !shown.length && <p className="p-10 text-center text-white/60">No matching devices. Use + to create a local device.</p>}
      <p className="mt-5 text-sm text-white/45"><a href="https://github.com/Morningstar-Engineering/openmidi" target="_blank" rel="noreferrer">OpenMIDI by Morningstar Engineering</a> · Apache-2.0. Local edits stay on this Artemis. User-defined CC assignments are reference only.</p>
    </>}
  </MidiPage>;
}
