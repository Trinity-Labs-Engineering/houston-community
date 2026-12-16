import { AmpStackTestHarness, ampStackCallbacks } from './ampStackTestHarness';
import { GTX_AMP_MODELS } from '../../src/components/views/models/virtual-stack/gtxAmpModels';
import { mockAmpSvgFetch } from './ampSvgFetch';
import { useState } from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_APP_THEME } from '../../src/lib/appTheme';
import { withParameterExpressionAssignment } from '../../src/lib/presetExpressionAssignments';
import {
  buildDefaultAmpInstance,
  VirtualLoopEditor,
} from '../../src/components/views/VirtualLoopEditor';
import type { Pedal } from '../../src/components/views/models/virtual-stack/types';

vi.mock('../../src/lib/houstonApi', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../src/lib/houstonApi')>(),
  connectHoustonApi: vi.fn(async () => ({
    subscribeFootswitchEvents: () => () => undefined,
    subscribeExpressionEvents: () => () => undefined,
    subscribeMidiEvents: () => () => undefined,
  })),
}));

const focusedPedal: Pedal = {
  id: 'focus-delay',
  instanceId: 'focus-delay-1',
  name: 'Focus Delay',
  type: 'delay',
  color: '#2563EB',
  shape: 'rounded',
  enabled: true,
  parameters: { mix: 0.5, feedback: 0.25 },
  parameterDefs: [
    { key: 'mix', label: 'Mix', min: 0, max: 1 },
    { key: 'feedback', label: 'Feedback', min: 0, max: 1 },
  ],
};

describe('VirtualLoopEditor initial state', () => {
  beforeEach(mockAmpSvgFetch);
  it.each(['loop1', 'loop2'] as const)('opens an explicit pedal shortcut in %s and clears it on folder entry', (loopId) => {
    const callbacks = ampStackCallbacks();
    const stacks = loopId === 'loop1' ? { initial: [focusedPedal] } : { second: [focusedPedal] };
    const { container, rerender } = render(<AmpStackTestHarness callbacks={callbacks} {...stacks}
      initialLoop={loopId} initialControlTarget={{ kind: 'pedal', instanceId: focusedPedal.instanceId! }} />);
    expect(screen.getByRole('slider', { name: 'Feedback' })).toBeTruthy();
    expect(container.querySelector(`[data-expanded-virtual-pedal="${focusedPedal.instanceId}"]`)).toBeTruthy();
    fireEvent.keyDown(screen.getByRole('slider', { name: 'Feedback' }), { key: 'ArrowRight' });
    expect(callbacks.parameter).toHaveBeenCalledWith(focusedPedal.instanceId, 'feedback', expect.any(Number));
    rerender(<AmpStackTestHarness callbacks={callbacks} {...stacks} initialLoop={loopId} />);
    expect(container.querySelector('[data-expanded-virtual-pedal]')).toBeNull();
    expect(screen.getByRole('button', { name: 'Open pedal drawer' }).getAttribute('aria-expanded')).toBe('false');
  });

  it.each(['head', 'nam', 'ir'] as const)('opens the selected %s stage directly from a preview', async (stage) => {
    const amp = buildDefaultAmpInstance('loop2');
    amp.metadata = { ...amp.metadata, amp_stage_config: {
      head: stage === 'nam' ? { enabled: false, tubeIndex: 18 } : { enabled: true, tubeIndex: 0, modelId: 'ampeg-vl501' },
      nam: { enabled: true, dualMode: false, fileA: '/models/a.nam' },
      ir: { enabled: true, cabFile: '/irs/cab.wav' },
    } };
    const { container } = render(<AmpStackTestHarness callbacks={ampStackCallbacks()} second={[amp]}
      runtimeEnabled={false} initialLoop="loop2" initialControlTarget={{ kind: 'amp-stage', stage }} />);
    expect(container.querySelector('[data-focus-mode-page="true"]')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Open pedal drawer' })).toBeNull();
    const heading = { head: 'Classic Drive', nam: 'a.nam', ir: 'cab.wav' }[stage];
    const stageScope = { head: '[data-amp-focus]', nam: '[data-nam-focus]', ir: '[data-cab-focus]' }[stage];
    expect(screen.getByRole('heading', { name: heading, exact: true })).toBeTruthy();
    expect(container.querySelector(stageScope)).toBeTruthy();
    expect(screen.queryByText(`Virtual Loop 2 · ${stage === 'ir' ? 'cab' : 'amp'} controls`)).toBeNull();
  });

  it('opens the matching library when a preview stage is empty', () => {
    render(<AmpStackTestHarness callbacks={ampStackCallbacks()} runtimeEnabled={false}
      initialControlTarget={{ kind: 'amp-stage', stage: 'ir' }} />);
    expect(screen.getByRole('button', { name: 'Close amp drawer' }).getAttribute('aria-expanded')).toBe('true');
    expect(document.querySelector('[data-focus-mode-page]')).toBeNull();
  });

  it('creates isolated blank NAM and IR metadata for every new amp preset', () => {
    const first = buildDefaultAmpInstance('loop1');
    const firstConfig = first.metadata?.amp_stage_config as {
      nam: { fileA: string };
      ir: { cabFile: string };
    };
    firstConfig.nam.fileA = '/models/ampeg.nam';
    firstConfig.ir.cabFile = '/irs/ampeg.wav';

    const second = buildDefaultAmpInstance('loop1');
    const secondConfig = second.metadata?.amp_stage_config as {
      nam: { fileA: string; fileB: string };
      ir: { cabFile: string; micFile: string };
    };
    expect(secondConfig.nam.fileA).toBe('');
    expect(secondConfig.nam.fileB).toBe('');
    expect(secondConfig.ir.cabFile).toBe('');
    expect(secondConfig.ir.micFile).toBe('');
  });

  it('ignores a requested pedal focus and opens on the loop canvas', () => {
    const eqPedal: Pedal = {
      ...focusedPedal,
      id: 'eq-test',
      instanceId: 'eq-test-1',
      name: '4-Band EQ',
      type: 'eq',
      parameters: { level_1: 0 },
      parameterDefs: [{ key: 'level_1', label: 'Level 1', gtx_name: 'eq.level1', min: -12, max: 12 }],
    };
    render(
      <VirtualLoopEditor
        virtualLoop1Stack={[eqPedal]}
        virtualLoop2Stack={[]}
        virtualLoop1Enabled
        virtualLoop2Enabled
        initialLoop="loop1"
        initialAmpLoop="loop1"
        initialPedalInstanceId="eq-test-1"
        onClose={vi.fn()}
        onUpdateLoop1Stack={vi.fn()}
        onUpdateLoop2Stack={vi.fn()}
        onLoop1EnabledChange={vi.fn()}
        onLoop2EnabledChange={vi.fn()}
        onLoop1ParameterChange={vi.fn()}
        onLoop2ParameterChange={vi.fn()}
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
      />,
    );

    expect(screen.queryByRole('button', { name: 'Open spectrum controls for 4-Band EQ' })).toBeNull();
    expect(screen.queryByRole('slider', { name: 'Level 1' })).toBeNull();
    expect(document.querySelector('[data-expanded-virtual-pedal="eq-test-1"]')).toBeNull();
    expect(screen.getByRole('button', { name: 'Open pedal drawer' }).getAttribute('aria-expanded')).toBe('false');
    expect(document.querySelector('[data-footswitch-selected="true"]')).toBeNull();
  });

  it('clears a previous footswitch selection before closing the loop canvas', () => {
    const onClose = vi.fn();
    render(
      <VirtualLoopEditor
        virtualLoop1Stack={[focusedPedal]}
        virtualLoop2Stack={[]}
        virtualLoop1Enabled
        virtualLoop2Enabled
        initialLoop="loop1"
        onClose={onClose}
        onUpdateLoop1Stack={vi.fn()}
        onUpdateLoop2Stack={vi.fn()}
        onLoop1EnabledChange={vi.fn()}
        onLoop2EnabledChange={vi.fn()}
        onLoop1ParameterChange={vi.fn()}
        onLoop2ParameterChange={vi.fn()}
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
        renderNavigation={({ onBack }) => <button type="button" onClick={onBack}>Close loop editor</button>}
      />,
    );

    fireEvent.keyDown(window, { key: '5' });
    expect(document.querySelector('[data-footswitch-selected="true"]')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Close loop editor' }));
    expect(onClose).toHaveBeenCalledOnce();
    expect(document.querySelector('[data-footswitch-selected="true"]')).toBeNull();
  });

  it('replaces the amp shortcut with an acknowledged loop power control', () => {
    const onLoop1EnabledChange = vi.fn();
    render(
      <VirtualLoopEditor
        virtualLoop1Stack={[focusedPedal]}
        virtualLoop2Stack={[]}
        virtualLoop1Enabled
        virtualLoop2Enabled={false}
        initialLoop="loop1"
        onClose={vi.fn()}
        onUpdateLoop1Stack={vi.fn()}
        onUpdateLoop2Stack={vi.fn()}
        onLoop1EnabledChange={onLoop1EnabledChange}
        onLoop2EnabledChange={vi.fn()}
        onLoop1ParameterChange={vi.fn()}
        onLoop2ParameterChange={vi.fn()}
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
      />,
    );

    const power = screen.getByRole('button', { name: 'Turn VL-1 Off' });
    expect(power.getAttribute('aria-pressed')).toBe('true');
    expect(screen.queryByRole('button', { name: 'Amp for VL-1' })).toBeNull();

    fireEvent.click(power);
    expect(onLoop1EnabledChange).toHaveBeenCalledWith(false);
  });

  it('greys and locks loop editing while the relay bypass is active', () => {
    const { container } = render(
      <VirtualLoopEditor
        virtualLoop1Stack={[focusedPedal]}
        virtualLoop2Stack={[]}
        virtualLoop1Enabled={false}
        virtualLoop2Enabled={false}
        initialLoop="loop1"
        onClose={vi.fn()}
        onUpdateLoop1Stack={vi.fn()}
        onUpdateLoop2Stack={vi.fn()}
        onLoop1EnabledChange={vi.fn()}
        onLoop2EnabledChange={vi.fn()}
        onLoop1ParameterChange={vi.fn()}
        onLoop2ParameterChange={vi.fn()}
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
      />,
    );

    expect(container.firstElementChild?.getAttribute('data-virtual-loop-enabled')).toBe('false');
    expect(container.firstElementChild?.getAttribute('data-virtual-loop-editor-page')).toBe('true');
    expect(container.firstElementChild?.className).not.toContain('fixed');
    expect(container.querySelector('[aria-disabled="true"]')?.className).toContain('grayscale');
    expect(container.querySelector('[data-loop-meters-active]')).toBeNull();
    expect(container.querySelector('[data-meter-orientation]')).toBeNull();
    expect(screen.getByRole('button', { name: 'Turn VL-1 On' }).getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByRole('button', { name: /Expand Focus Delay;/ }).hasAttribute('disabled')).toBe(true);
    expect(screen.getByRole('button', { name: 'Open Amp drawer for Virtual Loop 1' }).hasAttribute('disabled')).toBe(true);
    expect(screen.getByRole('button', { name: 'Open pedal drawer' }).hasAttribute('disabled')).toBe(true);
  });

  it('opens the drawer without changing the live stack, then edits scoped model controls in Focus Mode', async () => {
    const callbacks = ampStackCallbacks();
    render(<AmpStackTestHarness callbacks={callbacks} />);
    fireEvent.click(screen.getByRole('button', { name: 'Open Amp drawer for Virtual Loop 1' }));
    expect(callbacks.update).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: `Choose ${GTX_AMP_MODELS.find(model => model.id === 'marshall-jcm800')!.name}` }));
    await waitFor(() => expect(document.querySelector('[data-focus-mode-page="true"]')).toBeTruthy());
    expect(screen.queryByRole('tab')).toBeNull();
    fireEvent.focus(screen.getByRole('slider', { name: 'Gain' }));
    fireEvent.click(screen.getByRole('button', { name: 'Toggle expression assignment' }));
    fireEvent.click(screen.getByRole('button', { name: 'EXP1' }));
    expect(callbacks.assignment).toHaveBeenCalledWith('virtual-amp-stack-loop1', `amp_model.${GTX_AMP_MODELS.find(model => model.id === 'marshall-jcm800')!.id}.gain`,
      { pedal: 1, minimum: 0, maximum: 1, inverted: false });
    fireEvent.click(screen.getByRole('button', { name: 'Toggle expression assignment' }));
    fireEvent.keyDown(screen.getByRole('slider', { name: 'Treble' }), { key: 'ArrowRight' });
    expect(callbacks.parameter).toHaveBeenCalledWith('virtual-amp-stack-loop1', `amp_model.${GTX_AMP_MODELS.find(model => model.id === 'marshall-jcm800')!.id}.treble`, 0.51);
    expect(callbacks.update).not.toHaveBeenCalled();
  });

  it('mirrors the selected amp artwork and knob values and preserves them with a bypass indicator', async () => {
    const selectedAmp = buildDefaultAmpInstance('loop1');
    selectedAmp.parameters = {
      ...(selectedAmp.parameters ?? {}),
      amp_model_ampeg_vl501_gain: 0.425,
    };
    selectedAmp.metadata = {
      ...(selectedAmp.metadata ?? {}),
      amp_stage_config: {
        head: { enabled: true, tubeIndex: 0, modelId: 'ampeg-vl501', controls: { gain: 0.425 } },
        nam: { enabled: true, dualMode: true, fileA: '/models/a.nam', fileB: '/models/b.nam' },
        ir: { enabled: true, cabFile: '/irs/cab.wav', micFile: '' },
      },
    };
    const callbacks = ampStackCallbacks();
    const { container } = render(<AmpStackTestHarness callbacks={callbacks} initial={[selectedAmp]} />);

    expect(container.querySelector('[data-virtual-amp-model="ampeg-vl501"]')).toBeTruthy();
    await waitFor(() => expect(container.querySelector('[data-virtual-amp-knob="gain"]')?.getAttribute('data-virtual-amp-knob-value')).toBe('0.425'));

    const ampSlot = screen.getByRole('button', { name: 'Edit Amp for Virtual Loop 1' });
    const pointer = { pointerId: 81, pointerType: 'touch', isPrimary: true, button: 0, clientX: 150, clientY: 150 };
    for (let tap = 0; tap < 2; tap += 1) {
      fireEvent.pointerDown(ampSlot, pointer);
      fireEvent.pointerUp(ampSlot, pointer);
    }

    const bypassedAmp = await screen.findByRole('button', { name: 'Edit Amp for Virtual Loop 1' });
    expect(callbacks.stage).toHaveBeenCalledExactlyOnceWith('virtual-amp-stack-loop1', 'head', { enabled: false }, 1);
    expect(container.querySelector('[data-virtual-amp-model="ampeg-vl501"]')).toBeTruthy();
    expect(container.querySelector('[data-virtual-amp-knob="gain"]')?.getAttribute('data-virtual-amp-knob-value')).toBe('0.425');
    expect(within(bypassedAmp).getByRole('img', { name: 'Amp Bypassed' })).toBeTruthy();
    expect(callbacks.update).not.toHaveBeenCalled();
  });

  it('does not restore a requested pedal detail view', () => {
    const onToggle = vi.fn();
    const onUpdate = vi.fn();
    const onClose = vi.fn();
    const onExpressionAssignmentChange = vi.fn();

    const { container } = render(
      <VirtualLoopEditor
        virtualLoop1Stack={[focusedPedal]}
        virtualLoop2Stack={[]}
        virtualLoop1Enabled
        virtualLoop2Enabled
        initialLoop="loop1"
        initialPedalInstanceId="focus-delay-1"
        onClose={onClose}
        onUpdateLoop1Stack={onUpdate}
        onUpdateLoop2Stack={vi.fn()}
        onLoop1EnabledChange={vi.fn()}
        onLoop2EnabledChange={vi.fn()}
        onLoop1ParameterChange={vi.fn()}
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

    expect(container.querySelectorAll('[data-footswitch-nav-id^="vl-slot-loop1-"]')).toHaveLength(5);

    expect(container.querySelector('[data-expanded-virtual-pedal="focus-delay-1"]')).toBeNull();
    expect(screen.getByRole('button', { name: /Expand Focus Delay; drag to reorder or remove/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Open pedal drawer' }).getAttribute('aria-expanded')).toBe('false');
    expect(onToggle).not.toHaveBeenCalled();
    expect(onUpdate).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: /Expand Focus Delay; drag to reorder or remove/ }));
    expect(screen.queryByRole('region', { name: 'Expression Assignment' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Toggle expression assignment' }));

    fireEvent.focus(screen.getByRole('slider', { name: 'Feedback' }));
    expect(within(screen.getByRole('region', { name: 'Expression Assignment' })).getByText('Feedback')).toBeTruthy();
    expect(container.querySelector('[data-footswitch-nav-id="vl-svg-param-feedback"]')?.getAttribute('data-footswitch-fine')).toBe('true');
    fireEvent.click(within(screen.getByRole('region', { name: 'Expression Assignment' })).getByRole('button', { name: 'EXP2' }));

    expect(onExpressionAssignmentChange).toHaveBeenCalledWith('focus-delay-1', 'feedback', {
      pedal: 2,
      minimum: 0,
      maximum: 1,
      inverted: false,
    });
    expect(container.querySelector('[data-footswitch-nav-id="vl-svg-param-feedback"] [data-expression-pedal="2"]')).toBeTruthy();
  });
});
