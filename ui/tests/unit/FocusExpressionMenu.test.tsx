import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FocusExpressionMenu } from '../../src/components/views/models/virtual-stack/FocusExpressionMenu';
import {
  FOCUS_EXPRESSION_MENU_POSITION_KEY, clampExpressionMenuPosition,
  loadExpressionMenuPosition, saveExpressionMenuPosition,
} from '../../src/lib/focusExpressionMenuPosition';

let contentHeight = 400;
const observers = new Set<() => void>();
const stored = () => JSON.parse(localStorage.getItem(FOCUS_EXPRESSION_MENU_POSITION_KEY)!);
const menu = () => document.querySelector('[data-focus-expression-menu]') as HTMLElement;
const position = () => ({ x: Number.parseFloat(menu().style.left), y: Number.parseFloat(menu().style.top) });
const handle = () => screen.getByRole('button', { name: 'Move expression menu' });
const contact = (pointerId = 11) => ({ pointerId, pointerType: 'touch', isPrimary: true, button: 0,
  clientX: position().x + 40, clientY: position().y + 40 });
const emitSizeChange = () => act(() => observers.forEach(callback => callback()));

beforeEach(() => {
  saveExpressionMenuPosition({ x: 0, y: 0 });
  localStorage.removeItem(FOCUS_EXPRESSION_MENU_POSITION_KEY);
  loadExpressionMenuPosition();
  document.documentElement.style.removeProperty('--osk-safe-area');
  contentHeight = 400;
  observers.clear();
  vi.stubGlobal('innerWidth', 1560);
  vi.stubGlobal('innerHeight', 720);
  vi.stubGlobal('visualViewport', undefined);
  vi.stubGlobal('ResizeObserver', class {
    constructor(private callback: () => void) {}
    observe() { observers.add(this.callback); }
    disconnect() { observers.delete(this.callback); }
  });
  const original = HTMLElement.prototype.getBoundingClientRect;
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function () {
    if (!this.hasAttribute('data-focus-expression-menu')) return original.call(this);
    return { x: Number.parseFloat(this.style.left), y: Number.parseFloat(this.style.top),
      width: Number.parseFloat(this.style.width), height: Math.min(contentHeight, Number.parseFloat(this.style.maxHeight)) } as DOMRect;
  });
});

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('Floating expression menus', () => {
  it('portals only the menu into the body and isolates control gestures from the focus page', () => {
    const parentPointer = vi.fn(); const parentKey = vi.fn(); const contentPointer = vi.fn(); const contentKey = vi.fn();
    const { container } = render(<div onPointerDown={parentPointer} onPointerMove={parentPointer} onTouchStart={parentPointer} onTouchMove={parentPointer} onKeyDown={parentKey}>
      <FocusExpressionMenu id="test-expression" aria-label="Effect expression controls">
        <input aria-label="Parameter range" onPointerMove={contentPointer} onKeyDown={contentKey} />
      </FocusExpressionMenu>
    </div>);
    expect(menu().parentElement).toBe(document.body);
    expect(container.querySelector('[data-focus-expression-menu]')).toBeNull();
    expect(menu().id).toBe('test-expression');
    expect(menu().getAttribute('aria-label')).toBe('Effect expression controls');
    expect(menu().style.position).toBe('fixed');
    const before = position();
    const control = screen.getByRole('textbox', { name: 'Parameter range' });
    fireEvent.pointerDown(control, contact());
    fireEvent.pointerMove(control, { ...contact(), clientX: 500 });
    fireEvent.pointerUp(control, contact());
    fireEvent.touchStart(control);
    fireEvent.touchMove(control);
    fireEvent.keyDown(control, { key: 'ArrowRight' });
    expect(position()).toEqual(before);
    expect(localStorage.getItem(FOCUS_EXPRESSION_MENU_POSITION_KEY)).toBeNull();
    expect(contentPointer).toHaveBeenCalledOnce();
    expect(contentKey).toHaveBeenCalledOnce();
    expect(parentPointer).not.toHaveBeenCalled();
    expect(parentKey).not.toHaveBeenCalled();
  });

  it('uses page defaults only until a completed drag, then restores the same position on another page', () => {
    const first = render(<FocusExpressionMenu side="right"><div>Compressor</div></FocusExpressionMenu>);
    expect(position()).toEqual({ x: 1146, y: 160 });
    const pointer = contact();
    fireEvent.pointerDown(handle(), pointer);
    const destination = { ...pointer, clientX: pointer.clientX + 20 - 1146, clientY: pointer.clientY - 160 };
    fireEvent.pointerMove(handle(), destination);
    expect(position()).toEqual({ x: 20, y: 0 });
    expect(localStorage.getItem(FOCUS_EXPRESSION_MENU_POSITION_KEY)).toBeNull();
    fireEvent.pointerUp(handle(), destination);
    expect(stored()).toEqual({ x: 20, y: 0 });
    first.unmount();
    render(<FocusExpressionMenu side="left"><div>Amplifier</div></FocusExpressionMenu>);
    expect(position()).toEqual({ x: 20, y: 0 });
  });

  it.each(['pointerCancel', 'lostPointerCapture', 'blur', 'windowBlur'] as const)('restores the remembered position and releases capture on %s', eventName => {
    saveExpressionMenuPosition({ x: 300, y: 150 });
    render(<FocusExpressionMenu><div>Pedal</div></FocusExpressionMenu>);
    const pointer = contact();
    fireEvent.pointerDown(handle(), pointer);
    fireEvent.pointerMove(handle(), { ...pointer, clientX: pointer.clientX + 200, clientY: pointer.clientY + 90 });
    expect(position()).toEqual({ x: 500, y: 240 });
    if (eventName === 'windowBlur') fireEvent(window, new Event('blur'));
    else fireEvent[eventName](handle(), pointer);
    expect(position()).toEqual({ x: 300, y: 150 });
    expect(stored()).toEqual({ x: 300, y: 150 });
    expect(handle().hasPointerCapture(pointer.pointerId)).toBe(false);
  });

  it('clamps completed drags at the full viewport edges, including both navbar areas', () => {
    render(<FocusExpressionMenu><div>Pedal</div></FocusExpressionMenu>);
    let pointer = contact();
    fireEvent.pointerDown(handle(), pointer);
    fireEvent.pointerUp(handle(), { ...pointer, clientX: -1000, clientY: -1000 });
    expect(position()).toEqual({ x: 0, y: 0 });
    pointer = contact(12);
    fireEvent.pointerDown(handle(), pointer);
    fireEvent.pointerUp(handle(), { ...pointer, clientX: 10000, clientY: 10000 });
    expect(position()).toEqual({ x: 1170, y: 320 });
    expect(stored()).toEqual({ x: 1170, y: 320 });
  });

  it('keeps a preferred location through resize and content growth without rewriting it', () => {
    contentHeight = 120;
    saveExpressionMenuPosition({ x: 1100, y: 550 });
    render(<FocusExpressionMenu><div>Pedal</div></FocusExpressionMenu>);
    expect(position()).toEqual({ x: 1100, y: 550 });
    contentHeight = 460;
    emitSizeChange();
    expect(position()).toEqual({ x: 1100, y: 260 });
    vi.stubGlobal('innerWidth', 800); vi.stubGlobal('innerHeight', 480);
    fireEvent(window, new Event('resize'));
    expect(position()).toEqual({ x: 410, y: 20 });
    expect(stored()).toEqual({ x: 1100, y: 550 });
    contentHeight = 120;
    vi.stubGlobal('innerWidth', 1560); vi.stubGlobal('innerHeight', 720);
    fireEvent(window, new Event('resize'));
    expect(position()).toEqual({ x: 1100, y: 550 });
    expect(stored()).toEqual({ x: 1100, y: 550 });
  });

  it('keeps the whole menu above the keyboard and restores its preferred position when it closes', async () => {
    saveExpressionMenuPosition({ x: 600, y: 250 });
    render(<FocusExpressionMenu><div>Pedal</div></FocusExpressionMenu>);
    document.documentElement.style.setProperty('--osk-safe-area', '300px');
    await waitFor(() => expect(position()).toEqual({ x: 600, y: 20 }));
    expect(menu().style.maxHeight).toBe('404px');
    expect(stored()).toEqual({ x: 600, y: 250 });
    document.documentElement.style.setProperty('--osk-safe-area', '0px');
    await waitFor(() => expect(position()).toEqual({ x: 600, y: 250 }));
  });

  it('supports keyboard movement without bubbling into effect navigation', () => {
    const parent = vi.fn();
    saveExpressionMenuPosition({ x: 300, y: 150 });
    render(<div onKeyDown={parent}><FocusExpressionMenu>Pedal</FocusExpressionMenu></div>);
    fireEvent.keyDown(handle(), { key: 'ArrowRight' });
    fireEvent.keyDown(handle(), { key: 'ArrowUp', shiftKey: true });
    expect(position()).toEqual({ x: 316, y: 86 });
    expect(stored()).toEqual({ x: 316, y: 86 });
    expect(parent).not.toHaveBeenCalled();
  });

  it('ignores malformed stored coordinates and works when browser storage is blocked', () => {
    localStorage.setItem(FOCUS_EXPRESSION_MENU_POSITION_KEY, '{invalid');
    const first = render(<FocusExpressionMenu>Pedal</FocusExpressionMenu>);
    expect(position()).toEqual({ x: 24, y: 160 });
    first.unmount();
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('Unavailable'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('Unavailable'); });
    saveExpressionMenuPosition({ x: 300, y: 150 });
    render(<FocusExpressionMenu>Cabinet</FocusExpressionMenu>);
    expect(position()).toEqual({ x: 300, y: 150 });
    fireEvent.keyDown(handle(), { key: 'ArrowRight' });
    expect(position()).toEqual({ x: 316, y: 150 });
    expect(loadExpressionMenuPosition()).toEqual({ x: 316, y: 150 });
  });

  it('always leaves the handle origin reachable when content exceeds the visible viewport', () => {
    expect(clampExpressionMenuPosition({ x: 2000, y: 2000 }, { width: 390, height: 700 },
      { x: 0, y: 0, width: 320, height: 240 })).toEqual({ x: 0, y: 0 });
  });

  it('preserves the latest session position when storage reads work but writes fail', () => {
    saveExpressionMenuPosition({ x: 100, y: 100 });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('Quota exceeded'); });
    const first = render(<FocusExpressionMenu>Pedal</FocusExpressionMenu>);
    fireEvent.keyDown(handle(), { key: 'ArrowRight' });
    expect(position()).toEqual({ x: 116, y: 100 });
    expect(stored()).toEqual({ x: 100, y: 100 });
    first.unmount();
    render(<FocusExpressionMenu side="right">Compressor</FocusExpressionMenu>);
    expect(position()).toEqual({ x: 116, y: 100 });
  });
});
