import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  physicalLoopIdForPresetDrag,
  usePresetPointerDrag,
  type PresetPointerDropLocation,
  type PresetPointerDragItem,
} from '../../src/components/views/models/preset-editor/usePresetPointerDrag';
import { installRafController } from './rafController';

const drag: PresetPointerDragItem = {
  kind: 'drawer',
  sourceKey: 'drawer:L1',
  label: 'Loop 1',
  item: { loopId: 'L1', pedal: null },
};

function Harness({
  onDrop,
  onDragEnd,
  onRejectedDrop,
  canDrop = () => true,
  drawerCardIntent = false,
  thresholdIntent = false,
  onTap,
  withFullPreview = false,
  targetBus = 'A',
}: {
  onDrop: (item: PresetPointerDragItem, target: PresetPointerDropLocation) => void;
  onDragEnd?: (result: 'drop' | 'cancel') => void;
  onRejectedDrop?: (item: PresetPointerDragItem, target: PresetPointerDropLocation) => void;
  canDrop?: (item: PresetPointerDragItem, target: PresetPointerDropLocation) => boolean;
  drawerCardIntent?: boolean;
  thresholdIntent?: boolean;
  onTap?: () => void;
  withFullPreview?: boolean;
  targetBus?: 'A' | 'B';
}) {
  const pointerDrag = usePresetPointerDrag({
    canDrop,
    onDrop,
    onDragEnd,
    onRejectedDrop,
  });
  return (
    <section data-preset-pointer-surface>
      {withFullPreview ? (
        <div data-preset-drag-preview="true" style={{ width: 168, height: 220 }}>
          Full pedal artwork
        </div>
      ) : null}
      <button
        type="button"
        data-testid="source"
        onPointerDown={(event) => pointerDrag.beginDrag(
          event,
          drag,
          onTap,
          drawerCardIntent ? 'drawer-card' : thresholdIntent ? 'threshold' : 'immediate',
        )}
      >
        Loop 1
      </button>
      <div
        data-testid="target"
        data-preset-drop-bus={targetBus}
        data-preset-drop-index="2"
      />
      <output data-testid="active-target">
        {pointerDrag.activeDrag?.target
          ? pointerDrag.activeDrag.target.kind === 'hardware'
            ? `${pointerDrag.activeDrag.target.bus}:${pointerDrag.activeDrag.target.index}`
            : pointerDrag.activeDrag.target.kind === 'virtual-loop' ? `virtual-loop:${pointerDrag.activeDrag.target.loop}` : 'remove'
          : 'none'}
      </output>
      <output data-testid="blocked-target-count">
        {pointerDrag.activeDrag?.targets?.filter((target) => !target.allowed).length ?? 0}
      </output>
    </section>
  );
}

function targetRect(): DOMRect {
  return {
    x: 100,
    y: 100,
    top: 100,
    right: 200,
    bottom: 200,
    left: 100,
    width: 100,
    height: 100,
    toJSON: () => ({}),
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('usePresetPointerDrag', () => {
  it.each(['release', 'cancel', 'outside', 'allowed'])('reports a rejected drop only on release over a blocked target: %s', (outcome) => {
    const raf = installRafController();
    const onDrop = vi.fn();
    const onRejectedDrop = vi.fn();
    render(<Harness onDrop={onDrop} onRejectedDrop={onRejectedDrop} canDrop={() => outcome === 'allowed'} targetBus="B" />);
    const source = screen.getByTestId('source');
    vi.spyOn(screen.getByTestId('target'), 'getBoundingClientRect').mockReturnValue(targetRect());
    const pointer = { pointerId: 99, pointerType: 'touch', isPrimary: true, button: 0, clientX: 20, clientY: 150 };
    fireEvent.pointerDown(source, pointer);
    fireEvent.pointerMove(window, { ...pointer, clientX: 150 });
    raf.flush();
    expect(onRejectedDrop).not.toHaveBeenCalled();
    if (outcome === 'cancel') fireEvent.pointerCancel(window, pointer);
    else fireEvent.pointerUp(window, { ...pointer, clientX: outcome === 'outside' ? 300 : 150 });
    raf.flush();
    if (outcome === 'release') expect(onRejectedDrop).toHaveBeenCalledExactlyOnceWith(drag, { kind: 'hardware', bus: 'B', index: 2 });
    else expect(onRejectedDrop).not.toHaveBeenCalled();
    expect(onDrop).toHaveBeenCalledTimes(outcome === 'allowed' ? 1 : 0);
  });

  it('keeps placed-slot drags eligible for hardware reordering', () => {
    const slotDrag: PresetPointerDragItem = {
      kind: 'slot',
      sourceKey: 'slot:A:0',
      label: 'A1 · Drive',
      item: {
        id: 'drive',
        name: 'Drive',
        type: 'overdrive',
        color: '#16A34A',
        shape: 'rounded',
        loopId: 'L1',
        sourceBus: 'A',
        sourceIndex: 0,
      },
    };

    expect(physicalLoopIdForPresetDrag(slotDrag)).toBe('L1');
    expect(physicalLoopIdForPresetDrag({
      kind: 'drawer',
      sourceKey: 'drawer:L2',
      label: 'L2 · Empty',
      item: { loopId: 'L2', pedal: null },
    })).toBeNull();
  });

  it('opens a folder on tap but moves it on a horizontal drag without opening it', () => {
    const raf = installRafController();
    const onTap = vi.fn();
    const onDrop = vi.fn();
    render(<Harness onDrop={onDrop} onTap={onTap} thresholdIntent />);
    const source = screen.getByTestId('source');
    vi.spyOn(screen.getByTestId('target'), 'getBoundingClientRect').mockReturnValue(targetRect());
    const pointer = { pointerId: 1, pointerType: 'touch', isPrimary: true, button: 0, clientX: 20, clientY: 150 };
    fireEvent.pointerDown(source, pointer);
    fireEvent.pointerUp(window, pointer);
    expect(onTap).toHaveBeenCalledTimes(1);
    expect(onDrop).not.toHaveBeenCalled();
    fireEvent.pointerDown(source, pointer);
    fireEvent.pointerMove(window, { ...pointer, clientX: 150 });
    fireEvent.pointerUp(window, { ...pointer, clientX: 150 });
    raf.flush();
    expect(onDrop).toHaveBeenCalledTimes(1);
    expect(onTap).toHaveBeenCalledTimes(1);
  });

  it('uses the full source artwork as the pointer ghost and highlights a valid target', () => {
    const raf = installRafController();
    const onDrop = vi.fn();
    render(<Harness onDrop={onDrop} withFullPreview />);
    const source = screen.getByTestId('source');
    const preview = document.querySelector('[data-preset-drag-preview="true"]') as HTMLElement;
    const target = screen.getByTestId('target');
    vi.spyOn(preview, 'getBoundingClientRect').mockReturnValue({
      ...targetRect(),
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: 168,
      bottom: 220,
      width: 168,
      height: 220,
    });
    vi.spyOn(target, 'getBoundingClientRect').mockReturnValue(targetRect());

    fireEvent.pointerDown(source, {
      pointerId: 31,
      pointerType: 'touch',
      isPrimary: true,
      button: 0,
      clientX: 20,
      clientY: 20,
    });
    fireEvent.pointerMove(source, {
      pointerId: 31,
      pointerType: 'touch',
      isPrimary: true,
      clientX: 150,
      clientY: 150,
    });
    raf.flush();

    const ghost = document.querySelector('[data-preset-drag-ghost="true"]') as HTMLElement;
    expect(ghost).toBeTruthy();
    expect(ghost.textContent).toContain('Full pedal artwork');
    expect(ghost.textContent).not.toContain('Loop 1');
    expect(ghost.style.width).toBe('168px');
    expect(ghost.style.height).toBe('220px');
    expect(ghost.style.boxShadow).toContain('0 0 0 4px');
    expect(screen.getByTestId('active-target').textContent).toBe('A:2');

    fireEvent.pointerCancel(source, {
      pointerId: 31,
      pointerType: 'touch',
      isPrimary: true,
    });
  });

  it('publishes the legality of every cached routing target when a drag starts', () => {
    const raf = installRafController();
    const onDrop = vi.fn();
    render(<Harness onDrop={onDrop} canDrop={() => false} />);
    const source = screen.getByTestId('source');

    fireEvent.pointerDown(source, {
      pointerId: 32,
      pointerType: 'touch',
      isPrimary: true,
      button: 0,
      clientX: 20,
      clientY: 20,
    });

    expect(screen.getByTestId('blocked-target-count').textContent).toBe('1');

    fireEvent.pointerCancel(source, {
      pointerId: 32,
      pointerType: 'touch',
      isPrimary: true,
    });
    raf.flush();
  });

  it('caches target geometry, performs no mutation during motion, and drops once', () => {
    const raf = installRafController();
    const onDrop = vi.fn();
    const onDragEnd = vi.fn();
    render(<Harness onDrop={onDrop} onDragEnd={onDragEnd} />);
    const source = screen.getByTestId('source');
    const target = screen.getByTestId('target');
    const readRect = vi.spyOn(target, 'getBoundingClientRect').mockReturnValue(targetRect());

    fireEvent.pointerDown(source, {
      pointerId: 11,
      pointerType: 'touch',
      isPrimary: true,
      button: 0,
      clientX: 10,
      clientY: 10,
    });
    raf.flush();
    for (let index = 0; index < 50; index += 1) {
      fireEvent.pointerMove(source, {
        pointerId: 11,
        pointerType: 'touch',
        isPrimary: true,
        clientX: 120 + index,
        clientY: 150,
      });
    }
    expect(raf.pending()).toBe(1);
    raf.flush();

    expect(screen.getByTestId('active-target').textContent).toBe('A:2');
    expect(readRect).toHaveBeenCalledTimes(1);
    expect(onDrop).not.toHaveBeenCalled();

    fireEvent.pointerUp(source, {
      pointerId: 11,
      pointerType: 'touch',
      isPrimary: true,
      clientX: 150,
      clientY: 150,
    });
    expect(onDrop).not.toHaveBeenCalled();
    raf.flush();
    raf.flush();

    expect(onDrop).toHaveBeenCalledTimes(1);
    expect(onDrop).toHaveBeenCalledWith(drag, { kind: 'hardware', bus: 'A', index: 2 });
    expect(onDragEnd).toHaveBeenCalledTimes(1);
    expect(onDragEnd).toHaveBeenCalledWith('drop');
  });

  it('recognises virtual-loop folders as first-class drop targets', () => {
    const raf = installRafController();
    const onDrop = vi.fn();
    const virtualDrag: PresetPointerDragItem = {
      kind: 'virtual-library',
      sourceKey: 'virtual-library:delay',
      label: 'Virtual · Delay',
      pedal: {
        id: 'delay',
        name: 'Delay',
        type: 'delay',
        color: '#2563eb',
        shape: 'rounded',
      },
    };

    function VirtualHarness() {
      const pointerDrag = usePresetPointerDrag({ canDrop: () => true, onDrop });
      return (
        <section data-preset-pointer-surface>
          <button
            type="button"
            data-testid="virtual-source"
            onPointerDown={(event) => pointerDrag.beginDrag(event, virtualDrag)}
          >
            Delay
          </button>
          <div data-testid="virtual-target" data-preset-drop-virtual-loop="2" />
        </section>
      );
    }

    render(<VirtualHarness />);
    const source = screen.getByTestId('virtual-source');
    vi.spyOn(screen.getByTestId('virtual-target'), 'getBoundingClientRect').mockReturnValue(targetRect());

    fireEvent.pointerDown(source, {
      pointerId: 12,
      pointerType: 'touch',
      isPrimary: true,
      button: 0,
      clientX: 10,
      clientY: 10,
    });
    fireEvent.pointerMove(source, {
      pointerId: 12,
      pointerType: 'touch',
      isPrimary: true,
      clientX: 150,
      clientY: 150,
    });
    raf.flush();
    fireEvent.pointerUp(source, {
      pointerId: 12,
      pointerType: 'touch',
      isPrimary: true,
      clientX: 150,
      clientY: 150,
    });
    raf.flush();

    expect(onDrop).toHaveBeenCalledWith(virtualDrag, { kind: 'virtual-loop', loop: 2 });
  });

  it.each([
    { name: 'snaps from outside the outline', points: [[55, 150]], blocked: false, expected: 1 },
    { name: 'keeps the snap through edge jitter', points: [[55, 150], [30, 150]], blocked: false, expected: 1 },
    { name: 'releases a folder when moving away', points: [[55, 150], [10, 150]], blocked: false, expected: null },
    { name: 'chooses the nearest folder in overlapping snap areas', points: [[245, 150]], blocked: false, expected: 2 },
    { name: 'switches immediately on entering another folder', points: [[150, 150], [270, 150]], blocked: false, expected: 2 },
    { name: 'does not magnetise a blocked folder', points: [[55, 150]], blocked: true, expected: null },
    { name: 'does not drop inside a blocked folder', points: [[150, 150]], blocked: true, expected: null },
  ])('$name', ({ points, blocked, expected }) => {
    const raf = installRafController();
    const onDrop = vi.fn();
    const virtualDrag: PresetPointerDragItem = {
      kind: 'virtual-library', sourceKey: 'virtual:delay', label: 'Delay',
      pedal: { id: 'delay', name: 'Delay', type: 'delay', color: '#123456', shape: 'rounded' },
    };
    function Folders() {
      const sensor = usePresetPointerDrag({ onDrop, canDrop: () => !blocked });
      return <section data-preset-pointer-surface>
        <button data-testid="folder-source" onPointerDown={(event) => sensor.beginDrag(event, virtualDrag)}>Drag</button>
        <div data-testid="folder-1" data-preset-drop-virtual-loop="1" />
        <div data-testid="folder-2" data-preset-drop-virtual-loop="2" />
      </section>;
    }
    render(<Folders />);
    const firstRead = vi.spyOn(screen.getByTestId('folder-1'), 'getBoundingClientRect').mockReturnValue(targetRect());
    vi.spyOn(screen.getByTestId('folder-2'), 'getBoundingClientRect').mockReturnValue({ ...targetRect(), x: 260, left: 260, right: 360 });
    const pointer = { pointerId: 55, pointerType: 'touch', isPrimary: true, button: 0 };
    fireEvent.pointerDown(screen.getByTestId('folder-source'), { ...pointer, clientX: 150, clientY: 400 });
    for (const [clientX, clientY] of points) {
      fireEvent.pointerMove(window, { ...pointer, clientX, clientY });
      raf.flush();
    }
    const [clientX, clientY] = points[points.length - 1];
    fireEvent.pointerUp(window, { ...pointer, clientX, clientY });
    raf.flush();
    if (expected === null) expect(onDrop).not.toHaveBeenCalled();
    else {
      expect(onDrop).toHaveBeenCalledExactlyOnceWith(virtualDrag, { kind: 'virtual-loop', loop: expected });
    }
    expect(firstRead).toHaveBeenCalledTimes(1);
  });

  it('cancels without mutation and removes queued work when its view unmounts', () => {
    const raf = installRafController();
    const onDrop = vi.fn();
    const onDragEnd = vi.fn();
    const rendered = render(<Harness onDrop={onDrop} onDragEnd={onDragEnd} />);
    const source = screen.getByTestId('source');
    vi.spyOn(screen.getByTestId('target'), 'getBoundingClientRect').mockReturnValue(targetRect());

    fireEvent.pointerDown(source, {
      pointerId: 5,
      pointerType: 'touch',
      isPrimary: true,
      button: 0,
      clientX: 10,
      clientY: 10,
    });
    fireEvent.pointerMove(source, {
      pointerId: 5,
      pointerType: 'touch',
      isPrimary: true,
      clientX: 150,
      clientY: 150,
    });
    expect(raf.pending()).toBe(1);

    rendered.unmount();
    expect(raf.pending()).toBe(0);
    fireEvent.pointerUp(source, {
      pointerId: 5,
      pointerType: 'touch',
      isPrimary: true,
      clientX: 150,
      clientY: 150,
    });
    raf.flush();

    expect(onDrop).not.toHaveBeenCalled();
    expect(document.querySelector('[aria-hidden="true"]')).toBeNull();
  });

  it('cancels explicitly without applying the hovered target', () => {
    const raf = installRafController();
    const onDrop = vi.fn();
    const onDragEnd = vi.fn();
    render(<Harness onDrop={onDrop} onDragEnd={onDragEnd} />);
    const source = screen.getByTestId('source');
    vi.spyOn(screen.getByTestId('target'), 'getBoundingClientRect').mockReturnValue(targetRect());

    fireEvent.pointerDown(source, {
      pointerId: 9,
      pointerType: 'touch',
      isPrimary: true,
      button: 0,
      clientX: 10,
      clientY: 10,
    });
    fireEvent.pointerMove(source, {
      pointerId: 9,
      pointerType: 'touch',
      isPrimary: true,
      clientX: 150,
      clientY: 150,
    });
    raf.flush();
    fireEvent.pointerCancel(source, {
      pointerId: 9,
      pointerType: 'touch',
      isPrimary: true,
      clientX: 150,
      clientY: 150,
    });

    expect(onDrop).not.toHaveBeenCalled();
    expect(onDragEnd).toHaveBeenCalledTimes(1);
    expect(onDragEnd).toHaveBeenCalledWith('cancel');
  });

  it('leaves a horizontal drawer-card gesture available for scrolling', () => {
    const raf = installRafController();
    const onDrop = vi.fn();
    const onDragEnd = vi.fn();
    const onTap = vi.fn();
    render(
      <Harness
        onDrop={onDrop}
        onDragEnd={onDragEnd}
        drawerCardIntent
        onTap={onTap}
      />,
    );
    const source = screen.getByTestId('source');
    const geometry = vi.spyOn(screen.getByTestId('target'), 'getBoundingClientRect');

    fireEvent.pointerDown(source, {
      pointerId: 21,
      pointerType: 'touch',
      isPrimary: true,
      button: 0,
      clientX: 100,
      clientY: 100,
    });
    expect(document.querySelector('[data-preset-drag-ghost]')).toBeNull();
    expect(geometry).not.toHaveBeenCalled();
    fireEvent.pointerMove(source, {
      pointerId: 21,
      pointerType: 'touch',
      isPrimary: true,
      clientX: 150,
      clientY: 104,
    });
    fireEvent.pointerUp(source, {
      pointerId: 21,
      pointerType: 'touch',
      isPrimary: true,
      clientX: 150,
      clientY: 104,
    });
    raf.flush();

    expect(geometry).not.toHaveBeenCalled();
    expect(onDrop).not.toHaveBeenCalled();
    expect(onDragEnd).not.toHaveBeenCalled();
    expect(onTap).not.toHaveBeenCalled();
    expect(screen.getByTestId('active-target').textContent).toBe('none');
  });

  it('promotes an upward drawer-card gesture into drag-and-drop', () => {
    const raf = installRafController();
    const onDrop = vi.fn();
    const onDragEnd = vi.fn();
    render(<Harness onDrop={onDrop} onDragEnd={onDragEnd} drawerCardIntent />);
    const source = screen.getByTestId('source');
    vi.spyOn(screen.getByTestId('target'), 'getBoundingClientRect').mockReturnValue(targetRect());

    fireEvent.pointerDown(source, {
      pointerId: 22,
      pointerType: 'touch',
      isPrimary: true,
      button: 0,
      clientX: 150,
      clientY: 240,
    });
    fireEvent.pointerMove(source, {
      pointerId: 22,
      pointerType: 'touch',
      isPrimary: true,
      clientX: 150,
      clientY: 150,
    });
    raf.flush();
    expect(screen.getByTestId('active-target').textContent).toBe('A:2');

    fireEvent.pointerUp(source, {
      pointerId: 22,
      pointerType: 'touch',
      isPrimary: true,
      clientX: 150,
      clientY: 150,
    });
    raf.flush();

    expect(onDrop).toHaveBeenCalledOnce();
    expect(onDragEnd).toHaveBeenCalledWith('drop');
  });

  it('promotes a mostly-sideways upward diagonal drawer gesture immediately', () => {
    const raf = installRafController();
    const onDrop = vi.fn();
    render(<Harness onDrop={onDrop} drawerCardIntent />);
    const source = screen.getByTestId('source');
    vi.spyOn(screen.getByTestId('target'), 'getBoundingClientRect').mockReturnValue(targetRect());

    const pointer = {
      pointerId: 23,
      pointerType: 'touch',
      isPrimary: true,
      button: 0,
      clientX: 20,
      clientY: 210,
    };
    fireEvent.pointerDown(source, pointer);
    fireEvent.pointerMove(source, {
      ...pointer,
      clientX: 180,
      clientY: 150,
    });
    raf.flush();

    expect(document.querySelector('[data-preset-drag-ghost="true"]')).toBeTruthy();
    expect(screen.getByTestId('active-target').textContent).toBe('A:2');

    fireEvent.pointerCancel(source, {
      ...pointer,
      clientX: 180,
      clientY: 150,
    });
  });

  it('keeps a drawer pedal alive when crossing Path B without releasing it', () => {
    const raf = installRafController();
    const onDrop = vi.fn();
    const onDragEnd = vi.fn();
    render(
      <Harness
        onDrop={onDrop}
        onDragEnd={onDragEnd}
        drawerCardIntent
        targetBus="B"
      />,
    );
    const source = screen.getByTestId('source');
    const pointerSurface = source.closest('[data-preset-pointer-surface]') as HTMLElement;
    const capturePointer = vi.spyOn(pointerSurface, 'setPointerCapture');
    vi.spyOn(screen.getByTestId('target'), 'getBoundingClientRect').mockReturnValue(targetRect());

    fireEvent.pointerDown(source, {
      pointerId: 23,
      pointerType: 'touch',
      isPrimary: true,
      button: 0,
      clientX: 150,
      clientY: 240,
    });
    fireEvent.pointerMove(source, {
      pointerId: 23,
      pointerType: 'touch',
      isPrimary: true,
      clientX: 150,
      clientY: 150,
    });
    raf.flush();
    expect(screen.getByTestId('active-target').textContent).toBe('B:2');
    expect(capturePointer).toHaveBeenCalledWith(23);
    fireEvent.lostPointerCapture(pointerSurface, {
      pointerId: 23,
      pointerType: 'touch',
      isPrimary: true,
    });
    expect(document.querySelector('[data-preset-drag-ghost="true"]')).toBeTruthy();
    expect(screen.getByTestId('active-target').textContent).toBe('B:2');

    fireEvent.pointerMove(source, {
      pointerId: 23,
      pointerType: 'touch',
      isPrimary: true,
      clientX: 260,
      clientY: 70,
    });
    raf.flush();
    expect(screen.getByTestId('active-target').textContent).toBe('none');
    expect(document.querySelector('[data-preset-drag-ghost="true"]')).toBeTruthy();
    expect(onDrop).not.toHaveBeenCalled();

    fireEvent.pointerUp(source, {
      pointerId: 23,
      pointerType: 'touch',
      isPrimary: true,
      clientX: 260,
      clientY: 70,
    });
    raf.flush();
    expect(onDrop).not.toHaveBeenCalled();
    expect(onDragEnd).toHaveBeenCalledWith('cancel');
  });
});
