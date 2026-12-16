import { fireEvent, render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  StandalonePresetSlotDialog,
  type WindowWithPresetSlotDialogFootswitch,
} from '../../src/components/views/models/presets/StandalonePresetSlotDialog';
import {
  FOOTSWITCH_UI_MODE_EVENT,
  type FootswitchUiModeDetail,
} from '../../src/lib/footswitchNavigation';

function renderDialog() {
  const callbacks = { onSwitch: vi.fn(), onCopy: vi.fn(), onClose: vi.fn() };
  return {
    ...callbacks,
    ...render(
      <StandalonePresetSlotDialog
        presetName="MIDI Lead"
        slotId={2}
        slotName="Clean Rhythm"
        {...callbacks}
      />,
    ),
  };
}

describe('StandalonePresetSlotDialog', () => {
  it('shows both choices in a dialog sized to 80% of the screen with matching footswitch LED colours', () => {
    const uiModes: FootswitchUiModeDetail[] = [];
    const captureUiMode = (event: Event) => uiModes.push((event as CustomEvent<FootswitchUiModeDetail>).detail);
    window.addEventListener(FOOTSWITCH_UI_MODE_EVENT, captureUiMode);
    const { getByRole, getByText, unmount } = renderDialog();

    const dialog = getByRole('dialog', { name: 'Switch Preset or Copy?' });
    expect(dialog.style.width).toBe('80vw');
    expect(dialog.style.height).toBe('80dvh');
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(getByText('FS 1 · 2 · 3')).toBeTruthy();
    expect(getByText('FS 4 · 5')).toBeTruthy();
    expect(getByText('Load “Clean Rhythm”')).toBeTruthy();
    expect(getByText('Keep “MIDI Lead” and replace “Clean Rhythm”')).toBeTruthy();

    expect(uiModes).toHaveLength(1);
    expect(uiModes[0].active).toBe(true);
    expect(uiModes[0].labels).toEqual(['Switch', 'Switch', 'Switch', 'Copy', 'Copy']);
    expect(uiModes[0].leds).toHaveLength(5);
    const switchButton = getByRole('button', { name: 'Switch Preset' });
    const copyButton = getByRole('button', { name: 'Copy to Slot 2' });
    for (const { led, rgb } of uiModes[0].leds ?? []) {
      const button = led <= 3 ? switchButton : copyButton;
      expect(button.style.backgroundColor).toBe(`rgb(${rgb.join(', ')})`);
    }

    unmount();
    expect(uiModes[1]).toEqual({ active: false });
    expect((window as WindowWithPresetSlotDialogFootswitch).__jamPresetSlotDialogFootswitchHandler).toBeUndefined();
    window.removeEventListener(FOOTSWITCH_UI_MODE_EVENT, captureUiMode);
  });

  it.each([
    ['Switch Preset', 'onSwitch'],
    ['Copy to Slot 2', 'onCopy'],
    ['Cancel', 'onClose'],
  ] as const)('runs the %s touch choice only once', (label, callback) => {
    const result = renderDialog();
    const button = result.getByRole('button', { name: label });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(result[callback]).toHaveBeenCalledOnce();
    for (const other of ['onSwitch', 'onCopy', 'onClose'] as const) {
      if (other !== callback) expect(result[other]).not.toHaveBeenCalled();
    }
  });

  it.each([1, 2, 3, 4, 5])('maps keyboard footswitch %i to the advertised action without propagating to JamMode', (switchId) => {
    const result = renderDialog();
    const backgroundKeyDown = vi.fn();
    const backgroundKeyUp = vi.fn();
    window.addEventListener('keydown', backgroundKeyDown);
    window.addEventListener('keyup', backgroundKeyUp);

    fireEvent.keyDown(window, { key: String(switchId) });
    fireEvent.keyUp(window, { key: String(switchId) });
    expect(result[switchId <= 3 ? 'onSwitch' : 'onCopy']).toHaveBeenCalledOnce();
    expect(result[switchId <= 3 ? 'onCopy' : 'onSwitch']).not.toHaveBeenCalled();
    expect(backgroundKeyDown).not.toHaveBeenCalled();
    expect(backgroundKeyUp).not.toHaveBeenCalled();

    window.removeEventListener('keydown', backgroundKeyDown);
    window.removeEventListener('keyup', backgroundKeyUp);
  });

  it.each([1, 2, 3, 4, 5])('maps physical footswitch %i to the advertised action', (switchId) => {
    const result = renderDialog();
    const handleFootswitch = (window as WindowWithPresetSlotDialogFootswitch).__jamPresetSlotDialogFootswitchHandler;
    expect(handleFootswitch?.(0)).toBe(false);
    expect(handleFootswitch?.(6)).toBe(false);
    expect(handleFootswitch?.(switchId)).toBe(true);
    expect(result[switchId <= 3 ? 'onSwitch' : 'onCopy']).toHaveBeenCalledOnce();
    expect(result[switchId <= 3 ? 'onCopy' : 'onSwitch']).not.toHaveBeenCalled();
  });

  it('suppresses footswitch hold keys and repeated presses while the choice is open', () => {
    const { onSwitch, onCopy, onClose } = renderDialog();
    const backgroundKeyDown = vi.fn();
    const backgroundKeyUp = vi.fn();
    window.addEventListener('keydown', backgroundKeyDown);
    window.addEventListener('keyup', backgroundKeyUp);
    for (const key of ['q', 'w', 'e', 'r', 't', 'a', 's', 'd', 'f', 'g']) {
      fireEvent.keyDown(window, { key });
      fireEvent.keyUp(window, { key });
    }
    fireEvent.keyDown(window, { key: '1', repeat: true });
    expect(onSwitch).not.toHaveBeenCalled();
    expect(onCopy).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(backgroundKeyDown).not.toHaveBeenCalled();
    expect(backgroundKeyUp).not.toHaveBeenCalled();
    window.removeEventListener('keydown', backgroundKeyDown);
    window.removeEventListener('keyup', backgroundKeyUp);
  });

  it('contains keyboard focus, closes with Escape, and restores the original focus', () => {
    const originalButton = document.createElement('button');
    document.body.appendChild(originalButton);
    originalButton.focus();
    const { getByRole, onClose, unmount } = renderDialog();
    const cancel = getByRole('button', { name: 'Cancel' });
    const copy = getByRole('button', { name: 'Copy to Slot 2' });

    expect(document.activeElement).toBe(cancel);
    fireEvent.keyDown(cancel, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(copy);
    fireEvent.keyDown(copy, { key: 'Tab' });
    expect(document.activeElement).toBe(cancel);
    fireEvent.keyDown(cancel, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledOnce();

    unmount();
    expect(document.activeElement).toBe(originalButton);
    originalButton.remove();
  });
});
