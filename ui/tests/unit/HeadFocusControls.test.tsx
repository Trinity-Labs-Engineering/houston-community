import { FocusMode } from '../../src/components/views/FocusMode';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { HeadFocusControls } from '../../src/components/views/models/virtual-stack/HeadFocusControls';
import { getGTXAmpArtwork } from '../../src/components/views/models/virtual-stack/gtxAmpArtwork';
import { GTX_AMP_MODELS } from '../../src/components/views/models/virtual-stack/gtxAmpModels';
import type { AmpStageConfig, Pedal } from '../../src/components/views/models/virtual-stack/types';

const subscriptions = vi.hoisted(() => ({
  expression: null as null | ((event: { pedal: number; value: number; sequence: number }) => void),
}));
vi.mock('../../src/lib/houstonApi', () => ({
  connectHoustonApi: vi.fn(async () => ({
    subscribeFootswitchEvents: () => () => undefined,
    subscribeExpressionEvents: (listener: typeof subscriptions.expression) => {
      subscriptions.expression = listener;
      return () => { subscriptions.expression = null; };
    },
  })),
}));

const stageConfig: AmpStageConfig = {
  head: { enabled: true, tubeIndex: 0 },
  nam: { enabled: true, dualMode: false, fileA: '', fileB: '' },
  ir: { enabled: false, cabFile: '', micFile: '' },
};
const amp: Pedal = {
  id: 'amp-virtual-amp', instanceId: 'amp-1', name: 'Virtual Amp', type: 'amp',
  color: 'from-slate-700 to-slate-900', shape: 'rectangle',
  parameterDefs: [{ key: 'drive', label: 'Drive', gtx_name: 'gxdistortion.drive', min: 0, max: 1 }],
  parameters: { drive: 1 },
};

function renderPage({
  modelId = 'marshall-jcm800', nextStageLabel, changingModel = false,
  footswitchActive = false, controls = {}, notice, pedal = amp, tubeIndex = 0,
}: {
  modelId?: string | null; nextStageLabel?: string; changingModel?: boolean;
  footswitchActive?: boolean; controls?: Record<string, number>; notice?: string; pedal?: Pedal;
  tubeIndex?: number;
} = {}) {
  const callbacks = {
    onBack: vi.fn(), onNextStage: vi.fn(), onModelChange: vi.fn(),
    onParameterChange: vi.fn(), onParameterPreview: vi.fn(),
    onExpressionAssignmentChange: vi.fn(),
  };
  const result = render(<>
    <div id="gtx-test-navbar" />
    <FocusMode title="Amp" channel="right" metersEnabled={false} onBack={callbacks.onBack}><HeadFocusControls amp={pedal}
      stageConfig={{ ...stageConfig, head: { ...stageConfig.head, tubeIndex, ...(modelId ? { modelId, controls } : {}) } }}
      changingModel={changingModel}
      footswitchActive={footswitchActive} notice={notice} {...callbacks} /></FocusMode>
  </>);
  return { ...result, ...callbacks };
}

describe('HeadFocusControls curated amp models', () => {
  it.each(GTX_AMP_MODELS)('preserves double-tap reset using $id model defaults', (model) => {
    const control = model.controls.find((entry) => entry.id !== 'level')!;
    const { onParameterChange } = renderPage({ modelId: model.id, controls: { [control.id]: control.default === 1 ? 0 : 1 } });
    const slider = screen.getByRole('slider', { name: control.label });
    const pointer = { pointerId: 91, pointerType: 'touch', isPrimary: true, button: 0, clientX: 100, clientY: 100 };
    for (let tap = 0; tap < 2; tap++) {
      fireEvent.pointerDown(slider, pointer);
      fireEvent.pointerUp(slider, pointer);
    }
    fireEvent.doubleClick(slider);
    expect(onParameterChange).toHaveBeenCalledExactlyOnceWith(`amp_model.${model.id}.${control.id}`, Math.round(control.default * 100) / 100);
    expect(screen.getByText('Double-tap a knob to reset it to its default value.')).toBeTruthy();
  });

  it('does not reset an amp knob while a model change is in progress', () => {
    const { onParameterChange } = renderPage({ changingModel: true });
    fireEvent.doubleClick(screen.getByRole('slider', { name: 'Gain' }));
    expect(onParameterChange).not.toHaveBeenCalled();
  });

  it.each(GTX_AMP_MODELS)('renders exactly the approved $id controls using its existing artwork', (model) => {
    const { container } = renderPage({ modelId: model.id });
    expect(getGTXAmpArtwork(model.id)).toBeDefined();
    expect(screen.getAllByRole('slider').map((slider) => slider.getAttribute('aria-label')).sort())
      .toEqual(model.controls.map((control) => control.label).sort());
    expect(container.querySelectorAll('[data-amp-rotor]')).toHaveLength(model.controls.length - 1);
    expect(screen.getByRole('img', { name: model.name }).getAttribute('data-amp-background-url')).toContain(`amp-detail/${model.id}/background.svg`);
    expect(screen.queryByRole('slider', { name: 'Drive' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^(Select .*AX7|No Valve|Previous valve|Next valve)$/i })).toBeNull();
    expect(screen.queryByRole('slider', { name: /cab/i })).toBeNull();
  });

  it.each(['orange-dark-terror', 'sovtek-mig100', 'fender-bassman-5f6a'])('fits authored labels and a separate readout rail for %s', (modelId) => {
    const originalBounds = HTMLElement.prototype.getBoundingClientRect;
    const bounds = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function () {
      return this.classList.contains('amp-artwork-viewport') ? new DOMRect(0, 96, 1504, 528) : originalBounds.call(this);
    });
    try {
      const artwork = getGTXAmpArtwork(modelId)!;
      const { container } = renderPage({ modelId });
      const canvas = container.querySelector<HTMLElement>('.amp-artwork-canvas')!;
      const scale = Number(canvas.dataset.ampArtworkScale);
      const left = Number.parseFloat(canvas.style.left), top = Number.parseFloat(canvas.style.top);
      const labelBottom = Math.max(...artwork.controls.map(control => top + control.labelBounds![3] * scale));
      for (const control of artwork.controls) {
        const field = container.querySelector<HTMLElement>(`[data-amp-control="${control.slug}"]`)!;
        const outline = field.querySelector<HTMLElement>('[data-amp-pot-outline]')!;
        const slider = field.querySelector<HTMLElement>('[role="slider"]')!;
        const diameter = control.hitDiameter * scale;
        const centerX = left + control.hitCenter[0] * scale;
        const centerY = top + control.hitCenter[1] * scale;
        expect(centerX - diameter / 2).toBeGreaterThanOrEqual(0);
        expect(centerX + diameter / 2).toBeLessThanOrEqual(1504);
        expect(centerY - diameter / 2).toBeGreaterThanOrEqual(0);
        expect(centerY + diameter / 2).toBeLessThanOrEqual(528);
        expect(Number.parseFloat(field.style.width)).toBeCloseTo(control.hitDiameter / artwork.canvas.width * 100);
        expect(slider.contains(outline)).toBe(false);
        expect(top + control.labelBounds![1] * scale).toBeGreaterThanOrEqual(0);
        expect(left + control.labelBounds![0] * scale).toBeGreaterThanOrEqual(0);
        expect(left + control.labelBounds![2] * scale).toBeLessThanOrEqual(1504);
        const output = field.querySelector<HTMLOutputElement>('output')!;
        const offset = Number(output.style.top.match(/calc\(([-\d.]+)%/)?.[1]);
        const readoutTop = centerY - diameter / 2 + diameter * offset / 100 + 12;
        expect(readoutTop).toBeGreaterThan(labelBottom);
        expect(readoutTop + 27).toBeLessThanOrEqual(528 - 24);
      }
      const selectedOutline = container.querySelector<HTMLElement>('[data-amp-pot-outline] [data-footswitch-selection-overlay="selected"]');
      expect(selectedOutline?.style.inset).toBe('0px');
    } finally {
      bounds.mockRestore();
    }
  });

  it('keeps model selection and bypass on the canvas and drawer', () => {
    const { onModelChange, onParameterChange } = renderPage({ modelId: null });
    expect(screen.queryAllByRole('slider')).toHaveLength(0);
    expect(screen.queryByRole('button', { name: /Next amp|Previous amp|Bypass amp/ })).toBeNull();
    expect(onModelChange).not.toHaveBeenCalled();
    expect(onParameterChange).not.toHaveBeenCalled();
  });

  it('commits normalized model controls and keeps Master independent from Level', () => {
    const { onParameterChange } = renderPage({ controls: { master: 0.3, level: 0.5 } });
    fireEvent.keyDown(screen.getByRole('slider', { name: 'Master' }), { key: 'ArrowRight' });
    fireEvent.change(screen.getByRole('slider', { name: 'Level' }), { target: { value: '0.75' } });
    expect(onParameterChange.mock.calls).toEqual([
      ['amp_model.marshall-jcm800.master', 0.31],
      ['amp_model.marshall-jcm800.level', 0.75],
    ]);
    expect(screen.getByRole('slider', { name: 'Level' }).getAttribute('aria-valuetext')).toBe('+3.0 dB');
  });

  it('composites and rotates the cropped SVG rotor from the committed control value', () => {
    const { container } = renderPage({ controls: { gain: 1 } });
    const rotor = container.querySelector('[data-amp-rotor="gain"]')!;
    const background = container.querySelector('[data-amp-render-mode="svg-layers"] > img');
    expect(rotor.tagName.toLowerCase()).toBe('img');
    expect(rotor.getAttribute('src')).toContain('amp-detail/marshall-jcm800/gain.svg');
    expect((rotor as HTMLElement).style.transformOrigin).toBe('50% 50%');
    expect((rotor as HTMLElement).style.transform).toBe('rotate(135deg)');
    fireEvent.keyDown(screen.getByRole('slider', { name: 'Gain' }), { key: 'ArrowLeft' });
    expect((rotor as HTMLElement).style.transform).toBe('rotate(132.3deg)');
    expect(container.querySelector('[data-amp-render-mode="svg-layers"] > img')).toBe(background);
  });

  it('reads current model macro updates instead of stale head controls', () => {
    renderPage({ controls: { gain: 0.1 }, pedal: { ...amp, parameters: { amp_model_marshall_jcm800_gain: 0.8 } } });
    expect(screen.getByRole('slider', { name: 'Gain' }).getAttribute('aria-valuenow')).toBe('0.8');
    expect(screen.getByRole('slider', { name: 'Gain' }).getAttribute('aria-valuetext')).toBe('8.0');
  });

  it('returns from Focus Mode and locks controls while changing a model', () => {
    const { onBack, onParameterChange } = renderPage({ changingModel: true });
    fireEvent.keyDown(screen.getByRole('slider', { name: 'Gain' }), { key: 'ArrowRight' });
    expect(screen.getByRole('slider', { name: 'Level' }).hasAttribute('disabled')).toBe(true);
    expect(onParameterChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(onBack).toHaveBeenCalledOnce();
    expect(screen.getByRole('status').textContent).toBe('Loading amp model…');
  });

  it('shows runtime rollback notices on the amp page', () => {
    renderPage({ notice: 'The connected engine does not provide this amp.' });
    expect(screen.getByRole('status').textContent).toBe('The connected engine does not provide this amp.');
  });

  it('edits expression assignments using the model macro transport key', () => {
    const { onExpressionAssignmentChange } = renderPage();
    fireEvent.focus(screen.getByRole('slider', { name: 'Gain' }));
    fireEvent.click(screen.getByRole('button', { name: 'Toggle expression assignment' }));
    fireEvent.click(screen.getByRole('button', { name: 'EXP2' }));
    expect(onExpressionAssignmentChange).toHaveBeenCalledWith('amp_model.marshall-jcm800.gain', {
      pedal: 2, minimum: 0, maximum: 1, inverted: false,
    });
    fireEvent.click(screen.getByRole('button', { name: 'Toggle expression assignment' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('saves FS4 assignments independently for multiple amp pots', () => {
    const { onExpressionAssignmentChange } = renderPage({ footswitchActive: true });
    for (const name of ['Gain', 'Bass']) {
      fireEvent.focus(screen.getByRole('slider', { name }));
      fireEvent.keyDown(window, { key: '4' });
      fireEvent.keyUp(window, { key: '4' });
    }
    expect(onExpressionAssignmentChange.mock.calls).toEqual([
      ['amp_model.marshall-jcm800.gain', { pedal: 1 }],
      ['amp_model.marshall-jcm800.bass', { pedal: 1 }],
    ]);
  });

  it('cycles a saved FS4 assignment while retaining its range and direction', () => {
    const { onExpressionAssignmentChange } = renderPage({ footswitchActive: true, pedal: {
      ...amp, metadata: { expression_assignments: {
        'amp_model.marshall-jcm800.gain': { pedal: 1, minimum: 0.25, maximum: 0.75, inverted: true },
      } },
    } });
    fireEvent.focus(screen.getByRole('slider', { name: 'Gain' }));
    fireEvent.keyDown(window, { key: '4' });
    fireEvent.keyUp(window, { key: '4' });
    expect(onExpressionAssignmentChange).toHaveBeenCalledWith('amp_model.marshall-jcm800.gain', {
      pedal: 2, minimum: 0.25, maximum: 0.75, inverted: true,
    });
  });

  it('keeps controls after the fifth pot reachable through footswitch navigation', () => {
    const { onParameterChange } = renderPage({ modelId: 'ampeg-vl501', footswitchActive: true, controls: { presence: 0.4, master: 0.5 } });
    fireEvent.focus(screen.getByRole('slider', { name: 'Presence' }));
    fireEvent.keyDown(window, { key: '5' });
    fireEvent.keyDown(window, { key: '1' });
    expect(onParameterChange).toHaveBeenCalledWith('amp_model.ampeg-vl501.master', 0.51);
  });

  it.each([
    [false, 127, 0.75], [true, 0, 0.75], [true, 127, 0.25], [false, 64, 0.502],
  ])('matches the persisted expression range (inverted %s, input %s)', async (inverted, raw, expected) => {
    const { onParameterChange } = renderPage({ footswitchActive: true, pedal: {
      ...amp,
      metadata: { expression_assignments: {
        'amp_model.marshall-jcm800.gain': { pedal: 1, minimum: 0.25, maximum: 0.75, inverted },
      } },
    } });
    fireEvent.focus(screen.getByRole('slider', { name: 'Gain' }));
    await waitFor(() => expect(subscriptions.expression).toBeTypeOf('function'));
    act(() => subscriptions.expression?.({ pedal: 1, value: Number(raw), sequence: 1 }));
    await waitFor(() => expect(onParameterChange).toHaveBeenCalledWith('amp_model.marshall-jcm800.gain', expected));
  });

  it('previews a Level drag and commits only its final value on release', () => {
    const { onParameterChange, onParameterPreview } = renderPage({ controls: { level: 0.5 } });
    const slider = screen.getByRole('slider', { name: 'Level' });
    fireEvent.pointerDown(slider, { pointerId: 1, isPrimary: true, pointerType: 'mouse' });
    fireEvent.change(slider, { target: { value: '0.6' } });
    fireEvent.change(slider, { target: { value: '0.8' } });
    expect(onParameterChange).not.toHaveBeenCalled();
    expect(onParameterPreview).toHaveBeenCalledWith('amp_model.marshall-jcm800.level', 0.6, expect.any(String), 1);
    fireEvent.pointerUp(slider, { pointerId: 1 });
    expect(onParameterChange.mock.calls).toEqual([['amp_model.marshall-jcm800.level', 0.8]]);
  });

  it('restores Level after cancelling an audible drag', () => {
    const { onParameterChange } = renderPage({ controls: { level: 0.5 } });
    const slider = screen.getByRole('slider', { name: 'Level' });
    fireEvent.pointerDown(slider, { pointerId: 1, isPrimary: true, pointerType: 'touch' });
    fireEvent.change(slider, { target: { value: '0.8' } });
    fireEvent.pointerCancel(slider, { pointerId: 1 });
    expect(onParameterChange.mock.calls).toEqual([['amp_model.marshall-jcm800.level', 0.5]]);
  });
});
