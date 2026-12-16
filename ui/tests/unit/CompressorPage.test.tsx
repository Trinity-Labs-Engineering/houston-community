import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { withParameterExpressionAssignment, type ParameterExpressionAssignment } from '../../src/lib/presetExpressionAssignments';
import { installRafController } from './rafController';

import {
  CompressorPage,
  compressorOutputDb,
  isCompressorPedal,
  normaliseCompressorFrame,
} from '../../src/components/views/CompressorPage';
import type { Pedal } from '../../src/components/views/models/virtual-stack/types';

const { connectHoustonApi, guitarixSpectrum, subscriptions } = vi.hoisted(() => ({
  connectHoustonApi: vi.fn(),
  guitarixSpectrum: vi.fn(),
  subscriptions: { expression: null as null | ((event: { pedal: number; value: number; sequence: number }) => void) },
}));

vi.mock('@project/lib/houstonApi', () => ({ connectHoustonApi }));

const compressor: Pedal = {
  id: 'compressor',
  instanceId: 'compressor-placed',
  name: 'Compressor',
  type: 'comp',
  color: '#f59e0b',
  shape: 'rounded',
  parameters: { attack: 0.01, knee: 6, ratio: 4, release: 0.1, threshold: -24 },
  parameterDefs: [
    { key: 'attack', label: 'Attack', gtx_name: 'compressor.attack', min: 0, max: 1 },
    { key: 'knee', label: 'Knee', gtx_name: 'compressor.knee', min: 0, max: 20 },
    { key: 'ratio', label: 'Ratio', gtx_name: 'compressor.ratio', min: 1, max: 10 },
    { key: 'release', label: 'Release', gtx_name: 'compressor.release', min: 0, max: 10 },
    { key: 'threshold', label: 'Threshold', gtx_name: 'compressor.threshold', min: -96, max: 10 },
  ],
};

beforeEach(() => {
  guitarixSpectrum.mockReset().mockResolvedValue({
    ok: true,
    spectrum: { apiUrl: 'http://127.0.0.1:17001' },
  });
  subscriptions.expression = null;
  connectHoustonApi.mockReset().mockResolvedValue({ guitarixSpectrum,
    subscribeFootswitchEvents: () => () => undefined,
    subscribeExpressionEvents: (handler: typeof subscriptions.expression) => { subscriptions.expression = handler; return () => { subscriptions.expression = null; }; },
  });
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
    ok: true,
    json: async () => ({
      version: 2, active: true,
      sequence: 1,
      input_level_db: -18,
      output_level_db: -22.5,
      gain_reduction_db: 4.5,
      sample_rate: 48_000,
      block_samples: 256,
    }),
  }));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Compressor transfer model', () => {
  it('supports hard and soft knees', () => {
    expect(compressorOutputDb(-30, -24, 4, 0)).toBe(-30);
    expect(compressorOutputDb(-12, -24, 4, 0)).toBe(-21);
    // Guitarix's knee begins at threshold-knee, blends its effective ratio,
    // and has reached the full ratio at the threshold.
    expect(compressorOutputDb(-32, -24, 4, 8)).toBe(-32);
    expect(compressorOutputDb(-28, -24, 4, 8)).toBeCloseTo(-30.4, 3);
    expect(compressorOutputDb(-24, -24, 4, 8)).toBeCloseTo(-30, 3);
  });

  it('recognises the Guitarix compressor contract and validates telemetry', () => {
    expect(isCompressorPedal(compressor)).toBe(true);
    expect(normaliseCompressorFrame({
      sequence: 4,
      input_level_db: -12,
      output_level_db: -18,
      gain_reduction_db: 6,
    })).toMatchObject({ sequence: 4, inputLevelDb: -12, outputLevelDb: -18, gainReductionDb: 6 });
    expect(normaliseCompressorFrame({ sequence: 4 })).toBeNull();
  });

  it('opens on the selected loop, reads the native meter and edits all five controls', async () => {
    const onChange = vi.fn();
    const onPreview = vi.fn();
    const onToggleEnabled = vi.fn();
    const { container } = render(
      <CompressorPage
        pedal={compressor}
        loopId="loop2"
        onBack={vi.fn()}
        onToggleEnabled={onToggleEnabled}
        onParameterChange={onChange}
        onParameterPreview={onPreview}
      />,
    );

    expect(screen.getAllByRole('slider')).toHaveLength(5);
    const artwork = container.querySelector('[data-compressor-control-surface]')!;
    expect(artwork.querySelector('[data-virtual-pedal-artwork="compressor"][data-virtual-pedal-renderer="layers"]')).toBeTruthy();
    expect(artwork.querySelectorAll('[data-pedal-control-layer]')).toHaveLength(5);
    for (const key of ['threshold', 'ratio', 'knee', 'attack', 'release']) {
      expect(artwork.querySelector(`[data-compressor-control="${key}"] [role="slider"]`)).toBeTruthy();
      expect(artwork.querySelector(`[data-compressor-control="${key}"] img`)).toBeNull();
    }
    const header = container.querySelector('[data-focus-navigation-bar]')!;
    const footer = container.querySelector('[data-compressor-footer]')!;
    expect(within(header as HTMLElement).queryByRole('status')).toBeNull();
    expect(within(footer as HTMLElement).getByRole('status', { name: 'Compressor meter status' })).toBeTruthy();
    expect(container.querySelector('[data-meter-orientation]')).toBeNull();
    const bypass = screen.getByRole('button', { name: 'Bypass Compressor' });
    expect(bypass.className).toContain('rounded-full');
    expect(bypass.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(bypass);
    expect(onToggleEnabled).toHaveBeenCalledOnce();
    expect(screen.getByTestId('compressor-static-curve')).toBeTruthy();
    expect(container.querySelector('[data-testid="compressor-static-curve"] circle')).toBeNull();
    await waitFor(() => expect(guitarixSpectrum).toHaveBeenCalledWith('loop2'));
    await waitFor(() => expect(fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:17001/dynamics/compressor',
      expect.objectContaining({ cache: 'no-store' }),
    ));

    const threshold = screen.getByRole('slider', { name: 'Threshold' });
    for (let index = 0; index < 12; index += 1) {
      fireEvent.keyDown(threshold, { key: 'ArrowDown' });
    }
    expect(onChange).toHaveBeenCalledWith('threshold', -30);
    expect(onPreview).not.toHaveBeenCalled();
  });
  it('assigns actual stored keys and ranges to all five controls through the footer, preserving independent badges', () => {
    const assignment = vi.fn();
    const keyed: Pedal = { ...compressor, name: 'Studio compressor',
      parameterDefs: compressor.parameterDefs!.map(definition => ({ ...definition, key: `stored_${definition.key}` })),
      parameters: Object.fromEntries(Object.entries(compressor.parameters!).map(([key, value]) => [`stored_${key}`, value])),
    };
    function Harness() {
      const [pedal, setPedal] = useState(keyed);
      const update = (key: string, value: ParameterExpressionAssignment | null) => {
        assignment(key, value);
        setPedal(current => ({ ...current, metadata: withParameterExpressionAssignment(current.metadata, key, value) }));
      };
      return <CompressorPage pedal={pedal} loopId="loop1" onBack={vi.fn()} runtimeEnabled={false}
        onParameterChange={vi.fn()} onExpressionAssignmentChange={update} />;
    }
    const { container } = render(<Harness />);
    expect(container.querySelector('[data-virtual-pedal-artwork="compressor"][data-virtual-pedal-renderer="layers"]')).toBeTruthy();
    const toggle = screen.getByRole('button', { name: 'Toggle expression assignment' });
    fireEvent.focus(screen.getByRole('slider', { name: 'Threshold' }));
    expect(screen.queryByRole('region', { name: 'Expression Assignment' })).toBeNull();
    expect(toggle.closest('[data-compressor-footer]')).toBeTruthy();
    fireEvent.click(toggle);
    const panel = () => screen.getByRole('region', { name: 'Expression Assignment' });
    for (const [index, key] of ['threshold', 'ratio', 'knee', 'attack', 'release'].entries()) {
      const definition = keyed.parameterDefs!.find(definition => definition.key === `stored_${key}`)!;
      fireEvent.focus(screen.getByRole('slider', { name: definition.label }));
      const source = index % 2 + 1;
      fireEvent.click(within(panel()).getByRole('button', { name: `EXP${source}`, exact: true }));
      expect(assignment).toHaveBeenLastCalledWith(`stored_${key}`, {
        pedal: source, minimum: definition.min, maximum: definition.max, inverted: false,
      });
    }
    fireEvent.focus(screen.getByRole('slider', { name: 'Threshold' }));
    const axis = panel().querySelector('[data-assignment-range-axis]')!;
    vi.spyOn(axis, 'getBoundingClientRect').mockReturnValue({ width: 212 } as DOMRect);
    const moveBound = (label: string, from: number, to: number, pointerId: number) => {
      const handle = within(panel()).getByRole('slider', { name: label });
      const pointer = { pointerId, pointerType: 'touch', isPrimary: true, button: 0, clientX: from, clientY: 100 };
      fireEvent.pointerDown(handle, pointer);
      fireEvent.pointerMove(handle, { ...pointer, clientX: to });
      fireEvent.pointerUp(handle, { ...pointer, clientX: to });
    };
    moveBound('Minimum expression value', 0, 96, 11);
    moveBound('Maximum expression value', 212, 168, 12);
    fireEvent.click(within(panel()).getByRole('button', { name: 'Inverted', exact: true }));
    expect(assignment).toHaveBeenLastCalledWith('stored_threshold', { pedal: 1, minimum: -48, maximum: -12, inverted: true });
    expect(container.querySelector('[data-compressor-control="ratio"] [data-expression-pedal="2"][data-footswitch-selection-overlay="assignment"]')).toBeTruthy();
    expect(container.querySelector('[data-compressor-control="threshold"] [data-expression-pedal="1"]')).toBeTruthy();
    fireEvent.click(within(panel()).getByRole('button', { name: 'None', exact: true }));
    expect(assignment).toHaveBeenLastCalledWith('stored_threshold', null);
    expect(container.querySelector('[data-compressor-control="threshold"] [data-expression-pedal]')).toBeNull();
    expect(container.querySelector('[data-compressor-control="ratio"] [data-expression-pedal="2"]')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Close expression assignment' })).toBeNull();
    fireEvent.click(toggle);
    expect(screen.queryByRole('region', { name: 'Expression Assignment' })).toBeNull();
    expect(container.querySelector('[data-compressor-control="ratio"] [data-expression-pedal="2"]')).toBeTruthy();
  });

  it('retains touch preview before release and restores the starting value when cancelled', () => {
    const raf = installRafController();
    const commit = vi.fn(); const preview = vi.fn();
    const { container } = render(<CompressorPage pedal={compressor} loopId="loop1" onBack={vi.fn()} runtimeEnabled={false}
      onParameterChange={commit} onParameterPreview={preview} />);
    const control = screen.getByRole('slider', { name: 'Threshold' });
    const rotor = container.querySelector('[data-pedal-control-layer="threshold"]') as HTMLElement;
    const initialRotation = rotor.style.transform;
    const pointer = { pointerId: 65, pointerType: 'touch', isPrimary: true, button: 0, clientX: 200, clientY: 250 };
    fireEvent.pointerDown(control, pointer);
    fireEvent.pointerMove(control, { ...pointer, clientY: 210 }); raf.flush();
    expect(preview).toHaveBeenCalledWith('threshold', expect.any(Number), expect.stringMatching(/^compressor-/), 1);
    expect(rotor.style.transform).not.toBe(initialRotation);
    expect(commit).not.toHaveBeenCalled();
    fireEvent.pointerCancel(control, pointer);
    expect(commit).toHaveBeenCalledExactlyOnceWith('threshold', -24);
    expect(rotor.style.transform).toBe(initialRotation);
    commit.mockClear();
    fireEvent.pointerDown(control, { ...pointer, pointerId: 66 });
    fireEvent.pointerMove(control, { ...pointer, pointerId: 66, clientY: 210 }); raf.flush();
    const finalPreview = preview.mock.calls.at(-1)![1];
    fireEvent.pointerUp(control, { ...pointer, pointerId: 66, clientY: 210 });
    expect(commit).toHaveBeenCalledExactlyOnceWith('threshold', finalPreview);
    expect(finalPreview).toBeGreaterThan(-24);
  });

  it('retains the mirrored threshold and transfer curve across assignment-only updates', async () => {
    function Harness() {
      const [metadata, setMetadata] = useState(withParameterExpressionAssignment({}, 'threshold', {
        pedal: 1, minimum: -48, maximum: -12,
      }));
      return <CompressorPage pedal={{ ...compressor, metadata }} loopId="loop1" onBack={vi.fn()}
        onParameterChange={vi.fn()} onExpressionAssignmentChange={(key, assignment) =>
          setMetadata(current => withParameterExpressionAssignment(current, key, assignment))} />;
    }
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Toggle expression assignment' }));
    await waitFor(() => expect(subscriptions.expression).toBeTypeOf('function'));
    act(() => subscriptions.expression?.({ pedal: 1, value: 32, sequence: 1 }));
    const threshold = screen.getByRole('slider', { name: 'Threshold' });
    const curve = () => screen.getByTestId('compressor-static-curve').querySelector('path')!.getAttribute('d');
    await waitFor(() => expect(Number(threshold.getAttribute('aria-valuenow'))).toBe(-39));
    const normal = curve();
    for (const direction of ['Inverted', 'Normal', 'Inverted']) {
      fireEvent.click(screen.getByRole('button', { name: direction, exact: true }));
      await waitFor(() => expect(Number(threshold.getAttribute('aria-valuenow'))).toBe(direction === 'Normal' ? -39 : -21));
      expect(curve() === normal).toBe(direction === 'Normal');
    }
  });

  it.each([[false, 0, -48], [false, 127, -12], [true, 0, -12], [true, 127, -48]] as const)(
    'matches saved expression endpoints (inverted %s, input %s)', async (inverted, raw, expected) => {
    const commit = vi.fn(); const preview = vi.fn();
    const pedal = { ...compressor, metadata: { expression_assignments: {
      threshold: { pedal: 1, minimum: -48, maximum: -12, inverted },
    } } };
    render(<CompressorPage pedal={pedal} loopId="loop2" onBack={vi.fn()}
      onParameterChange={commit} onParameterPreview={preview} />);
    fireEvent.focus(screen.getByRole('slider', { name: 'Threshold' }));
    await waitFor(() => expect(subscriptions.expression).toBeTypeOf('function'));
    const curveBefore = screen.getByTestId('compressor-static-curve').querySelector('path')!.getAttribute('d');
    act(() => subscriptions.expression?.({ pedal: 1, value: raw, sequence: 1 }));
    await waitFor(() => expect(commit).toHaveBeenCalledWith('threshold', expected));
    expect(preview).toHaveBeenCalledWith('threshold', expected, expect.any(String), expect.any(Number));
    expect(screen.getByRole('slider', { name: 'Threshold' }).getAttribute('aria-valuenow')).toBe(String(expected));
    expect(guitarixSpectrum).toHaveBeenCalledWith('loop2');
    expect(screen.getByTestId('compressor-static-curve').querySelector('path')!.getAttribute('d')).not.toBe(curveBefore);
  });

  it('reserves chain swipes for the shared top navbar', () => {
    const navigate = vi.fn();
    render(<CompressorPage pedal={compressor} loopId="loop1" onBack={vi.fn()} runtimeEnabled={false}
      onParameterChange={vi.fn()} chainNavigation={{ previous: 'Drive', next: 'Delay', position: 2, total: 3, onNavigate: navigate }} />);
    const swipe = (element: Element) => {
      const pointer = { pointerId: 71, pointerType: 'touch', isPrimary: true, button: 0, clientX: 400, clientY: 200 };
      fireEvent.pointerDown(element, pointer);
      fireEvent.pointerMove(element, { ...pointer, clientX: 250 });
      fireEvent.pointerUp(element, { ...pointer, clientX: 250 });
    };
    swipe(screen.getByRole('region', { name: 'Compressor transfer curve' }));
    expect(navigate).not.toHaveBeenCalled();
    swipe(screen.getByRole('heading', { name: 'Compressor' }));
    expect(navigate).toHaveBeenCalledExactlyOnceWith(1);
  });

});
