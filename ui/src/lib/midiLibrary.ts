import { useEffect, useState } from 'react';
import { connectHoustonApi } from './houstonApi';

export interface MidiFunction {
  id: string;
  type: 'cc' | 'pc' | 'nrpn' | 'note';
  name: string;
  displayName: string;
  controller?: number;
  program?: number;
  min: number;
  max: number;
  defaultValue?: number;
  usage: string;
  description: string;
  section: string;
  supported: boolean;
  local?: boolean;
  [key: string]: unknown;
}
export interface MidiLibraryDevice {
  id: string;
  manufacturer: string;
  name: string;
  favourite: boolean;
  source?: 'openmidi' | 'local';
  sourcePath?: string;
  deviceType?: string;
  midiIn?: string;
  midiThru?: string;
  midiClock?: string;
  phantomPower?: string;
  channelInstructions?: string;
  programChangeDescription?: string;
  midiMapping?: string;
  instructions?: string;
  description?: string;
  url?: string;
  local?: boolean;
  functionCount?: number;
  functions?: MidiFunction[];
}
export interface LinkedMidiDevice {
  id: string;
  name: string;
  channel: number;
  libraryId?: string;
  pedalId?: string;
  port: 'din' | 'bluetooth';
}
export const MIDI_LIBRARY_CHANGED = 'houston:midi-library-changed';
export const MIDI_DEVICES_CHANGED = 'houston:midi-devices-changed';

export function normaliseLinkedMidiDevices(value: unknown): LinkedMidiDevice[] {
  if (!Array.isArray(value)) return [];
  return value.filter((row) => row && typeof row.id === 'string' && typeof row.name === 'string'
    && Number.isInteger(row.channel) && row.channel >= 1 && row.channel <= 16)
    .map((row) => ({ ...row, port: row.port === 'bluetooth' ? 'bluetooth' : 'din' }));
}

export function useMidiLibrary() {
  const [devices, setDevices] = useState<MidiLibraryDevice[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let live = true;
    const reload = async () => {
      try {
        const response = await (await connectHoustonApi()).listMidiLibrary();
        if (!live) return;
        if (!response.ok) throw new Error(response.error || 'Could not load MIDI library');
        setDevices(response.midiDevices ?? []);
        setError('');
      } catch (reason) { if (live) setError(String(reason)); }
      finally { if (live) setLoading(false); }
    };
    void reload();
    window.addEventListener(MIDI_LIBRARY_CHANGED, reload);
    return () => { live = false; window.removeEventListener(MIDI_LIBRARY_CHANGED, reload); };
  }, []);
  return { devices, error, loading };
}

/** Expand upstream usage notation, retaining individual values for continuous ranges. */
export function midiValueOptions(fn?: MidiFunction): { value: string; label: string }[] {
  const min = Math.max(0, fn?.min ?? 0), max = Math.min(127, fn?.max ?? 127);
  const labels = new Map<number, string>();
  for (const part of (fn?.usage ?? '').split(';')) {
    const match = part.trim().match(/^(\d+)\s*(?:([-~])\s*(\d+))?\s*:\s*(.+)$/);
    if (!match) continue;
    const low = Number(match[1]), high = Number(match[3] ?? match[1]);
    for (let n = Math.max(min, low); n <= Math.min(max, high); n++) {
      labels.set(n, match[2] === '~' ? `${match[4]} · ${n}` : match[4]);
    }
  }
  // Equivalent switch ranges need only one choice; keep continuous values and unmapped numbers.
  const options: { value: string; label: string }[] = [];
  let previous = '';
  for (let value = min; value <= max; value++) {
    const label = labels.get(value) ?? String(value);
    if (label !== previous) options.push({ value: String(value), label });
    previous = label;
  }
  return options;
}
export function midiValueLabel(fn: MidiFunction | undefined, value: string): string {
  const numeric = Number(value);
  for (const part of (fn?.usage ?? '').split(';')) {
    const match = part.trim().match(/^(\d+)\s*(?:([-~])\s*(\d+))?\s*:\s*(.+)$/);
    if (match && numeric >= Number(match[1]) && numeric <= Number(match[3] ?? match[1]))
      return match[2] === '~' ? `${match[4]} · ${value}` : match[4];
  }
  return value;
}
