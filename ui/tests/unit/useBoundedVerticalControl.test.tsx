import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useBoundedVerticalControl } from '../../src/components/views/models/virtual-stack/useBoundedVerticalControl';
import { installRafController } from './rafController';

interface HarnessProps {
  value?: number;
  min?: number;
  max?: number;
  step?: number;
  orientation?: 'horizontal' | 'vertical';
  onCommit: (value: number) => void;
  onPreview?: (value: number, interactionId: string, sequence: number) => void;
  registerExternalPreview?: (handler: ((value: number) => void) | null) => void;
}

function Harness({ value = 0.5, min = 0, max = 1, step, orientation, onCommit, onPreview, registerExternalPreview }: HarnessProps) {
  const control = useBoundedVerticalControl({
    value,
    min,
    max,
    step,
    orientation,
    onCommit,
    onPreview,
    registerExternalPreview,
  });
  return (
    <div
      data-testid="control"
      data-rendered-value={control.renderedValue}
      {...control.keyboardProps}
      {...control.pointerProps}
    />
  );
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('useBoundedVerticalControl', () => {
  it('moves horizontal stepped controls right to increase and left to decrease', () => {
    installRafController();
    const onCommit = vi.fn();
    render(<Harness value={1} max={2} step={1} orientation="horizontal" onCommit={onCommit} />);
    const control = screen.getByTestId('control');
    const pointer = { pointerId: 21, pointerType: 'touch', isPrimary: true, button: 0 };
    fireEvent.pointerDown(control, { ...pointer, clientX: 100, clientY: 100 });
    fireEvent.pointerUp(control, { ...pointer, clientX: 204, clientY: 100 });
    expect(onCommit).toHaveBeenLastCalledWith(2);
    fireEvent.pointerDown(control, { ...pointer, clientX: 100, clientY: 100 });
    fireEvent.pointerUp(control, { ...pointer, clientX: -4, clientY: 100 });
    expect(onCommit).toHaveBeenLastCalledWith(0);
    onCommit.mockClear();
    fireEvent.pointerDown(control, { ...pointer, clientX: 100, clientY: 100 });
    fireEvent.pointerUp(control, { ...pointer, clientX: 100, clientY: 0 });
    expect(onCommit).not.toHaveBeenCalled();
    fireEvent.keyDown(control, { key: 'ArrowRight' });
    expect(onCommit).toHaveBeenLastCalledWith(2);
  });

  it('does not commit an unchanged pointer tap', () => {
    installRafController();
    const onCommit = vi.fn();
    const onPreview = vi.fn();
    render(<Harness onCommit={onCommit} onPreview={onPreview} />);
    const control = screen.getByTestId('control');

    fireEvent.pointerDown(control, {
      pointerId: 9,
      pointerType: 'touch',
      isPrimary: true,
      clientY: 100,
      button: 0,
    });
    fireEvent.pointerUp(control, {
      pointerId: 9,
      pointerType: 'touch',
      isPrimary: true,
      clientY: 100,
    });

    expect(onPreview).not.toHaveBeenCalled();
    expect(onCommit).not.toHaveBeenCalled();
  });

  it('ignores touchscreen contact jitter around a tap', () => {
    const raf = installRafController();
    const onCommit = vi.fn();
    const onPreview = vi.fn();
    render(<Harness onCommit={onCommit} onPreview={onPreview} />);
    const control = screen.getByTestId('control');

    fireEvent.pointerDown(control, {
      pointerId: 10,
      pointerType: 'touch',
      isPrimary: true,
      clientY: 100,
      button: 0,
    });
    fireEvent.pointerMove(control, {
      pointerId: 10,
      pointerType: 'touch',
      isPrimary: true,
      clientY: 97,
    });
    raf.flush();
    fireEvent.pointerUp(control, {
      pointerId: 10,
      pointerType: 'touch',
      isPrimary: true,
      clientY: 98,
    });

    expect(onPreview).not.toHaveBeenCalled();
    expect(onCommit).not.toHaveBeenCalled();
  });

  it('coalesces pointer motion and commits exactly once on pointer-up', () => {
    const raf = installRafController();
    const onCommit = vi.fn();
    const onPreview = vi.fn();
    render(<Harness onCommit={onCommit} onPreview={onPreview} />);
    const control = screen.getByTestId('control');

    fireEvent.pointerDown(control, {
      pointerId: 7,
      pointerType: 'touch',
      isPrimary: true,
      clientY: 100,
      button: 0,
    });
    for (let index = 0; index < 100; index += 1) {
      fireEvent.pointerMove(control, {
        pointerId: 7,
        pointerType: 'touch',
        isPrimary: true,
        clientY: 100 - index,
      });
    }

    expect(raf.pending()).toBe(1);
    expect(onCommit).not.toHaveBeenCalled();
    raf.flush();
    expect(onPreview).toHaveBeenCalledTimes(1);
    expect(onCommit).not.toHaveBeenCalled();

    fireEvent.pointerUp(control, {
      pointerId: 7,
      pointerType: 'touch',
      isPrimary: true,
      clientY: 1,
    });
    fireEvent.lostPointerCapture(control, { pointerId: 7, pointerType: 'touch' });

    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit.mock.calls[0]?.[0]).toBeCloseTo(0.975);
  });

  it('restores the audible value when a drag releases back at its starting point', () => {
    const raf = installRafController();
    const onCommit = vi.fn();
    const onPreview = vi.fn();
    render(<Harness onCommit={onCommit} onPreview={onPreview} />);
    const control = screen.getByTestId('control');
    const pointer = { pointerId: 7, pointerType: 'touch', isPrimary: true, button: 0 };
    fireEvent.pointerDown(control, { ...pointer, clientY: 100 });
    fireEvent.pointerMove(control, { ...pointer, clientY: 40 });
    raf.flush();
    expect(onPreview.mock.calls[0][0]).toBeGreaterThan(0.5);
    fireEvent.pointerUp(control, { ...pointer, clientY: 100 });
    expect(onCommit).toHaveBeenCalledWith(0.5);
  });

  it('restores the committed value after cancellation when a preview was audible', () => {
    const raf = installRafController();
    const onCommit = vi.fn();
    const onPreview = vi.fn();
    render(<Harness onCommit={onCommit} onPreview={onPreview} />);
    const control = screen.getByTestId('control');

    fireEvent.pointerDown(control, {
      pointerId: 3,
      pointerType: 'touch',
      isPrimary: true,
      clientY: 100,
      button: 0,
    });
    fireEvent.pointerMove(control, {
      pointerId: 3,
      pointerType: 'touch',
      isPrimary: true,
      clientY: 20,
    });
    raf.flush();
    expect(onPreview).toHaveBeenCalledTimes(1);

    fireEvent.pointerCancel(control, {
      pointerId: 3,
      pointerType: 'touch',
      isPrimary: true,
      clientY: 20,
    });
    fireEvent.lostPointerCapture(control, { pointerId: 3, pointerType: 'touch' });

    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith(0.5);
    expect(control.dataset.renderedValue).toBe('0.5');
  });

  it('ignores secondary pointers and cancellation before any preview', () => {
    installRafController();
    const onCommit = vi.fn();
    const onPreview = vi.fn();
    render(<Harness onCommit={onCommit} onPreview={onPreview} />);
    const control = screen.getByTestId('control');

    fireEvent.pointerDown(control, {
      pointerId: 2,
      pointerType: 'touch',
      isPrimary: false,
      clientY: 100,
      button: 0,
    });
    fireEvent.pointerMove(control, {
      pointerId: 2,
      pointerType: 'touch',
      isPrimary: false,
      clientY: 0,
    });
    fireEvent.pointerUp(control, {
      pointerId: 2,
      pointerType: 'touch',
      isPrimary: false,
      clientY: 0,
    });
    expect(onCommit).not.toHaveBeenCalled();
    expect(onPreview).not.toHaveBeenCalled();

    fireEvent.pointerDown(control, {
      pointerId: 1,
      pointerType: 'touch',
      isPrimary: true,
      clientY: 100,
      button: 0,
    });
    fireEvent.pointerCancel(control, {
      pointerId: 1,
      pointerType: 'touch',
      isPrimary: true,
      clientY: 100,
    });
    expect(onCommit).not.toHaveBeenCalled();
  });

  it('keeps expression preview local and commits keyboard changes once', () => {
    const onCommit = vi.fn();
    let externalPreview: ((value: number) => void) | null = null;
    render(
      <Harness
        onCommit={onCommit}
        registerExternalPreview={(handler) => {
          externalPreview = handler;
        }}
      />,
    );
    const control = screen.getByTestId('control');

    act(() => externalPreview?.(0.8));
    expect(control.dataset.renderedValue).toBe('0.8');
    expect(onCommit).not.toHaveBeenCalled();

    fireEvent.keyDown(control, { key: 'ArrowUp' });
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith(0.81);
  });
});
