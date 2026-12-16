import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { MidiLibrarian } from '../../src/components/views/MidiLibrarian';

const fixture = vi.hoisted(() => {
  const summary = {
    id: 'openmidi-helix', manufacturer: 'Line 6', name: 'Helix LT', favourite: false,
    functionCount: 1, source: 'openmidi', deviceType: 'guitar_processor', midiIn: 'DIN5, USB',
  };
  return {
    summary,
    device: {
      ...summary,
      midiThru: 'Yes', midiClock: 'Yes', phantomPower: 'No',
      channelInstructions: 'Set the MIDI base channel in Global Settings.',
      programChangeDescription: 'PC 0–127 recalls presets.', url: 'https://example.com/manual',
      functions: [{
        id: 'snapshot', type: 'cc', name: 'Snapshot Select', displayName: 'Snapshot Select',
        controller: 69, min: 0, max: 127, usage: '', description: 'Selects a snapshot',
        section: 'Parameter', supported: true,
      }],
    },
  };
});

vi.mock('../../src/lib/houstonApi', () => ({
  connectHoustonApi: async () => ({
    listMidiLibrary: async () => ({ ok: true, midiDevices: [fixture.summary] }),
    getMidiLibraryDevice: async () => ({ ok: true, midiDevice: fixture.device }),
    saveMidiLibraryDevice: async () => ({ ok: true, midiDevice: fixture.device }),
    favouriteMidiLibraryDevice: async () => ({ ok: true, midiDevice: fixture.device }),
  }),
}));

describe('OpenMIDI librarian', () => {
  it('uses compact manufacturer tiles and supports the touchscreen-safe navbar', async () => {
    render(<MidiLibrarian roundedTopCorners onBack={() => undefined} />);

    const manufacturer = await screen.findByRole('button', { name: 'Line 6' });
    expect(manufacturer.className).toContain('!min-h-16');
    expect(screen.getByRole('banner').className).toContain('rounded-tl-[2.5rem]');
    expect(screen.getByRole('banner').className).toContain('rounded-tr-[2.5rem]');
  });

  it('browses mapped brands and exposes OpenMIDI setup metadata and CC mappings', async () => {
    render(<MidiLibrarian onBack={() => undefined} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Line 6' }));
    expect(screen.getByText('1 mappings · Guitar Processor')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Open Helix LT' }));

    const details = await screen.findByRole('region', { name: 'OpenMIDI device details' });
    expect(within(details).getByText('DIN5, USB')).toBeTruthy();
    expect(within(details).getByText(/Set the MIDI base channel/)).toBeTruthy();
    expect(within(details).getByText(/PC 0–127 recalls presets/)).toBeTruthy();
    expect(within(details).getByRole('link', { name: /Manual/ }).getAttribute('href')).toBe('https://example.com/manual');

    fireEvent.click(screen.getByRole('button', { name: /Snapshot Select/ }));
    await waitFor(() => expect((screen.getByLabelText('Function number') as HTMLInputElement).value).toBe('69'));
    expect((screen.getByLabelText('Function description') as HTMLInputElement).value).toBe('Selects a snapshot');
  });
});
