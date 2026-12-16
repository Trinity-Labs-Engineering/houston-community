import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ParallelLoopWarningDialog } from '../../src/components/views/models/preset-editor/PresetEditorDialogs';

vi.mock('../../src/components/views/models/ui/PaletteSettingsDialog', () => ({ PaletteSettingsDialog: () => null }));

describe('ParallelLoopWarningDialog', () => {
  it('opens My Pedalboard only when its secondary action is chosen', () => {
    const onClose = vi.fn();
    const onOpenPedalboard = vi.fn();
    render(<ParallelLoopWarningDialog open compatiblePedals={[]} onClose={onClose} onOpenPedalboard={onOpenPedalboard} />);
    expect(screen.getByText('Assign a pedal to L1, L2, or L3 in My Pedalboard.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Go to My Pedalboard' }));
    expect(onClose).toHaveBeenCalled();
    expect(onOpenPedalboard).toHaveBeenCalledTimes(1);
  });

  it('shows compatible pedal blocks and can be dismissed', () => {
    const onClose = vi.fn();
    const onOpenPedalboard = vi.fn();
    const compatiblePedals = [{
      loopId: 'L2',
      pedal: { id: 'chorus', name: 'Chorus', type: 'modulation', color: '#2563eb', shape: 'rounded' as const },
    }];
    const { rerender } = render(<ParallelLoopWarningDialog open compatiblePedals={compatiblePedals} onClose={onClose} onOpenPedalboard={onOpenPedalboard} />);
    expect(screen.getByRole('alertdialog', { name: 'Bus B Requires a Parallel-Capable Loop: Try These Instead' })).toBeTruthy();
    expect(screen.getByRole('img', { name: 'Chorus' }).hasAttribute('data-physical-pedal-block')).toBe(true);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Got It' }));
    fireEvent.click(screen.getByRole('button', { name: 'Got It' }));
    expect(onOpenPedalboard).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
    rerender(<ParallelLoopWarningDialog open={false} compatiblePedals={compatiblePedals} onClose={onClose} onOpenPedalboard={onOpenPedalboard} />);
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });
});
