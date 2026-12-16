import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { SvgKnobControl } from '../../src/components/views/models/pedals/SvgKnobControl';
import { KnobControl } from '../../src/components/views/models/virtual-stack/KnobControl';
import { installRafController } from './rafController';

for (const Control of [SvgKnobControl, KnobControl]) {
  describe(`${Control.name} double tap`, () => {
    it.each([undefined, 0, 0.25])('resets to the declared default (%s), falling back to noon', (defaultValue) => {
      const onChange = vi.fn();
      render(<Control value={0.9} min={0} max={1} label="Gain" defaultValue={defaultValue} onChange={onChange} resetOnDoubleClick />);
      const knob = screen.getByRole('slider');
      const pointer = { pointerId: 1, pointerType: 'touch', isPrimary: true, button: 0, clientX: 100, clientY: 100 };
      fireEvent.pointerDown(knob, pointer);
      fireEvent.pointerUp(knob, pointer);
      expect(onChange).not.toHaveBeenCalled();
      fireEvent.pointerDown(knob, pointer);
      fireEvent.pointerUp(knob, pointer);
      fireEvent.doubleClick(knob);
      expect(onChange).toHaveBeenCalledExactlyOnceWith(defaultValue ?? 0.5);
    });

    it('does not mistake a drag returning to its start, or cancellation, for a reset', () => {
      const raf = installRafController();
      const onChange = vi.fn();
      render(<Control value={0.9} min={0} max={1} label="Gain" onChange={onChange} resetOnDoubleClick />);
      const knob = screen.getByRole('slider');
      const pointer = { pointerId: 2, pointerType: 'touch', isPrimary: true, button: 0, clientX: 100, clientY: 100 };
      fireEvent.pointerDown(knob, pointer);
      fireEvent.pointerMove(knob, { ...pointer, clientY: 140 });
      raf.flush();
      fireEvent.pointerUp(knob, pointer);
      fireEvent.pointerDown(knob, pointer);
      fireEvent.pointerUp(knob, pointer);
      expect(onChange).not.toHaveBeenCalled();
      fireEvent.pointerDown(knob, pointer);
      fireEvent.pointerCancel(knob, pointer);
      fireEvent.pointerDown(knob, pointer);
      fireEvent.pointerUp(knob, pointer);
      expect(onChange).not.toHaveBeenCalled();
    });

    it('clamps and quantizes the reset value', () => {
      const onChange = vi.fn();
      render(<Control value={8} min={0} max={10} step={2} defaultValue={3} label="Gain" onChange={onChange} resetOnDoubleClick />);
      fireEvent.doubleClick(screen.getByRole('slider'));
      expect(onChange).toHaveBeenCalledExactlyOnceWith(4);
    });
  });
}

it('preserves tap-tempo behavior on tap pots', () => {
  const onChange = vi.fn();
  const onTap = vi.fn();
  render(<SvgKnobControl value={120} min={40} max={240} label="Tempo" onChange={onChange} onTap={onTap} />);
  const knob = screen.getByRole('slider');
  const pointer = { pointerId: 3, pointerType: 'touch', isPrimary: true, button: 0, clientX: 100, clientY: 100 };
  for (let i = 0; i < 2; i++) {
    fireEvent.pointerDown(knob, pointer);
    fireEvent.pointerUp(knob, pointer);
    fireEvent.click(knob);
  }
  expect(onTap).toHaveBeenCalledTimes(2);
  expect(onChange).not.toHaveBeenCalled();
});
