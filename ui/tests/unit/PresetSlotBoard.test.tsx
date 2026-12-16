import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { PresetSlotBoard } from '../../src/components/views/models/presets/PresetSlotBoard';

describe('PresetSlotBoard function slots', () => {
  it('renders empty and populated function slots with the same full-tile treatment', () => {
    render(
      <PresetSlotBoard
        slots={[
          {
            id: 1,
            name: 'Preset 1',
            displayName: 'Toggle Tuner',
            displayTag: '',
            description: 'Empty preset',
            color: '#123456',
          },
          {
            id: 2,
            name: 'Clean',
            displayName: 'Toggle Tuner',
            displayTag: '',
            description: 'Populated preset',
            color: '#123456',
          },
        ]}
        deletedSlots={new Set([1])}
        activeSlotId={null}
        onSelectSlot={vi.fn()}
        renderDeletedSlotsAsFilled
      />,
    );

    const functionButtons = screen.getAllByRole('button');
    const functionLabels = screen.getAllByText('Toggle Tuner');

    expect(functionButtons).toHaveLength(2);
    expect((functionButtons[0].firstElementChild as HTMLElement).style.backgroundColor).toBe('rgb(18, 52, 86)');
    expect((functionButtons[1].firstElementChild as HTMLElement).style.backgroundColor).toBe('rgb(18, 52, 86)');
    expect(functionLabels[0].className).toBe(functionLabels[1].className);
  });

  it('renders shift functions as a dominant icon with a compact label', () => {
    const { container } = render(
      <PresetSlotBoard
        slots={[
          {
            id: 1,
            name: 'Clean',
            displayName: 'Recorder',
            displayIcon: <svg data-testid="shift-recorder-icon" />,
            displayTag: '',
            description: 'Shift function',
            color: '#E63946',
          },
        ]}
        deletedSlots={new Set()}
        activeSlotId={null}
      />,
    );

    const functionSurface = container.querySelector('[data-preset-function-slot="true"]') as HTMLElement;
    const label = screen.getByText('Recorder');

    expect(functionSurface).not.toBeNull();
    expect(functionSurface.querySelector('[data-testid="shift-recorder-icon"]')).not.toBeNull();
    expect(label.className).toContain('text-[clamp(1.25rem,2vw,1.8rem)]');
    expect(label.className).not.toContain('text-[clamp(2.625rem,3.75vw,3.375rem)]');
  });

  it('centres function content across the card with a small optical lift', () => {
    const { container } = render(
      <PresetSlotBoard
        slots={[{
          id: 1,
          name: 'Amp Channel',
          displayName: 'Amp Channel',
          displayIcon: <svg aria-hidden="true" />,
          displayTag: '',
          description: 'MIDI utility',
          color: '#F15025',
        }]}
        deletedSlots={new Set()}
        activeSlotId={null}
        renderDeleteAction={() => <span>Delete</span>}
        renderSlotAction={() => <span>Edit</span>}
      />,
    );

    const functionSurface = container.querySelector('[data-preset-function-slot="true"]') as HTMLElement;

    expect(functionSurface.className).toContain('inset-0');
    expect(functionSurface.className).toContain('-translate-x-2');
    expect(functionSurface.className).toContain('pb-2');
    expect(functionSurface.className).not.toContain('right-20');
  });

  it('keeps lettering white on the standard scheme', () => {
    render(<PresetSlotBoard slots={[
      { id: 1, name: 'Light', description: '', color: '#FFFFFF' },
      { id: 2, name: 'Dark', description: '', color: '#000000' },
    ]} activeSlotId={1} deletedSlots={new Set()} />);
    expect(getComputedStyle(screen.getByText('Light', { selector: '[data-preset-slot-name]' })).color).toBe('rgb(255, 255, 255)');
    expect(getComputedStyle(screen.getByText('Dark', { selector: '[data-preset-slot-name]' })).color).toBe('rgb(255, 255, 255)');
  });

  it('uses preset colours only as outlines for inactive slots when requested', () => {
    render(
      <PresetSlotBoard
        slots={[
          { id: 1, name: 'Clean', description: 'Clean preset', tag: 'Warm clean', color: '#123456' },
          { id: 2, name: 'Drive', description: 'Drive preset', color: '#E63946' },
        ]}
        deletedSlots={new Set()}
        activeSlotId={2}
        inactiveSlotAppearance="outline"
        renderDeleteAction={() => <span aria-hidden="true">X</span>}
      />,
    );

    const inactiveTile = screen.getByRole('button', { name: /Clean/ });
    const activeTile = screen.getByRole('button', { name: /Drive/ });
    const inactiveSurface = inactiveTile.firstElementChild as HTMLElement;
    const activeSurface = activeTile.firstElementChild as HTMLElement;

    expect(inactiveTile.className).toContain('border-4');
    expect(inactiveTile.style.borderColor).toBe('rgb(18, 52, 86)');
    expect(inactiveSurface.style.backgroundColor).toBe('var(--app-surface-panel)');
    expect(inactiveSurface.style.color).toBe('var(--app-text-primary)');
    expect(screen.getByText('Clean').className).not.toContain('text-white');
    expect(activeTile.className).not.toContain('border-4');
    expect(activeTile.style.borderColor).toBe('');
    expect(activeSurface.style.backgroundColor).toBe('rgb(230, 57, 70)');
  });

  it('shows multiple enabled stompboxes in full colour and bypassed stompboxes as coloured outlines', () => {
    render(
      <PresetSlotBoard
        slots={[
          { id: 1, name: 'Drive', description: 'Loop 1', color: '#E63946', stompboxActive: true },
          { id: 2, name: 'Delay', description: 'Loop 2', color: '#123456', stompboxActive: false },
          { id: 3, name: 'Reverb', description: 'Loop 3', color: '#22C55E', stompboxActive: true },
        ]}
        deletedSlots={new Set()}
        activeSlotId={null}
        inactiveSlotAppearance="outline"
      />,
    );

    const drive = screen.getByRole('button', { name: /Drive, active/ });
    const delay = screen.getByRole('button', { name: /Delay, bypassed/ });
    const reverb = screen.getByRole('button', { name: /Reverb, active/ });

    expect(drive.className).not.toContain('border-4');
    expect((drive.firstElementChild as HTMLElement).style.backgroundColor).toBe('rgb(230, 57, 70)');
    expect(reverb.className).not.toContain('border-4');
    expect((reverb.firstElementChild as HTMLElement).style.backgroundColor).toBe('rgb(34, 197, 94)');
    expect(delay.className).toContain('border-4');
    expect(delay.style.borderColor).toBe('rgb(18, 52, 86)');
    expect((delay.firstElementChild as HTMLElement).style.backgroundColor).toBe('var(--app-surface-panel)');
    expect((delay.firstElementChild as HTMLElement).style.color).toBe('var(--app-text-primary)');
    expect(screen.queryByText('Active')).toBeNull();
    expect(screen.queryByText('Bypassed')).toBeNull();
  });

  it('makes populated and empty shift function tiles touch-selectable', () => {
    const onSelectSlot = vi.fn();
    render(
      <PresetSlotBoard
        slots={[
          {
            id: 1,
            name: 'Clean',
            displayName: 'Recorder',
            displayIcon: <svg aria-hidden="true" />,
            displayTag: '',
            description: 'Populated shift function',
            color: '#E63946',
          },
          {
            id: 2,
            name: 'Preset 2',
            displayName: 'Tuner',
            displayIcon: <svg aria-hidden="true" />,
            displayTag: '',
            description: 'Empty shift function',
            color: '#EAB308',
          },
        ]}
        deletedSlots={new Set([2])}
        activeSlotId={1}
        onSelectSlot={onSelectSlot}
        renderDeletedSlotsAsFilled
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Recorder/ }));
    fireEvent.click(screen.getByRole('button', { name: /Tuner/ }));

    expect(onSelectSlot).toHaveBeenNthCalledWith(1, 1);
    expect(onSelectSlot).toHaveBeenNthCalledWith(2, 2);
  });

  it('makes empty slots selectable copy destinations in copy mode', () => {
    const onSelectSlot = vi.fn();
    render(
      <PresetSlotBoard
        slots={[
          {
            id: 1,
            name: 'Clean',
            description: 'Source preset',
            color: '#123456',
          },
          {
            id: 2,
            name: 'Preset 2',
            description: 'Empty slot',
            color: '#123456',
          },
        ]}
        deletedSlots={new Set([2])}
        activeSlotId={1}
        isCopyMode
        copySourceSlotId={1}
        copyTargetSlotIds={new Set()}
        onSelectSlot={onSelectSlot}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Copy Preset to Slot 2' }));

    expect(onSelectSlot).toHaveBeenCalledWith(2);
  });

  it('uses one empty-slot surface with separate full-slot and circled-add targets', () => {
    const onAddSlot = vi.fn();
    const { container } = render(
      <PresetSlotBoard
        slots={[
          {
            id: 1,
            name: 'Preset 1',
            description: 'Empty slot',
            color: '#123456',
          },
        ]}
        deletedSlots={new Set([1])}
        activeSlotId={null}
        onAddSlot={onAddSlot}
      />,
    );

    const slot = container.querySelector('[data-preset-slot-id="1"]') as HTMLElement;
    const fullSlotTarget = slot.querySelector('[data-preset-empty-slot-primary="true"]') as HTMLButtonElement;
    const circledAddTarget = slot.querySelector('[data-preset-empty-slot-add="true"]') as HTMLButtonElement;

    expect(fullSlotTarget).not.toBeNull();
    expect(circledAddTarget).not.toBeNull();
    expect(fullSlotTarget.contains(circledAddTarget)).toBe(false);
    expect((circledAddTarget.querySelector('svg') as SVGElement).style.color).toBe('rgb(241, 80, 37)');

    fireEvent.click(fullSlotTarget);
    fireEvent.click(circledAddTarget);

    expect(onAddSlot).toHaveBeenNthCalledWith(1, 1);
    expect(onAddSlot).toHaveBeenNthCalledWith(2, 1);
  });

  it('spins the circled add glyph when pressed', () => {
    const animate = vi.fn();
    const originalAnimate = SVGElement.prototype.animate;
    Object.defineProperty(SVGElement.prototype, 'animate', {
      configurable: true,
      value: animate,
    });

    try {
      const { container } = render(
        <PresetSlotBoard
          slots={[{
            id: 1,
            name: 'Preset 1',
            description: 'Empty slot',
            color: '#123456',
          }]}
          deletedSlots={new Set([1])}
          activeSlotId={null}
          onAddSlot={vi.fn()}
        />,
      );

      const circledAddTarget = container.querySelector('[data-preset-empty-slot-add="true"]') as HTMLButtonElement;
      fireEvent.pointerDown(circledAddTarget);

      expect(animate).toHaveBeenCalledWith(
        [
          { transform: 'rotate(0deg)' },
          { transform: 'rotate(360deg)' },
        ],
        expect.objectContaining({ duration: 440 }),
      );
    } finally {
      if (originalAnimate) {
        Object.defineProperty(SVGElement.prototype, 'animate', {
          configurable: true,
          value: originalAnimate,
        });
      } else {
        delete (SVGElement.prototype as SVGElement & { animate?: typeof animate }).animate;
      }
    }
  });

  it('tracks a pointer drag and reports the source and destination slots', () => {
    const onMoveSlot = vi.fn();
    const { container } = render(
      <PresetSlotBoard
        slots={[
          { id: 1, name: 'Clean', description: 'Clean preset', color: '#123456' },
          { id: 2, name: 'Drive', description: 'Drive preset', color: '#654321' },
          { id: 3, name: 'Preset 3', description: 'Empty slot', color: '#000000' },
        ]}
        deletedSlots={new Set([3])}
        activeSlotId={1}
        onSelectSlot={vi.fn()}
        onAddSlot={vi.fn()}
        onMoveSlot={onMoveSlot}
      />,
    );
    const source = screen.getByRole('button', { name: /Clean/ });
    const target = container.querySelector('[data-preset-slot-id="3"]') as HTMLElement;
    const board = container.querySelector('[data-preset-slot-board="true"]') as HTMLElement;
    Object.defineProperty(document, 'elementFromPoint', {
      configurable: true,
      value: vi.fn(() => target),
    });

    fireEvent.pointerDown(source, {
      pointerId: 17,
      pointerType: 'touch',
      isPrimary: true,
      clientX: 100,
      clientY: 100,
    });
    fireEvent.pointerMove(board, {
      pointerId: 17,
      pointerType: 'touch',
      isPrimary: true,
      clientX: 180,
      clientY: 140,
    });

    expect(target.getAttribute('data-preset-slot-drag-target')).toBe('true');

    fireEvent.pointerUp(board, {
      pointerId: 17,
      pointerType: 'touch',
      isPrimary: true,
      clientX: 180,
      clientY: 140,
    });

    expect(onMoveSlot).toHaveBeenCalledOnce();
    expect(onMoveSlot).toHaveBeenCalledWith(1, 3);
  });

  it('extends only the LCD-facing corner radius on bottom slots 3 and 5', () => {
    const { container } = render(
      <PresetSlotBoard
        slots={Array.from({ length: 5 }, (_, index) => ({
          id: index + 1,
          name: `Preset ${index + 1}`,
          description: 'Preset',
          color: '#123456',
        }))}
        deletedSlots={new Set()}
        activeSlotId={null}
        onSelectSlot={vi.fn()}
      />,
    );

    const slotTile = (slotId: number) => (
      container.querySelector(`[data-preset-slot-id="${slotId}"]`)?.firstElementChild as HTMLElement
    );

    expect(slotTile(3).style.borderBottomLeftRadius).toBe('2.4rem');
    expect(slotTile(3).style.borderBottomRightRadius).toBe('');
    expect(slotTile(5).style.borderBottomRightRadius).toBe('2.4rem');
    expect(slotTile(5).style.borderBottomLeftRadius).toBe('');
    expect(slotTile(4).style.borderBottomLeftRadius).toBe('');
    expect(slotTile(4).style.borderBottomRightRadius).toBe('');
    expect(slotTile(3).className).toContain('rounded-xl');
    expect(slotTile(5).className).toContain('rounded-xl');
  });
});
