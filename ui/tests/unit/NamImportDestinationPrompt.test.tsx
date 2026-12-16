import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { NamImportDestinationPrompt } from '../../src/components/views/models/virtual-stack/NamImportDestinationPrompt';

describe('NAM import destination prompt', () => {
  it('lets one unresolved archive choose the pedal or amp library', () => {
    const onChoose = vi.fn();
    const onLater = vi.fn();
    render(
      <NamImportDestinationPrompt
        pack={{
          id: 'mystery-pack',
          name: 'Mystery Pack',
          fileCount: 2,
          classification: 'unknown',
          files: [
            { name: 'capture one', relativePath: 'capture-one.nam' },
            { name: 'capture two', relativePath: 'capture-two.nam' },
          ],
        }}
        onChoose={onChoose}
        onLater={onLater}
      />,
    );

    expect(screen.getByRole('dialog', { name: 'Choose Destination for NAM Pack Mystery Pack' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Pedal Captures/ }));
    expect(onChoose).toHaveBeenCalledWith('pedals');

    fireEvent.click(screen.getByRole('button', { name: /Amp Captures/ }));
    expect(onChoose).toHaveBeenCalledWith('amps');

    fireEvent.click(screen.getByRole('button', { name: 'Choose Later' }));
    expect(onLater).toHaveBeenCalledOnce();
  });
});
