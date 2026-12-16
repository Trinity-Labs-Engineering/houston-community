import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const apiHarness = vi.hoisted(() => {
  const state: { client: Record<string, unknown> | null } = { client: null };
  return {
    state,
    connect: vi.fn(async () => state.client),
    previewMixerStripLevel: vi.fn(),
    setMixerStripLevel: vi.fn(async () => ({ ok: true })),
    setMixerStripMute: vi.fn(async () => ({ ok: true, firmware: { applied: { routeIov: 0x58 } } })),
    setMixerStripSolo: vi.fn(async () => ({ ok: true })),
    getMixerRuntimeStatus: vi.fn(async () => ({ ok: true, mixer: { virtualLoop1Enabled: false, virtualLoop2Enabled: false } })),
    setRuntimeExpressionAssignments: vi.fn(async () => ({ ok: true })),
    subscribeFootswitchEvents: vi.fn(() => () => undefined),
  };
});

vi.mock('../../src/lib/houstonApi', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../src/lib/houstonApi')>();
  return {
    ...original,
    connectHoustonApi: apiHarness.connect,
  };
});

import { MixerPage, mixerDisplayText } from '../../src/components/views/MixerPage';
import { MixerErrorBoundary } from '../../src/components/views/models/MixerErrorBoundary';
import {
  mixerChannelsFromZeroFallback,
  normaliseMixerChannels,
  updateVirtualLoopMuteInMixerChannels,
} from '../../src/lib/runtimeMixerState';
import { installRafController } from './rafController';

function controlRect(): DOMRect {
  return {
    x: 0,
    y: 0,
    top: 0,
    right: 100,
    bottom: 100,
    left: 0,
    width: 100,
    height: 100,
    toJSON: () => ({}),
  };
}

beforeEach(() => {
  apiHarness.state.client = null;
  apiHarness.connect.mockClear();
  apiHarness.previewMixerStripLevel.mockClear();
  apiHarness.setMixerStripLevel.mockClear();
  apiHarness.setMixerStripMute.mockClear();
  apiHarness.setMixerStripSolo.mockClear();
  apiHarness.getMixerRuntimeStatus.mockClear();
  apiHarness.setRuntimeExpressionAssignments.mockClear();
  apiHarness.subscribeFootswitchEvents.mockClear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('MixerPage level controls', () => {
  it('shows each slider’s finite minimum level', () => {
    render(<MixerPage channels={mixerChannelsFromZeroFallback()} loadPersistedState={false} persistRuntimeState={false} />);

    for (const [name, minimum] of [
      ['VL-1 Input', '-32.0'], ['VL-2 Input', '-32.0'],
      ['Bus A', '-60.0'], ['Bus B', '-60.0'],
      ['VL-1 Master', '-10.0'], ['VL-2 Master', '-10.0'],
    ]) {
      const strip = screen.getByText(name).closest('section') as HTMLElement;
      fireEvent.keyDown(within(strip).getByRole('slider'), { key: 'Home' });
      expect(within(strip).getByText(minimum)).toBeTruthy();
    }
  });

  it('shows mute and inverse-solo controls only on the two bus strips', async () => {
    apiHarness.state.client = {
      setMixerStripSolo: apiHarness.setMixerStripSolo,
      subscribeFootswitchEvents: apiHarness.subscribeFootswitchEvents,
    };
    const onCommit = vi.fn();
    render(
      <MixerPage
        channels={mixerChannelsFromZeroFallback()}
        loadPersistedState={false}
        persistRuntimeState={false}
        onCommit={onCommit}
      />,
    );

    expect(screen.getAllByRole('button', { name: 'M' })).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: 'S' })).toHaveLength(2);
    const busA = screen.getByText('Bus A').closest('section') as HTMLElement;
    fireEvent.click(within(busA).getByRole('button', { name: 'S' }));

    await waitFor(() => expect(apiHarness.setMixerStripSolo).toHaveBeenCalledWith('bus-a-gain', true, 100));
    const committed = onCommit.mock.calls.at(-1)?.[0];
    expect(committed.channels[2].solo).toBe(true);
    expect(committed.channels[3].mute).toBe(true);
    expect(committed.channels[0].mute).toBe(false);
  });

  it('locks Bus B muted for a Simple preset without changing its saved channel state', () => {
    const channels = mixerChannelsFromZeroFallback();
    channels[3] = { ...channels[3], mute: false };
    const onCommit = vi.fn();
    render(
      <MixerPage
        channels={channels}
        busBForcedMuted
        loadPersistedState={false}
        persistRuntimeState={false}
        onCommit={onCommit}
      />,
    );

    const busB = screen.getByText('Bus B').closest('section');
    expect(busB).not.toBeNull();
    const controls = within(busB as HTMLElement);
    const mute = controls.getByRole('button', { name: 'M' });
    expect((mute as HTMLButtonElement).disabled).toBe(false);
    expect(mute.getAttribute('aria-pressed')).toBe('true');
    expect(controls.getByRole('slider').getAttribute('aria-disabled')).toBe('true');
    expect((controls.getByRole('button', { name: 'S' }) as HTMLButtonElement).disabled).toBe(true);
    expect((controls.getByRole('button', { name: 'Bus B Phase Invert' }) as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(mute);
    expect(screen.getByRole('alertdialog')).toBeTruthy();
    expect(screen.getByText('Add Bus B to unmute it')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Got It' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(mute.getAttribute('aria-pressed')).toBe('true');
    expect(onCommit).not.toHaveBeenCalled();
  });

  it('contains a mixer render failure instead of leaving a blank application', () => {
    const onClose = vi.fn();
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const BrokenMixer = () => {
      throw new Error('malformed runtime metadata');
    };

    render(
      <MixerErrorBoundary onClose={onClose}>
        <BrokenMixer />
      </MixerErrorBoundary>,
    );

    expect(screen.getByRole('alert').textContent).toContain('Mixer Could Not Open');
    fireEvent.click(screen.getByRole('button', { name: 'Return' }));
    expect(onClose).toHaveBeenCalledOnce();
    error.mockRestore();
  });

  it('treats malformed persisted display labels as empty text', () => {
    expect(mixerDisplayText('  Saved preset  ')).toBe('Saved preset');
    expect(mixerDisplayText({ name: 'bad metadata' })).toBe('');
    expect(mixerDisplayText(null)).toBe('');
  });

  it('migrates legacy Guitarix VL input levels from their stored dB value', () => {
    const channels = normaliseMixerChannels([
      {
        strip_id: 'virtual-loop-in-1',
        level: 50,
        db: 0,
      },
    ]);

    expect(channels[0].level).toBe(100);
    expect(channels[0].db).toBe(0);
  });

  it('exposes keyboard sliders and commits only the active strip once', () => {
    const onCommit = vi.fn();
    render(
      <MixerPage
        loadPersistedState={false}
        persistRuntimeState={false}
        onCommit={onCommit}
      />,
    );
    const sliders = screen.getAllByRole('slider');
    expect(sliders).toHaveLength(6);
    expect(screen.getAllByRole('meter')).toHaveLength(4);
    const firstLevel = Number(sliders[0].getAttribute('aria-valuenow'));

    fireEvent.keyDown(sliders[0], { key: firstLevel < 100 ? 'ArrowUp' : 'ArrowDown' });

    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith(
      expect.objectContaining({ channels: expect.any(Array) }),
      expect.objectContaining({ kind: 'level' }),
    );
    expect(Number(sliders[1].getAttribute('aria-valuenow'))).not.toBeNaN();
  });

  it('bounds motion to one frame/read, leaves inactive strips stable, and restores on cancel', async () => {
    const raf = installRafController();
    const onCommit = vi.fn();
    render(
      <MixerPage
        channels={mixerChannelsFromZeroFallback()}
        loadPersistedState={false}
        persistRuntimeState={false}
        onCommit={onCommit}
      />,
    );
    await waitFor(() => expect(apiHarness.connect).toHaveBeenCalled());
    apiHarness.state.client = {
      previewMixerStripLevel: apiHarness.previewMixerStripLevel,
      setMixerStripLevel: apiHarness.setMixerStripLevel,
    };

    const sliders = screen.getAllByRole('slider');
    const active = sliders[0];
    const inactive = sliders[1];
    const committedLevel = Number(active.getAttribute('aria-valuenow'));
    const inactiveLevel = inactive.getAttribute('aria-valuenow');
    const targetY = committedLevel === 100 ? 100 : 0;
    const readRect = vi.spyOn(active, 'getBoundingClientRect').mockReturnValue(controlRect());

    fireEvent.pointerDown(active, {
      pointerId: 12,
      pointerType: 'touch',
      isPrimary: true,
      button: 0,
      clientY: targetY,
    });
    for (let index = 0; index < 50; index += 1) {
      fireEvent.pointerMove(active, {
        pointerId: 12,
        pointerType: 'touch',
        isPrimary: true,
        clientY: targetY + (index % 2),
      });
    }

    expect(readRect).toHaveBeenCalledTimes(1);
    expect(raf.pending()).toBe(1);
    expect(onCommit).not.toHaveBeenCalled();
    expect(inactive.getAttribute('aria-valuenow')).toBe(inactiveLevel);
    raf.flush();
    expect(onCommit).not.toHaveBeenCalled();
    expect(inactive.getAttribute('aria-valuenow')).toBe(inactiveLevel);

    fireEvent.pointerCancel(active, {
      pointerId: 12,
      pointerType: 'touch',
      isPrimary: true,
      clientY: targetY,
    });

    expect(onCommit).not.toHaveBeenCalled();
    expect(active.getAttribute('aria-valuenow')).toBe(String(committedLevel));
    await waitFor(() => expect(apiHarness.setMixerStripLevel).toHaveBeenCalledWith(
      expect.any(String),
      committedLevel,
      expect.any(String),
      expect.any(Number),
    ));
  });
});

describe('MixerPage virtual relay metering', () => {
  it('keeps meter taps silent until runtime relay state has been established', () => {
    render(
      <MixerPage
        loadPersistedState={false}
        persistRuntimeState={false}
      />,
    );

    screen.getAllByRole('meter').forEach((meter) => {
      expect(meter.dataset.meterActive).toBe('false');
    });
  });

  it('silences both digital tap meters when their analogue relay is bypassed', () => {
    const channels = updateVirtualLoopMuteInMixerChannels(
      mixerChannelsFromZeroFallback(),
      1,
      false,
    );

    render(
      <MixerPage
        channels={channels}
        loadPersistedState={false}
        persistRuntimeState={false}
      />,
    );

    expect(screen.getByRole('meter', { name: 'In left level' }).dataset.meterActive).toBe('false');
    expect(screen.getByRole('meter', { name: 'Out left level' }).dataset.meterActive).toBe('false');
    expect(screen.getByRole('meter', { name: 'In right level' }).dataset.meterActive).toBe('true');
    expect(screen.getByRole('meter', { name: 'Out right level' }).dataset.meterActive).toBe('true');
  });

});

describe('MixerPage persistence', () => {
  it('keeps the selected Mixer action at the right edge without a spectrum action', () => {
    render(<MixerPage loadPersistedState={false} persistRuntimeState={false} />);
    const nav = screen.getByRole('navigation');
    const buttons = within(nav).getAllByRole('button');
    expect(buttons.at(-1)?.getAttribute('aria-label')).toBe('Close Mixer');
    expect(buttons.at(-1)?.getAttribute('aria-pressed')).toBe('true');
    expect(within(nav).queryByRole('button', { name: 'Open spectrum analyser' })).toBeNull();
  });

  it.each([false, true])('closes without prompting when unchanged (reverted: %s)', (revert) => {
    const onClose = vi.fn();
    const onSave = vi.fn();
    render(<MixerPage channels={mixerChannelsFromZeroFallback()} onClose={onClose} onSave={onSave} />);
    if (revert) {
      const mute = within(screen.getByText('Bus A').closest('section') as HTMLElement).getByRole('button', { name: 'M' });
      fireEvent.click(mute);
      fireEvent.click(mute);
    }
    fireEvent.click(screen.getAllByRole('button', { name: 'Close Mixer' })[0]);
    expect(onClose).toHaveBeenCalledOnce();
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.queryByText('Save Your Mixer Changes?')).toBeNull();
  });

  it('saves the current preset-scoped snapshot before closing', async () => {
    let finishSave: (() => void) | undefined;
    const onSave = vi.fn(() => new Promise<void>((resolve) => {
      finishSave = resolve;
    }));
    const onClose = vi.fn();
    const channels = mixerChannelsFromZeroFallback();

    render(
      <MixerPage
        presetName="Alpha Preset"
        channels={channels}
        globalMuteEnabled
        busBPhaseInvertEnabled
        loadPersistedState={false}
        persistRuntimeState={false}
        onSave={onSave}
        onClose={onClose}
      />,
    );

    const busA = screen.getByText('Bus A').closest('section') as HTMLElement;
    fireEvent.click(within(busA).getByRole('button', { name: 'M' }));
    expect(screen.queryByRole('button', { name: 'Save mixer' })).toBeNull();
    fireEvent.click(screen.getAllByRole('button', { name: 'Close Mixer' })[0]);
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Save Your Mixer Changes?')).toBeTruthy();
    const saveButton = within(dialog).getByRole('button', { name: 'Save' });
    expect(saveButton.style.backgroundColor).toBe('rgb(241, 80, 37)');
    expect(saveButton.style.color).toBe('rgb(255, 255, 255)');
    expect(document.activeElement).toBe(saveButton);
    fireEvent.click(saveButton);

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave).toHaveBeenCalledWith({
      channels: channels.map((channel) => channel.name === 'Bus A' ? { ...channel, mute: !channel.mute } : channel),
      globalMuteEnabled: true,
      busBPhaseInvertEnabled: true,
      expressionAssignments: {},
    });
    expect(onClose).not.toHaveBeenCalled();

    finishSave?.();
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it('does not close when the preset save fails, allowing another attempt', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const onSave = vi.fn().mockRejectedValueOnce(new Error('save failed')).mockResolvedValue(undefined);
    const onClose = vi.fn();

    render(
      <MixerPage
        channels={mixerChannelsFromZeroFallback()}
        loadPersistedState={false}
        persistRuntimeState={false}
        onSave={onSave}
        onClose={onClose}
      />,
    );

    fireEvent.click(within(screen.getByText('Bus A').closest('section') as HTMLElement).getByRole('button', { name: 'M' }));
    fireEvent.click(screen.getAllByRole('button', { name: 'Close Mixer' })[0]);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(onSave).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });

  it('restores the opening snapshot when changes are discarded', async () => {
    const onCommit = vi.fn();
    const onSave = vi.fn();
    const onClose = vi.fn();
    const channels = mixerChannelsFromZeroFallback();

    render(
      <MixerPage
        channels={channels}
        loadPersistedState={false}
        persistRuntimeState={false}
        onCommit={onCommit}
        onSave={onSave}
        onClose={onClose}
      />,
    );

    const busA = screen.getByText('Bus A').closest('section');
    expect(busA).not.toBeNull();
    fireEvent.click(within(busA as HTMLElement).getByRole('button', { name: 'M' }));
    expect(onCommit).toHaveBeenCalled();

    fireEvent.click(screen.getAllByRole('button', { name: 'Close Mixer' })[0]);
    const discardButton = screen.getByRole('button', { name: "Don't Save" });
    expect(discardButton.querySelector('.lucide-log-out')).not.toBeNull();
    fireEvent.click(discardButton);

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(onSave).not.toHaveBeenCalled();
    expect(onCommit).toHaveBeenLastCalledWith(
      {
        channels,
        globalMuteEnabled: false,
        busBPhaseInvertEnabled: false,
        expressionAssignments: {},
      },
      { kind: 'load' },
    );
  });

  it('assigns a mixer strip through its dialog and syncs the live runtime', async () => {
    const onCommit = vi.fn();
    apiHarness.state.client = {
      setRuntimeExpressionAssignments: apiHarness.setRuntimeExpressionAssignments,
      subscribeFootswitchEvents: apiHarness.subscribeFootswitchEvents,
    };

    const { container } = render(
      <MixerPage
        channels={mixerChannelsFromZeroFallback()}
        expressionAssignments={{ 'bus-a-gain': 2 }}
        loadPersistedState={false}
        persistRuntimeState={false}
        onCommit={onCommit}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Assign expression pedal to Bus A' }));
    const dialog = screen.getByRole('dialog', { name: 'Bus A Expression Assignment' });
    expect(within(dialog).getByRole('button', { name: 'EXP2' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(within(dialog).getByRole('button', { name: 'EXP1' }));
    expect(container.querySelector('[data-footswitch-nav-id="mixer-strip-bus-a-gain"] [data-expression-pedal="1"]')).toBeTruthy();

    expect(onCommit).toHaveBeenLastCalledWith(
      expect.objectContaining({ expressionAssignments: { 'bus-a-gain': 1 } }),
      { kind: 'expression', stripId: 'bus-a-gain' },
    );
    await waitFor(() => expect(apiHarness.setRuntimeExpressionAssignments).toHaveBeenCalledWith(
      undefined,
      { 'bus-a-gain': 1 },
    ));
  });
});
