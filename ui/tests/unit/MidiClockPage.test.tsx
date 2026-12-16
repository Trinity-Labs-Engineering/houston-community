import { fireEvent, render, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const startMidiClockOutput = vi.fn();
const stopMidiClockOutput = vi.fn();
const getMidiClockOutputStatus = vi.fn();

vi.mock('../../src/lib/houstonApi', () => ({
  connectHoustonApi: async () => ({ startMidiClockOutput, stopMidiClockOutput, getMidiClockOutputStatus }),
}));
vi.mock('../../src/lib/useMidiClockBpm', () => ({
  useMidiClock: () => ({ bpm: 40, locked: true, running: true, beat: 2 }),
}));

import { MidiClockPage } from '../../src/components/views/MidiClockPage';

describe('MidiClockPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getMidiClockOutputStatus.mockResolvedValue({
      ok: true,
      midiClock: { running: false, bpm: 120, ticksSent: 0, droppedTicks: 0, sendErrors: 0, lastError: '' },
    });
    startMidiClockOutput.mockResolvedValue({
      ok: true,
      midiClock: { running: true, bpm: 90, ticksSent: 0, droppedTicks: 0, sendErrors: 0, lastError: '' },
    });
    stopMidiClockOutput.mockResolvedValue({
      ok: true,
      midiClock: { running: false, bpm: 90, ticksSent: 1, droppedTicks: 0, sendErrors: 0, lastError: '' },
    });
  });

  it('shows received tempo and starts output using the numpad BPM field', async () => {
    const view = render(<MidiClockPage />);
    expect(view.getByText('40')).toBeTruthy();
    const input = view.getByRole('textbox', { name: 'MIDI clock output BPM' });
    expect(input.getAttribute('data-osk-mode')).toBe('numpad');
    fireEvent.change(input, { target: { value: '90' } });
    fireEvent.click(view.getByRole('button', { name: 'Start' }));

    await waitFor(() => expect(startMidiClockOutput).toHaveBeenCalledWith(90));
    expect(view.getByText('Sending 90 BPM')).toBeTruthy();
  });

  it('shows the shared recorder tempo while stopped and keeps a typed draft during refresh', async () => {
    getMidiClockOutputStatus.mockResolvedValue({ ok: true, midiClock: { running: false, bpm: 127.4 } });
    const view = render(<MidiClockPage />);
    const input = view.getByRole('textbox', { name: 'MIDI clock output BPM' }) as HTMLInputElement;
    await waitFor(() => expect(input.value).toBe('127.4'));
    fireEvent.change(input, { target: { value: '350' } });
    await new Promise((resolve) => setTimeout(resolve, 1100));
    expect(input.value).toBe('350');
    fireEvent.click(view.getByRole('button', { name: 'Start' }));
    await waitFor(() => expect(startMidiClockOutput).toHaveBeenCalledWith(350));
  });

  it('allows a below-minimum prefix while typing a valid tempo', () => {
    const view = render(<MidiClockPage />);
    const input = view.getByRole('textbox', { name: 'MIDI clock output BPM' });

    fireEvent.change(input, { target: { value: '4' } });
    expect((input as HTMLInputElement).value).toBe('4');
    fireEvent.change(input, { target: { value: '40' } });
    expect((input as HTMLInputElement).value).toBe('40');
  });
  it('updates a running output and stops through the same clock API', async () => {
    const view = render(<MidiClockPage />);
    const input = view.getByRole('textbox', { name: 'MIDI clock output BPM' });
    fireEvent.change(input, { target: { value: '90' } });
    fireEvent.click(view.getByRole('button', { name: 'Start', exact: true }));
    await waitFor(() => expect(view.getByRole('button', { name: 'Update', exact: true })).toBeTruthy());
    startMidiClockOutput.mockResolvedValueOnce({ ok: true, midiClock: { running: true, bpm: 132 } });
    fireEvent.change(input, { target: { value: '132' } });
    fireEvent.click(view.getByRole('button', { name: 'Update', exact: true }));
    await waitFor(() => expect(startMidiClockOutput).toHaveBeenLastCalledWith(132));
    await waitFor(() => expect(view.getByText('Sending 132 BPM')).toBeTruthy());
    fireEvent.click(view.getByRole('button', { name: 'Stop', exact: true }));
    await waitFor(() => expect(stopMidiClockOutput).toHaveBeenCalledOnce());
    await waitFor(() => expect(view.getByText('Clock output stopped')).toBeTruthy());
  });

  it('keeps failed clock output errors visible and allows retry', async () => {
    startMidiClockOutput.mockResolvedValueOnce({ ok: false, error: 'MIDI output unavailable' });
    const view = render(<MidiClockPage />);
    fireEvent.click(view.getByRole('button', { name: 'Start', exact: true }));
    await waitFor(() => expect(view.getByRole('alert').textContent).toBe('MIDI output unavailable'));
    expect((view.getByRole('button', { name: 'Start', exact: true }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(view.getByRole('button', { name: 'Start', exact: true }));
    await waitFor(() => expect(view.queryByRole('alert')).toBeNull());
  });

});
