import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { MidiEditor } from '../../src/components/views/MidiEditor';
import type { MidiMapEntry } from '../../src/lib/houstonApi';

describe('MidiEditor receive map', () => {
  it('presents the 128 selected-parameter values as one row without map subtitles', () => {
    const selectedParameterEntries: MidiMapEntry[] = Array.from({ length: 128 }, (_, value) => ({
      messageType: 'cc',
      address: `0,${value}`,
      controller: 0,
      value,
      action: 'set_selected_parameter',
      label: `Set Currently Selected Parameter To ${value}/127`,
    }));
    render(<MidiEditor
      initialSection="receive"
      midiMapEntries={[
        ...selectedParameterEntries,
        { messageType: 'cc', address: '1,0', controller: 1, value: 0, label: 'Load Preset: Clean' },
      ]}
    />);

    expect(screen.queryByText(/active (PC|CC) messages/)).toBeNull();
    expect(screen.getByRole('cell', { name: 'Set Currently Selected Parameter (0–127)' })).toBeTruthy();
    expect(screen.getByText('0–127')).toBeTruthy();
    expect(screen.queryByText('Set Currently Selected Parameter To 64/127')).toBeNull();
    expect(screen.getByText('Load Preset: Clean')).toBeTruthy();
    expect(within(screen.getByRole('table', { name: 'Control change mappings' })).getAllByRole('row')).toHaveLength(3);
  });

  it('keeps program and control changes visible in independent scrolling regions', () => {
    render(<MidiEditor initialSection="receive" midiMapEntries={[
      { messageType: 'pc', address: '7', program: 7, label: 'Load lead preset' },
      { messageType: 'cc', address: '12,64', controller: 12, value: 64, label: 'Toggle delay' },
    ]} />);
    const pc = screen.getByRole('region', { name: 'Program change mappings list' });
    const cc = screen.getByRole('region', { name: 'Control change mappings list' });
    expect(within(pc).getByText('Load lead preset')).toBeTruthy();
    expect(within(pc).queryByText('Toggle delay')).toBeNull();
    expect(within(cc).getByText('Toggle delay')).toBeTruthy();
    expect(within(cc).queryByText('Load lead preset')).toBeNull();
    expect(pc.tabIndex).toBe(0);
    expect(cc.tabIndex).toBe(0);
    expect(screen.queryByRole('button', { name: 'pc' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'cc' })).toBeNull();
    const inputSettings = screen.getByRole('region', { name: 'MIDI input settings' });
    expect(pc.compareDocumentPosition(inputSettings) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(cc.compareDocumentPosition(inputSettings) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
