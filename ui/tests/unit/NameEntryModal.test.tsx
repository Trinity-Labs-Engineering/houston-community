import { fireEvent, render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { NameEntryModal } from '../../src/components/views/models/manager/managerBrowser';

describe('NameEntryModal', () => {
  it('uses the centred edit-dialog theme and palette swatches for colour-aware entries', () => {
    const onConfirm = vi.fn();
    const { getByRole } = render(
      <NameEntryModal
        open
        title="Create Setlist"
        subtitle="Add a setlist."
        confirmLabel="Create Setlist"
        nameLabel="Setlist name"
        tagLabel="Tag"
        initialName="Saturday"
        showColorPicker
        colorContext="setlist"
        onConfirm={onConfirm}
        onClose={vi.fn()}
      />,
    );

    const dialog = getByRole('dialog', { name: 'Create Setlist' });
    expect(dialog.style.backgroundColor).toBe('var(--app-surface)');

    fireEvent.click(getByRole('button', { name: 'Select create setlist colour 2' }));
    fireEvent.click(getByRole('button', { name: 'Create' }));

    expect(onConfirm).toHaveBeenCalledWith(expect.objectContaining({
      name: 'Saturday',
      color: expect.stringMatching(/^#[0-9A-F]{6}$/),
    }));
  });
});
