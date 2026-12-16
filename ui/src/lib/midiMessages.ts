export interface MidiMessageRow {
  type?: 'cc' | 'pc';
  channel: string;
  controlChange: string;
  /** CC value or PC program; retained for compatibility with stored presets. */
  programChange: string;
  deviceId?: string;
  functionId?: string;
}
export function emptyMidiMessage(): MidiMessageRow { return { type: 'cc', channel: '', controlChange: '', programChange: '' }; }
export function midiCell(value: unknown, min: number, max: number): string {
  if (value === null || value === undefined || !/^\d+$/.test(String(value).trim())) return '';
  const number = Number(value);
  return Number.isInteger(number) && number >= min && number <= max ? String(number) : '';
}
export function readMidiMessage(value: unknown): MidiMessageRow {
  if (!value || typeof value !== 'object') return emptyMidiMessage();
  const row = value as Record<string, unknown>;
  const controller = midiCell(row.controlChange ?? row.control_change ?? row.cc, 0, 127);
  const type = row.type === 'pc' || row.type === 'cc' ? row.type : controller !== '' ? 'cc' : 'pc';
  return { type, channel: midiCell(row.channel ?? row.ch, 1, 16), controlChange: type === 'cc' ? controller : '',
    programChange: midiCell(row.programChange ?? row.program_change ?? row.value ?? row.program ?? row.pc, 0, 127),
    ...(typeof row.deviceId === 'string' ? { deviceId: row.deviceId } : {}),
    ...(typeof row.functionId === 'string' ? { functionId: row.functionId } : {}) };
}
export function normaliseMidiMessages(value: unknown): MidiMessageRow[] {
  const source = Array.isArray(value) ? value : value && typeof value === 'object'
    ? Array.isArray((value as any).messages) ? (value as any).messages : [value] : [];
  const result = source.map(readMidiMessage);
  while (result.length < 3) result.push(emptyMidiMessage());
  return result;
}
export function compactMidiMessages(messages: MidiMessageRow[]): string[] {
  return messages.flatMap((raw) => {
    const row = readMidiMessage(raw);
    if (row.channel === '' || row.programChange === '' || (row.type === 'cc' && row.controlChange === '')) return [];
    return [row.type === 'cc' ? `${row.channel},${row.controlChange},${row.programChange}` : `${row.channel},${row.programChange}`];
  });
}

/** Stored compact output is authoritative, including an intentionally empty list. */
export function midiMessagesFromPreset(source: Record<string, unknown>): MidiMessageRow[] {
  const midi = source.midi as Record<string, unknown> | undefined;
  const compact = midi?.midi_out ?? midi?.midiOut;
  if (Array.isArray(compact)) return normaliseMidiMessages(compact.flatMap((entry) => {
    if (entry && typeof entry === 'object') return [entry];
    if (typeof entry !== 'string') return [];
    const match = entry.trim().match(/^(?:(CC|PC):\s*)?(.*)$/i)!;
    const values = match[2].split(/[ ,]+/).filter(Boolean);
    if (values.length !== 2 && values.length !== 3) return [];
    const type = values.length === 3 ? 'cc' : 'pc';
    if (match[1] && match[1].toLowerCase() !== type) return [];
    return [{ type, channel: values[0], controlChange: type === 'cc' ? values[1] : '', programChange: values.at(-1) }];
  }));
  const metadata = source.metadata as Record<string, unknown> | undefined;
  const ui = metadata?.ui_state as Record<string, unknown> | undefined;
  return normaliseMidiMessages(ui?.midi_send_page ?? metadata?.midi_send_page ?? source.midi_send_page ?? midi);
}
