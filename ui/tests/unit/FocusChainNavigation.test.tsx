import { fireEvent, render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { FocusMode } from '../../src/components/views/FocusMode';

const pointer = { pointerId: 1, pointerType: 'touch', isPrimary: true, button: 0, clientX: 300, clientY: 200 };
function swipe(target: Element, dx: number, dy = 0, cancelled = false) {
  fireEvent.pointerDown(target, pointer);
  fireEvent.pointerMove(target, { ...pointer, clientX: pointer.clientX + dx, clientY: pointer.clientY + dy });
  const end = { ...pointer, clientX: pointer.clientX + dx, clientY: pointer.clientY + dy };
  if (cancelled) fireEvent.pointerCancel(target, end);
  else fireEvent.pointerUp(target, end);
}

function setup({ swipeBody = true, previous = 'Previous', next = 'Next' }: { swipeBody?: boolean; previous?: string; next?: string } = {}) {
  const onNavigate = vi.fn();
  const view = render(<FocusMode title="Effect" channel="left" metersEnabled={false} swipeBody={swipeBody}
    chainNavigation={{ previous, next, position: 1, total: 3, onNavigate }}>
    <div data-testid="artwork">Artwork</div>
    <button>Parameter button</button><div role="slider" aria-label="Gain">Gain</div>
    <div data-no-swipe data-testid="expression">Expression Assignment</div>
  </FocusMode>);
  return { ...view, onNavigate };
}

describe('focus chain gestures', () => {
  it('navigates once from the artwork or title, preserving direction', () => {
    const view = setup();
    swipe(view.getByTestId('artwork'), -120);
    expect(view.onNavigate.mock.calls).toEqual([[1]]);
    swipe(view.getByRole('heading', { name: 'Effect' }), 120);
    expect(view.onNavigate.mock.calls).toEqual([[1], [-1]]);
  });

  it('ignores short, vertical, cancelled and control-origin gestures', () => {
    const view = setup();
    swipe(view.getByTestId('artwork'), -40);
    swipe(view.getByTestId('artwork'), 30, 120);
    swipe(view.getByTestId('artwork'), -120, 0, true);
    for (const control of [view.getByRole('slider'), view.getByRole('button', { name: 'Parameter button' }), view.getByTestId('expression')]) swipe(control, -150);
    expect(view.onNavigate).not.toHaveBeenCalled();
  });

  it('restricts specialized editors to navbar navigation and stops at chain endpoints', () => {
    const view = setup({ swipeBody: false, previous: '' });
    swipe(view.getByTestId('artwork'), -120);
    expect(view.onNavigate).not.toHaveBeenCalled();
    expect(view.getByRole('button', { name: 'Previous effect' }).hasAttribute('disabled')).toBe(true);
    swipe(view.getByRole('heading', { name: 'Effect' }), 120);
    expect(view.onNavigate).not.toHaveBeenCalled();
    swipe(view.getByRole('heading', { name: 'Effect' }), -120);
    expect(view.onNavigate).toHaveBeenCalledExactlyOnceWith(1);
  });

  it('retains a touch swipe while implicit pointer capture transfers from a descendant', () => {
    const view = setup();
    const art = view.getByTestId('artwork');
    fireEvent.pointerDown(art, pointer);
    fireEvent.pointerMove(art, { ...pointer, clientX: 180 });
    fireEvent.lostPointerCapture(art, pointer);
    fireEvent.pointerUp(art, { ...pointer, clientX: 180 });
    expect(view.onNavigate).toHaveBeenCalledExactlyOnceWith(1);
  });

  it('cancels navigation when a second touch joins the gesture', () => {
    const view = setup();
    const art = view.getByTestId('artwork');
    fireEvent.pointerDown(art, pointer);
    fireEvent.pointerMove(art, { ...pointer, clientX: 180 });
    fireEvent.pointerDown(art, { ...pointer, pointerId: 2, isPrimary: false });
    fireEvent.pointerUp(art, { ...pointer, clientX: 180 });
    expect(view.onNavigate).not.toHaveBeenCalled();
  });

  it('does not wrap forward beyond the final chain entry', () => {
    const view = setup({ next: '' });
    expect(view.getByRole('button', { name: 'Next effect' }).hasAttribute('disabled')).toBe(true);
    swipe(view.getByTestId('artwork'), -150);
    expect(view.onNavigate).not.toHaveBeenCalled();
  });
});
