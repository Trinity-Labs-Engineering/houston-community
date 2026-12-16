import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { OnScreenKeyboard } from '@artemis-os/on-screen-keyboard';
import { withParameterExpressionAssignment } from '../../src/lib/presetExpressionAssignments';

import {
  EqSpectrumEditor,
  isSpectrumEqPedal,
} from '../../src/components/views/EqSpectrumEditor';
import type { Pedal } from '../../src/components/views/models/virtual-stack/types';
import { PEDAL_BY_NAME } from '../../src/lib/presetPedalCatalog';

const { connectHoustonApi, effectSettingsApi } = vi.hoisted(() => {
  const effectSettingsApi = {
    subscribeExpressionEvents: vi.fn(),
    listEffectSettingsFor: vi.fn(),
    saveEffectSetting: vi.fn(),
    loadEffectSetting: vi.fn(),
    deleteEffectSetting: vi.fn(),
  };
  return {
    connectHoustonApi: vi.fn(),
    effectSettingsApi,
  };
});

vi.mock('@project/lib/houstonApi', () => ({ connectHoustonApi }));

vi.mock('../../src/components/views/SpectrumPage', () => ({
  SpectrumPage: ({ children, header, footer, targetLoop, title }: {
    children: React.ReactNode; header?: React.ReactNode; footer?: React.ReactNode;
    targetLoop: string; title: string;
  }) => <div data-testid="spectrum-page" data-target-loop={targetLoop} data-title={title}>
    {header}{children}{footer}
  </div>,
}));

const artemisPedal: Pedal = { ...PEDAL_BY_NAME.get('artemis eq')!, instanceId: 'eq-placed' };

beforeEach(() => {
  effectSettingsApi.subscribeExpressionEvents.mockReset().mockReturnValue(vi.fn());
  effectSettingsApi.listEffectSettingsFor.mockReset().mockResolvedValue({ ok: true, effectSettings: [] });
  effectSettingsApi.saveEffectSetting.mockReset().mockResolvedValue({ ok: true });
  effectSettingsApi.loadEffectSetting.mockReset();
  effectSettingsApi.deleteEffectSetting.mockReset().mockResolvedValue({ ok: true, deleted: true });
  connectHoustonApi.mockReset().mockResolvedValue(effectSettingsApi);
});

describe('Artemis EQ spectrum editor', () => {
  it('replaces both fixed-band entries with one transparent processor', () => {
    expect(PEDAL_BY_NAME.has('11-band graphic eq')).toBe(false);
    expect(PEDAL_BY_NAME.has('11-band parametric eq')).toBe(false);
    expect(isSpectrumEqPedal(artemisPedal)).toBe(true);
    expect(isSpectrumEqPedal(PEDAL_BY_NAME.get('4-band eq')!)).toBe(false);
    expect(Object.entries(artemisPedal.parameters!).filter(([k]) => /_(enabled|gain)$/.test(k)).every(([,v]) => v === 0)).toBe(true);
  });

  it('adds a freely placed band, exposes Q, changes shape and removes it', () => {
    const onChange = vi.fn();
    render(<EqSpectrumEditor pedal={artemisPedal} loopId="loop1" onBack={vi.fn()} onParameterChange={onChange} />);
    expect(screen.getByText('Flat and transparent')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Add Band' }));
    expect(onChange.mock.calls.slice(-5)).toEqual([['b1_frequency',1000],['b1_gain',0],['b1_q',1],['b1_shape',0],['b1_enabled',1]]);
    expect(screen.getByRole('slider', { name: 'Band 1 Q' })).toBeTruthy();
    fireEvent.change(screen.getByRole('textbox', { name: 'Band Frequency' }), { target: { value: '1379' } });
    fireEvent.blur(screen.getByRole('textbox', { name: 'Band Frequency' }));
    fireEvent.click(screen.getByRole('button', { name: 'Next: Band Shape' }));
    fireEvent.click(screen.getByRole('button', { name: 'Next: Band Shape' }));
    expect(onChange).toHaveBeenCalledWith('b1_frequency',1379);
    expect(onChange).toHaveBeenCalledWith('b1_shape',2);
    fireEvent.click(screen.getByRole('button', { name: 'Remove band 1' }));
    expect(onChange).toHaveBeenLastCalledWith('b1_enabled',0);
  });

  it('uses the real numpad for signed decimal gain and bounded frequency entry without graph gestures', () => {
    const onChange = vi.fn(), onPreview = vi.fn();
    const { container } = render(<><EqSpectrumEditor pedal={{ ...artemisPedal, parameters: { ...artemisPedal.parameters, b1_enabled: 1 } }}
      loopId="loop1" onBack={vi.fn()} onParameterChange={onChange} onParameterPreview={onPreview} /><OnScreenKeyboard /></>);
    fireEvent.click(screen.getByRole('button', { name: /Band 1: / }));
    const frequency = screen.getByRole('textbox', { name: 'Band Frequency' }) as HTMLInputElement;
    const gain = screen.getByRole('textbox', { name: 'Band Gain' }) as HTMLInputElement;
    expect(frequency.type).toBe('text');
    expect(gain.type).toBe('text');
    expect(frequency.dataset.oskMode).toBe('numpad');
    expect(gain.inputMode).toBe('decimal');
    act(() => gain.focus());
    const keyboard = container.querySelector('.osk-root') as HTMLElement;
    expect(keyboard.classList.contains('osk-root--visible')).toBe(true);
    expect(within(keyboard).queryByRole('button', { name: 'Q' })).toBeNull();
    fireEvent.click(within(keyboard).getByRole('button', { name: '5' }));
    fireEvent.click(within(keyboard).getByRole('button', { name: '.', exact: true }));
    fireEvent.click(within(keyboard).getByRole('button', { name: '5' }));
    fireEvent.click(screen.getByRole('button', { name: 'Change band gain sign' }));
    expect(gain.value).toBe('-5.5');
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(onChange.mock.calls).toEqual([['b1_gain', -5.5]]);
    expect(onPreview).not.toHaveBeenCalled();
    onChange.mockClear();
    act(() => frequency.focus());
    fireEvent.change(frequency, { target: { value: '25000' } });
    fireEvent.keyDown(frequency, { key: 'Enter' });
    expect(onChange.mock.calls).toEqual([['b1_frequency', 20000]]);
    onChange.mockClear();
    act(() => gain.focus());
    fireEvent.change(gain, { target: { value: '-7.56' } });
    fireEvent.keyDown(gain, { key: 'Escape' });
    expect(gain.value).toBe('-5.5');
    expect(onChange).not.toHaveBeenCalled();
    act(() => gain.focus());
    fireEvent.change(gain, { target: { value: '7.56' } });
    act(() => gain.blur());
    expect(onChange.mock.calls).toEqual([['b1_gain', 7.6]]);
    onChange.mockClear();
    act(() => gain.focus());
    fireEvent.change(gain, { target: { value: '-12' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getAllByRole('button', { name: /Band \d+: / })).toHaveLength(1);
  });

  it('previews frequency/gain drags and restores cancelled edits', () => {
    const onChange = vi.fn(), onPreview = vi.fn();
    render(<EqSpectrumEditor pedal={{ ...artemisPedal, parameters: { ...artemisPedal.parameters, b1_enabled: 1 } }} loopId="loop2" onBack={vi.fn()} onParameterChange={onChange} onParameterPreview={onPreview} />);
    const band = screen.getByRole('button', { name: /Band 1: / });
    fireEvent.pointerDown(band, { pointerId: 7, button: 0, clientX: 0, clientY: 0 });
    fireEvent.pointerMove(band, { pointerId: 7, clientX: .7, clientY: .3 });
    expect(onPreview).toHaveBeenCalledWith('b1_frequency',expect.any(Number),expect.stringContaining('artemis-eq-'),expect.any(Number));
    expect(onPreview).toHaveBeenCalledWith('b1_gain',expect.any(Number),expect.stringContaining('artemis-eq-'),expect.any(Number));
    fireEvent.pointerCancel(band, { pointerId: 7 });
    expect(onChange).toHaveBeenCalledWith('b1_frequency',1000);
    expect(onChange).toHaveBeenCalledWith('b1_gain',0);
  });

  it('hides controls while retaining the response and flattens active bands', () => {
    const onChange = vi.fn();
    render(<EqSpectrumEditor pedal={{ ...artemisPedal, parameters: { ...artemisPedal.parameters, b1_enabled: 1, b1_gain: 8, b2_enabled: 1, b2_gain: -9 } }} loopId="loop1" onBack={vi.fn()} onParameterChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: 'Flatten' }));
    expect(onChange.mock.calls).toEqual([['b1_gain',0],['b2_gain',0]]);
    fireEvent.click(screen.getByRole('button', { name: 'Hide EQ Controls' }));
    expect(screen.queryAllByRole('slider')).toHaveLength(0);
    expect(screen.getByLabelText('Artemis EQ response')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Show EQ Controls' }));
    expect(screen.getAllByRole('slider')).toHaveLength(1);
  });

  it('uses one Q slider that only edits the selected point and keeps each band value', () => {
    const onChange = vi.fn();
    render(<EqSpectrumEditor pedal={{...artemisPedal,parameters:{...artemisPedal.parameters,b1_enabled:1,b1_q:.7,b2_enabled:1,b2_q:5}}} loopId="loop1" onBack={vi.fn()} onParameterChange={onChange} />);
    expect(screen.getByRole('slider').hasAttribute('disabled')).toBe(true);
    fireEvent.click(screen.getByRole('button',{name:/Band 1: /}));
    expect(screen.getAllByRole('slider')).toHaveLength(1);
    expect(screen.getByRole('slider',{name:'Band 1 Q'}).getAttribute('aria-valuenow')).toBe('0.7');
    fireEvent.change(screen.getByRole('slider'),{target:{value:'700'}});
    const q = Number((.1*180**.7).toFixed(2));
    expect(onChange.mock.calls).toEqual([['b1_q',q]]);
    fireEvent.click(screen.getByRole('button',{name:/Band 2: /}));
    expect(screen.getByRole('slider',{name:'Band 2 Q'}).getAttribute('aria-valuenow')).toBe('5');
    fireEvent.change(screen.getByRole('slider'),{target:{value:'1000'}});
    expect(onChange).toHaveBeenLastCalledWith('b2_q',18);
    fireEvent.click(screen.getByRole('button',{name:/Band 1: /}));
    expect(screen.getByRole('slider').getAttribute('aria-valuenow')).toBe(String(q));
    fireEvent.doubleClick(screen.getByRole('slider'));
    expect(onChange).toHaveBeenLastCalledWith('b1_q',1);
    fireEvent.keyDown(screen.getByRole('slider'),{key:'Home'});
    expect(onChange).toHaveBeenLastCalledWith('b1_q',.1);
    fireEvent.keyDown(screen.getByRole('slider'),{key:'ArrowRight'});
    expect(onChange).toHaveBeenLastCalledWith('b1_q',.11);
    fireEvent.keyDown(screen.getByRole('slider'),{key:'End'});
    expect(onChange).toHaveBeenLastCalledWith('b1_q',18);
  });

  it('previews Q drags, commits the final value, and restores cancelled or abandoned edits', () => {
    const onChange = vi.fn(), onPreview = vi.fn();
    const view = render(<EqSpectrumEditor pedal={{...artemisPedal,parameters:{...artemisPedal.parameters,b1_enabled:1,b1_q:2,b2_enabled:1}}} loopId="loop1" onBack={vi.fn()} onParameterChange={onChange} onParameterPreview={onPreview} />);
    fireEvent.click(screen.getByRole('button',{name:/Band 1: /}));
    const slider = screen.getByRole('slider');
    fireEvent.pointerDown(slider,{pointerId:7,button:0});
    fireEvent.change(slider,{target:{value:'1000'}});
    expect(onPreview).toHaveBeenCalledWith('b1_q',18,expect.stringContaining('artemis-eq-q-'),1);
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.pointerCancel(slider,{pointerId:7});
    expect(onChange).toHaveBeenLastCalledWith('b1_q',2);
    fireEvent.pointerDown(slider,{pointerId:8,button:0});
    fireEvent.change(slider,{target:{value:'0'}});
    fireEvent.pointerUp(slider,{pointerId:8});
    expect(onChange).toHaveBeenLastCalledWith('b1_q',.1);
    fireEvent.pointerDown(slider,{pointerId:11,button:0});
    fireEvent.change(slider,{target:{value:'1000'}});
    fireEvent.keyDown(slider,{key:'Escape'});
    onChange.mockClear(); onPreview.mockClear();
    fireEvent.change(slider,{target:{value:'800'}});
    fireEvent.pointerUp(slider,{pointerId:11});
    expect(onChange).not.toHaveBeenCalled();
    expect(onPreview).not.toHaveBeenCalled();
    expect(slider.getAttribute('aria-valuenow')).toBe('0.1');
    fireEvent.pointerDown(slider,{pointerId:9,button:0});
    fireEvent.change(slider,{target:{value:'1000'}});
    fireEvent.click(screen.getByRole('button',{name:/Band 2: /}));
    expect(onChange).toHaveBeenLastCalledWith('b1_q',.1);
    expect(screen.getByRole('slider',{name:'Band 2 Q'}).getAttribute('aria-valuenow')).toBe('1');
    fireEvent.pointerDown(screen.getByRole('slider'),{pointerId:10,button:0});
    fireEvent.change(screen.getByRole('slider'),{target:{value:'1000'}});
    view.unmount();
    expect(onChange).toHaveBeenLastCalledWith('b2_q',1);
  });

  it('edits cuts and notches horizontally and truly flattens them', () => {
    const onChange = vi.fn(), onPreview = vi.fn();
    render(<EqSpectrumEditor pedal={{...artemisPedal,parameters:{...artemisPedal.parameters,b1_enabled:1,b1_gain:8}}} loopId="loop1" onBack={vi.fn()} onParameterChange={onChange} onParameterPreview={onPreview} />);
    fireEvent.click(screen.getByRole('button',{name:/Band 1: /}));
    const next = screen.getByRole('button', { name: 'Next: Band Shape' });
    fireEvent.click(next);
    fireEvent.click(next);
    for (const [index, label] of ['low cut', 'high cut', 'notch', '4x low cut', '4x high cut'].entries()) {
      const shape = index + 3;
      fireEvent.click(next);
      expect(onChange).toHaveBeenLastCalledWith('b1_shape',shape);
      expect(screen.getByRole('textbox',{name:'Band Gain'}).hasAttribute('disabled')).toBe(true);
      const band = screen.getByRole('button',{name:new RegExp(`Band 1: .*${label}$`)});
      expect(band.style.top).toBe('50%');
      onChange.mockClear(); onPreview.mockClear();
      fireEvent.pointerDown(band,{pointerId:7,button:0});
      fireEvent.pointerMove(band,{pointerId:7,clientX:.7,clientY:.3});
      fireEvent.pointerUp(band,{pointerId:7});
      fireEvent.keyDown(band,{key:'ArrowUp'});
      expect(onPreview.mock.calls.map(call => call[0])).toEqual(['b1_frequency']);
      expect(onChange.mock.calls.map(call => call[0])).toEqual(['b1_frequency']);
    }
    fireEvent.click(screen.getByRole('button', { name: 'Next: Band Shape' }));
    expect((screen.getByRole('textbox',{name:'Band Gain'}) as HTMLInputElement).value).toBe('8');
    fireEvent.click(screen.getByRole('button', { name: 'Previous: Band Shape' }));
    fireEvent.click(screen.getByRole('button',{name:'Flatten'}));
    expect(onChange).toHaveBeenLastCalledWith('b1_enabled',0);
    expect(screen.getByText('Flat and transparent')).toBeTruthy();
    expect(screen.getByRole('slider').hasAttribute('disabled')).toBe(true);
  });

  it('keeps assignments hidden until toggled and stores actual parameter keys, bounds and direction', () => {
    const onAssignment = vi.fn();
    const remapped: Pedal = {
      ...artemisPedal,
      parameterDefs: artemisPedal.parameterDefs?.map(definition => definition.key === 'b1_frequency'
        ? { ...definition, key: 'custom_frequency', min: 40, max: 16000 } : definition),
      parameters: { ...artemisPedal.parameters, b1_enabled: 1, custom_frequency: 1000 },
    };
    function Fixture() {
      const [pedal, setPedal] = useState(remapped);
      return <EqSpectrumEditor pedal={pedal} loopId="loop1" onBack={vi.fn()} onParameterChange={vi.fn()}
        onExpressionAssignmentChange={(key, assignment) => {
          onAssignment(key, assignment);
          setPedal(current => ({ ...current, metadata: withParameterExpressionAssignment(current.metadata, key, assignment) }));
        }} />;
    }
    const view = render(<Fixture />);
    fireEvent.click(screen.getByRole('button', { name: /Band 1: / }));
    fireEvent.focus(screen.getByRole('textbox', { name: 'Band Frequency' }));
    expect(screen.queryByRole('region', { name: 'Expression Assignment' })).toBeNull();
    const toggle = screen.getByRole('button', { name: 'Toggle expression assignment' });
    fireEvent.click(toggle);
    let panel = screen.getByRole('region', { name: 'Expression Assignment' });
    expect(panel.getAttribute('data-expression-control')).toBe('Band 1 · Frequency');
    fireEvent.click(within(panel).getByRole('button', { name: 'EXP1' }));
    expect(onAssignment).toHaveBeenLastCalledWith('custom_frequency', { pedal: 1, minimum: 40, maximum: 16000, inverted: false });
    fireEvent.keyDown(within(panel).getByRole('slider', { name: 'Minimum expression value' }), { key: 'PageUp' });
    fireEvent.keyDown(within(panel).getByRole('slider', { name: 'Maximum expression value' }), { key: 'PageDown' });
    fireEvent.click(within(panel).getByRole('button', { name: 'Inverted' }));
    expect(onAssignment).toHaveBeenLastCalledWith('custom_frequency', { pedal: 1, minimum: 50, maximum: 15990, inverted: true });
    fireEvent.focus(screen.getByRole('slider', { name: 'Band 1 Q' }));
    panel = screen.getByRole('region', { name: 'Expression Assignment' });
    fireEvent.click(within(panel).getByRole('button', { name: 'EXP2' }));
    expect(onAssignment).toHaveBeenLastCalledWith('b1_q', { pedal: 2, minimum: .1, maximum: 18, inverted: false });
    expect(view.container.querySelector('[data-eq-parameter="custom_frequency"] [data-expression-pedal="1"]')).toBeTruthy();
    expect(view.container.querySelector('[data-eq-parameter="b1_q"] [data-expression-pedal="2"]')).toBeTruthy();
    fireEvent.focus(screen.getByRole('textbox', { name: 'Band Frequency' }));
    expect(within(screen.getByRole('region', { name: 'Expression Assignment' })).getByRole('button', { name: 'Inverted' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(within(screen.getByRole('region', { name: 'Expression Assignment' })).getByRole('button', { name: 'None' }));
    expect(onAssignment).toHaveBeenLastCalledWith('custom_frequency', null);
    expect(view.container.querySelector('[data-eq-parameter="custom_frequency"] [data-expression-pedal]')).toBeNull();
    expect(view.container.querySelector('[data-eq-parameter="b1_q"] [data-expression-pedal="2"]')).toBeTruthy();
    fireEvent.click(toggle);
    expect(screen.queryByRole('region', { name: 'Expression Assignment' })).toBeNull();
    expect(view.container.querySelector('[data-eq-parameter="b1_q"] [data-expression-pedal="2"]')).toBeTruthy();
  });

  it('switches assignment targets between bands without changing their saved mappings and resets disclosure for a different instance', () => {
    const pedal = { ...artemisPedal, parameters: { ...artemisPedal.parameters, b1_enabled: 1, b2_enabled: 1 },
      metadata: { expression_assignments: { b1_frequency: { pedal: 1 }, b1_q: { pedal: 2 }, b1_gain: { pedal: 1, minimum: -6, maximum: 3, inverted: true }, b2_gain: { pedal: 2, minimum: 0, maximum: 12 } } } };
    const onAssignment = vi.fn();
    const view = render(<EqSpectrumEditor pedal={pedal} loopId="loop1" onBack={vi.fn()} onParameterChange={vi.fn()} onExpressionAssignmentChange={onAssignment} />);
    fireEvent.click(screen.getByRole('button', { name: /Band 1: / }));
    fireEvent.focus(screen.getByRole('textbox', { name: 'Band Gain' }));
    fireEvent.click(screen.getByRole('button', { name: 'Toggle expression assignment' }));
    expect(screen.getByRole('region', { name: 'Expression Assignment' }).getAttribute('data-expression-control')).toBe('Band 1 · Gain');
    fireEvent.click(screen.getByRole('button', { name: /Band 2: / }));
    expect(screen.getByRole('region', { name: 'Expression Assignment' }).getAttribute('data-expression-control')).toBe('Band 2 · Gain');
    const firstBand = screen.getByRole('button', { name: /Band 1: / });
    expect(firstBand.getAttribute('aria-pressed')).toBe('false');
    expect(firstBand.querySelectorAll('[data-expression-pedal="1"]')).toHaveLength(1);
    expect(firstBand.querySelectorAll('[data-expression-pedal="2"]')).toHaveLength(1);
    expect(screen.getByRole('button', { name: /Band 2: / }).querySelector('[data-expression-pedal="2"]')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Normal' }));
    expect(onAssignment).toHaveBeenLastCalledWith('b2_gain', { pedal: 2, minimum: 0, maximum: 12, inverted: false });
    view.rerender(<EqSpectrumEditor pedal={{ ...pedal, instanceId: 'other-eq' }} loopId="loop1" onBack={vi.fn()} onParameterChange={vi.fn()} onExpressionAssignmentChange={onAssignment} />);
    expect(screen.getByRole('button', { name: 'Toggle expression assignment' }).getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('region', { name: 'Expression Assignment' })).toBeNull();
  });

  it('visually follows every assigned band using runtime endpoints and keys without engine writes', async () => {
    const onChange = vi.fn(), onPreview = vi.fn();
    const pedal: Pedal = {
      ...artemisPedal,
      parameterDefs: artemisPedal.parameterDefs?.map(definition => definition.key === 'b1_frequency'
        ? { ...definition, key: 'mapped_frequency' } : definition.key === 'b2_q' ? { ...definition, step: .01 } : definition),
      parameters: { ...artemisPedal.parameters, mapped_frequency: 1000, b1_enabled: 1, b2_enabled: 1 },
      metadata: { expression_assignments: {
        mapped_frequency: { pedal: 1, minimum: 200, maximum: 4000 },
        b1_gain: { pedal: 1, minimum: -6, maximum: 6, inverted: true },
        b2_q: { pedal: 1, minimum: .5, maximum: 4.5 },
        b2_gain: { pedal: 2, minimum: -2, maximum: 2 },
      } },
    };
    const view = render(<EqSpectrumEditor pedal={pedal} loopId="loop1" onBack={vi.fn()} onParameterChange={onChange} onParameterPreview={onPreview} />);
    await waitFor(() => expect(effectSettingsApi.subscribeExpressionEvents).toHaveBeenCalledOnce());
    const receive = effectSettingsApi.subscribeExpressionEvents.mock.calls[0][0];
    const responseBefore = screen.getByLabelText('Artemis EQ response').lastElementChild?.getAttribute('d');
    act(() => receive({ pedal: 1, value: 127 }));
    await screen.findByRole('button', { name: 'Band 1: 4.00 kHz, -6.0 dB' });
    expect(screen.getByLabelText('Artemis EQ response').lastElementChild?.getAttribute('d')).not.toBe(responseBefore);
    fireEvent.click(screen.getByRole('button', { name: /Band 2: / }));
    expect(screen.getByRole('slider', { name: 'Band 2 Q' }).getAttribute('aria-valuenow')).toBe('4.5');
    act(() => receive({ pedal: 2, value: 127 }));
    await screen.findByRole('button', { name: 'Band 2: 1.00 kHz, 2.0 dB' });
    expect(screen.getByRole('button', { name: 'Band 1: 4.00 kHz, -6.0 dB' })).toBeTruthy();
    act(() => receive({ pedal: 1, value: 0 }));
    await screen.findByRole('button', { name: 'Band 1: 200 Hz, 6.0 dB' });
    expect(screen.getByRole('slider', { name: 'Band 2 Q' }).getAttribute('aria-valuenow')).toBe('0.5');
    act(() => receive({ pedal: 1, value: 64 }));
    await waitFor(() => expect(screen.getByRole('slider', { name: 'Band 2 Q' }).getAttribute('aria-valuenow')).toBe('2.52'));
    // Merely focusing a number field must not commit an old value after an EXP update.
    fireEvent.click(screen.getByRole('button', { name: /Band 1: / }));
    const frequency = screen.getByRole('textbox', { name: 'Band Frequency' });
    fireEvent.focus(frequency);
    act(() => receive({ pedal: 1, value: 127 }));
    await screen.findByRole('button', { name: 'Band 1: 4.00 kHz, -6.0 dB' });
    fireEvent.blur(frequency);
    expect((frequency as HTMLInputElement).value).toBe('4000');
    expect(onChange).not.toHaveBeenCalled();
    expect(onPreview).not.toHaveBeenCalled();
    expect(screen.queryByRole('region', { name: 'Expression Assignment' })).toBeNull();
    const unsubscribe = effectSettingsApi.subscribeExpressionEvents.mock.results[0].value;
    view.unmount();
    expect(unsubscribe).toHaveBeenCalledOnce();
    act(() => receive({ pedal: 1, value: 0 }));
    expect(onChange).not.toHaveBeenCalled();
  });

  it('pauses expression visuals during manual graph and Q gestures and honors runtimeEnabled', async () => {
    const onChange = vi.fn(), onPreview = vi.fn();
    const pedal: Pedal = { ...artemisPedal,
      parameters: { ...artemisPedal.parameters, b1_enabled: 1, b1_q: 1 },
      metadata: { expression_assignments: {
        b1_frequency: { pedal: 1, minimum: 200, maximum: 4000 },
        b1_q: { pedal: 1, minimum: .5, maximum: 4.5 },
      } },
    };
    const renderPage = (runtimeEnabled: boolean, source = pedal) => <EqSpectrumEditor runtimeEnabled={runtimeEnabled}
      pedal={source} loopId="loop1" onBack={vi.fn()} onParameterChange={onChange} onParameterPreview={onPreview} />;
    const view = render(renderPage(false));
    await act(async () => {});
    expect(effectSettingsApi.subscribeExpressionEvents).not.toHaveBeenCalled();
    view.rerender(renderPage(true));
    await waitFor(() => expect(effectSettingsApi.subscribeExpressionEvents).toHaveBeenCalledOnce());
    const receive = effectSettingsApi.subscribeExpressionEvents.mock.calls[0][0];
    const band = screen.getByRole('button', { name: /Band 1: / });
    fireEvent.pointerDown(band, { pointerId: 7, button: 0 });
    fireEvent.pointerMove(band, { pointerId: 7, clientX: .7, clientY: .3 });
    const manualFrequency = (screen.getByRole('textbox', { name: 'Band Frequency' }) as HTMLInputElement).value;
    onChange.mockClear(); onPreview.mockClear();
    act(() => receive({ pedal: 1, value: 127 }));
    await act(async () => { await new Promise(resolve => window.requestAnimationFrame(resolve)); });
    expect((screen.getByRole('textbox', { name: 'Band Frequency' }) as HTMLInputElement).value).toBe(manualFrequency);
    expect(onChange).not.toHaveBeenCalled(); expect(onPreview).not.toHaveBeenCalled();
    fireEvent.pointerCancel(band, { pointerId: 7 });
    const q = screen.getByRole('slider', { name: 'Band 1 Q' });
    fireEvent.pointerDown(q, { pointerId: 8, button: 0 });
    fireEvent.change(q, { target: { value: '700' } });
    const manualQ = q.getAttribute('aria-valuenow');
    onChange.mockClear(); onPreview.mockClear();
    act(() => receive({ pedal: 1, value: 127 }));
    await act(async () => { await new Promise(resolve => window.requestAnimationFrame(resolve)); });
    expect(q.getAttribute('aria-valuenow')).toBe(manualQ);
    expect(onChange).not.toHaveBeenCalled(); expect(onPreview).not.toHaveBeenCalled();
    fireEvent.pointerUp(q, { pointerId: 8 });
    onChange.mockClear(); onPreview.mockClear();
    act(() => receive({ pedal: 1, value: 0 }));
    await waitFor(() => expect(q.getAttribute('aria-valuenow')).toBe('0.5'));
    expect(onChange).not.toHaveBeenCalled(); expect(onPreview).not.toHaveBeenCalled();
    view.rerender(renderPage(false, { ...pedal, parameters: { ...pedal.parameters, b1_q: 3 } }));
    expect(effectSettingsApi.subscribeExpressionEvents.mock.results[0].value).toHaveBeenCalledOnce();
    expect(q.getAttribute('aria-valuenow')).toBe('3');
  });

  it('exposes a bypass control in the spectrum editor', () => {
    const onToggleEnabled = vi.fn();
    render(
      <EqSpectrumEditor
        pedal={artemisPedal}
        loopId="loop1"
        onBack={vi.fn()}
        onToggleEnabled={onToggleEnabled}
        onParameterChange={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Bypass Artemis EQ' }));
    expect(onToggleEnabled).toHaveBeenCalledOnce();
  });

  it('temporarily solos its loop and restores both buses when the page closes', async () => {
    const onSoloChange = vi.fn().mockResolvedValue(undefined);
    const view = render(
      <EqSpectrumEditor
        pedal={artemisPedal}
        loopId="loop1"
        onBack={vi.fn()}
        onParameterChange={vi.fn()}
        onSoloChange={onSoloChange}
      />,
    );

    const solo = screen.getByRole('button', { name: 'Solo VL-1 While Editing EQ' });
    expect(solo.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(solo);
    await waitFor(() => expect(onSoloChange).toHaveBeenCalledWith(true));
    expect(screen.getByRole('button', { name: 'Stop Soloing VL-1' }).getAttribute('aria-pressed')).toBe('true');

    view.unmount();
    expect(onSoloChange).toHaveBeenLastCalledWith(false);
  });

  it('saves a named configuration with the exact EQ model context', async () => {
    render(
      <EqSpectrumEditor
        pedal={artemisPedal}
        loopId="loop1"
        onBack={vi.fn()}
        onParameterChange={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Save EQ Configuration' }));
    const inputs = screen.getAllByRole('textbox');
    fireEvent.change(inputs[0], { target: { value: 'Bass Scoop' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Configuration' }));

    await waitFor(() => expect(effectSettingsApi.saveEffectSetting).toHaveBeenCalledOnce());
    expect(effectSettingsApi.saveEffectSetting).toHaveBeenCalledWith(expect.objectContaining({
      name: 'Bass Scoop',
      context: expect.objectContaining({ effectId: 'eq-artemis-eq', effectName: 'Artemis EQ' }),
      pedal: expect.objectContaining({ parameters: artemisPedal.parameters }),
    }), false);
  });

  it('loads only a compatible configuration and applies its parameter values', async () => {
    const setting = {
      id: 'bass-boost',
      name: 'Bass Boost',
      tag: 'bass',
      color: 'from-cyan-500 to-blue-600',
      createdAt: '2026-09-08T10:00:00.000Z',
      updatedAt: '2026-09-08T10:00:00.000Z',
      context: {
        kind: 'pedal',
        category: 'eq',
        effectId: 'eq-artemis-eq',
        effectName: 'Artemis EQ',
        effectFolder: 'artemis-eq',
      },
      pedal: {
        id: 'eq-artemis-eq', name: 'Artemis EQ', type: 'eq', color: '#0891b2', shape: 'rounded', enabled: true,
        parameters: { b1_gain: 6, b1_q: 9, b1_shape: 3, b2_shape: 4 },
        parameter_defs: artemisPedal.parameterDefs,
        metadata: {},
      },
      path: '/data/effects/eq/artemis-eq/bass-boost.json',
      relativePath: 'eq/artemis-eq/bass-boost.json',
    };
    effectSettingsApi.listEffectSettingsFor.mockResolvedValue({ ok: true, effectSettings: [setting] });
    effectSettingsApi.loadEffectSetting.mockResolvedValue({ ok: true, effectSetting: setting });
    const onChange = vi.fn();
    render(
      <EqSpectrumEditor
        pedal={artemisPedal}
        loopId="loop1"
        onBack={vi.fn()}
        onParameterChange={onChange}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Load EQ Configuration' }));
    await screen.findByText('Bass Boost');
    fireEvent.click(screen.getByRole('button', { name: /Bass Boost/ }));

    await waitFor(() => expect(onChange).toHaveBeenCalledWith('b1_gain', 6));
    expect(onChange).toHaveBeenCalledWith('b1_q', 9);
    expect(onChange).toHaveBeenCalledWith('b1_shape', 3);
    expect(onChange).toHaveBeenCalledWith('b2_shape', 4);
    expect(effectSettingsApi.listEffectSettingsFor).toHaveBeenCalledWith(expect.objectContaining({ effectId: 'eq-artemis-eq' }));
  });

  it('requires two delete taps before removing a configuration', async () => {
    const setting = {
      id: 'bass-boost', name: 'Bass Boost', createdAt: '', updatedAt: '',
      context: { kind: 'pedal', category: 'eq', effectId: 'eq-artemis-eq', effectName: 'Artemis EQ', effectFolder: 'artemis-eq' },
      pedal: { id: 'eq-artemis-eq', name: 'Artemis EQ', type: 'eq', color: '#0891b2', shape: 'rounded', enabled: true, parameters: {}, parameter_defs: artemisPedal.parameterDefs, metadata: {} },
      path: '/data/effects/eq/artemis-eq/bass-boost.json', relativePath: 'eq/artemis-eq/bass-boost.json',
    };
    effectSettingsApi.listEffectSettingsFor.mockResolvedValue({ ok: true, effectSettings: [setting] });
    render(<EqSpectrumEditor pedal={artemisPedal} loopId="loop1" onBack={vi.fn()} onParameterChange={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Load EQ Configuration' }));
    await screen.findByText('Bass Boost');
    fireEvent.click(screen.getByRole('button', { name: 'Select configuration for deletion' }));
    expect(effectSettingsApi.deleteEffectSetting).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Delete configuration' }));
    await waitFor(() => expect(effectSettingsApi.deleteEffectSetting).toHaveBeenCalledWith(setting.path));
  });
});
