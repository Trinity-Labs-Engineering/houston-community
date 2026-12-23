import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { controlPosition, controlValue } from '../../src/lib/controlScale';
import { VIRTUAL_PEDALS } from '../../src/lib/presetPedalCatalog';
import { hydrateVirtualStack, serialiseVirtualStack } from '../../src/lib/presetEditorState';
import { modulationControlIsLogarithmic } from '../../src/lib/modulationControls';
import { SvgKnobControl } from '../../src/components/views/models/pedals/SvgKnobControl';
import { midiClockParameterValue } from '../../src/components/views/VirtualLoopEditor';
import { installRafController } from './rafController';
import { tempoTapHistory } from '../../src/lib/tempoSubdivisions';

afterEach(() => vi.unstubAllGlobals());

describe('modulation controls', () => {
  it('round-trips Rotary speeds in RPM independently of the song clock', () => {
    const rotary = VIRTUAL_PEDALS.find(p => p.id === 'mod-rotary')!;
    expect(rotary.parameters).toEqual({ drum: 30, horn: 35, drive: .1, crossover: 800, wet_dry: 100 });
    for (const motor of ['drum', 'horn']) {
      expect(modulationControlIsLogarithmic(`rotary.${motor}`)).toBe(true);
      expect(rotary.parameterDefs!.find(def => def.key === motor)?.pot_type).toBe('Pot');
    }
    const saved = serialiseVirtualStack([{
      ...rotary, instanceId: 'rotary-1', parameters: { ...rotary.parameters, drum: 320, horn: 375 },
    }]);
    expect(hydrateVirtualStack(saved)[0].parameters).toEqual({ ...rotary.parameters, drum: 320, horn: 375 });
  });

  it('gives slow sweeps useful knob travel while retaining native endpoint values', () => {
    expect(controlValue(.5, .1, 10, true)).toBeCloseTo(1);
    expect(controlValue(.5, 3, 360, true)).toBeCloseTo(32.86335);
    for (const [low, high] of [[.1, 10], [3, 360], [0, 1], [-1, 1]]) {
      for (const position of [0, .1, .5, .9, 1]) {
        const value = controlValue(position, low, high, true);
        expect(controlPosition(value, low, high, true)).toBeCloseTo(position);
      }
    }
    expect(modulationControlIsLogarithmic('phase90.rate')).toBe(true);
    expect(modulationControlIsLogarithmic('flanger_mono_gx.bpm')).toBe(true);
    expect(modulationControlIsLogarithmic('phase90.level')).toBe(false);
  });

  it('commits native Hz on a logarithmic drag and restores the value on cancellation', () => {
    const raf = installRafController();
    const onChange = vi.fn(), onPreview = vi.fn();
    render(<SvgKnobControl label="Rate" value={.1} min={.1} max={10} step={.01} logarithmic
      onChange={onChange} onPreview={onPreview} />);
    const slider = screen.getByRole('slider', { name: 'Rate' });
    const pointer = { pointerId: 3, pointerType: 'touch', isPrimary: true, button: 0 };
    fireEvent.pointerDown(slider, { ...pointer, clientY: 200 });
    fireEvent.pointerMove(slider, { ...pointer, clientY: 96 }); // half travel + deadband
    raf.flush();
    expect(onPreview.mock.calls[0][0]).toBeCloseTo(1);
    fireEvent.pointerUp(slider, { ...pointer, clientY: 96 });
    expect(onChange).toHaveBeenLastCalledWith(1);
    fireEvent.pointerDown(slider, { ...pointer, clientY: 200 });
    fireEvent.pointerMove(slider, { ...pointer, clientY: 96 });
    raf.flush();
    fireEvent.pointerCancel(slider, { ...pointer, clientY: 96 });
    expect(onChange).toHaveBeenLastCalledWith(.1);
  });

  it('keeps saved values and expression ranges when expanding old control limits', () => {
    const pedal = VIRTUAL_PEDALS.find(p => p.name === 'Mono Flanger Plus')!;
    const restored = hydrateVirtualStack([{
      ...pedal, name: 'My slow sweep', parameters: { ...pedal.parameters, bpm: 24 },
      parameterDefs: pedal.parameterDefs!.map(def => def.gtx_name?.endsWith('.bpm') ? { ...def, min: 24 } : def),
      metadata: { source_id: pedal.id, expression_assignments: { bpm: { pedal: 1, minimum: 24, maximum: 96 } } },
    }])[0];
    expect(restored.parameters!.bpm).toBe(24);
    expect(restored.parameterDefs!.find(def => def.key === 'bpm')!.min).toBe(3);
    expect(restored.metadata!.expression_assignments).toEqual({ bpm: { pedal: 1, minimum: 24, maximum: 96 } });
    restored.parameters!.bpm = 6;
    const again = hydrateVirtualStack(serialiseVirtualStack([restored]))[0];
    expect(again.parameters!.bpm).toBe(6);
    expect(again.parameterDefs!.find(def => def.key === 'bpm')!.min).toBe(3);
  });

  it('starts at intentional DSP defaults and keeps clock subdivisions in BPM', () => {
    const tremolo = VIRTUAL_PEDALS.find(p => p.name === 'Tremolo')!;
    expect(tremolo.parameters).toMatchObject({ depth: .75, bpm: 240, mix: 100 });
    const chorus = VIRTUAL_PEDALS.find(p => p.name === 'Mono Chorus')!;
    expect(chorus.parameters).toMatchObject({ level: .7, mix: 100 });
    const plus = VIRTUAL_PEDALS.find(p => p.name === 'Mono Flanger Plus')!;
    expect(plus.parameters).toMatchObject({ bpm: 6, depth: .5, feedback: -.707, wet: 100 });
    expect(midiClockParameterValue({ min: 3, max: 360, step: .1 }, 120, .25)).toBe(30);
    expect(midiClockParameterValue({ min: 3, max: 360, step: .1 }, 120, .0625)).toBe(7.5);
    expect(tempoTapHistory([0, 20000], 40000, 3)).toEqual([0, 20000, 40000]);
    expect(tempoTapHistory([0, 20000], 60000, 3)).toEqual([60000]);
  });
});
