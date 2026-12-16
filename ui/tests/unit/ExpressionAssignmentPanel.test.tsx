import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { OnScreenKeyboard } from '@artemis-os/on-screen-keyboard';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ExpressionAssignmentPanel } from '../../src/components/views/models/virtual-stack/ExpressionAssignmentPanel';
import { ExpressionAssignmentRange } from '../../src/components/views/models/virtual-stack/ExpressionAssignmentRange';
import {
  normaliseParameterExpressionAssignment,
  type ParameterExpressionAssignment,
} from '../../src/lib/presetExpressionAssignments';

const runtime = vi.hoisted(() => ({
  connect: vi.fn(),
  listeners: new Set<(event: { pedal: number; value: number }) => void>(),
}));
vi.mock('../../src/lib/houstonApi', () => ({ connectHoustonApi: runtime.connect }));
beforeEach(() => {
  runtime.listeners.clear();
  runtime.connect.mockReset().mockResolvedValue({
    subscribeExpressionEvents: (listener: (event: { pedal: number; value: number }) => void) => {
      runtime.listeners.add(listener);
      return () => runtime.listeners.delete(listener);
    },
  });
});

describe('ExpressionAssignmentPanel', () => {
  it('edits the enforced range and expression direction', () => {
    const onChange = vi.fn();

    function Harness() {
      const [assignment, setAssignment] = useState<ParameterExpressionAssignment | null>(null);
      return (
        <ExpressionAssignmentPanel
          control={{ label: 'Feedback', value: 5, min: 0, max: 10, step: 1 }}
          assignment={assignment}
          onAssignmentChange={(next) => {
            setAssignment(next);
            onChange(next);
          }}
        />
      );
    }

    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'EXP1' }));
    for (let i = 0; i < 2; i++) fireEvent.keyDown(screen.getByRole('slider', { name: 'Minimum expression value' }), { key: 'ArrowRight' });
    for (let i = 0; i < 2; i++) fireEvent.keyDown(screen.getByRole('slider', { name: 'Maximum expression value' }), { key: 'ArrowLeft' });
    fireEvent.click(screen.getByRole('button', { name: 'Inverted' }));

    expect(onChange).toHaveBeenLastCalledWith({
      pedal: 1,
      minimum: 2,
      maximum: 8,
      inverted: true,
    });
    expect(screen.getByRole('button', { name: 'Inverted' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('offers clock subdivisions only for eligible tempo controls', () => {
    const onChange = vi.fn();

    function Harness() {
      const [assignment, setAssignment] = useState<ParameterExpressionAssignment | null>(null);
      return (
        <ExpressionAssignmentPanel
          control={{ label: 'BPM', value: 120, min: 24, max: 360, step: 1 }}
          assignment={assignment}
          clockEligible
          onAssignmentChange={(next) => {
            setAssignment(next);
            onChange(next);
          }}
        />
      );
    }

    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Clock' }));
    for (let step = 0; step < 3; step += 1) fireEvent.click(screen.getByRole('button', { name: 'Next subdivision' }));

    expect(onChange).toHaveBeenLastCalledWith({ source: 'clock', subdivision: 4 });
    expect(screen.queryByRole('slider', { name: 'Minimum expression value' })).toBeNull();
  });

  it('enters a manual tempo with the numpad and applies the selected multiplier', () => {
    const onApply = vi.fn();
    render(<>
      <ExpressionAssignmentPanel control={{ label: 'Tempo', value: 120, min: 24, max: 360 }}
        assignment={null} clockEligible onAssignmentChange={vi.fn()} onManualTempoChange={onApply} />
      <OnScreenKeyboard />
    </>);
    const input = screen.getByRole('textbox', { name: 'Manual tempo BPM' }) as HTMLInputElement;
    fireEvent.change(input, { target: { value: '' } });
    expect(screen.getByRole('button', { name: 'Apply' }).hasAttribute('disabled')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Next subdivision' }));
    expect(onApply).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Previous subdivision' }));
    fireEvent.focus(input);
    fireEvent.click(screen.getByRole('button', { name: '9' }));
    fireEvent.click(screen.getByRole('button', { name: '0' }));
    expect(input.value).toBe('90');
    fireEvent.click(screen.getByRole('button', { name: 'Next subdivision' }));
    expect(onApply).toHaveBeenLastCalledWith(90, 2);
    fireEvent.click(screen.getByRole('button', { name: 'Next subdivision' }));
    expect(onApply).toHaveBeenLastCalledWith(90, 3);
    for (let step = 0; step < 4; step += 1) fireEvent.click(screen.getByRole('button', { name: 'Next subdivision' }));
    expect(screen.getByRole('button', { name: 'Next subdivision' }).hasAttribute('disabled')).toBe(true);
    for (let step = 0; step < 6; step += 1) fireEvent.click(screen.getByRole('button', { name: 'Previous subdivision' }));
    expect(screen.getByRole('button', { name: 'Previous subdivision' }).hasAttribute('disabled')).toBe(true);
  });

  it('limits manual subdivisions and adjusts a selection after raising the tempo', () => {
    const apply = vi.fn();
    render(<ExpressionAssignmentPanel control={{ label: 'BPM', value: 90, min: 24, max: 360 }}
      assignment={null} clockEligible onAssignmentChange={vi.fn()} onManualTempoChange={apply} />);
    for (let i = 0; i < 3; i++) fireEvent.click(screen.getByRole('button', { name: 'Next subdivision' }));
    expect(apply).toHaveBeenLastCalledWith(90, 4);
    fireEvent.change(screen.getByRole('textbox', { name: 'Manual tempo BPM' }), { target: { value: '180' } });
    expect(screen.getByText('8th note')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Next subdivision' }).hasAttribute('disabled')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect(apply).toHaveBeenLastCalledWith(180, 2);
  });

  it('shows the effective subdivision as the live clock changes', () => {
    const props = { control: { label: 'BPM', value: 360, min: 24, max: 360 },
      assignment: { source: 'clock' as const, subdivision: 4 as const }, clockEligible: true, onAssignmentChange: vi.fn() };
    const { rerender } = render(<ExpressionAssignmentPanel {...props} clockBpm={90} />);
    expect(screen.getByText('16th note')).toBeTruthy();
    rerender(<ExpressionAssignmentPanel {...props} clockBpm={180} />);
    expect(screen.getByText('8th note')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Next subdivision' }).hasAttribute('disabled')).toBe(true);
    rerender(<ExpressionAssignmentPanel {...props} clockBpm={361} />);
    expect(screen.getByText('Tempo out of range')).toBeTruthy();
  });

  it('normalises persisted clock assignments and rejects unsupported divisions', () => {
    expect(normaliseParameterExpressionAssignment({ source: 'clock', subdivision: 6 })).toEqual({
      source: 'clock',
      subdivision: 6,
    });
    expect(normaliseParameterExpressionAssignment({ source: 'clock', subdivision: 5 })).toEqual({
      source: 'clock',
      subdivision: 1,
    });
  });

  it('shows the selected expression source and inversion without writing assignments or audio parameters', async () => {
    const onAssignmentChange = vi.fn();
    const onValuePreview = vi.fn();
    const props = { control: { label: 'Feedback', value: 5, min: 0, max: 10, step: 1 },
      assignment: { pedal: 1 as const, minimum: 2, maximum: 8, inverted: false }, onAssignmentChange, onValuePreview };
    const { rerender, unmount } = render(<ExpressionAssignmentPanel {...props} />);
    await waitFor(() => expect(runtime.listeners.size).toBe(1));
    const emit = (pedal: number, value: number) => act(() => runtime.listeners.forEach(listener => listener({ pedal, value })));
    const meter = screen.getByRole('meter', { name: 'Assigned expression value' });
    emit(2, 127);
    expect(meter.getAttribute('aria-valuenow')).toBe('5');
    emit(1, 0);
    expect(meter.getAttribute('aria-valuenow')).toBe('2');
    emit(1, 127);
    expect(meter.getAttribute('aria-valuenow')).toBe('8');
    rerender(<ExpressionAssignmentPanel {...props} control={{ ...props.control, value: 8 }}
      assignment={{ ...props.assignment, inverted: true }} />);
    expect(meter.getAttribute('aria-valuenow')).toBe('2');
    await waitFor(() => expect(onValuePreview).toHaveBeenLastCalledWith(2));
    emit(1, 0);
    expect(meter.getAttribute('aria-valuenow')).toBe('8');
    expect(onAssignmentChange).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    unmount();
    expect(runtime.listeners.size).toBe(0);
  });

  it('formats live values and bound labels as percentages without rescaling assignments', () => {
    const change = vi.fn();
    const { container } = render(<ExpressionAssignmentPanel runtimeEnabled={false}
      control={{ label: 'Mix', value: 0.5, min: 0, max: 1, step: 0.1 }}
      assignment={{ pedal: 1, minimum: 0.2, maximum: 0.8 }} onAssignmentChange={change} />);
    expect(screen.getByText('50%')).toBeTruthy();
    expect(screen.getByText('20%')).toBeTruthy();
    expect(screen.getByText('80%')).toBeTruthy();
    const fill = container.querySelector<HTMLElement>('.assignment-range-fill')!;
    expect(fill.style.marginLeft).toBe('20%');
    expect(fill.style.width).toBe('30%');
    fireEvent.keyDown(screen.getByRole('slider', { name: 'Minimum expression value' }), { key: 'ArrowRight' });
    expect(change).toHaveBeenLastCalledWith(expect.objectContaining({ minimum: expect.closeTo(0.3), maximum: 0.8 }));
  });

  it.each([[-10, 2, '0%'], [20, 8, '60%']])('keeps a stationary out-of-range value %s inside the handles', (value, expected, width) => {
    const { container } = render(<ExpressionAssignmentPanel runtimeEnabled={false}
      control={{ label: 'Gain', value, min: 0, max: 10 }}
      assignment={{ pedal: 1, minimum: 2, maximum: 8 }} onAssignmentChange={vi.fn()} />);
    const meter = screen.getByRole('meter', { name: 'Assigned expression value' });
    expect(meter.getAttribute('aria-valuenow')).toBe(String(expected));
    expect(meter.getAttribute('aria-valuemin')).toBe('2');
    expect(meter.getAttribute('aria-valuemax')).toBe('8');
    expect(container.querySelector<HTMLElement>('.assignment-range-fill')!.style.marginLeft).toBe('20%');
    expect(container.querySelector<HTMLElement>('.assignment-range-fill')!.style.width).toBe(width);
    expect(container.querySelector<HTMLElement>('.assignment-range-marker')!.style.left).toBe(`${expected * 10}%`);
  });

  it('does not subscribe in a non-runtime preview', () => {
    render(<ExpressionAssignmentPanel runtimeEnabled={false}
      control={{ label: 'Gain', value: 0.5, min: 0, max: 1 }} assignment={{ pedal: 1 }} onAssignmentChange={vi.fn()} />);
    expect(runtime.connect).not.toHaveBeenCalled();
    expect(screen.getByRole('meter', { name: 'Assigned expression value' }).getAttribute('aria-valuenow')).toBe('0.5');
  });
});

describe('Expression Assignment range handles', () => {
  function mountRange(overrides: Partial<{ low: number; high: number; minimum: number; maximum: number; step: number }> = {}) {
    const props = { low: 0, high: 10, minimum: 2, maximum: 8, step: 1, ...overrides };
    const changed = vi.fn();
    function Harness() {
      const [range, setRange] = useState({ minimum: props.minimum, maximum: props.maximum });
      return <ExpressionAssignmentRange {...props} {...range} value={5} onChange={(field, value) => {
        changed(field, value); setRange(current => ({ ...current, [field]: value }));
      }} />;
    }
    const { container } = render(<Harness />);
    vi.spyOn(container.querySelector('[data-assignment-range-axis]')!, 'getBoundingClientRect').mockReturnValue({ width: 200 } as DOMRect);
    return { changed, min: screen.getByRole('slider', { name: 'Minimum expression value' }),
      max: screen.getByRole('slider', { name: 'Maximum expression value' }) };
  }
  const pointer = { pointerId: 31, pointerType: 'touch', isPrimary: true, button: 0, clientX: 40, clientY: 100 };

  it('keeps keyboard bounds independent and clamps them at the other handle', () => {
    const { min, max } = mountRange();
    fireEvent.keyDown(min, { key: 'End' });
    expect(min.getAttribute('aria-valuenow')).toBe('8');
    expect(max.getAttribute('aria-valuenow')).toBe('8');
    fireEvent.keyDown(max, { key: 'ArrowLeft' });
    expect(max.getAttribute('aria-valuenow')).toBe('8');
    fireEvent.keyDown(min, { key: 'Home' });
    expect(min.getAttribute('aria-valuenow')).toBe('0');
    expect(max.getAttribute('aria-valuenow')).toBe('8');
    fireEvent.keyDown(max, { key: 'Home' });
    expect(max.getAttribute('aria-valuenow')).toBe('0');
    expect(min.getAttribute('aria-valuemax')).toBe('0');
    expect(max.getAttribute('aria-valuemin')).toBe('0');
    expect(min.getAttribute('tabindex')).toBe('0');
    expect(max.getAttribute('tabindex')).toBe('0');
  });

  it.each(['pointerCancel', 'lostPointerCapture'] as const)('clamps touch dragging and restores the original bound on %s', eventName => {
    const { min, max, changed } = mountRange();
    fireEvent.pointerDown(min, pointer);
    expect(min.hasPointerCapture(pointer.pointerId)).toBe(true);
    fireEvent.pointerMove(min, { ...pointer, clientX: 500 });
    expect(min.getAttribute('aria-valuenow')).toBe('8');
    expect(max.getAttribute('aria-valuenow')).toBe('8');
    fireEvent[eventName](min, pointer);
    expect(changed).toHaveBeenLastCalledWith('minimum', 2);
    expect(min.getAttribute('aria-valuenow')).toBe('2');
    expect(max.getAttribute('aria-valuenow')).toBe('8');
    expect(min.hasPointerCapture(pointer.pointerId)).toBe(false);
  });

  it('clamps a cancelled bound if the other handle moved during the gesture', () => {
    const { min, max } = mountRange();
    fireEvent.pointerDown(min, pointer);
    fireEvent.pointerMove(min, { ...pointer, clientX: 0 });
    fireEvent.keyDown(max, { key: 'Home' });
    expect(max.getAttribute('aria-valuenow')).toBe('0');
    fireEvent.pointerCancel(min, pointer);
    expect(min.getAttribute('aria-valuenow')).toBe('0');
    expect(max.getAttribute('aria-valuenow')).toBe('0');
  });

  it('keeps fractional parameter precision and reaches an endpoint outside the step grid', () => {
    const { min, max, changed } = mountRange({ low: 0, high: 0.01005, minimum: 0.0002, maximum: 0.0098, step: 0.0001 });
    fireEvent.keyDown(min, { key: 'ArrowRight' });
    expect(changed).toHaveBeenLastCalledWith('minimum', 0.0003);
    expect(min.getAttribute('aria-valuenow')).toBe('0.0003');
    fireEvent.keyDown(max, { key: 'End' });
    expect(changed).toHaveBeenLastCalledWith('maximum', 0.01005);
    expect(max.getAttribute('aria-valuenow')).toBe('0.01005');
  });
});
