import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { usePrototypeLoopDrag } from '../../src/components/views/models/preset-editor/usePrototypeLoopDrag';
import { installRafController } from './rafController';

const pointer = { pointerId: 1, pointerType: 'touch', isPrimary: true, button: 0, clientX: 50, clientY: 50 };
const rect = (x: number, y: number, width: number, height: number) =>
  ({ x, y, left: x, top: y, right: x + width, bottom: y + height, width, height, toJSON: () => ({}) }) as DOMRect;

function setup(canMove = true) {
  const onDrop = vi.fn();
  const onTap = vi.fn();
  const onSwipe = vi.fn();
  const onStart = vi.fn();
  function Harness() {
    const { begin, drag } = usePrototypeLoopDrag(onDrop, canMove);
    return <>
      <div data-testid="block" data-prototype-chain="1" className="prototype-chain-bubble">
        <button data-testid="source" onPointerDown={(event) => begin(event, 1, onTap, onStart, onSwipe)}>Pedal artwork</button>
        <div className="prototype-folder-pages">Amp and cab controls</div>
      </div>
      <div data-testid="target" data-prototype-position="A-mid" />
      <output>{drag ? 'dragging' : 'idle'}</output>
    </>;
  }
  const rendered = render(<Harness />);
  const source = screen.getByTestId('source');
  vi.spyOn(source, 'getBoundingClientRect').mockReturnValue(rect(0, 0, 200, 100));
  vi.spyOn(screen.getByTestId('block'), 'getBoundingClientRect').mockReturnValue(rect(0, 0, 200, 140));
  vi.spyOn(screen.getByTestId('target'), 'getBoundingClientRect').mockReturnValue(rect(300, 0, 100, 150));
  return { ...rendered, source, onDrop, onTap, onSwipe, onStart };
}

let raf: ReturnType<typeof installRafController>;
beforeEach(() => { vi.useFakeTimers(); raf = installRafController(); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('virtual block gestures', () => {
  it('keeps looper positions fixed while allowing taps and preview swipes', () => {
    const { source, onDrop, onTap, onSwipe } = setup(false);
    fireEvent.pointerDown(source, pointer);
    fireEvent.pointerUp(window, pointer);
    expect(onTap).toHaveBeenCalledOnce();
    fireEvent.pointerDown(source, pointer);
    fireEvent.pointerMove(window, { ...pointer, clientX: 130 });
    fireEvent.pointerUp(window, { ...pointer, clientX: 130 });
    expect(onSwipe).toHaveBeenCalledExactlyOnceWith(-1);
    fireEvent.pointerDown(source, pointer);
    act(() => vi.advanceTimersByTime(500));
    fireEvent.pointerMove(window, { ...pointer, clientX: 350, clientY: 200 });
    fireEvent.pointerUp(window, { ...pointer, clientX: 350, clientY: 200 });
    expect(onDrop).not.toHaveBeenCalled();
    expect(onTap).toHaveBeenCalledOnce();
    expect(document.querySelector('.prototype-drag-ghost')).toBeNull();
  });

  it('snaps its full ghost to a nearby insertion point and drops there from outside the cell', () => {
    const { source, onDrop } = setup();
    fireEvent.pointerDown(source, { ...pointer, pointerType: 'mouse' });
    fireEvent.pointerMove(window, { ...pointer, clientX: 270 });
    const ghost = document.querySelector('.prototype-drag-ghost') as HTMLElement;
    expect(ghost.style.transform).toBe('translate3d(250px, 5px, 0)');
    expect(onDrop).not.toHaveBeenCalled();
    // Stay attached beyond the pickup radius, then release when far enough away.
    fireEvent.pointerMove(window, { ...pointer, clientX: 230 });
    raf.flush();
    expect(ghost.style.transform).toBe('translate3d(250px, 5px, 0)');
    fireEvent.pointerMove(window, { ...pointer, clientX: 220 });
    raf.flush();
    expect(ghost.style.transform).toBe('translate3d(170px, 0px, 0)');
    fireEvent.pointerMove(window, { ...pointer, clientX: 270 });
    raf.flush();
    fireEvent.pointerUp(window, { ...pointer, clientX: 270 });
    expect(onDrop).toHaveBeenCalledExactlyOnceWith(1, 'A-mid');
  });

  it('does not snap to an occupied insertion point', () => {
    const { source, onDrop } = setup();
    screen.getByTestId('target').setAttribute('data-prototype-chain', '2');
    fireEvent.pointerDown(source, { ...pointer, pointerType: 'mouse' });
    fireEvent.pointerMove(window, { ...pointer, clientX: 350 });
    expect((document.querySelector('.prototype-drag-ghost') as HTMLElement).style.transform).toBe('translate3d(300px, 0px, 0)');
    fireEvent.pointerUp(window, { ...pointer, clientX: 350 });
    expect(onDrop).not.toHaveBeenCalled();
  });

  it.each([1, -1])('keeps quick horizontal swipes as page previews past the block edge (%s)', (direction) => {
    const { source, onSwipe, onDrop, onTap } = setup();
    fireEvent.pointerDown(source, pointer);
    fireEvent.pointerMove(window, { ...pointer, clientX: 50 + direction * 80, clientY: 53 });
    act(() => vi.advanceTimersByTime(100));
    fireEvent.pointerUp(window, { ...pointer, clientX: 50 + direction * 300, clientY: 60 });
    expect(onSwipe).toHaveBeenCalledExactlyOnceWith(-direction);
    expect(onDrop).not.toHaveBeenCalled();
    expect(onTap).not.toHaveBeenCalled();
    expect(document.querySelector('.prototype-drag-ghost')).toBeNull();
  });

  it('picks up during horizontal movement without an initial hold or vertical lift, with a full block ghost', () => {
    const { source, onSwipe, onDrop, onTap, onStart } = setup();
    fireEvent.pointerDown(source, pointer);
    fireEvent.pointerMove(window, { ...pointer, clientX: 90 });
    act(() => vi.advanceTimersByTime(150));
    fireEvent.pointerMove(window, { ...pointer, clientX: 150 });
    act(() => vi.advanceTimersByTime(100));
    expect(screen.getByText('dragging')).toBeTruthy();
    const ghost = document.querySelector('.prototype-drag-ghost') as HTMLElement;
    expect(ghost.textContent).toContain('Pedal artwork');
    expect(ghost.querySelector('.prototype-folder-pages')).toBeTruthy();
    expect(ghost.style.width).toBe('200px');
    expect(ghost.style.height).toBe('140px');
    expect(ghost.style.transform).toBe('translate3d(100px, 0px, 0)');
    expect(ghost.querySelector('[data-prototype-chain], [data-prototype-position]')).toBeNull();
    fireEvent.pointerUp(window, { ...pointer, clientX: 350 });
    expect(onDrop).toHaveBeenCalledExactlyOnceWith(1, 'A-mid');
    expect(onStart).toHaveBeenCalledTimes(1);
    expect(onSwipe).not.toHaveBeenCalled();
    expect(onTap).not.toHaveBeenCalled();
    expect(document.querySelector('.prototype-drag-ghost')).toBeNull();
  });

  it.each([[-20, -10], [20, -10], [-20, 10], [20, 10], [0, 20]])('picks up diagonally or vertically without a hold (%s, %s)', (dx, dy) => {
    const { source, onSwipe, onDrop } = setup();
    fireEvent.pointerDown(source, pointer);
    fireEvent.pointerMove(window, { ...pointer, clientX: 50 + dx, clientY: 50 + dy });
    expect(screen.getByText('dragging')).toBeTruthy();
    fireEvent.pointerUp(window, { ...pointer, clientX: 350 });
    expect(onDrop).toHaveBeenCalledExactlyOnceWith(1, 'A-mid');
    expect(onSwipe).not.toHaveBeenCalled();
  });

  it('allows a horizontal start to become a diagonal drag before release', () => {
    const { source, onSwipe, onDrop } = setup();
    fireEvent.pointerDown(source, pointer);
    fireEvent.pointerMove(window, { ...pointer, clientX: 65 });
    fireEvent.pointerMove(window, { ...pointer, clientX: 90, clientY: 75 });
    expect(screen.getByText('dragging')).toBeTruthy();
    fireEvent.pointerUp(window, { ...pointer, clientX: 350 });
    expect(onDrop).toHaveBeenCalledOnce();
    expect(onSwipe).not.toHaveBeenCalled();
  });

  it('picks up a horizontal mouse drag immediately', () => {
    const { source, onDrop, onSwipe } = setup();
    const mouse = { ...pointer, pointerType: 'mouse' };
    fireEvent.pointerDown(source, mouse);
    fireEvent.pointerMove(window, { ...mouse, clientX: 80 });
    expect(screen.getByText('dragging')).toBeTruthy();
    fireEvent.pointerUp(window, { ...mouse, clientX: 350 });
    expect(onDrop).toHaveBeenCalledOnce();
    expect(onSwipe).not.toHaveBeenCalled();
  });

  it.each(['cancel', 'escape', 'blur', 'unmount'])('cleans up the ghost and timer on %s', (reason) => {
    const { source, unmount, onDrop, onTap, onSwipe } = setup();
    fireEvent.pointerDown(source, pointer);
    act(() => vi.advanceTimersByTime(250));
    expect(document.querySelector('.prototype-drag-ghost')).toBeTruthy();
    if (reason === 'cancel') fireEvent.pointerCancel(window, pointer);
    if (reason === 'escape') fireEvent.keyDown(window, { key: 'Escape' });
    if (reason === 'blur') fireEvent.blur(window);
    if (reason === 'unmount') unmount();
    act(() => vi.advanceTimersByTime(500));
    fireEvent.pointerUp(window, { ...pointer, clientX: 350 });
    expect(document.querySelector('.prototype-drag-ghost')).toBeNull();
    expect(onDrop).not.toHaveBeenCalled();
    expect(onTap).not.toHaveBeenCalled();
    expect(onSwipe).not.toHaveBeenCalled();
  });

  it('preserves taps with small finger jitter', () => {
    const { source, onTap, onSwipe, onDrop } = setup();
    fireEvent.pointerDown(source, pointer);
    fireEvent.pointerMove(window, { ...pointer, clientX: 53, clientY: 52 });
    fireEvent.pointerUp(window, { ...pointer, clientX: 53, clientY: 52 });
    expect(onTap).toHaveBeenCalledOnce();
    expect(onSwipe).not.toHaveBeenCalled();
    expect(onDrop).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(500));
    expect(document.querySelector('.prototype-drag-ghost')).toBeNull();
  });
});
