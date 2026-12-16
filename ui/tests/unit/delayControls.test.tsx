import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { delayTimeKnobProps, delayMilliseconds, nudgeDelayTime } from '../../src/lib/delayControls';
import { availableTempoSubdivisions } from '../../src/lib/tempoSubdivisions';
import { VIRTUAL_PEDALS } from '../../src/lib/presetPedalCatalog';
import { hydrateVirtualStack, serialiseVirtualStack } from '../../src/lib/presetEditorState';
import { SvgKnobControl } from '../../src/components/views/models/pedals/SvgKnobControl';
import { ExpressionAssignmentPanel } from '../../src/components/views/models/virtual-stack/ExpressionAssignmentPanel';
import { isMidiClockParameter, midiClockParameterValue } from '../../src/components/views/VirtualLoopEditor';
import { installRafController } from './rafController';

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('delay time controls', () => {
  it('renders ms, commits BPM, and carries clock/expression previews back into ms', () => {
    const onChange = vi.fn();
    let external: ((value: number) => void) | null = null;
    render(<SvgKnobControl label="Time (ms)" {...delayTimeKnobProps('dide.bpm', {
      value: 120, defaultValue: 120, min: 24, max: 6000, onChange,
      registerExternalPreview: handler => { external = handler; },
    })} />);
    const slider = screen.getByRole('slider', { name: 'Time (ms)' });
    expect(slider.getAttribute('aria-valuenow')).toBe('500');
    fireEvent.keyDown(slider, { key: 'Home' });
    expect(onChange).toHaveBeenLastCalledWith(6000);
    expect(slider.getAttribute('aria-valuetext')).toBe('10 ms');
    fireEvent.keyDown(slider, { key: 'End' });
    expect(onChange).toHaveBeenLastCalledWith(24);
    act(() => external?.(750));
    expect(slider.getAttribute('aria-valuenow')).toBe('80');
    fireEvent.keyDown(slider, { key: 'ArrowUp' });
    expect(onChange).toHaveBeenLastCalledWith(60000 / 81);
    expect(nudgeDelayTime(750, 24, 6000, 1)).toBe(60000 / 81);
  });

  it('does not quantise a synced time when selecting a knob without moving it', () => {
    const onChange = vi.fn();
    render(<SvgKnobControl label="Time" {...delayTimeKnobProps('delay.bpm', {
      value: 180, min: 24, max: 6000, onChange,
    })} />);
    const slider = screen.getByRole('slider', { name: 'Time' });
    const pointer = { pointerId: 3, pointerType: 'touch', isPrimary: true, button: 0, clientY: 200 };
    fireEvent.pointerDown(slider, pointer);
    fireEvent.pointerUp(slider, pointer);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('previews a logarithmic ms drag and rolls back using native BPM', () => {
    const raf = installRafController();
    const onChange = vi.fn(), onPreview = vi.fn();
    render(<SvgKnobControl label="Time" {...delayTimeKnobProps('echo.bpm', {
      value: 6000, min: 24, max: 6000, onChange, onPreview,
    })} />);
    const slider = screen.getByRole('slider', { name: 'Time' });
    const pointer = { pointerId: 4, pointerType: 'touch', isPrimary: true, button: 0 };
    fireEvent.pointerDown(slider, { ...pointer, clientY: 200 });
    fireEvent.pointerMove(slider, { ...pointer, clientY: 96 });
    raf.flush();
    expect(delayMilliseconds(onPreview.mock.calls[0][0])).toBeCloseTo(158);
    fireEvent.pointerCancel(slider, { ...pointer, clientY: 96 });
    expect(onChange).toHaveBeenLastCalledWith(6000);
  });

  it('retains old BPM values, expanded preset keys and expression bounds on reload', () => {
    for (const name of ['Delay', 'Digital Delay', 'Duck Delay', 'Echo', 'Reverse Delay']) {
      const template = VIRTUAL_PEDALS.find(p => p.name === name)!;
      const [pedal] = hydrateVirtualStack([{ ...template, parameters: { ...template.parameters, bpm: 120 },
        parameterDefs: template.parameterDefs!.map(def => def.key === 'bpm' ? { ...def, max: 360, label: 'BPM', display_name: 'BPM', pot_type: 'Tap Pot' } : def),
        metadata: { expression_assignments: { bpm: { pedal: 1, minimum: 60, maximum: 240, inverted: true } } },
      }]);
      expect(pedal.parameterDefs!.find(def => def.key === 'bpm')).toMatchObject({ max: 6000, label: 'Time (ms)', pot_type: 'Pot' });
      expect(pedal.parameters!.bpm).toBe(120);
      pedal.parameters!.bpm = 750;
      const [again] = hydrateVirtualStack(serialiseVirtualStack([pedal]));
      expect(again.parameters!.bpm).toBe(750);
      expect(again.metadata!.expression_assignments).toEqual(pedal.metadata!.expression_assignments);
    }
    expect(hydrateVirtualStack([{ name: 'Duck Delay', parameters: { time: 80 } }])[0].parameters!.bpm).toBe(750);
  });

  it('allows slapback clock subdivisions without raising modulation limits', () => {
    expect(isMidiClockParameter({ key: 'my_speed', label: 'Time (ms)', gtx_name: 'dide.bpm', pot_type: 'Pot' })).toBe(true);
    expect(availableTempoSubdivisions(120, 24, 6000)).toContain(8);
    expect(midiClockParameterValue({ min: 24, max: 6000, step: .1 }, 120, 8)).toBe(960);
    expect(midiClockParameterValue({ min: 24, max: 6000, step: .1 }, 750, 1)).toBe(750);
    expect(midiClockParameterValue({ min: 24, max: 360, step: .1 }, 120, 8)).toBe(360);
    expect(midiClockParameterValue({ min: 24, max: 360, step: .1 }, 750, 1)).toBeNull();
  });

  it('keeps tap tempo in the expression panel', () => {
    const onApply = vi.fn();
    let now = 1000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    render(<ExpressionAssignmentPanel control={{ label: 'Tempo (BPM)', value: 120, min: 24, max: 6000 }}
      assignment={null} runtimeEnabled={false} clockEligible onAssignmentChange={() => {}} onManualTempoChange={onApply} />);
    fireEvent.click(screen.getByRole('button', { name: 'Tap Tempo' }));
    now = 1500;
    fireEvent.click(screen.getByRole('button', { name: 'Tap Tempo' }));
    expect(onApply).toHaveBeenLastCalledWith(120, 1);
  });
});
