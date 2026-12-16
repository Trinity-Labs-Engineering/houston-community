import { usePresetPointerDrag } from '../../src/components/views/models/preset-editor/usePresetPointerDrag';
import { installRafController } from './rafController';
import { createRef } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { PresetSignalCanvas } from '../../src/components/views/models/preset-editor/PresetSignalCanvas';
import type { Pedal } from '../../src/components/views/models/virtual-stack/types';
import {
  hydrateBusSlots,
  serialiseHardwareSlots,
  canCommitPresetDrawerLoopPlacement,
  placePresetDrawerLoop,
  swapPresetSlots,
} from '../../src/lib/presetEditorState';

const pedal: Pedal = {
  id: 'tube-screamer',
  name: 'Tube Screamer',
  type: 'overdrive',
  color: '#16A34A',
  shape: 'rounded',
  active: true,
  loopId: 'L1',
};

describe('PresetSignalCanvas loop slots', () => {
  const canvasProps = () => ({
    containerRef: createRef<HTMLDivElement>(),
    slotsA: [],
    slotsB: [],
    fixedSlots: [],
    activePointerDrag: null,
    onPointerDragStart: vi.fn(),
    onRemoveBusASlot: vi.fn(),
    onRemoveBusBSlot: vi.fn(),
    onToggleBypassBusASlot: vi.fn(),
    onToggleBypassBusBSlot: vi.fn(),
    onToggleBypassFixedSlot: vi.fn(),
    onOpenDrawer: vi.fn(),
    onSlotActivate: vi.fn(),
    hasSelectedLoop: false,
    virtualLoop1Enabled: false,
    virtualLoop2Enabled: false,
    virtualLoop1Stack: [],
    virtualLoop2Stack: [],
    onOpenVirtualLoop1: vi.fn(),
    onOpenVirtualLoop2: vi.fn(),
  });

  function GestureCanvas({ onBypass, onRemove }: { onBypass: ReturnType<typeof vi.fn>; onRemove: ReturnType<typeof vi.fn> }) {
    const pointer = usePresetPointerDrag({
      canDrop: (drag, target) => drag.kind === 'slot' && target.kind === 'remove',
      onDrop: (drag, target) => { if (target.kind === 'remove') onRemove(drag); },
    });
    return <div data-preset-pointer-surface><PresetSignalCanvas {...canvasProps()}
      slotsA={[pedal]} activePointerDrag={pointer.activeDrag} onPointerDragStart={pointer.beginDrag}
      onToggleBypassBusASlot={onBypass} onToggleVirtualLoopBypass={onBypass}
      onRemoveBusASlot={onRemove} /></div>;
  }

  it.each(['physical', 'folder'])('double taps the %s without opening and hides the physical action buttons', (kind) => {
    const onBypass = vi.fn();
    const onRemove = vi.fn();
    render(<GestureCanvas onBypass={onBypass} onRemove={onRemove} />);
    const source = screen.getByRole('button', { name: kind === 'physical' ? /Move Tube Screamer/ : /Open Virtual Loop 1/ });
    const pointer = { pointerId: 93, pointerType: 'touch', isPrimary: true, button: 0, clientX: 20, clientY: 20 };
    for (let i = 0; i < 2; i++) {
      fireEvent.pointerDown(source, pointer);
      fireEvent.pointerUp(window, pointer);
    }
    expect(onBypass).toHaveBeenCalledExactlyOnceWith(kind === 'physical' ? 0 : 1);
    expect(screen.queryByRole('button', { name: 'Bypass Tube Screamer' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Remove Tube Screamer' })).toBeNull();
    expect(onRemove).not.toHaveBeenCalled();
  });

  it.each(['physical', 'folder'])('drags the %s to the removal bin', (kind) => {
    const raf = installRafController();
    const onRemove = vi.fn();
    const rendered = render(<GestureCanvas onBypass={vi.fn()} onRemove={onRemove} />);
    const source = screen.getByRole('button', { name: kind === 'physical' ? /Move Tube Screamer/ : /Open Virtual Loop 1/ });
    const bin = rendered.container.querySelector('[data-preset-removal-bin]')!;
    vi.spyOn(bin, 'getBoundingClientRect').mockReturnValue({ x: 400, y: 700, left: 400, top: 700, right: 600, bottom: 800, width: 200, height: 100, toJSON: () => ({}) });
    const pointer = { pointerId: 94, pointerType: 'touch', isPrimary: true, button: 0, clientX: 20, clientY: 20 };
    fireEvent.pointerDown(source, pointer);
    fireEvent.pointerMove(window, { ...pointer, clientX: 500, clientY: 750 });
    raf.flush();
    expect(onRemove).not.toHaveBeenCalled();
    fireEvent.pointerUp(window, { ...pointer, clientX: 500, clientY: 750 });
    raf.flush();
    expect(onRemove).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ kind: 'slot', item: expect.objectContaining({ sourceBus: 'A', sourceIndex: 0 }) }));
  });

  it('keeps virtual-first anchors invisible and preserves them across save/reload', () => {
    const anchor = { ...pedal, active: false, metadata: { virtualOnlyRouteAnchor: true } };
    const slots = hydrateBusSlots(serialiseHardwareSlots([anchor], 'A'), 'A', 5);
    expect(slots[0]?.metadata?.virtualOnlyRouteAnchor).toBe(true);
    expect(slots[0]?.active).toBe(false);
    const props = canvasProps();
    render(<PresetSignalCanvas {...props} slotsA={slots} />);
    expect(screen.queryByRole('button', { name: /Move Tube Screamer/ })).toBeNull();
    const folder = screen.getByRole('button', { name: /Open Virtual Loop 1/ });
    expect(folder.querySelector('[data-preset-virtual-drop-signifier] .lucide-circle-plus')).toBeTruthy();
    expect(folder.querySelector('[data-preset-virtual-loop-bypassed]')).toBeNull();
    fireEvent.pointerDown(folder, { pointerId: 1, button: 0, isPrimary: true });
    expect(props.onPointerDragStart).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ kind: 'slot', item: expect.objectContaining({ loopId: 'L1', sourceBus: 'A', sourceIndex: 0 }) }),
      expect.any(Function),
      'threshold',
    );
  });

  it('replaces a virtual-first anchor with its physical pedal without duplicating the loop', () => {
    const anchor = { ...pedal, active: false, metadata: { virtualOnlyRouteAnchor: true } };
    const placement = placePresetDrawerLoop([anchor, null], [null], 'L1', pedal, 'A', 0);
    expect(placement.slotsA).toEqual([pedal, null]);
    expect(placement.slotsB).toEqual([null]);
    expect(canCommitPresetDrawerLoopPlacement(placement, 'L1', 'A', 0, () => true)).toBe(true);
  });

  it('swaps occupied and empty destinations without shifting intermediate slots', () => {
    expect(swapPresetSlots(['A', 'B', null, 'D'], 0, 2)).toEqual([null, 'B', 'A', 'D']);
    expect(swapPresetSlots(['A', 'B', 'C', 'D'], 0, 3)).toEqual(['D', 'B', 'C', 'A']);
  });

  it('preserves an occupied Path B pedal when moving a placed drawer loop', () => {
    const loop1 = { ...pedal, id: 'loop-1', name: 'Loop 1', loopId: 'L1' };
    const loop2 = { ...pedal, id: 'loop-2', name: 'Loop 2', loopId: 'L2' };
    const isAllowed = (loopId: string | null | undefined, bus: 'A' | 'B') => (
      Boolean(loopId) && (bus === 'A' || ['L1', 'L2', 'L3'].includes(loopId!))
    );
    const placement = placePresetDrawerLoop(
      [loop1, null, null, null, null],
      [loop2, null, null],
      'L1',
      loop1,
      'B',
      0,
    );

    expect(canCommitPresetDrawerLoopPlacement(placement, 'L1', 'B', 0, isAllowed)).toBe(true);
    expect(placement.slotsA[0]).toEqual(loop2);
    expect(placement.slotsB[0]).toEqual(loop1);

    const unassignedPlacement = placePresetDrawerLoop(
      [null, null, null, null, null],
      [loop2, null, null],
      'L1',
      loop1,
      'B',
      0,
    );
    expect(canCommitPresetDrawerLoopPlacement(unassignedPlacement, 'L1', 'B', 0, isAllowed)).toBe(false);
  });

  it('matches My Pedalboard add, drag-preview, and target affordances', () => {
    const { container } = render(
      <PresetSignalCanvas
        containerRef={createRef<HTMLDivElement>()}
        slotsA={[pedal]}
        slotsB={[]}
        fixedSlots={[]}
        activePointerDrag={{
          kind: 'drawer',
          sourceKey: 'drawer:L2',
          target: { kind: 'hardware', bus: 'A', index: 0, allowed: true },
        }}
        onPointerDragStart={vi.fn()}
        onRemoveBusASlot={vi.fn()}
        onRemoveBusBSlot={vi.fn()}
        onToggleBypassBusASlot={vi.fn()}
        onToggleBypassBusBSlot={vi.fn()}
        onToggleBypassFixedSlot={vi.fn()}
        onOpenDrawer={vi.fn()}
        onSlotActivate={vi.fn()}
        hasSelectedLoop={false}
        virtualLoop1Enabled={false}
        virtualLoop2Enabled={false}
        virtualLoop1Stack={[]}
        virtualLoop2Stack={[]}
        onOpenVirtualLoop1={vi.fn()}
        onOpenVirtualLoop2={vi.fn()}
      />,
    );

    const filledSlot = container.querySelector('[data-preset-drop-bus="A"][data-preset-drop-index="0"]') as HTMLElement;
    const emptySlot = container.querySelector('[data-preset-drop-bus="A"][data-preset-drop-index="1"]') as HTMLElement;
    const routingCircles = Array.from(
      container.querySelectorAll<HTMLElement>('[data-preset-routing-circle="true"]'),
    );
    const pathARails = Array.from(
      container.querySelectorAll<HTMLElement>('[data-signal-wire-bus="A"][data-signal-wire-kind="rail"]'),
    );
    const pathBRails = Array.from(
      container.querySelectorAll<HTMLElement>('[data-signal-wire-bus="B"][data-signal-wire-kind="rail"]'),
    );
    const pathAOrthogonalWires = Array.from(
      container.querySelectorAll<SVGPathElement>('[data-signal-wire-bus="A"][data-signal-wire-kind="orthogonal"]'),
    );
    const pathBOrthogonalWires = Array.from(
      container.querySelectorAll<SVGPathElement>('[data-signal-wire-bus="B"][data-signal-wire-kind="orthogonal"]'),
    );

    expect(filledSlot.querySelector('[data-preset-drag-preview="true"]')).toBeTruthy();
    expect(filledSlot.querySelector('[data-preset-drop-highlight="allowed"]')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Remove Tube Screamer' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Add Pedal to A2' })).toBeTruthy();
    expect(emptySlot.querySelector('.lucide-circle-plus')).toBeTruthy();
    expect(routingCircles).toHaveLength(4);
    routingCircles.forEach((circle) => {
      expect(circle.style.backgroundColor).toBe('transparent');
      expect(circle.style.color).toBe('rgb(241, 80, 37)');
    });
    expect(container.querySelector<HTMLElement>('[data-footswitch-nav-id="preset-input-A"]')?.style.borderColor).toBe('rgb(250, 204, 21)');
    expect(container.querySelector<HTMLElement>('[data-footswitch-nav-id="preset-input-B"]')?.style.borderColor).toBe('rgb(59, 130, 246)');
    expect(container.querySelector<HTMLElement>('[data-footswitch-nav-id="preset-output-L"]')?.style.borderColor).toBe('rgb(250, 204, 21)');
    expect(container.querySelector<HTMLElement>('[data-footswitch-nav-id="preset-output-R"]')?.style.borderColor).toBe('rgb(59, 130, 246)');
    const pathAInputCircle = container.querySelector<HTMLElement>('[data-footswitch-nav-id="preset-input-A"]');
    expect(pathAInputCircle?.parentElement?.querySelector<HTMLElement>(':scope > span:first-child')?.classList.contains('text-[17px]')).toBe(true);
    expect(pathAInputCircle?.parentElement?.querySelector<HTMLElement>('[data-preset-routing-detail="true"]')?.classList.contains('text-[16px]')).toBe(true);
    const swapButton = screen.getByRole('button', { name: 'Swap Left and Right Output Sources' });
    expect(swapButton.textContent).toBe('');
    expect((swapButton.querySelector('.lucide-arrow-up-down') as SVGElement).style.color).toBe('rgb(241, 80, 37)');
    expect(pathARails.length).toBeGreaterThan(0);
    expect(pathBRails.length).toBeGreaterThan(0);
    pathARails.forEach((wire) => expect(wire.style.backgroundColor).toBe('rgb(250, 204, 21)'));
    pathBRails.forEach((wire) => expect(wire.style.backgroundColor).toBe('rgb(59, 130, 246)'));
    pathAOrthogonalWires.forEach((wire) => expect(wire.getAttribute('stroke')).toBe('#FACC15'));
    pathBOrthogonalWires.forEach((wire) => expect(wire.getAttribute('stroke')).toBe('#3B82F6'));
  });

  it('centres the single path with separate loops and both MIX outputs without swap', () => {
    const onCycleOutput = vi.fn();
    const onAddParallelBus = vi.fn();
    const onRemoveParallelBus = vi.fn();
    const sharedProps = { ...canvasProps(), onCycleOutput, onAddParallelBus, onRemoveParallelBus };
    const { container, rerender } = render(<PresetSignalCanvas {...sharedProps} pathBMode="parallel" />);

    expect(screen.getByRole('button', { name: 'Add Pedal to B1' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Remove Parallel Bus B' }));
    expect(onRemoveParallelBus).toHaveBeenCalledOnce();
    expect(screen.queryByRole('button', { name: 'Add Parallel Bus B' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Path B.*Change/i })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Choose Path B source' })).toBeNull();

    rerender(<PresetSignalCanvas {...sharedProps} pathBMode="choose" />);
    expect(screen.queryByRole('button', { name: 'Add Pedal to B1' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Add Parallel Bus B' }));
    expect(onAddParallelBus).toHaveBeenCalledOnce();
    expect(screen.queryByRole('button', { name: 'Remove Parallel Bus B' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Choose Path B source' })).toBeNull();

    const pathAInput = container.querySelector<HTMLElement>('[data-footswitch-nav-id="preset-input-A"]');
    const pathASlot = container.querySelector<HTMLElement>('[data-preset-drop-bus="A"][data-preset-drop-index="0"]');
    const mixerInputWires = Array.from(
      container.querySelectorAll<HTMLElement>('[data-signal-wire-kind="orthogonal"], [data-signal-wire-kind="rail"]'),
    ).filter((wire) => wire.parentElement?.getAttribute('data-preset-physical-signal-board') === 'true');
    const mixerInputRail = Array.from(
      container.querySelectorAll<HTMLElement>('[data-signal-wire-bus="A"][data-signal-wire-kind="rail"]'),
    ).find((wire) => wire.style.gridColumn === '12');

    expect(pathAInput?.parentElement?.parentElement?.style.gridRow).toBe('2');
    expect(pathASlot?.parentElement?.style.gridRow).toBe('2');
    expect(mixerInputRail).toBeTruthy();
    expect(mixerInputRail?.style.backgroundColor).toBe('rgb(250, 204, 21)');
    expect(mixerInputWires.every((wire) => wire.dataset.signalWireBus === 'A')).toBe(true);
    expect(mixerInputWires.every((wire) => wire.style.gridRow === '2')).toBe(true);
    expect(container.querySelector('[data-footswitch-nav-id="preset-fixed-l6"]')).toBeTruthy();
    expect(container.querySelector('[data-footswitch-nav-id="preset-fixed-l7"]')).toBeTruthy();
    expect(container.querySelector('[data-footswitch-nav-id="preset-output-R"]')).toBeTruthy();
    expect(container.querySelector('[data-footswitch-nav-id="preset-output-swap"]')).toBeNull();

    const leftDestination = screen.getByRole('button', {
      name: 'Left Output Source MIX. Select next source',
    });
    expect(leftDestination.textContent).toBe('MIX');
    fireEvent.click(leftDestination);
    expect(onCycleOutput).toHaveBeenCalledWith(1);

    rerender(
      <PresetSignalCanvas
        {...sharedProps}
        pathBMode="choose"
        busOutputRouting={{ A: 2, B: 1 }}
        outputBasePair="BUSB/BUSA"
        fixedLoopsStereo
      />,
    );
    expect(screen.getByRole('button', {
      name: 'Right Output Source MIX. Select next source',
    }).textContent).toBe('MIX');
    expect(container.querySelector('[data-footswitch-nav-id="preset-fixed-stereo"]')).toBeTruthy();
  });

  it('renders Dry as an uninterrupted Bus B rail with no slots or virtual folders', () => {
    const onPathBModeChange = vi.fn();
    const { container } = render(<PresetSignalCanvas {...canvasProps()}
      slotsB={[pedal]} pathBMode="dry" onPathBModeChange={onPathBModeChange} onRemoveParallelBus={vi.fn()} />);
    expect(container.querySelectorAll('[data-preset-drop-bus="B"]')).toHaveLength(0);
    expect(screen.queryByRole('button', { name: /Open Virtual Loop 1/ })).toBeNull();
    const rail = Array.from(container.querySelectorAll<HTMLElement>('[data-signal-wire-bus="B"][data-signal-wire-kind="rail"]'))
      .find((element) => element.style.gridColumn === '3 / 12');
    expect(rail?.style.gridRow).toBe('3');
    expect(screen.getByText('DRY')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Dry', exact: true }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Effects', exact: true }));
    expect(onPathBModeChange).toHaveBeenCalledWith('parallel');
  });

  it('opens the matching virtual-loop editor without rendering inline bus rows', () => {
    const virtualPedal: Pedal = {
      id: 'virtual-chorus',
      instanceId: 'virtual-chorus-1',
      name: 'Virtual Chorus',
      type: 'chorus',
      color: '#0EA5E9',
      shape: 'rounded',
      enabled: true,
    };
    const onOpenLoop1 = vi.fn();
    const { container } = render(
      <PresetSignalCanvas
        {...canvasProps()}
        slotsA={[pedal]}
        virtualLoop1Enabled
        virtualLoop1Stack={[virtualPedal]}
        onOpenVirtualLoop1={onOpenLoop1}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Open Virtual Loop 1, 1 pedals' }));

    expect(onOpenLoop1).toHaveBeenCalledOnce();
    expect(container.querySelector('[data-preset-inline-virtual-stack]')).toBeNull();
    expect(container.querySelector('[data-preset-signal-board-frame="true"]')?.getAttribute('style'))
      .toContain('height: 400px');
  });

  it('crosses out a virtual-loop folder while its relay is bypassed', () => {
    const virtualPedal: Pedal = {
      id: 'virtual-delay',
      instanceId: 'virtual-delay-1',
      name: 'Virtual Delay',
      type: 'delay',
      color: '#0EA5E9',
      shape: 'rounded',
      enabled: true,
    };
    const props = canvasProps();
    const { container, rerender } = render(
      <PresetSignalCanvas
        {...props}
        slotsA={[pedal]}
        virtualLoop1Enabled={false}
        virtualLoop1Stack={[virtualPedal]}
      />,
    );

    const bypassedFolder = screen.getByRole('button', {
      name: 'Open Virtual Loop 1, 1 pedals, bypassed',
    });
    expect(bypassedFolder.dataset.presetVirtualLoopEnabled).toBe('false');
    const bypassMarker = bypassedFolder.querySelector('[data-preset-virtual-loop-bypassed="true"] .lucide-x') as HTMLElement;
    expect(bypassMarker).toBeTruthy();
    expect(bypassMarker.style.color).toBe('rgb(241, 80, 37)');

    rerender(
      <PresetSignalCanvas
        {...props}
        slotsA={[pedal]}
        virtualLoop1Enabled
        virtualLoop1Stack={[virtualPedal]}
      />,
    );

    const enabledFolder = screen.getByRole('button', {
      name: 'Open Virtual Loop 1, 1 pedals',
    });
    expect(enabledFolder.dataset.presetVirtualLoopEnabled).toBe('true');
    expect(container.querySelector('[data-preset-virtual-loop-bypassed="true"]')).toBeNull();
  });

  it('bypasses the mixer for direct outputs and draws only MIX outputs from its right side', () => {
    const { container, rerender } = render(
      <PresetSignalCanvas
        {...canvasProps()}
        busOutputRouting={{ A: 1, B: 2 }}
      />,
    );
    const directWires = () => Array.from(
      container.querySelectorAll<HTMLElement>('[data-signal-wire-kind="direct"]'),
    );
    const mixerOutput = () => container.querySelector<SVGPathElement>('[data-signal-wire-kind="mixer-output"]');
    const outputCircle = (side: 'L' | 'R') => container.querySelector<HTMLButtonElement>(
      `[data-footswitch-nav-id="preset-output-${side}"]`,
    );
    const outputDetail = (side: 'L' | 'R') => outputCircle(side)?.parentElement?.querySelector<HTMLElement>(
      '[data-preset-routing-detail="true"]',
    );

    expect(directWires().map((wire) => wire.dataset.signalWireBus)).toEqual(['A', 'B']);
    expect(directWires().map((wire) => wire.getAttribute('d'))).toEqual([
      'M 36 164 V 84 H 112',
      'M 36 236 V 316 H 112',
    ]);
    expect(mixerOutput()).toBeNull();
    expect(outputCircle('L')?.textContent).toBe('L');
    expect(outputCircle('L')?.style.borderColor).toBe('rgb(250, 204, 21)');
    expect(outputCircle('L')?.getAttribute('aria-pressed')).toBe('false');
    expect(outputDetail('L')?.textContent).toBe('LEFT');
    expect(outputCircle('R')?.textContent).toBe('R');
    expect(outputCircle('R')?.style.borderColor).toBe('rgb(59, 130, 246)');
    expect(outputDetail('R')?.textContent).toBe('RIGHT');

    rerender(
      <PresetSignalCanvas
        {...canvasProps()}
        busOutputRouting={{ A: 'MIX', B: 2 }}
      />,
    );

    expect(directWires().map((wire) => wire.dataset.signalWireBus)).toEqual(['A']);
    expect(directWires()[0].getAttribute('d')).toBe('M 36 164 V 84 H 112');
    expect(mixerOutput()?.dataset.signalWireBus).toBe('MIX');
    expect(mixerOutput()?.dataset.signalWireOutput).toBe('R');
    expect(mixerOutput()?.getAttribute('stroke')).toBe('#22C55E');
    expect(mixerOutput()?.getAttribute('d')).toBe('M 0 200 H 54 V 316 H 100');
    expect(outputCircle('L')?.textContent).toBe('L');
    expect(outputCircle('L')?.style.borderColor).toBe('rgb(250, 204, 21)');
    expect(outputCircle('L')?.getAttribute('aria-pressed')).toBe('false');
    expect(outputCircle('R')?.textContent).toBe('MIX');
    expect(outputCircle('R')?.style.borderColor).toBe('rgb(34, 197, 94)');
    expect(outputCircle('R')?.getAttribute('aria-pressed')).toBe('true');

    rerender(
      <PresetSignalCanvas
        {...canvasProps()}
        busOutputRouting={{ A: 'MIX', B: 'MIX' }}
        outputBasePair="BUSB/BUSA"
      />,
    );

    expect(directWires()).toHaveLength(0);
    expect(mixerOutput()?.dataset.signalWireOutput).toBe('both');
    expect(mixerOutput()?.getAttribute('d')).toBe('M 0 200 H 50 V 84 H 100 M 50 200 V 316 H 100');
    expect(outputCircle('L')?.textContent).toBe('MIX');
    expect(outputCircle('R')?.textContent).toBe('MIX');
    expect(outputCircle('L')?.style.borderColor).toBe('rgb(34, 197, 94)');
    expect(outputCircle('R')?.style.borderColor).toBe('rgb(34, 197, 94)');
    expect(outputDetail('L')?.textContent).toBe('LEFT');
    expect(outputDetail('R')?.textContent).toBe('RIGHT');

    rerender(
      <PresetSignalCanvas
        {...canvasProps()}
        fixedLoopsStereo
        busOutputRouting={{ A: 1, B: 'MIX' }}
      />,
    );

    expect(directWires().map((wire) => wire.dataset.signalWireBus)).toEqual(['B']);
    expect(directWires()[0].getAttribute('d')).toBe('M 36 236 H 94 V 215 H 112');
    expect(mixerOutput()?.dataset.signalWireOutput).toBe('L');
    expect(mixerOutput()?.getAttribute('d')).toBe('M 0 200 H 46 V 185 H 100');
  });

  it('addresses output controls by physical jack', () => {
    const onCycleOutput = vi.fn();
    render(
      <PresetSignalCanvas
        {...canvasProps()}
        onCycleOutput={onCycleOutput}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Left Output Source L. Select next source' }));
    fireEvent.click(screen.getByRole('button', { name: 'Right Output Source R. Select next source' }));

    expect(onCycleOutput.mock.calls).toEqual([[1], [2]]);
  });

  it('keeps L6 on the physical left and L7 on the physical right while MIX routes cycle', () => {
    const { container, rerender } = render(
      <PresetSignalCanvas
        {...canvasProps()}
        busOutputRouting={{ A: 'MIX', B: 1 }}
        outputBasePair="BUSB/BUSA"
      />,
    );
    const fixedSlotRow = (loop: 'l6' | 'l7') => container
      .querySelector<HTMLElement>(`[data-footswitch-nav-id="preset-fixed-${loop}"]`)
      ?.parentElement?.style.gridRow;

    expect(fixedSlotRow('l6')).toBe('3');
    expect(fixedSlotRow('l7')).toBe('1');

    rerender(
      <PresetSignalCanvas
        {...canvasProps()}
        busOutputRouting={{ A: 'MIX', B: 2 }}
        outputBasePair="BUSA/BUSB"
      />,
    );

    expect(fixedSlotRow('l6')).toBe('1');
    expect(fixedSlotRow('l7')).toBe('3');

    rerender(
      <PresetSignalCanvas
        {...canvasProps()}
        busOutputRouting={{ A: 'MIX', B: 'MIX' }}
        outputBasePair="BUSB/BUSA"
      />,
    );

    expect(fixedSlotRow('l6')).toBe('3');
    expect(fixedSlotRow('l7')).toBe('1');
  });

  it('disables physical add targets and highlights virtual stacks during a virtual-pedal drag', () => {
    const { container } = render(
      <PresetSignalCanvas
        containerRef={createRef<HTMLDivElement>()}
        slotsA={[pedal]}
        slotsB={[]}
        fixedSlots={[]}
        activePointerDrag={{
          kind: 'virtual-library',
          sourceKey: 'virtual-library:chorus',
          target: { kind: 'virtual-loop', loop: 1, allowed: true },
          targets: [
            { kind: 'virtual-loop', loop: 1, allowed: true },
          ],
        }}
        onPointerDragStart={vi.fn()}
        onRemoveBusASlot={vi.fn()}
        onRemoveBusBSlot={vi.fn()}
        onToggleBypassBusASlot={vi.fn()}
        onToggleBypassBusBSlot={vi.fn()}
        onToggleBypassFixedSlot={vi.fn()}
        onOpenDrawer={vi.fn()}
        onSlotActivate={vi.fn()}
        hasSelectedLoop={false}
        virtualLoop1Enabled
        virtualLoop2Enabled={false}
        virtualLoop1Stack={[]}
        virtualLoop2Stack={[]}
        onOpenVirtualLoop1={vi.fn()}
        onOpenVirtualLoop2={vi.fn()}
      />,
    );

    const physicalSlots = Array.from(
      container.querySelectorAll<HTMLElement>('[data-preset-physical-slot-disabled="true"]'),
    );
    const emptyPhysicalSlots = physicalSlots.filter((slot) => !slot.querySelector('[data-preset-drag-preview="true"]'));
    const virtualTarget = container.querySelector<HTMLElement>('[data-preset-virtual-drag-target="true"]');
    const virtualAddSignifier = virtualTarget?.querySelector<HTMLElement>('[data-preset-virtual-drop-signifier="true"]');

    expect(physicalSlots).toHaveLength(8);
    expect(emptyPhysicalSlots.length).toBeGreaterThan(0);
    emptyPhysicalSlots.forEach((slot) => {
      expect(slot.querySelector('[data-preset-physical-slot-blocked-icon="true"]')).toBeTruthy();
      expect(slot.querySelector('.lucide-circle-plus')).toBeNull();
    });
    expect(virtualTarget).toBeTruthy();
    expect(virtualTarget?.querySelector('button')?.style.borderColor).toBe('rgb(241, 80, 37)');
    expect(virtualAddSignifier?.style.color).toBe('rgb(241, 80, 37)');
    expect(virtualAddSignifier?.querySelector('.lucide-circle-plus')).toBeTruthy();
    expect(virtualTarget?.textContent).toBe('');
  });

  it('marks every illegal physical and virtual route during a physical-library drag', () => {
    const { container } = render(
      <PresetSignalCanvas
        containerRef={createRef<HTMLDivElement>()}
        slotsA={[pedal]}
        slotsB={[]}
        fixedSlots={[]}
        activePointerDrag={{
          kind: 'drawer',
          sourceKey: 'drawer:L4',
          target: null,
          targets: [
            { kind: 'hardware', bus: 'A', index: 1, allowed: true },
            { kind: 'hardware', bus: 'B', index: 0, allowed: false },
            { kind: 'virtual-loop', loop: 1, allowed: false },
          ],
        }}
        onPointerDragStart={vi.fn()}
        onRemoveBusASlot={vi.fn()}
        onRemoveBusBSlot={vi.fn()}
        onToggleBypassBusASlot={vi.fn()}
        onToggleBypassBusBSlot={vi.fn()}
        onToggleBypassFixedSlot={vi.fn()}
        onOpenDrawer={vi.fn()}
        onSlotActivate={vi.fn()}
        hasSelectedLoop={false}
        virtualLoop1Enabled
        virtualLoop2Enabled={false}
        virtualLoop1Stack={[]}
        virtualLoop2Stack={[]}
        onOpenVirtualLoop1={vi.fn()}
        onOpenVirtualLoop2={vi.fn()}
      />,
    );

    const legalPhysicalSlot = container.querySelector<HTMLElement>('[data-preset-drop-bus="A"][data-preset-drop-index="1"]');
    const illegalPhysicalSlot = container.querySelector<HTMLElement>('[data-preset-drop-bus="B"][data-preset-drop-index="0"]');
    const illegalVirtualSlot = container.querySelector<HTMLElement>('[data-preset-virtual-slot-disabled="true"]');

    expect(legalPhysicalSlot?.getAttribute('data-preset-physical-slot-disabled')).toBeNull();
    expect(legalPhysicalSlot?.querySelector('.lucide-circle-plus')).toBeTruthy();
    expect(illegalPhysicalSlot?.getAttribute('data-preset-physical-slot-disabled')).toBe('true');
    expect(illegalPhysicalSlot?.querySelector('[data-preset-physical-slot-blocked-icon="true"]')).toBeTruthy();
    expect(illegalPhysicalSlot?.querySelector('.lucide-circle-plus')).toBeNull();
    expect(illegalVirtualSlot).toBeTruthy();
    expect(illegalVirtualSlot?.querySelector('[data-preset-virtual-slot-blocked-icon="true"]')).toBeTruthy();
    expect(illegalVirtualSlot?.querySelector('.lucide-circle-plus')).toBeNull();
  });
});
