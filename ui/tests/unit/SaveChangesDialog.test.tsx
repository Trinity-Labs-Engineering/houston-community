import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OnScreenKeyboard } from '@artemis-os/on-screen-keyboard';
import {
  SaveChangesDialog,
  SaveChangesNameField,
} from '../../src/components/views/models/ui/SaveChangesDialog';

const keyboardRect = {
  bottom: 720,
  height: 320,
  left: 0,
  right: 1280,
  toJSON: () => ({}),
  top: 400,
  width: 1280,
  x: 0,
  y: 400,
} as DOMRect;

afterEach(() => {
  vi.restoreAllMocks();
  document.documentElement.style.setProperty('--osk-safe-area', '0px');
});

describe('SaveChangesDialog', () => {
  it('moves above the real OSK safe area and closes from its backdrop', async () => {
    vi.spyOn(window, 'scrollBy').mockImplementation(() => undefined);
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function getBoundingClientRect() {
      return this.classList.contains('osk-root') ? keyboardRect : new DOMRect();
    });
    const onClose = vi.fn();

    render(
      <>
        <SaveChangesDialog open itemName="This Song" onBack={onClose} onDontSave={vi.fn()} onSave={vi.fn()}>
          <SaveChangesNameField label="Song Name" value="My Song" onChange={vi.fn()} />
        </SaveChangesDialog>
        <OnScreenKeyboard />
      </>,
    );

    fireEvent.focus(screen.getByRole('textbox', { name: 'Song Name' }));
    await waitFor(() => expect(document.documentElement.style.getPropertyValue('--osk-safe-area')).toBe('320px'));

    const dialog = screen.getByRole('dialog');
    const overlay = document.querySelector('[data-save-changes-overlay]') as HTMLElement;
    await waitFor(() => {
      expect(overlay.style.paddingBottom).toBe('calc(320px + var(--dialog-edge-gap))');
      expect(dialog.style.maxHeight).toBe('calc(100dvh - var(--osk-safe-area, 0px) - (var(--dialog-edge-gap) * 2))');
    });
    expect(dialog.getAttribute('data-save-changes-layout')).toBe('wide');
    expect(dialog.classList.contains('overflow-hidden')).toBe(true);
    expect(dialog.classList.contains('overflow-y-auto')).toBe(false);
    expect(within(dialog).queryByText(/Would you like to save/i)).toBeNull();

    const editor = dialog.querySelector('[data-save-changes-editor]') as HTMLElement;
    const actions = dialog.querySelector('[data-save-changes-actions]') as HTMLElement;
    expect(editor.firstElementChild?.contains(screen.getByRole('textbox', { name: 'Song Name' }))).toBe(true);
    expect(editor.lastElementChild).toBe(actions);

    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Close save dialog' }).querySelector('.lucide-x')).not.toBeNull();
    fireEvent.click(overlay);
    expect(onClose).toHaveBeenCalledOnce();
    await waitFor(() => expect(document.documentElement.style.getPropertyValue('--osk-safe-area')).toBe('0px'));
  });

  it('dismisses the OSK when Enter submits a save-dialog name field', async () => {
    const onKeyDown = vi.fn();

    const { container } = render(
      <>
        <SaveChangesDialog open itemName="This Preset" onBack={vi.fn()} onDontSave={vi.fn()} onSave={vi.fn()}>
          <SaveChangesNameField
            label="Preset Name"
            value="My Preset"
            onChange={vi.fn()}
            onKeyDown={onKeyDown}
          />
        </SaveChangesDialog>
        <OnScreenKeyboard />
      </>,
    );

    fireEvent.focus(screen.getByRole('textbox', { name: 'Preset Name' }));
    await waitFor(() => expect(container.querySelector('.osk-root--visible')).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: 'ENTER' }));

    expect(onKeyDown).toHaveBeenCalledOnce();
    expect(onKeyDown.mock.calls[0][0].key).toBe('Enter');
    await waitFor(() => {
      expect(container.querySelector('.osk-root--visible')).toBeNull();
      expect(document.documentElement.style.getPropertyValue('--osk-safe-area')).toBe('0px');
    });
  });
});
