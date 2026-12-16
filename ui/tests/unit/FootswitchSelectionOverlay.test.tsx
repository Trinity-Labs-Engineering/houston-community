import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { FootswitchSelectionOverlay } from '../../src/lib/footswitchNavigation';

describe('persistent control expression badges', () => {
  it('keeps the original selected-only behavior unless persistence is requested', () => {
    const view = render(<FootswitchSelectionOverlay selected={false} fineMode={false} expressionPedal={1} />);
    expect(view.container.firstChild).toBeNull();
  });

  it('retains each saved badge when selection moves and outlines only the selected control', () => {
    const controls = (firstSelected: boolean) => <>
      <div data-testid="first"><FootswitchSelectionOverlay selected={firstSelected} fineMode persistExpressionBadge expressionPedal={1} /></div>
      <div data-testid="second"><FootswitchSelectionOverlay selected={!firstSelected} fineMode persistExpressionBadge expressionPedal={2} /></div>
    </>;
    const view = render(controls(true));
    view.rerender(controls(false));
    const first = view.getByTestId('first').querySelector<HTMLElement>('[data-expression-pedal="1"]')!;
    const second = view.getByTestId('second').querySelector<HTMLElement>('[data-expression-pedal="2"]')!;
    expect(first.getAttribute('data-footswitch-selection-overlay')).toBe('assignment');
    expect(first.style.borderWidth).toBe('0px');
    expect(first.style.boxShadow).toBe('none');
    expect(first.textContent).toBe('1');
    expect(second.getAttribute('data-footswitch-selection-overlay')).toBe('selected');
    expect(second.style.borderWidth).toBe('2px');
    expect(second.textContent).toBe('2');
  });

  it('removes a persisted badge when its assignment is cleared', () => {
    const view = render(<FootswitchSelectionOverlay selected={false} fineMode={false} persistExpressionBadge expressionPedal={2} />);
    expect(view.container.querySelector('[data-expression-pedal="2"]')).toBeTruthy();
    view.rerender(<FootswitchSelectionOverlay selected={false} fineMode={false} persistExpressionBadge expressionPedal={null} />);
    expect(view.container.firstChild).toBeNull();
  });
});
