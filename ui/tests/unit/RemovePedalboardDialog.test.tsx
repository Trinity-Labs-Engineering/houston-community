import { fireEvent, render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { RemovePedalboardDialog } from '../../src/components/views/models/pedalboard/PedalboardDialogs';

vi.mock('../../src/components/views/models/ui/label', () => ({
  Label: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
}));

vi.mock('../../src/components/views/models/ui/input', () => ({
  Input: () => <input />,
}));

vi.mock('../../src/components/views/models/manager/managerBrowser', () => ({
  SwipeScrollViewport: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));

vi.mock('../../src/components/views/models/pedals/HardwarePedalTile', () => ({
  HardwarePedalTile: () => <div />,
}));

describe('RemovePedalboardDialog', () => {
  it('uses the pedal dialog theme and warns about existing presets before removal', () => {
    const onClose = vi.fn();
    const onConfirm = vi.fn();
    const { getByRole, getByText } = render(
      <RemovePedalboardDialog
        open
        boardNumber={2}
        boardName="Ambient Board"
        onClose={onClose}
        onConfirm={onConfirm}
      />,
    );

    const dialog = getByRole('alertdialog');
    expect(dialog.style.backgroundColor).toBe('rgb(241, 80, 37)');
    expect(getByText('Remove “Ambient Board”?')).toBeTruthy();
    expect(getByText(/“Ambient Board” may be used by existing presets/i)).toBeTruthy();

    const removeButton = getByRole('button', { name: 'Remove' });
    const removeIcon = removeButton.querySelector('.lucide-trash-2');
    expect(removeButton.classList.contains('justify-center')).toBe(true);
    expect(removeButton.classList.contains('gap-3')).toBe(true);
    expect(removeIcon?.classList.contains('h-7')).toBe(true);
    expect(removeIcon?.classList.contains('w-7')).toBe(true);

    fireEvent.click(removeButton);
    expect(onConfirm).toHaveBeenCalledOnce();
    expect(onClose).not.toHaveBeenCalled();
  });
});
