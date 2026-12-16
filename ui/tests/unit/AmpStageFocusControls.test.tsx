import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AmpStageFocusControls } from '../../src/components/views/models/virtual-stack/AmpStageFocusControls';
import { buildDefaultAmpInstance } from '../../src/components/views/VirtualLoopEditor';
import { withAmpStageUpdate } from '../../src/components/views/models/virtual-stack/ampStageConfig';
import { GTX_CAB_FILES } from '../../src/components/views/models/virtual-stack/gtxCabModels';
import { installRafController } from './rafController';
vi.mock('../../src/lib/houstonApi', () => ({ connectHoustonApi: vi.fn(async () => ({
  subscribeFootswitchEvents: () => () => {}, subscribeExpressionEvents: () => () => {},
})) }));

describe('stage Focus Mode', () => {
  it.each(GTX_CAB_FILES)('shows $name artwork and editable cabinet controls without saved definitions', model => {
    const amp = withAmpStageUpdate(buildDefaultAmpInstance('loop1'), 'ir', { modelId: model.id, enabled: true });
    amp.parameterDefs = [];
    amp.parameters = { cab_bass: 2, cab_level_db: 2 };
    const commit = vi.fn();
    render(<AmpStageFocusControls amp={amp} stage="ir" busy={false} runtimeEnabled={false}
      onBack={vi.fn()} onChoose={vi.fn()} onStageChange={vi.fn()} onParameterChange={commit} />);
    expect(screen.getByRole('img', { name: model.name }).getAttribute('src')).toContain(`${model.id}/thumbnail.png`);
    expect(screen.getAllByRole('slider')).toHaveLength(3);
    for (const [label, key, value] of [['Bass', 'cab_bass', 2], ['Treble', 'cab_treble', 0], ['Level', 'cab_level_db', 2]] as const) {
      const control = screen.getByRole('slider', { name: label, exact: true });
      expect(control.closest('[data-cab-control-surface]')).toBeTruthy();
      expect(control.closest('[data-cab-control]')?.getAttribute('data-cab-control')).toBe(key);
      expect(document.querySelector(`[data-cab-rotor="${key}"]`)).toBeTruthy();
      expect(control.getAttribute('aria-valuenow')).toBe(String(value));
      fireEvent.keyDown(control, { key: 'ArrowUp' });
      expect(commit).toHaveBeenLastCalledWith(key, value + .5);
    }
    fireEvent.doubleClick(screen.getByRole('slider', { name: 'Level', exact: true }));
    expect(commit).toHaveBeenLastCalledWith('cab_level_db', 0);
    expect(screen.queryByRole('button', { name: 'Next Controls' })).toBeNull();
  });
  it.each(['head', 'nam', 'ir'] as const)('keeps an empty %s free of fabricated controls or parameter calls', stage => {
    const change = vi.fn(); const preview = vi.fn(); const choose = vi.fn();
    render(<AmpStageFocusControls amp={buildDefaultAmpInstance('loop1')} stage={stage} busy={false} runtimeEnabled
      onBack={vi.fn()} onChoose={choose} onStageChange={vi.fn()} onParameterChange={change} onParameterPreview={preview} />);
    expect(screen.queryByRole('slider')).toBeNull(); expect(screen.queryByRole('img')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Open AmpStack Drawer' }));
    expect(choose).toHaveBeenCalledOnce(); expect(change).not.toHaveBeenCalled(); expect(preview).not.toHaveBeenCalled();
  });
  it('reaches all convolver controls with footswitch navigation across pages', () => {
    const amp = withAmpStageUpdate(buildDefaultAmpInstance('loop1'), 'ir', { cabFile: '/cab.wav', enabled: true });
    amp.parameterDefs = Array.from({ length: 8 }, (_, index) => ({ key: `jconv_mono_control${index}`, label: `Control ${index}`, gtx_name: `jconv_mono.control${index}`, min: 0, max: 1, step: .01 }));
    amp.parameters = Object.fromEntries(amp.parameterDefs.map(def => [def.key, .5]));
    const commit = vi.fn();
    render(<AmpStageFocusControls amp={amp} stage="ir" busy={false} runtimeEnabled onBack={vi.fn()}
      onChoose={vi.fn()} onStageChange={vi.fn()} onParameterChange={commit} />);
    fireEvent.focus(screen.getByRole('slider', { name: 'Control 2' }));
    fireEvent.keyDown(window, { key: '5' });
    expect(screen.getByRole('slider', { name: 'Control 3' })).toBeTruthy();
    fireEvent.keyDown(window, { key: '1' });
    expect(commit).toHaveBeenCalledWith('jconv_mono_control3', .51);
    for (let index = 0; index < 4; index++) fireEvent.keyDown(window, { key: '5' });
    fireEvent.keyDown(window, { key: '1' });
    expect(commit).toHaveBeenCalledWith('jconv_mono_control7', .51);
  });
  it.each(['nam', 'ir'] as const)('restores the audible starting value when cancelling a %s gesture', stage => {
    const amp = withAmpStageUpdate(buildDefaultAmpInstance('loop1'), stage, stage === 'nam' ? { fileA: '/capture.nam' } : { cabFile: '/cab.wav', enabled: true });
    const key = stage === 'nam' ? 'mnam_input' : 'jconv_mono_mix';
    amp.parameterDefs = [{ key, label: 'Gain', gtx_name: stage === 'nam' ? 'mnam.input' : 'jconv_mono.mix', min: 0, max: 1, step: .01 }];
    amp.parameters = { [key]: .5 }; const preview = vi.fn(); const commit = vi.fn(); const raf = installRafController();
    render(<AmpStageFocusControls amp={amp} stage={stage} busy={false} runtimeEnabled onBack={vi.fn()} onChoose={vi.fn()}
      onStageChange={vi.fn()} onParameterChange={commit} onParameterPreview={preview} />);
    const slider = screen.getByRole('slider', { name: stage === 'nam' ? 'Input knob' : 'Gain', exact: true });
    const pointer = { pointerId: 51, isPrimary: true, pointerType: 'touch', button: 0, clientX: 100, clientY: 200 };
    fireEvent.pointerDown(slider, pointer); fireEvent.pointerMove(slider, { ...pointer, clientY: 100 }); raf.flush();
    expect(preview).toHaveBeenCalled();
    fireEvent.pointerCancel(slider, pointer); expect(commit).toHaveBeenCalledExactlyOnceWith(key, .5);
  });
  it.each(['head', 'nam', 'ir'] as const)('cancels an active %s preview when loading disables it, then accepts a new gesture', stage => {
    const base = withAmpStageUpdate(buildDefaultAmpInstance('loop1'), stage,
      stage === 'head' ? { modelId: 'marshall-jcm800', enabled: true }
        : stage === 'nam' ? { fileA: '/capture.nam', enabled: true } : { cabFile: '/cab.wav', enabled: true });
    const key = stage === 'head' ? 'amp_model.marshall-jcm800.gain' : stage === 'nam' ? 'mnam_input' : 'jconv_mono_mix';
    base.parameters = { [key]: .5 };
    if (stage !== 'head') base.parameterDefs = [{ key, label: 'Gain', gtx_name: stage === 'nam' ? 'mnam.input' : 'jconv_mono.mix', min: 0, max: 1, step: .01 }];
    const preview = vi.fn(); const commit = vi.fn(); const raf = installRafController();
    const props = { amp: base, stage, runtimeEnabled: true, onBack: vi.fn(), onChoose: vi.fn(), onStageChange: vi.fn(), onParameterChange: commit, onParameterPreview: preview };
    const view = render(<AmpStageFocusControls {...props} busy={false} />);
    const control = () => screen.getByRole('slider', { name: stage === 'nam' ? 'Input knob' : 'Gain', exact: true });
    const pointer = { pointerId: 84, isPrimary: true, pointerType: 'touch', button: 0, clientX: 100, clientY: 200 };
    fireEvent.pointerDown(control(), pointer);
    fireEvent.pointerMove(control(), { ...pointer, clientY: 140 }); raf.flush();
    expect(preview).toHaveBeenCalled();
    expect(commit).not.toHaveBeenCalled();
    view.rerender(<AmpStageFocusControls {...props} busy />);
    fireEvent.pointerUp(control(), { ...pointer, clientY: 140 });
    expect(commit).toHaveBeenCalledExactlyOnceWith(key, .5);
    expect(control().getAttribute('aria-valuenow')).toBe('0.5');
    view.rerender(<AmpStageFocusControls {...props} busy={false} />);
    fireEvent.pointerDown(control(), { ...pointer, pointerId: 85 });
    fireEvent.pointerMove(control(), { ...pointer, pointerId: 85, clientY: 140 }); raf.flush();
    fireEvent.pointerUp(control(), { ...pointer, pointerId: 85, clientY: 140 });
    expect(commit.mock.calls.at(-1)?.[0]).toBe(key);
    expect(commit.mock.calls.at(-1)?.[1]).toBeGreaterThan(.5);
  });

});
