import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/lib/houstonApi', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../src/lib/houstonApi')>(),
  connectHoustonApi: vi.fn(async () => null),
}));

import { DEFAULT_APP_THEME } from '../../src/lib/appTheme';
import { connectHoustonApi, type HoustonApi } from '../../src/lib/houstonApi';
import { AmpStackTestHarness, ampStackCallbacks } from './ampStackTestHarness';
import { mockAmpSvgFetch } from './ampSvgFetch';
import { isSpectrumEqPedal } from '../../src/components/views/EqSpectrumEditor';
import { VIRTUAL_PEDALS } from '../../src/lib/presetPedalCatalog';
import { withAmpStageUpdate } from '../../src/components/views/models/virtual-stack/ampStageConfig';
import { buildDefaultAmpInstance, type VirtualLoopControlTarget, VirtualLoopEditor } from '../../src/components/views/VirtualLoopEditor';
import type { Pedal } from '../../src/components/views/models/virtual-stack/types';

const pedal: Pedal = {
  id: 'focus-delay',
  instanceId: 'focus-delay-1',
  name: 'Focus Delay',
  type: 'delay',
  color: '#2563EB',
  enabled: true,
  parameters: { mix: 0.5 },
  parameterDefs: [{ key: 'mix', label: 'Mix', min: 0, max: 1 }],
};

describe('VirtualLoopEditor focus mode transition', () => {
  beforeEach(mockAmpSvgFetch);

  it('mirrors a stationary EXP1 on the Studio Compressor Threshold on every direction change', async () => {
    const compressor = {
      ...VIRTUAL_PEDALS.find(item => item.id === 'studio_compressor')!,
      instanceId: 'studio-test',
      metadata: { expression_assignments: { threshold: { pedal: 1 } } },
    };
    const subscribe: HoustonApi['subscribeExpressionEvents'] = (handler, options) => {
      if (options?.replayLatest) handler({ pedal: 1, value: 48, sequence: 1 });
      return () => {};
    };
    vi.mocked(connectHoustonApi).mockResolvedValue({
      subscribeExpressionEvents: subscribe,
      subscribeFootswitchEvents: () => () => {},
    } as HoustonApi);
    const callbacks = ampStackCallbacks();
    try {
      render(<AmpStackTestHarness callbacks={callbacks} initial={[compressor]} runtimeEnabled
        initialLoop="loop1" initialControlTarget={{ kind: 'pedal', instanceId: compressor.instanceId }} />);
      const threshold = screen.getByRole('slider', { name: 'Threshold (dB)' });
      fireEvent.focus(threshold);
      fireEvent.click(screen.getByRole('button', { name: 'Toggle expression assignment' }));
      const meter = screen.getByRole('meter', { name: 'Assigned expression value' });
      const expectThreshold = (value: number) => {
        expect(Number(meter.getAttribute('aria-valuenow'))).toBeCloseTo(value, 1);
        expect(Number(threshold.getAttribute('aria-valuenow'))).toBeCloseTo(value, 1);
      };
      await waitFor(() => expectThreshold(-37.3));
      for (const direction of ['Inverted', 'Normal', 'Inverted', 'Normal']) {
        fireEvent.click(screen.getByRole('button', { name: direction, exact: true }));
        await waitFor(() => expectThreshold(direction === 'Inverted' ? -22.7 : -37.3));
      }
      expect(callbacks.parameter).not.toHaveBeenCalled();
      expect(callbacks.preview).not.toHaveBeenCalled();
    } finally {
      vi.mocked(connectHoustonApi).mockResolvedValue(null);
    }
  });

  it('keeps the saved knob positions on the loop canvas when modifiers are paused', () => {
    const klon = { ...VIRTUAL_PEDALS.find(item => item.id === 'klon_centaur')!, instanceId: 'saved-klon' };
    const gain = klon.parameterDefs!.find(parameter => parameter.key === 'gain')!;
    const callbacks = ampStackCallbacks();
    const editor = (enabled: boolean, value = gain.min) => (
      <AmpStackTestHarness callbacks={callbacks} runtimeEnabled initialLoop="loop2" virtualLoop2Stack={[{
        ...klon, parameters: { ...klon.parameters, gain: value }, metadata: { expression_assignments: {
          gain: { source: 'modifier', kind: 'lfo', enabled },
        } },
      }]} />
    );
    const { container, rerender } = render(editor(true));
    const position = () => container.querySelector<HTMLElement>('[data-virtual-pedal-artwork="klon-centaur"] [data-pedal-control-layer="gain"]')?.style.transform;
    expect(position()).toBe('rotate(-135deg)');
    rerender(editor(false));
    expect(position()).toBe('rotate(-135deg)');
    rerender(editor(false, gain.max));
    expect(position()).toBe('rotate(135deg)');
    expect(callbacks.parameter).not.toHaveBeenCalled();
    expect(callbacks.preview).not.toHaveBeenCalled();
  });

  const targets = ['delay', 'eq', 'compressor', 'head', 'nam', 'ir'] as const;
  it.each(targets.flatMap(kind => (['loop1', 'loop2'] as const).map(loopId => ({ kind, loopId }))))(
    'returns the $loopId $kind shortcut to the preset and releases its solo exactly once', async ({ kind, loopId }) => {
      const callbacks = ampStackCallbacks();
      const onSolo = vi.fn(async () => undefined);
      const onMixer = vi.fn();
      const effect = kind === 'eq' ? VIRTUAL_PEDALS.find(isSpectrumEqPedal)!
        : kind === 'compressor' ? VIRTUAL_PEDALS.find(item => item.name === 'Compressor')! : pedal;
      const isAmp = kind === 'head' || kind === 'nam' || kind === 'ir';
      const instance = { ...effect, instanceId: 'shortcut-effect' };
      const amp = isAmp ? withAmpStageUpdate(buildDefaultAmpInstance(loopId), kind,
        kind === 'head' ? { modelId: 'ampeg-vl501' } : kind === 'nam' ? { fileA: '/test/amp.nam' } : { cabFile: '/test/cab.wav' }) : null;
      const target: VirtualLoopControlTarget = isAmp ? { kind: 'amp-stage', stage: kind } : { kind: 'pedal', instanceId: instance.instanceId };
      const stack = [amp ?? instance];
      const { unmount } = render(<AmpStackTestHarness callbacks={callbacks} runtimeEnabled={false}
        initialLoop={loopId} initialControlTarget={target} onEqSoloChange={onSolo} onOpenSignalMixer={onMixer}
        {...(loopId === 'loop1' ? { initial: stack } : { second: stack })} />);
      const label = loopId === 'loop1' ? 'VL-1' : 'VL-2';
      fireEvent.click(screen.getByRole('button', { name: `Solo ${label}`, exact: true }));
      await waitFor(() => expect(onSolo).toHaveBeenCalledWith(loopId, true));
      expect(screen.getByRole('button', { name: `Stop Soloing ${label}` }).getAttribute('aria-pressed')).toBe('true');
      fireEvent.click(screen.getByRole('button', { name: 'Mixer', exact: true }));
      expect(onMixer).toHaveBeenCalledOnce();
      expect(onSolo).toHaveBeenCalledTimes(1);
      if (kind === 'eq' || kind === 'compressor') {
        // Specialised effects open directly and keep the same solo owner and state.
        expect(document.querySelector(kind === 'eq' ? '[data-eq-spectrum-loop]' : '[data-compressor-loop]')).toBeTruthy();
        expect(screen.getByRole('button', { name: `Stop Soloing ${label}` }).getAttribute('aria-pressed')).toBe('true');
        expect(onSolo).toHaveBeenCalledTimes(1);
      }
      fireEvent.click(screen.getByRole('button', { name: kind === 'eq' || kind === 'compressor' ? 'Back to Preset Editor' : 'Back', exact: true }));
      expect(callbacks.close).toHaveBeenCalledOnce();
      expect(onSolo.mock.calls).toEqual([[loopId, true], [loopId, false]]);
      unmount();
      expect(onSolo).toHaveBeenCalledTimes(2);
    },
  );

  it('reflects solo changes from the shared mixer without sending another command', () => {
    const callbacks = ampStackCallbacks();
    const onSolo = vi.fn();
    const view = render(<AmpStackTestHarness callbacks={callbacks} runtimeEnabled={false}
      onEqSoloChange={onSolo} activeSoloLoop="loop1" />);
    expect(screen.getByRole('button', { name: 'Stop Soloing VL-1' })).toBeTruthy();
    view.rerender(<AmpStackTestHarness callbacks={callbacks} runtimeEnabled={false}
      onEqSoloChange={onSolo} activeSoloLoop={null} />);
    expect(screen.getByRole('button', { name: 'Solo VL-1', exact: true })).toBeTruthy();
    view.unmount();
    expect(onSolo).not.toHaveBeenCalled();
  });

  it('opens an EQ block directly on its specialised spectrum page', () => {
    const eq = { ...VIRTUAL_PEDALS.find(isSpectrumEqPedal)!, instanceId: 'direct-eq' };
    render(<AmpStackTestHarness callbacks={ampStackCallbacks()} runtimeEnabled={false} initial={[eq]} />);

    fireEvent.click(screen.getByRole('button', { name: /Expand .*EQ;/ }));

    expect(document.querySelector('[data-eq-spectrum-loop="loop1"]')).toBeTruthy();
    expect(screen.queryByRole('button', { name: `Open spectrum controls for ${eq.name}` })).toBeNull();
  });

  it('keeps normal VLE entry on its canvas when leaving pedal focus', () => {
    const callbacks = ampStackCallbacks();
    render(<AmpStackTestHarness callbacks={callbacks} runtimeEnabled={false} initial={[pedal]} />);
    fireEvent.click(screen.getByRole('button', { name: /Expand Focus Delay;/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Back', exact: true }));
    expect(callbacks.close).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Open pedal drawer' })).toBeTruthy();
  });

  it('solos the currently edited bus from the navbar and releases it on close', async () => {
    const onSoloChange = vi.fn(async () => undefined);
    const onClose = vi.fn();
    render(
      <VirtualLoopEditor
        virtualLoop1Stack={[]}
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
        onEqSoloChange={onSoloChange}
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

    fireEvent.click(screen.getByRole('button', { name: 'Solo VL-1' }));
    await waitFor(() => expect(onSoloChange).toHaveBeenCalledWith('loop1', true));
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(onSoloChange).toHaveBeenLastCalledWith('loop1', false);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it.each([
    ['loop1', 'left'],
    ['loop2', 'right'],
  ] as const)('replaces the %s canvas with the dedicated Rev-E %s-channel metered focus page', (initialLoop, meterChannel) => {
    const { container } = render(
      <VirtualLoopEditor
        virtualLoop1Stack={initialLoop === 'loop1' ? [pedal] : []}
        virtualLoop2Stack={initialLoop === 'loop2' ? [pedal] : []}
        virtualLoop1Enabled
        virtualLoop2Enabled
        initialLoop={initialLoop}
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

    expect(container.querySelector('[data-focus-mode-page]')).toBeNull();
    expect(container.querySelector('[data-meter-orientation]')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Expand Focus Delay;/ }));

    expect(container.querySelector('[data-focus-mode-page="true"]')).toBeTruthy();
    expect(container.querySelectorAll('[data-meter-orientation="vertical"]')).toHaveLength(1);
    expect(screen.queryByRole('meter', { name: `Pre ${meterChannel} level` })).toBeNull();
    expect(screen.getByRole('meter', { name: `Out ${meterChannel} level` })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Open pedal drawer' })).toBeNull();
    expect(container.querySelector('[data-virtual-loop-editor-page]')).toBeNull();
  });
});
