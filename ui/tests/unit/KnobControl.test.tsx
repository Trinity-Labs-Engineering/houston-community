import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { KnobControl } from '../../src/components/views/models/virtual-stack/KnobControl';
import { installRafController } from './rafController';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('KnobControl', () => {
  it('renders external previews locally and provides a single keyboard commit', () => {
    const onChange = vi.fn();
    let externalPreview: ((value: number) => void) | null = null;
    render(
      <KnobControl
        value={0.5}
        min={0}
        max={1}
        step={0.1}
        label="Gain"
        onChange={onChange}
        registerExternalPreview={(handler) => {
          externalPreview = handler;
        }}
      />,
    );
    const slider = screen.getByRole('slider', { name: 'Gain' });

    act(() => externalPreview?.(0.8));
    expect(slider.getAttribute('aria-valuenow')).toBe('0.8');
    expect(slider.getAttribute('aria-valuetext')).toBe('8.0');
    expect(onChange).not.toHaveBeenCalled();

    fireEvent.keyDown(slider, { key: 'ArrowRight' });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith(0.9);
  });

  it('shows Mix as a percentage while keyboard commits keep the native scale', () => {
    const onChange = vi.fn();
    render(<KnobControl label="Mix" min={0} max={1} step={0.1} value={0.5} showValue onChange={onChange} />);
    const slider = screen.getByRole('slider', { name: 'Mix' });
    expect(screen.getByText('50%')).toBeTruthy();
    expect(slider.getAttribute('aria-valuetext')).toBe('50%');
    fireEvent.keyDown(slider, { key: 'ArrowRight' });
    expect(onChange).toHaveBeenLastCalledWith(expect.closeTo(0.6));
  });

  it('restores the committed value when a pointer gesture cancels over an expression preview', () => {
    const raf = installRafController();
    const onChange = vi.fn();
    const onPreview = vi.fn();
    let externalPreview: ((value: number) => void) | null = null;
    render(
      <KnobControl
        value={0.5}
        min={0}
        max={1}
        label="Gain"
        onChange={onChange}
        onPreview={onPreview}
        registerExternalPreview={(handler) => {
          externalPreview = handler;
        }}
      />,
    );
    const slider = screen.getByRole('slider', { name: 'Gain' });
    act(() => externalPreview?.(0.8));

    fireEvent.pointerDown(slider, {
      pointerId: 8,
      pointerType: 'touch',
      isPrimary: true,
      button: 0,
      clientY: 100,
    });
    fireEvent.pointerMove(slider, {
      pointerId: 8,
      pointerType: 'touch',
      isPrimary: true,
      clientY: 20,
    });
    raf.flush();
    expect(onPreview).toHaveBeenCalledTimes(1);

    fireEvent.pointerCancel(slider, {
      pointerId: 8,
      pointerType: 'touch',
      isPrimary: true,
      clientY: 20,
    });

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith(0.5);
    expect(slider.getAttribute('aria-valuenow')).toBe('0.5');
  });

  it('commits the stepped middle value on double-click', () => {
    const onChange = vi.fn();
    render(
      <KnobControl
        value={0.1}
        min={0}
        max={1}
        step={0.1}
        label="Gain"
        onChange={onChange}
        resetOnDoubleClick
      />,
    );

    fireEvent.doubleClick(screen.getByRole('slider', { name: 'Gain' }));

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith(0.5);
  });
});
