import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { FootswitchHintsContext } from '../../src/lib/footswitchHints';
import { FootswitchHintOverlay, useFootswitchNavigation } from '../../src/lib/footswitchNavigation';

const labels: [string, string, string, string, string] = ['Up', 'Down', 'Left', 'Select', 'Right'];

function ActiveReminder({ active = true }: { active?: boolean }) {
  const nav = useFootswitchNavigation({ active, items: [{ id: 'item', row: 0, col: 0 }] });
  return <FootswitchHintOverlay labels={nav.labels} visible={nav.labelsVisible} />;
}

function Reminders({ mode, active = true }: { mode: 'none' | 'current' | 'all'; active?: boolean }) {
  return <FootswitchHintsContext.Provider value={{ enabled: mode !== 'none', alwaysOn: mode === 'all', useLaunchpadColors: true }}>
    <ActiveReminder active={active} />
  </FootswitchHintsContext.Provider>;
}

describe('footswitch reminders', () => {
  it('applies the indicator preference to active reminders', () => {
    const view = render(<Reminders mode="current" />);
    expect(screen.queryByText('Up')).toBeNull();
    fireEvent.keyDown(window, { key: '1' });
    expect(screen.getByText('Up')).toBeTruthy();
    view.rerender(<Reminders mode="none" />);
    expect(screen.queryByText('Up')).toBeNull();
    view.rerender(<Reminders mode="all" active={false} />);
    expect(screen.queryByText('Up')).toBeNull();
    view.rerender(<Reminders mode="all" />);
    expect(screen.getByText('Up')).toBeTruthy();
  });

  it('uses Launchpad colours in fine mode as well as navigation mode', () => {
    const { container, rerender } = render(<FootswitchHintOverlay labels={labels} visible fineMode expressionPedal={1} />);
    const dots = container.querySelectorAll('[style*="background-color"]');
    expect(Array.from(dots, (dot) => (dot as HTMLElement).style.backgroundColor)).toEqual([
      'rgb(230, 57, 70)', 'rgb(241, 80, 37)', 'rgb(0, 196, 110)', 'rgb(14, 165, 233)', 'rgb(255, 0, 255)',
    ]);
    rerender(<FootswitchHintOverlay labels={labels} visible={false} />);
    expect(container.querySelector('[data-footswitch-hints]')).toBeNull();
  });
});
