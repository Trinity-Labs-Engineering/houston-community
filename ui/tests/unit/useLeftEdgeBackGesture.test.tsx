import { fireEvent, render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useLeftEdgeBackGesture } from '../../src/lib/useLeftEdgeBackGesture';

function Harness({ onBack, enabled = true }: { onBack: () => void; enabled?: boolean }) {
  useLeftEdgeBackGesture();
  return <>
    {enabled && <button data-page-back onClick={onBack}>Back</button>}
    <div data-testid="content" onPointerDown={() => {}} />
  </>;
}

const touch = { pointerId: 1, pointerType: 'touch', isPrimary: true, clientX: 8, clientY: 200 };

function swipe(target: Element, start = {}, end = {}) {
  fireEvent.pointerDown(target, { ...touch, ...start });
  fireEvent.pointerMove(target, { ...touch, clientX: 100, ...end });
  fireEvent.pointerUp(target, { ...touch, clientX: 100, ...end });
}

describe('left-edge back navigation', () => {
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      left: 0, top: 0, right: 80, bottom: 80, width: 80, height: 80, x: 0, y: 0, toJSON() {},
    });
    Object.defineProperty(document, 'elementFromPoint', {
      configurable: true,
      value: vi.fn(() => document.querySelector('button[data-page-back]')),
    });
  });

  it('activates the existing back handler exactly once on release', () => {
    const onBack = vi.fn();
    const { getByTestId } = render(<Harness onBack={onBack} />);
    const content = getByTestId('content');
    const drag = vi.fn();
    content.addEventListener('pointerdown', drag);
    fireEvent.pointerDown(content, touch);
    fireEvent.pointerMove(content, { ...touch, clientX: 100 });
    expect(onBack).not.toHaveBeenCalled();
    fireEvent.pointerUp(content, { ...touch, clientX: 100 });
    fireEvent.pointerUp(content, { ...touch, clientX: 100 });
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(drag).not.toHaveBeenCalled();
  });

  it.each([
    ['away from the edge', { clientX: 60 }, { clientX: 160 }],
    ['a short drag', {}, { clientX: 30 }],
    ['a leftward drag', {}, { clientX: -80 }],
    ['a vertical drag', {}, { clientX: 30, clientY: 310 }],
    ['a diagonal drag', {}, { clientX: 100, clientY: 270 }],
    ['a mouse drag', { pointerType: 'mouse' }, { pointerType: 'mouse' }],
    ['a secondary touch', { isPrimary: false }, { isPrimary: false }],
  ])('ignores %s', (_name, start, end) => {
    const onBack = vi.fn();
    const { getByTestId } = render(<Harness onBack={onBack} />);
    swipe(getByTestId('content'), start, end);
    expect(onBack).not.toHaveBeenCalled();
  });

  it('does nothing on a page without a back button', () => {
    const onBack = vi.fn();
    const { getByTestId } = render(<Harness onBack={onBack} enabled={false} />);
    const content = getByTestId('content');
    const drag = vi.fn();
    content.addEventListener('pointerdown', drag);
    swipe(content);
    expect(onBack).not.toHaveBeenCalled();
    expect(drag).toHaveBeenCalledOnce();
  });

  it('prevents native scrolling only for an accepted edge touch', () => {
    const { getByTestId } = render(<Harness onBack={vi.fn()} />);
    const content = getByTestId('content');
    fireEvent.pointerDown(content, touch);
    expect(fireEvent.touchStart(content)).toBe(false);
    fireEvent.pointerUp(content, touch);
    fireEvent.pointerDown(content, { ...touch, clientX: 100 });
    expect(fireEvent.touchStart(content)).toBe(true);
  });

  it.each(['button', 'input', '[data-no-swipe]'])('leaves %s interactions alone', (selector) => {
    const onBack = vi.fn();
    const { container } = render(<><Harness onBack={onBack} /><input /><div data-no-swipe="true" /></>);
    const control = container.querySelector(selector)!;
    const down = vi.fn();
    control.addEventListener('pointerdown', down);
    swipe(control);
    expect(down).toHaveBeenCalledOnce();
    expect(onBack).not.toHaveBeenCalled();
  });

  it('cancels on pointer cancellation, multiple touches, or an initially vertical movement', () => {
    const onBack = vi.fn();
    const { getByTestId } = render(<Harness onBack={onBack} />);
    const content = getByTestId('content');
    fireEvent.pointerDown(content, touch);
    fireEvent.pointerCancel(content, { ...touch, clientX: 100 });
    fireEvent.pointerDown(content, touch);
    fireEvent.pointerDown(content, { ...touch, pointerId: 2, isPrimary: false });
    fireEvent.pointerUp(content, { ...touch, clientX: 100 });
    fireEvent.pointerDown(content, touch);
    fireEvent.pointerMove(content, { ...touch, clientY: 230 });
    fireEvent.pointerUp(content, { ...touch, clientX: 100 });
    expect(onBack).not.toHaveBeenCalled();
  });

  it.each(['disabled', 'hidden', 'covered', 'removed'])('ignores a back button that becomes %s', (state) => {
    const onBack = vi.fn();
    const { getByTestId, getByRole, rerender } = render(<Harness onBack={onBack} />);
    const content = getByTestId('content');
    const button = getByRole('button') as HTMLButtonElement;
    fireEvent.pointerDown(content, touch);
    if (state === 'disabled') button.disabled = true;
    if (state === 'hidden') button.hidden = true;
    if (state === 'covered') vi.mocked(document.elementFromPoint).mockReturnValue(content);
    if (state === 'removed') rerender(<Harness onBack={onBack} enabled={false} />);
    fireEvent.pointerUp(content, { ...touch, clientX: 100 });
    expect(onBack).not.toHaveBeenCalled();
  });

  it('uses the visible nested editor back button instead of its covered parent', () => {
    const parentBack = vi.fn();
    const nestedBack = vi.fn();
    const { getByTestId, getByText } = render(<>
      <Harness onBack={parentBack} />
      <button data-page-back onClick={nestedBack}>Nested back</button>
    </>);
    vi.mocked(document.elementFromPoint).mockReturnValue(getByText('Nested back'));
    swipe(getByTestId('content'));
    expect(nestedBack).toHaveBeenCalledOnce();
    expect(parentBack).not.toHaveBeenCalled();
  });

  it('removes listeners on unmount', () => {
    const onBack = vi.fn();
    const { unmount } = render(<Harness onBack={onBack} />);
    unmount();
    const down = vi.fn();
    const { getByTestId } = render(<>
      <button data-page-back onClick={onBack}>Back</button>
      <div data-testid="content" onPointerDown={down} />
    </>);
    swipe(getByTestId('content'));
    expect(onBack).not.toHaveBeenCalled();
    expect(down).toHaveBeenCalledOnce();
  });
});
