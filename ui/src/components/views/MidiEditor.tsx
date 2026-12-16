import { useEffect, useState } from 'react';
import './models/midi/midi.css';
import { ArrowDownLeft, ArrowUpRight, ChevronLeft, ChevronRight, Radio } from 'lucide-react';
import type { MidiMapEntry, MidiReceiveMode } from '../../lib/houstonApi';
import type { MidiMessageRow } from '../../lib/midiMessages';
import { MidiSendPage } from './MidiSendPage';
import { MidiClockPage } from './MidiClockPage';
export type { MidiMessageRow } from '../../lib/midiMessages';
export { MidiNumberInput } from './MidiNumberInput';
export type MidiSection = 'main' | 'send' | 'receive' | 'clock';
type MidiMappingType = 'pc' | 'cc';
const MIDI_RECEIVE_MODES: Array<{ value: MidiReceiveMode; label: string }> = [
  { value: 'off', label: 'Off' }, { value: 'receive', label: 'Receive' }, { value: 'thru', label: 'Thru' },
];
function clampMidiChannel(value: unknown): number {
  const parsed = Number(value);
  if (!Number.isInteger(parsed)) {
    return 1;
  }
  return Math.min(16, Math.max(1, parsed));
}

function nextMidiChannel(channel: number, delta: number): number {
  const zeroBased = clampMidiChannel(channel) - 1;
  return ((zeroBased + delta + 16) % 16) + 1;
}

interface MidiMapDisplayRow {
  entry: MidiMapEntry;
  key?: string;
  valueLabel?: string;
}

function isSelectedParameterEntry(entry: MidiMapEntry): boolean {
  return entry.messageType === 'cc'
    && entry.controller === 0
    && entry.action === 'set_selected_parameter'
    && typeof entry.value === 'number';
}

export function midiMapDisplayRows(entries: MidiMapEntry[]): MidiMapDisplayRow[] {
  const selectedParameterEntries = entries.filter(isSelectedParameterEntry);
  const selectedParameterValues = new Set(selectedParameterEntries.map((entry) => entry.value));
  const hasCompleteSelectedParameterRange = selectedParameterEntries.length === 128
    && selectedParameterValues.size === 128
    && Array.from({ length: 128 }, (_, value) => value).every((value) => selectedParameterValues.has(value));
  if (!hasCompleteSelectedParameterRange) {
    return entries.map((entry) => ({ entry }));
  }

  let rangeAdded = false;
  return entries.flatMap((entry) => {
    if (!isSelectedParameterEntry(entry)) {
      return [{ entry }];
    }
    if (rangeAdded) {
      return [];
    }
    rangeAdded = true;
    return [{
      entry: { ...entry, address: '0,0-127', label: 'Set Currently Selected Parameter (0–127)' },
      key: 'cc-selected-parameter-range',
      valueLabel: '0–127',
    }];
  });
}

interface MidiEditorProps {
  libraryMode?: boolean;
  messages?: MidiMessageRow[];
  onMessagesChange?: (messages: MidiMessageRow[]) => void;
  channel?: string;
  controlChange?: string;
  programChange?: string;
  onChannelChange?: (value: string) => void;
  onControlChangeChange?: (value: string) => void;
  onProgramChangeChange?: (value: string) => void;
  midiInChannel?: number;
  midiInMode?: MidiReceiveMode;
  onMidiInChannelChange?: (channel: number) => void;
  onMidiInModeChange?: (mode: MidiReceiveMode) => void;
  midiMapEntries?: MidiMapEntry[];
  onActiveSectionChange?: (section: MidiSection) => void;
  resetToMainToken?: number;
  /** Allows Settings to open directly on the shared global receive/map surface. */
  initialSection?: MidiSection;
}

export function MidiEditor({ messages, onMessagesChange, libraryMode = false,
  midiInChannel = 1, midiInMode = 'thru', onMidiInChannelChange, onMidiInModeChange,
  midiMapEntries = [], onActiveSectionChange, resetToMainToken = 0, initialSection = 'main',
}: MidiEditorProps) {
  const [activeSection, setActiveSection] = useState<MidiSection>(initialSection);
  const resolvedMidiInChannel = clampMidiChannel(midiInChannel);
  const resolvedMidiInMode = midiInMode === 'off' || midiInMode === 'receive' || midiInMode === 'thru'
    ? midiInMode
    : 'thru';
  const updateMidiInChannel = onMidiInChannelChange ?? (() => undefined);
  const updateMidiInMode = onMidiInModeChange ?? (() => undefined);
  const mappedEntries = midiMapEntries
    .filter((entry) => (
      (entry.messageType === 'pc' && typeof entry.program === 'number') ||
      (entry.messageType === 'cc' && typeof entry.controller === 'number' && typeof entry.value === 'number')
    ))
    .sort((left, right) => {
      const leftType = left.messageType === 'pc' ? 0 : 1;
      const rightType = right.messageType === 'pc' ? 0 : 1;
      if (leftType !== rightType) {
        return leftType - rightType;
      }
      if (leftType === 0) {
        return Number(left.program ?? 0) - Number(right.program ?? 0);
      }
      const controllerDelta = Number(left.controller ?? 0) - Number(right.controller ?? 0);
      if (controllerDelta !== 0) {
        return controllerDelta;
      }
      return Number(left.value ?? 0) - Number(right.value ?? 0);
    });
  useEffect(() => { onActiveSectionChange?.(activeSection); }, [activeSection, onActiveSectionChange]);
  useEffect(() => { setActiveSection(initialSection); }, [initialSection, resetToMainToken]);
  return <div className="midi-editor"><div className="midi-editor-content">
    {activeSection === 'main' && (
      <div className="midi-destinations">
        {([
          { section: 'send', title: 'Send MIDI', icon: ArrowUpRight, color: '#00c46e' },
          { section: 'receive', title: 'Receive MIDI', icon: ArrowDownLeft, color: '#ffb15c' },
          { section: 'clock', title: 'MIDI Clock', icon: Radio, color: '#a997ff' },
        ] as const).map(({ section, title, icon: Icon, color }) => (
          <button key={section} type="button" className="midi-destination" onClick={() => setActiveSection(section)}>
            <Icon className="midi-destination-icon" style={{ color }} aria-hidden="true" />
            <span>{title}</span>
          </button>
        ))}
      </div>
    )}
    {activeSection === 'send' && <MidiSendPage messages={messages} onMessagesChange={onMessagesChange} libraryMode={libraryMode} />}
    {activeSection === 'clock' && <MidiClockPage />}
    {activeSection === 'receive' && (
      <div className="midi-receive-layout">
        <div className="midi-maps">
          {(['pc', 'cc'] as MidiMappingType[]).map((messageType) => {
            const isPc = messageType === 'pc';
            const mappingName = isPc ? 'Program change' : 'Control change';
            const entries = mappedEntries.filter((entry) => entry.messageType === messageType);
            const rows = midiMapDisplayRows(entries);
            return <section key={messageType} className="midi-map" aria-label={`${mappingName} mappings`}>
              <header className="midi-map-header">
                <h3>{isPc ? 'Program Change (PC)' : 'Control Change (CC)'}</h3>
              </header>
              <div className="midi-map-scroll" role="region" aria-label={`${mappingName} mappings list`} tabIndex={0}>
                <table aria-label={`${mappingName} mappings`}>
                  <thead><tr>
                    {!isPc && <th className="midi-map-number" scope="col">CC</th>}
                    <th className="midi-map-number" scope="col">{isPc ? 'Program' : 'Value'}</th>
                    <th scope="col">Function</th>
                  </tr></thead>
                  <tbody>
                    {rows.map(({ entry, key, valueLabel }) => (
                      <tr key={key ?? `${entry.messageType}-${entry.address ?? `${entry.controller}-${entry.value}-${entry.program}`}`}>
                        {!isPc && <td className="midi-map-number">{entry.controller}</td>}
                        <td className="midi-map-number">{valueLabel ?? (isPc ? entry.program : entry.value)}</td>
                        <td>{key === 'cc-selected-parameter-range'
                          ? <>Set Currently Selected Parameter <span className="midi-map-range">(0–127)</span></>
                          : entry.label || entry.address}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {entries.length === 0 && <p className="midi-empty">No {messageType.toUpperCase()} mappings are active.</p>}
              </div>
            </section>;
          })}
        </div>
        <section className="midi-input-settings global-settings-surface" aria-label="MIDI input settings">
          <div className="midi-input-heading">
            <h3>MIDI Input</h3>
            <span className="midi-global-label">Global</span>
          </div>
          <div className="midi-input-control">
            <h3>Input Channel</h3>
            <div className="midi-channel-stepper">
              <button type="button" onClick={() => updateMidiInChannel(nextMidiChannel(resolvedMidiInChannel, -1))} aria-label="Previous MIDI input channel"><ChevronLeft /></button>
              <output aria-label="MIDI input channel">{resolvedMidiInChannel}</output>
              <button type="button" onClick={() => updateMidiInChannel(nextMidiChannel(resolvedMidiInChannel, 1))} aria-label="Next MIDI input channel"><ChevronRight /></button>
            </div>
          </div>
          <div className="midi-input-control">
            <h3>Input Mode</h3>
            <div className="midi-receive-modes" role="group" aria-label="MIDI input mode">
              {MIDI_RECEIVE_MODES.map((mode) => (
                <button key={mode.value} type="button" aria-pressed={resolvedMidiInMode === mode.value} onClick={() => updateMidiInMode(mode.value)}>{mode.label}</button>
              ))}
            </div>
          </div>
        </section>
      </div>
    )}
  </div></div>;
}
