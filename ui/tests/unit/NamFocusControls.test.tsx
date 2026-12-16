import { NamFocusControls } from '../../src/components/views/models/virtual-stack/NamFocusControls';
import namSvg from '../../src/assets/artemis-ui-assets/amp-detail/nam/background.svg?raw';
import toneSvg from '../../src/assets/artemis-ui-assets/amp-detail/tone3000/background.svg?raw';
import namLayout from '../../src/assets/artemis-ui-assets/amp-assemblies/nam/controls.json';
import toneLayout from '../../src/assets/artemis-ui-assets/amp-assemblies/tone3000/controls.json';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { buildDefaultAmpInstance } from '../../src/components/views/VirtualLoopEditor';
import { AmpStackTestHarness, ampStackCallbacks } from './ampStackTestHarness';
import { withAmpStageUpdate } from '../../src/components/views/models/virtual-stack/ampStageConfig';
import { buildRuntimeControls } from '../../src/components/views/models/virtual-stack/ampStageControls';
import { installRafController } from './rafController';

vi.mock('../../src/lib/houstonApi', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../src/lib/houstonApi')>(),
  connectHoustonApi: vi.fn(async () => null),
}));

const amp = () => withAmpStageUpdate(buildDefaultAmpInstance('loop1'), 'nam', { enabled: true, fileA: '/amps/a.nam' });
function setup(dualMode = false, runtimeEnabled = false) {
  const initial = withAmpStageUpdate(amp(), 'nam', { dualMode, ...(dualMode ? { fileB: '/amps/b.nam' } : {}) });
  const callbacks = ampStackCallbacks();
  render(<AmpStackTestHarness callbacks={callbacks} initial={[initial]} runtimeEnabled={runtimeEnabled} />);
  fireEvent.click(screen.getByRole('button', { name: 'Edit NAM for Virtual Loop 1' }));
  return { callbacks, controls: buildRuntimeControls(initial, 'nam') };
}

describe('NAM focus artwork controls', () => {
  it.each([
    ['NAM', namSvg, namLayout],
    ['TONE3000', toneSvg, toneLayout],
  ])('removes the %s moving layers from the fixed background', (_name, svg, layout) => {
    const document = new DOMParser().parseFromString(svg, 'image/svg+xml');
    for (const control of layout.controls) {
      expect(document.getElementById(control.moving_svg_id)).toBeNull();
    }
  });

  it('uses only artwork knobs, clamps their gains, and removes redundant actions', () => {
    setup();
    const input = screen.getByRole('slider', { name: 'Input knob' });
    const output = screen.getByRole('slider', { name: 'Output knob' });
    const outputBefore = output.getAttribute('aria-valuenow');
    expect(screen.getAllByRole('slider')).toHaveLength(5);
    expect(screen.queryByRole('button', { name: 'Enable NAM' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Remove NAM' })).toBeNull();
    fireEvent.keyDown(input, { key: 'End' });
    expect(input.getAttribute('aria-valuenow')).toBe(input.getAttribute('aria-valuemax'));
    expect((document.querySelector('[data-nam-knob-indicator="input"]') as HTMLElement).style.transform).toBe('rotate(135deg)');
    fireEvent.keyDown(input, { key: 'Home' });
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(input.getAttribute('aria-valuenow')).toBe(input.getAttribute('aria-valuemin'));
    expect(output.getAttribute('aria-valuenow')).toBe(outputBefore);
  });

  it('previews artwork gain while dragging and restores it on cancellation', () => {
    const raf = installRafController();
    const { callbacks } = setup();
    const knob = screen.getByRole('slider', { name: 'Input knob' });
    const original = Number(knob.getAttribute('aria-valuenow'));
    const pointer = { pointerId: 92, isPrimary: true, pointerType: 'touch', button: 0, clientY: 250 };
    fireEvent.pointerDown(knob, pointer);
    fireEvent.pointerMove(knob, { ...pointer, clientY: 180 });
    act(() => raf.flush());
    expect(Number(knob.getAttribute('aria-valuenow'))).toBeGreaterThan(original);
    expect(callbacks.update).not.toHaveBeenCalled();
    fireEvent.pointerCancel(knob, { ...pointer, clientY: 180 });
    expect(Number(knob.getAttribute('aria-valuenow'))).toBe(original);
  });

  it('previews the mapped DSP gain while dragging and commits once on release', () => {
    const raf = installRafController();
    const initial = amp();
    const control = buildRuntimeControls(initial, 'nam').find(control => control.gtxName === 'mnam.input')!;
    const preview = vi.fn(); const commit = vi.fn();
    render(<NamFocusControls amp={initial} namFiles={[]} runtimeEnabled={false} busy={false}
      onBack={vi.fn()} onChoose={vi.fn()} onStageChange={vi.fn()} onParameterChange={commit} onParameterPreview={preview} />);
    const knob = screen.getByRole('slider', { name: 'Input knob' });
    const pointer = { pointerId: 93, isPrimary: true, pointerType: 'touch', button: 0, clientY: 250 };
    fireEvent.pointerDown(knob, pointer);
    fireEvent.pointerMove(knob, { ...pointer, clientY: 220 });
    raf.flush();
    expect(preview).toHaveBeenCalledWith(control.key, expect.any(Number), expect.any(String), 1);
    expect(commit).not.toHaveBeenCalled();
    const value = Number(knob.getAttribute('aria-valuenow'));
    fireEvent.pointerUp(knob, { ...pointer, clientY: 220 });
    expect(commit).toHaveBeenCalledTimes(1);
    expect(commit).toHaveBeenCalledWith(control.key, value);
  });

  it('shows both amps with independent inputs and synchronized output previews', () => {
    const raf = installRafController();
    setup(true);
    const inputA = screen.getByRole('slider', { name: 'NAM A Input knob' });
    const inputB = screen.getByRole('slider', { name: 'NAM B Input knob' });
    const outputA = screen.getByRole('slider', { name: 'NAM A Output knob' });
    const outputB = screen.getByRole('slider', { name: 'NAM B Output knob' });
    expect(document.querySelectorAll('[data-nam-amp-panel]')).toHaveLength(2);
    fireEvent.keyDown(inputA, { key: 'End' });
    fireEvent.keyDown(inputB, { key: 'Home' });
    expect(inputA.getAttribute('aria-valuenow')).not.toBe(inputB.getAttribute('aria-valuenow'));
    const original = outputA.getAttribute('aria-valuenow');
    const pointer = { pointerId: 94, isPrimary: true, pointerType: 'touch', button: 0, clientY: 250 };
    fireEvent.pointerDown(outputB, pointer);
    fireEvent.pointerMove(outputB, { ...pointer, clientY: 220 });
    act(() => raf.flush());
    expect(outputA.getAttribute('aria-valuenow')).not.toBe(original);
    expect(outputA.getAttribute('aria-valuenow')).toBe(outputB.getAttribute('aria-valuenow'));
    fireEvent.pointerCancel(outputB, pointer);
    expect(outputA.getAttribute('aria-valuenow')).toBe(original);
    expect(outputB.getAttribute('aria-valuenow')).toBe(original);
    fireEvent.keyDown(outputA, { key: 'Home' });
    expect(outputA.getAttribute('aria-valuenow')).toBe(outputB.getAttribute('aria-valuenow'));
    expect(screen.getByRole('slider', { name: 'A/B Mix' })).toBeTruthy();
    expect(screen.getByRole('slider', { name: 'Delta Delay' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Use Single NAM' }));
    expect(document.querySelectorAll('[data-nam-amp-panel]')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Add NAM Amp' })).toBeTruthy();
  });

  it('opens the second amp library without changing mode until an amp is chosen', async () => {
    const callbacks = ampStackCallbacks();
    render(<AmpStackTestHarness callbacks={callbacks} initial={[amp()]} runtimeEnabled={false}
      previewNamFiles={[{ id: 'new', kind: 'nam', path: '/amps/new/b.nam', name: 'New amp', collectionId: 'new', collectionName: 'New amp' }]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit NAM for Virtual Loop 1' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add NAM Amp' }));
    expect(document.querySelectorAll('[data-nam-amp-panel]')).toHaveLength(1);
    expect(callbacks.update).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Close NAM library' }));
    expect(document.querySelectorAll('[data-nam-amp-panel]')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Add NAM Amp' }));
    fireEvent.click(screen.getByRole('button', { name: 'Choose New amp' }));
    await waitFor(() => expect(document.querySelectorAll('[data-nam-amp-panel]')).toHaveLength(2));
    expect(screen.queryByRole('button', { name: 'Close NAM library' })).toBeNull();
    expect(screen.getByRole('slider', { name: 'A/B Mix' })).toBeTruthy();
  });
  it('opens assignment only from the footer and retains separate input and output badges', () => {
    const { callbacks, controls } = setup(false, true);
    const input = screen.getByRole('slider', { name: 'Input knob' });
    const output = screen.getByRole('slider', { name: 'Output knob' });
    fireEvent.focus(input);
    expect(screen.queryByRole('region', { name: 'Expression Assignment' })).toBeNull();
    const toggle = screen.getByRole('button', { name: 'Toggle expression assignment' });
    fireEvent.click(toggle);
    fireEvent.click(screen.getByRole('button', { name: 'EXP1', exact: true }));
    expect(callbacks.assignment).toHaveBeenLastCalledWith(expect.any(String), controls.find(control => control.gtxName === 'mnam.input')!.key,
      expect.objectContaining({ pedal: 1 }));
    fireEvent.focus(output);
    fireEvent.click(screen.getByRole('button', { name: 'EXP2', exact: true }));
    expect(callbacks.assignment).toHaveBeenLastCalledWith(expect.any(String), controls.find(control => control.gtxName === 'mnam.output')!.key,
      expect.objectContaining({ pedal: 2 }));
    fireEvent.focus(input);
    expect(input.querySelector('[data-expression-pedal="1"]')).toBeTruthy();
    expect(output.querySelector('[data-expression-pedal="2"][data-footswitch-selection-overlay="assignment"]')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Close expression assignment' })).toBeNull();
    fireEvent.click(toggle);
    expect(screen.queryByRole('region', { name: 'Expression Assignment' })).toBeNull();
    expect(output.querySelector('[data-expression-pedal="2"]')).toBeTruthy();
  });

});
