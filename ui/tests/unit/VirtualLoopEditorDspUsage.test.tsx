import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_APP_THEME } from '../../src/lib/appTheme';
import {
  guitarixDspUsagePercent,
  VirtualLoopEditor,
} from '../../src/components/views/VirtualLoopEditor';

const api = vi.hoisted(() => ({
  getPerformanceStatus: vi.fn(),
  subscribeFootswitchEvents: vi.fn(() => () => undefined),
  subscribeExpressionEvents: vi.fn(() => () => undefined),
}));
vi.mock('../../src/lib/houstonApi', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../src/lib/houstonApi')>();
  return { ...original, connectHoustonApi: vi.fn(async () => api) };
});

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe('VirtualLoopEditor DSP usage', () => {
  it('uses the conservative callback cost against the audio deadline', () => {
    expect(guitarixDspUsagePercent({
      available: true,
      cpuLoad: 12.5,
      callbackP999Usecs: 400,
      serialP999UpperBoundUsecs: 650,
      callbackDeadlineUsecs: 1000,
    })).toBe(65);
    expect(guitarixDspUsagePercent({
      available: true,
      cpuLoad: 12.5,
      callbackP999Usecs: 500,
      sampleRate: 48000,
      bufferSize: 48,
    })).toBe(50);
    expect(guitarixDspUsagePercent({ available: false, cpuLoad: 99 })).toBeNull();
  });

  it('shows only the Guitarix instance controlled by the selected loop', async () => {
    vi.useFakeTimers();
    api.getPerformanceStatus.mockResolvedValue({
      ok: true,
      performance: {
        guitarixPerformance: [
          { name: 'VL1', available: true, serialP999UpperBoundUsecs: 200, callbackDeadlineUsecs: 1000 },
          { name: 'VL2', available: true, serialP999UpperBoundUsecs: 750, callbackDeadlineUsecs: 1000 },
        ],
      },
    });

    const changeMode = vi.fn();
    const { container, unmount } = render(
      <VirtualLoopEditor
        onChangeNamMode={changeMode}
        virtualLoop1Stack={[]}
        virtualLoop2Stack={[]}
        virtualLoop1Enabled
        virtualLoop2Enabled
        initialLoop="loop2"
        onEqSoloChange={vi.fn()}
        onOpenSignalMixer={vi.fn()}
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

    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    const trigger = screen.getByRole('button', { name: 'Show VL-2 virtual load' });
    const nav = trigger.closest('nav')!;
    expect(nav).not.toBeNull();
    expect(within(nav).getAllByRole('button').map((button) => button.getAttribute('aria-label') || button.textContent)).toEqual([
      'Back', 'Solo VL-2', 'Show VL-2 virtual load', 'Virtual Loop 2', 'Bypass Effects Loop', 'Turn VL-2 Off', 'Mixer',
    ]);
    const bypass = within(nav).getByRole('button', { name: 'Turn VL-2 Off' });
    expect(bypass.className).toContain('rounded-full');
    expect(bypass.style.backgroundColor).toBe('rgb(0, 196, 110)');
    expect(bypass.getAttribute('aria-pressed')).toBe('true');
    expect(trigger.textContent).toBe('');
    expect(container.querySelector('nav output')).toBeNull();
    expect(screen.queryByText('VIRTUAL LOAD')).toBeNull();
    trigger.focus();
    fireEvent.click(trigger);
    const dialog = screen.getByRole('dialog', { name: 'Virtual Load · VL-2' });
    const meter = within(dialog).getByRole('meter', { name: 'VL-2 DSP Usage' });
    expect(within(dialog).getByText(/fewer pitch-shifting/)).toBeTruthy();
    expect(within(dialog).getByText(/NAM models running together/)).toBeTruthy();
    expect(meter.getAttribute('aria-valuetext')).toBe('75%');
    expect(meter.querySelector('output')?.textContent).toBe('75%');
    expect(meter.querySelector('svg g')?.getAttribute('style')).toContain('rotate(135deg)');
    expect(meter.querySelector('circle')?.getAttribute('fill')).toBe('#f59e0b');
    expect(api.getPerformanceStatus).toHaveBeenCalledTimes(1);

    for (const [usage, color, rotation] of [
      [0, '#22c55e', 0],
      [59, '#22c55e', 106.2],
      [60, '#f59e0b', 108],
      [80, '#ef4444', 144],
      [125, '#ef4444', 180],
    ] as const) {
      api.getPerformanceStatus.mockResolvedValue({
        ok: true,
        performance: { guitarixPerformance: [{ name: 'VL2', available: true, cpuLoad: usage }] },
      });
      await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
      expect(meter.getAttribute('aria-valuetext')).toBe(`${usage}%`);
      expect(meter.getAttribute('aria-valuenow')).toBe(String(Math.min(100, usage)));
      expect(meter.querySelector('output')?.textContent).toBe(`${usage}%`);
      expect(meter.querySelector('circle')?.getAttribute('fill')).toBe(color);
      expect(trigger.querySelector('circle')?.getAttribute('fill')).toBe(color);
      expect(meter.querySelector('svg g')?.getAttribute('style')).toContain(`rotate(${rotation}deg)`);
    }

    api.getPerformanceStatus.mockRejectedValue(new Error('Disconnected'));
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(meter.getAttribute('aria-valuetext')).toBe('Unavailable');
    expect(meter.querySelector('output')?.textContent).toBe('--%');
    expect(meter.querySelector('svg g')).toBeNull();
    expect(meter.querySelector('circle')?.getAttribute('fill')).toBe('#71717a');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close virtual load' }));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
    fireEvent.click(trigger);
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole('button', { name: 'Change Mode' }));
    const load = screen.getByRole('dialog', { name: 'Virtual Load · VL-2' });
    expect(within(load).getByRole('meter', { name: 'VL-2 DSP Usage' })).toBeTruthy();
    expect(within(load).getByRole('button', { name: 'Continue' }).hasAttribute('disabled')).toBe(true);
    fireEvent.click(within(load).getByRole('button', { name: 'Single' }));
    expect(within(load).getByText(/1 Full Amp \+ 2 Lite Pedals/)).toBeTruthy();
    fireEvent.click(within(load).getByRole('button', { name: 'Back' }));
    expect(within(load).getByText('Legacy Mode')).toBeTruthy();
    expect(within(load).queryByRole('group', { name: 'NAM mode' })).toBeNull();
    fireEvent.click(within(load).getByRole('button', { name: 'Change Mode' }));
    fireEvent.click(within(load).getByRole('button', { name: 'Lite' }));
    expect(within(load).getByText(/2 Lite Amps \+ 2 Lite Pedals/)).toBeTruthy();
    expect(changeMode).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(changeMode).toHaveBeenCalledExactlyOnceWith('lite');
    unmount();
  });
});
