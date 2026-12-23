import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { PresetTemplatePicker } from '../../src/components/views/models/preset-editor/PresetTemplatePicker';
import { VirtualOnlyEditor } from '../../src/components/views/VirtualOnlyEditor';
import { DEFAULT_APP_THEME } from '../../src/lib/appTheme';
import { VIRTUAL_LOOP_COLORS } from '../../src/lib/themeColorChoices';
import {
  firmwareRouteStateFromEditorState,
  firmwareRouteStateFromPresetPayload,
  ROUTE_MISC_L6_BYPASS,
  nextOutputSourceRouting,
  routeWithVirtualLoopOccupancy,
  routingFromOutputSources,
  type OutputSourceRouting,
} from '../../src/lib/presetEditorState';
import type { Pedal } from '../../src/components/views/models/virtual-stack/types';

describe('preset routing choices', () => {
  it('normalises saved single-path routes to MIX while keeping loop bypass independent', () => {
    const previous = firmwareRouteStateFromEditorState({
      inputRouting: { A: 2, B: 1 }, outputRouting: { A: 2, B: 1 },
      outputBasePair: 'BUSB/BUSA', virtualLoop1Enabled: false, virtualLoop2Enabled: false,
      slotsA: [], slotsB: [],
    });
    const route = firmwareRouteStateFromPresetPayload({
      route_iov: previous.routeIov,
      route_misc: ROUTE_MISC_L6_BYPASS,
      metadata: { ui_state: {
        path_b_mode: 'choose', fixed_loops_stereo: true,
        bus_input_routing: { A: 2, B: 1 }, bus_output_routing: { A: 2, B: 1 },
      } },
    });
    expect(route?.outputRouting).toEqual({ A: 'MIX', B: 'MIX' });
    expect(route?.inputRouting.A).toBe(2);
    expect(route?.fixedLoop6Bypassed).toBe(true);
    expect(route?.fixedLoop7Bypassed).toBe(false);
  });

  it.each([
    [{ 1: 'MIX', 2: 'BUSA' }, 0x6e],
    [{ 1: 'MIX', 2: 'BUSB' }, 0x5e],
    [{ 1: 'BUSA', 2: 'MIX' }, 0x5b],
    [{ 1: 'BUSB', 2: 'MIX' }, 0x6b],
    [{ 1: 'MIX', 2: 'MIX' }, 0x5f],
  ] as const)('encodes physical output sources %o as IOV 0x%s', (sources, expectedRouteIov) => {
    const { outputRouting, outputBasePair } = routingFromOutputSources(sources, 'BUSA/BUSB');
    const route = firmwareRouteStateFromEditorState({
      inputRouting: { A: 1, B: 2 },
      outputRouting,
      outputBasePair,
      virtualLoop1Enabled: false,
      virtualLoop2Enabled: false,
      slotsA: [],
      slotsB: [],
    });

    expect(route.routeIov).toBe(expectedRouteIov);
  });

  it('cycles the selected physical jack without moving MIX to the other jack', () => {
    const initial: OutputSourceRouting = { 1: 'BUSA', 2: 'BUSB' };

    expect(nextOutputSourceRouting(initial, 1)).toEqual({ 1: 'MIX', 2: 'BUSB' });
    expect(nextOutputSourceRouting(initial, 2)).toEqual({ 1: 'BUSA', 2: 'MIX' });
  });

  it('offers Full, Bank and Looper templates in order', () => {
    const onSelect = vi.fn();
    const onBack = vi.fn();
    render(<PresetTemplatePicker ready status="ready" onSelect={onSelect} onBack={onBack} />);

    expect(screen.getAllByRole('button')).toHaveLength(4);
    fireEvent.click(screen.getByRole('button', { name: /Looper Stereo looping/i }));
    expect(onSelect).toHaveBeenCalledWith('looper');
    expect(screen.getByText(/Other presets are greyed out\. The invert menu still works\./)).toBeTruthy();
    expect(screen.queryByText('How much control would you like to start with?')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Full Complete control of your rig/i }));
    expect(onSelect).toHaveBeenCalledWith('parallel');
    expect(screen.queryByRole('button', { name: /Simple One input, one output/i })).toBeNull();
    const virtualButton = screen.getByRole('button', { name: /Bank One rig/i });
    expect(screen.getAllByRole('button')[2]).toBe(virtualButton);
    expect(virtualButton.style.borderColor).toBe('rgb(241, 80, 37)');
    expect(virtualButton.querySelector('.lucide-cpu')).toBeTruthy();
    fireEvent.click(virtualButton);
    expect(onSelect).toHaveBeenCalledWith('virtual-only');
    expect(screen.getByRole('img', { name: 'Full parallel and virtual signal chain' })).toBeTruthy();
    expect(screen.queryByRole('img', { name: 'Simple series signal chain' })).toBeNull();
    expect(screen.getByRole('img', { name: 'Virtual effects and amp signal chain' })).toBeTruthy();
    screen.getAllByRole('button').slice(1).forEach((card) => {
      expect(card.style.backgroundColor).toBe('rgba(0, 0, 0, 0.4)');
      expect(card.querySelector<HTMLElement>('[data-template-card-icon="true"]')?.style.color).toBe('rgb(241, 80, 37)');
      expect(card.querySelector<HTMLElement>('[data-template-diagram-panel="true"]')?.style.backgroundColor).toBe('var(--app-surface-inset)');
      expect(card.querySelector('[data-template-action="true"]')).toBeNull();
    });
    fireEvent.click(screen.getByRole('button', { name: /Back without creating a preset/i }));
    expect(onBack).toHaveBeenCalledOnce();
  });

  it('edits and solos both always-on virtual loops between signal-path routing circles', async () => {
    const moveSnapshot = vi.fn();
    const onCycleInput = vi.fn();
    const onCycleOutput = vi.fn();
    const onOpenMixer = vi.fn();
    const onSolo = vi.fn(async () => undefined);
    const loop1Pedal: Pedal = {
      id: 'delay-a', instanceId: 'delay-a-1', name: 'Delay A', type: 'delay',
      color: '#2563eb', shape: 'rounded', enabled: true, parameters: {}, parameterDefs: [],
    };
    const loop2Pedal: Pedal = {
      id: 'delay-b', instanceId: 'delay-b-1', name: 'Delay B', type: 'delay',
      color: '#dc2626', shape: 'rounded', enabled: true, parameters: {}, parameterDefs: [],
    };
    const { container } = render(
      <VirtualOnlyEditor
        snapshotNavigation={{ previous: 'Clean',
          next: 'Snapshot 3', move: moveSnapshot, disabled: false }}
        virtualLoop1Stack={[loop1Pedal]}
        virtualLoop2Stack={[loop2Pedal]}
        virtualLoop1Enabled
        virtualLoop2Enabled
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
        onEqSoloChange={onSolo}
        runtimeEnabled={false}
        virtualLibrary={[]}
        theme={DEFAULT_APP_THEME}
        navigation={{
          title: 'Virtual preset',
          onOpenSettings: vi.fn(),
          onSave: vi.fn(),
          onOpenMixer,
          inputRouting: { A: 1, B: 2 },
          outputSources: { 1: 'BUSA', 2: 'BUSB' },
          onCycleInput,
          onCycleOutput,
        }}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Previous Snapshot, Clean' }));
    fireEvent.click(screen.getByRole('button', { name: 'Next Snapshot, Snapshot 3' }));
    expect(moveSnapshot.mock.calls).toEqual([[-1], [1]]);
    expect(container.querySelectorAll('[data-virtual-only-signal-row]')).toHaveLength(2);
    expect(container.querySelector('[data-virtual-only-signal-row="loop1"]')).toBeTruthy();
    expect(container.querySelector('[data-virtual-only-signal-row="loop2"]')).toBeTruthy();
    const boardFrame = container.querySelector<HTMLElement>('[data-virtual-only-board-frame="true"]');
    expect(boardFrame?.classList.contains('mx-auto')).toBe(true);
    expect(boardFrame?.classList.contains('min-w-[1520px]')).toBe(true);
    expect(boardFrame?.classList.contains('max-w-[1720px]')).toBe(true);
    const loop1Connectors = Array.from(container.querySelectorAll(
      '[data-virtual-only-signal-row="loop1"] [data-signal-connector-color]',
    ));
    const loop2Connectors = Array.from(container.querySelectorAll(
      '[data-virtual-only-signal-row="loop2"] [data-signal-connector-color]',
    ));
    expect(loop1Connectors.length).toBeGreaterThan(0);
    expect(loop2Connectors.length).toBeGreaterThan(0);
    for (const [loop, connectors, color] of [
      ['loop1', loop1Connectors, VIRTUAL_LOOP_COLORS[1]],
      ['loop2', loop2Connectors, VIRTUAL_LOOP_COLORS[2]],
    ] as const) {
      const row = container.querySelector<HTMLElement>(`[data-virtual-only-signal-row="${loop}"]`)!;
      expect(row.style.getPropertyValue('--bypass-signal-color')).toBe(color);
      expect(connectors.every((connector) => {
        const connectorColor = connector.getAttribute('data-signal-connector-color');
        return connectorColor === color || connectorColor === 'var(--bypass-signal-color)';
      })).toBe(true);
    }
    const mixerInputPaths = Array.from(container.querySelectorAll<SVGPathElement>(
      '[data-virtual-only-dual-editor] [data-signal-wire-kind="orthogonal"]',
    ));
    const mixerOutputPaths = Array.from(container.querySelectorAll<SVGPathElement>(
      '[data-virtual-only-dual-editor] [data-signal-wire-kind="mixer-output"]',
    ));
    expect(mixerInputPaths).toHaveLength(2);
    expect(mixerOutputPaths).toHaveLength(2);
    [...mixerInputPaths, ...mixerOutputPaths].forEach((path) => {
      expect(path.getAttribute('d')).toMatch(/^M .* H .* V .* H /);
      expect(path.getAttribute('d')).not.toContain(' L ');
    });
    expect(screen.queryByRole('button', { name: /Turn VL-/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Path A Input 1' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Left Output Source BUSA' })).toBeNull();
    expect(container.querySelectorAll('[data-virtual-only-solo]')).toHaveLength(2);
    const upperSoloPosition = container.querySelector<HTMLElement>('[data-virtual-only-solo="loop1"]')!;
    const lowerSoloPosition = container.querySelector<HTMLElement>('[data-virtual-only-solo="loop2"]')!;
    const mixerPosition = screen.getByRole('button', { name: 'Open Mixer' }).parentElement as HTMLElement;
    const mixerCentre = parseFloat(mixerPosition.style.left) + 36;
    expect(parseFloat(upperSoloPosition.style.left)).toBe(mixerCentre);
    expect(parseFloat(lowerSoloPosition.style.left)).toBe(mixerCentre);
    expect(upperSoloPosition.style.transform).toBe('translateX(-50%)');
    expect(lowerSoloPosition.style.transform).toBe('translateX(-50%)');

    fireEvent.click(screen.getByRole('button', { name: 'Solo VL-1' }));
    await waitFor(() => expect(onSolo).toHaveBeenCalledWith('loop1', true));
    const activeSolo = screen.getByRole('button', { name: 'Stop Soloing VL-1' });
    expect(activeSolo.getAttribute('aria-pressed')).toBe('true');
    expect(activeSolo.style.backgroundColor).toBe('rgb(241, 80, 37)');
    expect(activeSolo.style.color).toBe('var(--app-surface)');
    expect(activeSolo.querySelector('[data-nav-active-indicator]')).toBeNull();
    const loop2Row = container.querySelector('[data-virtual-only-signal-row="loop2"]')!;
    expect(loop2Row.querySelector('[data-solo-dimmed="true"] [data-virtual-pedal-artwork]')?.getAttribute('style')).toContain('opacity: 0.5');
    expect(loop2Row.querySelector('[data-virtual-bypass-indicator]')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /Expand Delay A;/ }));
    expect(screen.getByRole('button', { name: 'Stop Soloing VL-1' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Back', exact: true }));
    expect(screen.getByRole('button', { name: 'Stop Soloing VL-1' }).getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(screen.getByRole('button', { name: 'Solo VL-2' }));
    await waitFor(() => expect(onSolo.mock.calls).toEqual([
      ['loop1', true],
      ['loop1', false],
      ['loop2', true],
    ]));
    expect(container.querySelector('[data-virtual-only-signal-row="loop1"] [data-solo-dimmed="true"]')).toBeTruthy();
    expect(container.querySelector('[data-virtual-only-signal-row="loop2"] [data-solo-dimmed="true"]')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Stop Soloing VL-2' }));
    await waitFor(() => expect(onSolo).toHaveBeenLastCalledWith('loop2', false));
    expect(container.querySelector('[data-solo-dimmed="true"]')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'VL-1 input 1. Select next input' }));
    fireEvent.click(screen.getByRole('button', { name: 'Open Mixer' }));
    fireEvent.click(screen.getByRole('button', { name: 'Right Output Source BUSB. Select Next Source' }));
    expect(onCycleInput).toHaveBeenCalledWith('A');
    expect(onOpenMixer).toHaveBeenCalledOnce();
    expect(onCycleOutput).toHaveBeenCalledWith(2);
  }, 10_000);

  it('keeps both virtual processors active on bypassed physical route anchors', () => {
    const anchor = (loop: 1 | 2): Pedal => ({
      id: `virtual-route-anchor-${loop}`,
      name: `Virtual Loop ${loop} Route`,
      type: 'hardware-loop',
      color: '#52525B',
      shape: 'rounded',
      isVirtual: false,
      active: false,
      loopId: `L${loop}`,
    });
    const route = firmwareRouteStateFromEditorState({
      inputRouting: { A: 1, B: 2 },
      outputRouting: { A: 1, B: 2 },
      virtualLoop1Enabled: true,
      virtualLoop2Enabled: true,
      slotsA: [anchor(1), null, null, null, null],
      slotsB: [anchor(2), null, null],
    });

    expect(route.busASlots).toEqual([1]);
    expect(route.busBSlots).toEqual([2]);
    expect(route.virtualLoop1Enabled).toBe(true);
    expect(route.virtualLoop2Enabled).toBe(true);
    expect(route.routeIov! & 0x0a).toBe(0);
    expect(route.loopBypass).toMatchObject({ 1: true, 2: true });
  });

  it('preserves an explicit virtual-loop relay bypass for a populated saved chain', () => {
    const anchor: Pedal = {
      id: 'virtual-route-anchor-1',
      name: 'Virtual Loop 1 Route',
      type: 'hardware-loop',
      color: '#52525B',
      shape: 'rounded',
      isVirtual: false,
      active: false,
      loopId: 'L1',
    };
    const bypassed = firmwareRouteStateFromEditorState({
      inputRouting: { A: 1, B: 2 },
      outputRouting: { A: 1, B: 2 },
      virtualLoop1Enabled: false,
      virtualLoop2Enabled: false,
      slotsA: [anchor, null, null, null, null],
      slotsB: [null, null, null],
    });
    const populatedStack = [{ id: 'saved-delay' }];

    const restored = routeWithVirtualLoopOccupancy(
      bypassed,
      { primary: populatedStack, secondary: [] },
      { route_iov: bypassed.routeIov },
    );
    const legacy = routeWithVirtualLoopOccupancy(
      bypassed,
      { primary: populatedStack, secondary: [] },
      {},
    );

    expect(restored.virtualLoop1Enabled).toBe(false);
    expect(restored.routeIov & 0x08).toBe(0x08);
    expect(legacy.virtualLoop1Enabled).toBe(true);
    expect(legacy.routeIov & 0x08).toBe(0);
  });
});
