import { fireEvent, render, waitFor } from '@testing-library/react';
import { useState, type ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { OnScreenKeyboard } from '@artemis-os/on-screen-keyboard';
import { PaletteSettingsDialog } from '../../src/components/views/models/ui/PaletteSettingsDialog';

vi.mock('../../src/components/views/models/ui/label', () => ({
  Label: ({ children, ...props }: ComponentProps<'label'>) => <label {...props}>{children}</label>,
}));

describe('PaletteSettingsDialog', () => {
  it('uses the app surface and uses white swatch icons on the standard scheme', () => {
    const onColorChange = vi.fn();
    const { getAllByRole, getByRole } = render(
      <PaletteSettingsDialog
        open
        itemLabel="Song"
        name="Signal Fire"
        tag="Live"
        color="#FFFFFF"
        colors={['#112233', '#FFFFFF', '#778899']}
        onClose={vi.fn()}
        onDone={vi.fn()}
        onNameChange={vi.fn()}
        onTagChange={vi.fn()}
        onColorChange={onColorChange}
      />,
    );

    const dialog = getByRole('dialog', { name: 'Edit song' });
    expect(dialog.style.backgroundColor).toBe('var(--app-surface)');

    const options = getAllByRole('button', { name: /Select song colour/ });
    expect(options).toHaveLength(3);
    expect(getComputedStyle(options[1]).color).toBe('rgb(255, 255, 255)');
    expect(options[1].getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(options[2]);
    expect(onColorChange).toHaveBeenCalledWith('#778899');
  });

  it('updates the fields and retains Back and Done behavior', async () => {
    const onClose = vi.fn();
    const onDone = vi.fn();
    const onNameChange = vi.fn();
    const onTagChange = vi.fn();
    const { getByLabelText, getByRole } = render(
      <PaletteSettingsDialog
        open
        itemLabel="Setlist"
        name="Saturday"
        tag="Main stage"
        color="#112233"
        colors={['#112233']}
        onClose={onClose}
        onDone={onDone}
        onNameChange={onNameChange}
        onTagChange={onTagChange}
        onColorChange={vi.fn()}
      />,
    );

    const nameInput = getByLabelText('Setlist Name');
    expect(nameInput.hasAttribute('autofocus')).toBe(false);
    expect(document.activeElement).not.toBe(nameInput);

    fireEvent.change(nameInput, { target: { value: 'Sunday' } });
    fireEvent.change(getByLabelText('Tag'), { target: { value: 'Encore' } });
    expect(onNameChange).toHaveBeenCalledWith('Sunday');
    expect(onTagChange).toHaveBeenCalledWith('Encore');

    const doneButton = getByRole('button', { name: 'Done' });
    expect(doneButton.getAttribute('data-osk-dismiss')).toBe('true');
    fireEvent.click(doneButton);
    await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
    const backButton = getByRole('button', { name: 'Back' });
    expect(backButton.getAttribute('data-osk-dismiss')).toBe('true');
    fireEvent.click(backButton);
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  });

  it.each(['Preset', 'Song', 'Setlist'] as const)(
    'keeps the OSK closed initially and marks both %s actions for dismissal',
    (itemLabel) => {
      const { getByLabelText, getByRole } = render(
        <PaletteSettingsDialog
          open
          itemLabel={itemLabel}
          name={`${itemLabel} name`}
          tag=""
          color="#112233"
          colors={['#112233']}
          onClose={vi.fn()}
          onDone={vi.fn()}
          onNameChange={vi.fn()}
          onTagChange={vi.fn()}
          onColorChange={vi.fn()}
        />,
      );

      const nameInput = getByLabelText(`${itemLabel} Name`);
      expect(nameInput.hasAttribute('autofocus')).toBe(false);
      expect(document.activeElement).not.toBe(nameInput);
      expect(getByRole('button', { name: 'Back' }).getAttribute('data-osk-dismiss')).toBe('true');
      expect(getByRole('button', { name: 'Done' }).getAttribute('data-osk-dismiss')).toBe('true');
    },
  );

  it.each(['Back', 'Done'] as const)('closes the active OSK before %s unmounts the dialog', async (action) => {
    function Harness() {
      const [open, setOpen] = useState(true);
      return (
        <>
          <PaletteSettingsDialog
            open={open}
            itemLabel="Song"
            name="Signal Fire"
            tag=""
            color="#112233"
            colors={['#112233']}
            onClose={() => setOpen(false)}
            onDone={() => setOpen(false)}
            onNameChange={vi.fn()}
            onTagChange={vi.fn()}
            onColorChange={vi.fn()}
          />
          <OnScreenKeyboard />
        </>
      );
    }

    const { container, getByLabelText, getByRole, queryByRole } = render(<Harness />);
    vi.spyOn(window, 'scrollBy').mockImplementation(() => undefined);
    fireEvent.focus(getByLabelText('Song Name'));
    await waitFor(() => expect(container.querySelector('.osk-root--visible')).toBeTruthy());

    const actionButton = getByRole('button', { name: action });
    fireEvent.pointerDown(actionButton, { pointerType: 'touch', pointerId: 1, isPrimary: true });
    fireEvent.click(actionButton);

    await waitFor(() => {
      expect(queryByRole('dialog', { name: 'Edit song' })).toBeNull();
      expect(container.querySelector('.osk-root--visible')).toBeNull();
    });
  });
});
