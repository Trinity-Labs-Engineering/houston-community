import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MidiSendPage } from '../../src/components/views/MidiSendPage';
import { compactMidiMessages, normaliseMidiMessages, midiMessagesFromPreset } from '../../src/lib/midiMessages';
import { midiValueOptions } from '../../src/lib/midiLibrary';

const fixture = vi.hoisted(() => ({
  board: { midiDevices: [{ id: 'helix', name: 'Helix LT', channel: 1, libraryId: 'guide-helix', port: 'din' }] },
  fn: { id: 'snapshot', type: 'cc', controller: 69, name: 'Snapshot Select', displayName: 'Snapshot', min: 0, max: 127, defaultValue: 0, supported: true, usage: '0: Snapshot 1; 1: Snapshot 2; 2~4: Sweep; 64-127: On' },
  send: vi.fn(async () => ({ ok: true, midi: { dryRun: false } })),
}));
vi.mock('../../src/lib/myPedalboardStorage', () => ({ loadMyPedalboardState: () => fixture.board, loadMyPedalboardStateFromApi: async () => fixture.board }));
vi.mock('../../src/lib/houstonApi', () => ({ connectHoustonApi: async () => ({
  sendPresetMidi: fixture.send,
  getMidiLibraryDevice: async () => ({ ok: true, midiDevice: { id: 'guide-helix', name: 'Helix LT', functions: [fixture.fn] } }),
}) }));

// Keep these tests focused on message serialization; browser tests exercise the
// real Radix picker, including its touch targets and named value selection.
vi.mock('../../src/components/views/MidiMessageSelect', () => ({
  MidiMessageSelect: ({ ariaLabel, value, options, onValueChange }: any) => (
    <select aria-label={ariaLabel} value={value} onChange={event => onValueChange(event.target.value)}>
      <option value="">Choose</option>
      {options.map((option: any) => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select>
  ),
}));

describe('MIDI send flow', () => {
  beforeEach(() => { fixture.send.mockReset(); fixture.send.mockResolvedValue({ ok: true, midi: { dryRun: false } }); });
  it('migrates legacy CC/PC without converting an incomplete explicit CC into PC', () => {
    const rows = normaliseMidiMessages([{ channel: '1', control_change: '69', program_change: '0' }, { channel: '2', program_change: '0' }, { type: 'cc', channel: '3', programChange: '12' }]);
    expect(rows.map((row) => row.type)).toEqual(['cc', 'pc', 'cc']);
    expect(compactMidiMessages(rows)).toEqual(['1,69,0', '2,0']);
    expect(compactMidiMessages([{ type: 'pc', channel: '16', controlChange: '99', programChange: '127' }])).toEqual(['16,127']);
  });
  it('restores compact MIDI from session snapshots and keeps an explicit empty list empty', () => {
    expect(compactMidiMessages(midiMessagesFromPreset({ midi: { midi_out: ['1,7', '2,69,0'] } }))).toEqual(['1,7', '2,69,0']);
    expect(compactMidiMessages(midiMessagesFromPreset({ midi: { midi_out: [] }, midi_send_page: { channel: '1', programChange: '7' } }))).toEqual([]);
  });
  it('renders inline labels and sends only the selected row without saving a preset', async () => {
    render(<MidiSendPage messages={normaliseMidiMessages([{ type: 'cc', channel: '1', controlChange: '69', programChange: '2' }, { type: 'pc', channel: '2', programChange: '7' }])} />);
    expect(screen.queryByLabelText('MIDI message 2 control change')).toBeNull();
    expect(screen.getByLabelText('MIDI message 1 value').getAttribute('data-osk-mode')).toBe('numpad');
    expect((screen.getByRole('button', { name: 'Send MIDI message 3' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Send MIDI message 2' }));
    await waitFor(() => expect(fixture.send).toHaveBeenCalledWith({ midi: { midi_out: ['2,7'] } }, 'midi-test'));
    expect(await screen.findByRole('status')).toHaveProperty('textContent', 'Sent message 2');
  });
  it('chooses named devices, functions and values, retaining numbers when switching modes', async () => {
    const { rerender } = render(<MidiSendPage libraryMode />);
    fireEvent.change(screen.getByLabelText('MIDI message 1 device'), { target: { value: '1' } });
    await screen.findByRole('option', { name: 'Snapshot' });
    fireEvent.change(screen.getByLabelText('MIDI message 1 function'), { target: { value: 'snapshot' } });
    fireEvent.change(screen.getByLabelText('MIDI message 1 value'), { target: { value: '1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send MIDI message 1' }));
    await waitFor(() => expect(fixture.send).toHaveBeenCalledWith({ midi: { midi_out: ['1,69,1'] } }, 'midi-test'));
    rerender(<MidiSendPage libraryMode={false} />);
    expect((screen.getByLabelText('MIDI message 1 control change') as HTMLInputElement).value).toBe('69');
    expect((screen.getByLabelText('MIDI message 1 value') as HTMLInputElement).value).toBe('1');
  }, 20000);
  it('reorders complete typed messages via handles and reports send failures', async () => {
    const change = vi.fn();
    const rows = normaliseMidiMessages([{ type: 'cc', channel: '1', controlChange: '69', programChange: '2' }, { type: 'pc', channel: '2', programChange: '7' }]);
    render(<MidiSendPage messages={rows} onMessagesChange={change} />);
    fireEvent.click(screen.getByRole('button', { name: /^Reorder MIDI message 1/ }));
    fireEvent.click(screen.getByRole('button', { name: /^Reorder MIDI message 2/ }));
    expect(compactMidiMessages(change.mock.calls[0][0])).toEqual(['2,7', '1,69,2']);
    fixture.send.mockResolvedValueOnce({ ok: false, error: 'MIDI port unavailable' } as any);
    fireEvent.click(screen.getByRole('button', { name: 'Send MIDI message 1' }));
    expect((await screen.findByRole('alert')).textContent).toContain('MIDI port unavailable');
  });
  it('keeps continuous values and collapses equivalent switch ranges', () => {
    const options = midiValueOptions(fixture.fn as any);
    expect(options.filter((option) => option.label === 'On')).toEqual([{ value: '64', label: 'On' }]);
    expect(options.filter((option) => option.label.startsWith('Sweep'))).toHaveLength(3);
  });
});
