import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  listPresets: vi.fn(async () => ({ ok: true, presets: [{ tag: 'Rock, Lead', tags: ['Rock', 'Lead'] }] })),
  loadSongLibrary: vi.fn(async () => ({ ok: true, songs: [{ artist: 'Artist Name', tag: 'rock, Acoustic' }] })),
  loadSetlistLibrary: vi.fn(async () => ({ ok: true, setlists: [{ tag: 'Festival' }] })),
  listBanks: vi.fn(async () => ({ ok: true, banks: [{ tag: 'Bank', snapshots: [{ tag: 'Snapshot' }] }] })),
}));
vi.mock('../../src/lib/houstonApi', () => ({ connectHoustonApi: async () => api }));

import { TagField } from '../../src/components/views/models/ui/TagField';

function Field() {
  const [value, setValue] = useState('Typed');
  return <TagField label="Tag" value={value} onChange={setValue} />;
}

describe('saved tag choices', () => {
  it('collects and deduplicates every object type, and toggles choices with comma-space separators', async () => {
    render(<Field />);
    const choices = await screen.findByRole('group', { name: 'Saved Tag Choices' });
    for (const tag of ['Rock', 'Lead', 'Artist Name', 'Acoustic', 'Festival', 'Bank', 'Snapshot']) {
      expect(within(choices).getByRole('button', { name: tag })).toBeTruthy();
    }
    expect(within(choices).queryByRole('button', { name: 'rock' })).toBeNull();
    fireEvent.click(within(choices).getByRole('button', { name: 'Rock' }));
    fireEvent.click(within(choices).getByRole('button', { name: 'Artist Name' }));
    expect((screen.getByRole('textbox', { name: 'Tag' }) as HTMLInputElement).value).toBe('Typed, Rock, Artist Name');
    expect(within(choices).getByRole('button', { name: 'Rock' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(within(choices).getByRole('button', { name: 'Rock' }));
    expect((screen.getByRole('textbox', { name: 'Tag' }) as HTMLInputElement).value).toBe('Typed, Artist Name');
    fireEvent.change(screen.getByRole('textbox', { name: 'Tag' }), { target: { value: 'Custom, Name' } });
    await waitFor(() => expect((screen.getByRole('textbox', { name: 'Tag' }) as HTMLInputElement).value).toBe('Custom, Name'));
  });
});
