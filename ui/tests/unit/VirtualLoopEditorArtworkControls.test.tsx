import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { VirtualLoopEditor } from '../../src/components/views/VirtualLoopEditor';
import type { Pedal } from '../../src/components/views/models/virtual-stack/types';
import { DEFAULT_APP_THEME } from '../../src/lib/appTheme';
import {
  withParameterExpressionAssignment,
  type ParameterExpressionAssignment,
} from '../../src/lib/presetExpressionAssignments';
import type { MidiRuntimeEvent } from '../../src/lib/houstonApi';

const midiHarness = vi.hoisted(() => ({
  handler: null as ((event: MidiRuntimeEvent) => void) | null,
}));

vi.mock('../../src/lib/houstonApi', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../src/lib/houstonApi')>();
  return {
    ...original,
    connectHoustonApi: vi.fn(async () => ({
      subscribeFootswitchEvents: () => () => undefined,
      subscribeExpressionEvents: () => () => undefined,
      subscribeMidiEvents(handler: (event: MidiRuntimeEvent) => void) {
        midiHarness.handler = handler;
        return () => {
          if (midiHarness.handler === handler) {
            midiHarness.handler = null;
          }
        };
      },
    })),
  };
});

const digitalDelay: Pedal = {
  id: 'digital-delay',
  instanceId: 'digital-delay-1',
  name: 'Digital Delay',
  type: 'delay',
  color: '#64748b',
  shape: 'rounded',
  enabled: true,
  parameters: {
    tempo: 120,
    highpass: 120,
    lowpass: 12000,
    level: 50,
    feedback: 50,
  },
  parameterDefs: [
    { key: 'tempo', label: 'Tempo', gtx_name: 'dide.bpm', min: 24, max: 360, step: 1 },
    { key: 'highpass', label: 'Highpass', gtx_name: 'dide.highpass', min: 20, max: 20000, step: 1 },
    { key: 'lowpass', label: 'Lowpass', gtx_name: 'dide.howpass', min: 20, max: 20000, step: 1 },
    { key: 'level', default_value: 25, label: 'Level', gtx_name: 'dide.level', min: 1, max: 100, step: 1 },
    { key: 'feedback', label: 'Feedback', gtx_name: 'dide.feedback', min: 1, max: 100, step: 1 },
  ],
};

describe('VirtualLoopEditor artwork controls', () => {
  it.each([false, true])('exposes artwork controls to touch, footswitch navigation, and EXP (editable while bypassed: %s)', async (editableWhenBypassed) => {
    const onParameterChange = vi.fn();
    const onExpressionAssignmentChange = vi.fn();
    const onToggle = vi.fn();
    const { container } = render(
      <VirtualLoopEditor
        virtualLoop1Stack={[digitalDelay]}
        virtualLoop2Stack={[]}
        virtualLoop1Enabled={!editableWhenBypassed}
        virtualLoop2Enabled
        editableWhenBypassed={editableWhenBypassed}
        initialLoop="loop1"
        onClose={vi.fn()}
        onUpdateLoop1Stack={vi.fn()}
        onUpdateLoop2Stack={vi.fn()}
        onLoop1EnabledChange={vi.fn()}
        onLoop2EnabledChange={vi.fn()}
        onLoop1ParameterChange={onParameterChange}
        onLoop2ParameterChange={vi.fn()}
        onLoop1ExpressionAssignmentChange={onExpressionAssignmentChange}
        onLoop1NamFileChange={vi.fn(async () => null)}
        onLoop2NamFileChange={vi.fn(async () => null)}
        onLoop1AmpStageChange={vi.fn(async () => null)}
        onLoop2AmpStageChange={vi.fn(async () => null)}
        onLoop1AmpStageStatusRefresh={vi.fn(async () => null)}
        onLoop2AmpStageStatusRefresh={vi.fn(async () => null)}
        onLoop1TogglePedalEnabled={onToggle}
        onLoop2TogglePedalEnabled={vi.fn()}
        virtualLibrary={[]}
        theme={DEFAULT_APP_THEME}
        renderNavigation={() => null}
      />,
    );

    const preview = container.querySelector('[data-virtual-pedal-renderer="layers"]');
    expect(preview?.querySelector('[data-pedal-control-layer="level"]')).toBeTruthy();
    expect(preview?.querySelector('svg')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Expand Digital Delay; drag to reorder or remove/ }));
    const focusedPedal = container.querySelector<HTMLElement>('[data-expanded-virtual-pedal="digital-delay-1"]')!;
    const readout = () => container.querySelector('[data-focus-navigation-bar] [data-focus-value-readout]');
    expect(readout()).toBeNull();
    expect(focusedPedal.className).not.toContain('backdrop-blur');
    expect(focusedPedal.style.backdropFilter).toBeFalsy();

    expect(screen.queryByRole('region', { name: 'Expression Assignment' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Toggle expression assignment' }));
    expect(screen.getByRole('region', { name: 'Expression Assignment' })).toBeTruthy();
    fireEvent.change(screen.getByRole('textbox', { name: 'Manual tempo BPM' }), { target: { value: '90' } });
    fireEvent.click(screen.getByRole('button', { name: 'Next subdivision' }));
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect(onParameterChange).toHaveBeenLastCalledWith('digital-delay-1', 'tempo', 180);
    for (let step = 0; step < 5; step += 1) fireEvent.click(screen.getByRole('button', { name: 'Next subdivision' }));
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect(onParameterChange).toHaveBeenLastCalledWith('digital-delay-1', 'tempo', 360);
    onParameterChange.mockClear();

    const controls = ['Tempo', 'Highpass', 'Lowpass', 'Level', 'Feedback'];
    const readoutValues = ['501 ms', '121 Hz', '12001 Hz', '5', '5'];
    for (const [index, label] of controls.entries()) {
      const slider = screen.getByRole('slider', { name: label });
      const target = slider.closest<HTMLElement>('[data-footswitch-nav-id]');
      expect(target).toBeTruthy();
      expect(target?.getAttribute('data-parameter-control')).toBe(label.toLowerCase());
      fireEvent.keyDown(slider, { key: 'ArrowUp' });
      await waitFor(() => expect(readout()?.textContent).toBe(`${label} · ${readoutValues[index]}`));
      fireEvent.keyUp(slider, { key: 'ArrowUp' });
    }

    expect(screen.getByRole('slider', { name: 'Tempo' }).getAttribute('aria-valuetext')).toBe('501 ms');
    expect(onParameterChange.mock.calls.map((call) => call[1])).toEqual(controls.map((label) => label.toLowerCase()));

    expect(screen.getByText(/Double-tap a knob to reset it/)).toBeTruthy();
    fireEvent.doubleClick(screen.getByRole('slider', { name: 'Level' }));
    expect(onParameterChange).toHaveBeenLastCalledWith('digital-delay-1', 'level', 25);

    fireEvent.pointerDown(screen.getByRole('slider', { name: 'Feedback' }));
    const expressionPanel = screen.getByRole('region', { name: 'Expression Assignment' });
    fireEvent.click(within(expressionPanel).getByRole('button', { name: 'EXP1' }));
    expect(onExpressionAssignmentChange).toHaveBeenCalledWith('digital-delay-1', 'feedback', {
      pedal: 1,
      minimum: 1,
      maximum: 100,
      inverted: false,
    });
    expect(container.querySelector('[data-footswitch-nav-id="vl-svg-param-feedback"] [data-expression-pedal="1"]')).toBeTruthy();

    const tempoLayer = container.querySelector<HTMLElement>('[data-pedal-control-layer="tempo"]');
    expect(container.querySelector('[data-virtual-pedal-renderer="layers"]')).toBeTruthy();
    expect(container.querySelector('[data-virtual-pedal-renderer="layers"] svg')).toBeNull();
    const initialTransform = tempoLayer?.style.transform;
    fireEvent.click(screen.getByRole('button', { name: 'Bypass Digital Delay' }));
    expect(onToggle).toHaveBeenCalledOnce();
    expect(tempoLayer?.style.transform).toBe(initialTransform);
  }, 10_000);

  it('keeps multiple FS4 assignments when switching pots and removing one binding', () => {
    let savedStack: Pedal[] = [];
    function Harness() {
      const [stack, setStack] = useState<Pedal[]>([{
        ...digitalDelay,
        metadata: {
          expression_assignments: {
            tempo: { source: 'clock', subdivision: 1 },
          },
        },
      }]);
      const updateAssignment = (
        instanceId: string,
        parameter: string,
        assignment: ParameterExpressionAssignment | null,
      ) => {
        setStack((current) => current.map((pedal) => pedal.instanceId === instanceId
          ? {
              ...pedal,
              metadata: withParameterExpressionAssignment(pedal.metadata, parameter, assignment),
            }
          : pedal));
      };
      savedStack = stack;
      return (
        <VirtualLoopEditor
          virtualLoop1Stack={stack}
          virtualLoop2Stack={[]}
          virtualLoop1Enabled
          virtualLoop2Enabled
          initialLoop="loop1"
          onClose={vi.fn()}
          onUpdateLoop1Stack={setStack}
          onUpdateLoop2Stack={vi.fn()}
          onLoop1EnabledChange={vi.fn()}
          onLoop2EnabledChange={vi.fn()}
          onLoop1ParameterChange={vi.fn()}
          onLoop2ParameterChange={vi.fn()}
          onLoop1ExpressionAssignmentChange={updateAssignment}
          onLoop1NamFileChange={vi.fn(async () => null)}
          onLoop2NamFileChange={vi.fn(async () => null)}
          onLoop1AmpStageChange={vi.fn(async () => null)}
          onLoop2AmpStageChange={vi.fn(async () => null)}
          onLoop1AmpStageStatusRefresh={vi.fn(async () => null)}
          onLoop2AmpStageStatusRefresh={vi.fn(async () => null)}
          onLoop1TogglePedalEnabled={vi.fn()}
          onLoop2TogglePedalEnabled={vi.fn()}
          virtualLibrary={[]}
          theme={DEFAULT_APP_THEME}
          renderNavigation={() => null}
        />
      );
    }

    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: /Expand Digital Delay; drag to reorder or remove/ }));
    const assign = (name: string) => {
      fireEvent.pointerDown(screen.getByRole('slider', { name }));
      fireEvent.keyDown(window, { key: '4' });
      fireEvent.keyUp(window, { key: '4' });
    };
    assign('Feedback');
    assign('Level');
    expect(savedStack[0].metadata?.expression_assignments).toMatchObject({
      feedback: { pedal: 1 }, level: { pedal: 1 }, tempo: { source: 'clock' },
    });
    assign('Feedback');
    expect(savedStack[0].metadata?.expression_assignments).toMatchObject({
      feedback: { pedal: 2 }, level: { pedal: 1 },
    });
    expect(document.querySelector('[data-parameter-control="level"] [data-expression-pedal="1"][data-footswitch-selection-overlay="assignment"]')).toBeTruthy();
    expect(document.querySelector('[data-parameter-control="feedback"] [data-expression-pedal="2"]')).toBeTruthy();
    assign('Feedback');
    expect(savedStack[0].metadata?.expression_assignments).not.toHaveProperty('feedback');
    expect(savedStack[0].metadata?.expression_assignments).toMatchObject({ level: { pedal: 1 } });
  });

  it('updates the visible tempo value from live clock and subdivision changes', async () => {
    midiHarness.handler = null;

    function Harness() {
      const [stack, setStack] = useState<Pedal[]>([{
        ...digitalDelay,
        metadata: {
          expression_assignments: {
            tempo: { source: 'clock', subdivision: 1 },
          },
        },
      }]);
      const updateAssignment = (
        instanceId: string,
        parameter: string,
        assignment: ParameterExpressionAssignment | null,
      ) => {
        setStack((current) => current.map((pedal) => pedal.instanceId === instanceId
          ? {
              ...pedal,
              metadata: withParameterExpressionAssignment(pedal.metadata, parameter, assignment),
            }
          : pedal));
      };
      return (
        <VirtualLoopEditor
          virtualLoop1Stack={stack}
          virtualLoop2Stack={[]}
          virtualLoop1Enabled
          virtualLoop2Enabled
          initialLoop="loop1"
          onClose={vi.fn()}
          onUpdateLoop1Stack={setStack}
          onUpdateLoop2Stack={vi.fn()}
          onLoop1EnabledChange={vi.fn()}
          onLoop2EnabledChange={vi.fn()}
          onLoop1ParameterChange={vi.fn()}
          onLoop2ParameterChange={vi.fn()}
          onLoop1ExpressionAssignmentChange={updateAssignment}
          onLoop1NamFileChange={vi.fn(async () => null)}
          onLoop2NamFileChange={vi.fn(async () => null)}
          onLoop1AmpStageChange={vi.fn(async () => null)}
          onLoop2AmpStageChange={vi.fn(async () => null)}
          onLoop1AmpStageStatusRefresh={vi.fn(async () => null)}
          onLoop2AmpStageStatusRefresh={vi.fn(async () => null)}
          onLoop1TogglePedalEnabled={vi.fn()}
          onLoop2TogglePedalEnabled={vi.fn()}
          virtualLibrary={[]}
          theme={DEFAULT_APP_THEME}
          renderNavigation={() => null}
        />
      );
    }

    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: /Expand Digital Delay; drag to reorder or remove/ }));
    await waitFor(() => expect(midiHarness.handler).toBeTypeOf('function'));

    const tickSeconds = 60 / (90 * 24);
    act(() => {
      for (let index = 0; index < 7; index += 1) {
        midiHarness.handler?.({
          kind: 'clock',
          status: 0xF8,
          fields: {},
          bytes: [0xF8],
          timestamp: 10 + (index * tickSeconds),
          sequence: index + 1,
        });
      }
    });

    await waitFor(() => {
      expect(Number(screen.getByRole('slider', { name: 'Tempo' }).getAttribute('aria-valuenow'))).toBeCloseTo(60000 / 90);
      expect(document.querySelector('[data-focus-value-readout]')).toBeNull();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Toggle expression assignment' }));
    expect(screen.getByRole('status').textContent).toContain('90 BPM received');
    fireEvent.click(screen.getByRole('button', { name: 'Next subdivision' }));
    await waitFor(() => {
      expect(Number(screen.getByRole('slider', { name: 'Tempo' }).getAttribute('aria-valuenow'))).toBeCloseTo(60000 / 180);
    });
  });
});
