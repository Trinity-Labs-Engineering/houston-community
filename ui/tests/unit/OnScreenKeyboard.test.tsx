import { fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OnScreenKeyboard } from '@artemis-os/on-screen-keyboard';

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

describe('OnScreenKeyboard layout mode', () => {
  beforeEach(() => {
    vi.spyOn(window, 'scrollBy').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    document.documentElement.style.setProperty('--osk-safe-area', '0px');
  });

  it.each([
    ['qwerty', 'QWERTYUIOP'], ['azerty', 'AZERTYUIOP'],
    ['dvorak', 'PYFGCRLAOE'], ['alphabetical', 'ABCDEFGHIJ'],
  ])('applies %s to letters while retaining the number layer', async (layout, firstRow) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ layout }) }));
    const { getByLabelText, getByRole, container, unmount } = render(<><input aria-label="Field" /><OnScreenKeyboard /></>);
    fireEvent.focus(getByLabelText('Field'));
    await waitFor(() => {
      const buttons = Array.from(container.querySelectorAll('.osk-row:first-child .osk-key'));
      expect(buttons.slice(1, -1).map(button => button.textContent).join('')).toBe(firstRow);
    });
    fireEvent.click(getByRole('button', { name: '123' }));
    const numericButtons = Array.from(container.querySelectorAll('.osk-row:first-child .osk-key'));
    expect(numericButtons.slice(1, -1).map(button => button.textContent).join('')).toBe('1234567890');
    unmount();
    vi.unstubAllGlobals();
  });

  it('overlays the page without reserving a safe area for an overlay input', async () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function getBoundingClientRect() {
      return this.classList.contains('osk-root') ? keyboardRect : new DOMRect();
    });
    const { getByLabelText, container } = render(
      <>
        <input aria-label="Overlay field" data-osk-layout="overlay" />
        <OnScreenKeyboard />
      </>,
    );

    fireEvent.focus(getByLabelText('Overlay field'));

    await waitFor(() => expect(container.querySelector('.osk-root')?.classList.contains('osk-root--visible')).toBe(true));
    await waitFor(() => expect(document.documentElement.style.getPropertyValue('--osk-safe-area')).toBe('0px'));
  });

  it('continues reserving a safe area for normal inputs', async () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function getBoundingClientRect() {
      return this.classList.contains('osk-root') ? keyboardRect : new DOMRect();
    });
    const { getByLabelText } = render(
      <>
        <input aria-label="Manager search" />
        <OnScreenKeyboard />
      </>,
    );

    fireEvent.focus(getByLabelText('Manager search'));

    await waitFor(() => expect(document.documentElement.style.getPropertyValue('--osk-safe-area')).toBe('320px'));
  });

  it('keeps the numeric layout active while entering multiple characters', () => {
    const { getByLabelText, getByRole } = render(
      <>
        <input aria-label="Numeric field" />
        <OnScreenKeyboard />
      </>,
    );
    const input = getByLabelText('Numeric field') as HTMLInputElement;

    fireEvent.focus(input);
    fireEvent.click(getByRole('button', { name: '123' }));
    fireEvent.click(getByRole('button', { name: '1' }));
    fireEvent.click(getByRole('button', { name: '2' }));

    expect(input.value).toBe('12');
    expect(getByRole('button', { name: 'ABC' })).toBeTruthy();
  });

  it('flashes every tapped key and restarts the feedback for rapid repeat taps', () => {
    const { getByLabelText, getByRole } = render(
      <>
        <input aria-label="Feedback field" />
        <OnScreenKeyboard />
      </>,
    );

    const input = getByLabelText('Feedback field') as HTMLInputElement;
    fireEvent.focus(input);
    const key = getByRole('button', { name: 'Q' });

    fireEvent.pointerDown(key);
    expect(key.classList.contains('osk-key--flash-a')).toBe(true);
    fireEvent.pointerUp(key);
    fireEvent.click(key);
    expect(input.value).toBe('Q');
    expect(key.classList.contains('osk-key--flash-b')).toBe(true);

    fireEvent.pointerDown(key);
    expect(key.classList.contains('osk-key--flash-a')).toBe(true);

    fireEvent.animationEnd(key, { animationName: 'osk-key-flash-a' });
    expect(key.className).not.toMatch(/osk-key--flash-/);
  });

  it('shows only HIDE, digits, and DEL for a numpad field', () => {
    const { getByLabelText, getAllByRole, getByRole, queryByRole } = render(
      <>
        <input aria-label="MIDI value" data-osk-mode="numpad" />
        <OnScreenKeyboard />
      </>,
    );
    const input = getByLabelText('MIDI value') as HTMLInputElement;

    fireEvent.focus(input);
    fireEvent.click(getByRole('button', { name: '1' }));
    fireEvent.click(getByRole('button', { name: '2' }));

    expect(input.value).toBe('12');
    expect(getAllByRole('button')).toHaveLength(12);
    expect(queryByRole('button', { name: 'ABC' })).toBeNull();
    expect(queryByRole('button', { name: 'SHIFT' })).toBeNull();
    expect(queryByRole('button', { name: 'ENTER' })).toBeNull();
  });

  it('only auto-arms Shift at the start of a field or after a space', () => {
    const { getByLabelText, container } = render(
      <>
        <input aria-label="Name field" defaultValue="word" />
        <input aria-label="Start field" />
        <input aria-label="Space field" defaultValue="word " />
        <OnScreenKeyboard />
      </>,
    );
    const shiftIsActive = () => container.querySelector('.osk-key--active')?.textContent === 'SHIFT';
    const nameInput = getByLabelText('Name field') as HTMLInputElement;
    const startInput = getByLabelText('Start field') as HTMLInputElement;
    const spaceInput = getByLabelText('Space field') as HTMLInputElement;

    nameInput.setSelectionRange(4, 4);
    fireEvent.focus(nameInput);
    expect(shiftIsActive()).toBe(false);

    fireEvent.focus(startInput);
    expect(shiftIsActive()).toBe(true);

    spaceInput.setSelectionRange(5, 5);
    fireEvent.focus(spaceInput);
    expect(shiftIsActive()).toBe(true);
  });

  it('re-evaluates Shift from the character before the caret after deletion', () => {
    const { getByLabelText, getByRole } = render(
      <>
        <input aria-label="Delete field" defaultValue="ab" />
        <OnScreenKeyboard />
      </>,
    );
    const input = getByLabelText('Delete field') as HTMLInputElement;

    input.setSelectionRange(2, 2);
    fireEvent.focus(input);
    fireEvent.click(getByRole('button', { name: 'DEL' }));
    expect(input.value).toBe('a');
    expect(getByRole('button', { name: 'SHIFT' }).classList.contains('osk-key--active')).toBe(false);

    fireEvent.click(getByRole('button', { name: 'DEL' }));
    expect(input.value).toBe('');
    expect(getByRole('button', { name: 'SHIFT' }).classList.contains('osk-key--active')).toBe(true);
  });

  it('provides printable symbols in the numeric layout instead of function keys', () => {
    const { getByLabelText, getByRole, queryByRole } = render(
      <>
        <input aria-label="Symbol field" />
        <OnScreenKeyboard />
      </>,
    );
    const input = getByLabelText('Symbol field') as HTMLInputElement;

    fireEvent.focus(input);
    fireEvent.click(getByRole('button', { name: '123' }));
    fireEvent.click(getByRole('button', { name: '/' }));
    fireEvent.click(getByRole('button', { name: '|' }));
    fireEvent.click(getByRole('button', { name: '\\' }));

    expect(input.value).toBe('/|\\');
    expect(queryByRole('button', { name: 'F1' })).toBeNull();
  });
});
