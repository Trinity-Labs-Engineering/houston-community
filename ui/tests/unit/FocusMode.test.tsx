import { fireEvent, render, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../src/lib/houstonApi', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../src/lib/houstonApi')>(),
  connectHoustonApi: vi.fn(async () => null),
}));

import { FocusMode } from '../../src/components/views/FocusMode';

describe('FocusMode', () => {
  it('owns one Out meter, reserves its gutter and polls only the output source', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL) => new Response(JSON.stringify({ meter: { available: true, peak_r: .5, rms_r: .2 } })));
    vi.stubGlobal('fetch', fetchMock);
    const { container, getByText } = render(
      <FocusMode channel="right">
        <div>Focused pedal</div>
      </FocusMode>,
    );

    expect(container.querySelector('[data-focus-mode-page="true"]')).toBeTruthy();
    expect(container.querySelectorAll('[data-meter-orientation="vertical"]')).toHaveLength(1);
    expect(container.querySelector('[aria-label="Out right level"]')).toBeTruthy();
    expect(container.textContent).not.toContain('Pre');
    expect(container.querySelector<HTMLElement>('[data-focus-mode-page]')?.style.getPropertyValue('--focus-output-gutter')).toBe('56px');
    expect(container.querySelector<HTMLElement>('[data-focus-mode-meters]')?.style.bottom).toBe('96px');
    await waitFor(() => expect(container.querySelector('[role="meter"]')?.getAttribute('aria-valuetext')).not.toBe('Unavailable'));
    expect(fetchMock).toHaveBeenCalled();
    expect(fetchMock.mock.calls.every(call => String(call[0]).includes(':7713/levels'))).toBe(true);
    expect(container.querySelector('[data-meter-orientation="horizontal"]')).toBeNull();
    expect(getByText('Focused pedal')).toBeTruthy();
  });
  it('shows the round bypass control in both states and toggles it', () => {
    const toggle = vi.fn();
    const view = render(<FocusMode title="Amp" channel="left" enabled={false} onToggleEnabled={toggle}>Controls</FocusMode>);
    const button = view.getByRole('button', { name: 'Enable' });
    expect(button.getAttribute('aria-pressed')).toBe('false');
    expect(button.style.backgroundColor).toBe('transparent');
    fireEvent.click(button);
    expect(toggle).toHaveBeenCalledOnce();
    view.rerender(<FocusMode title="Amp" channel="left" enabled onToggleEnabled={toggle}>Controls</FocusMode>);
    expect(view.getByRole('button', { name: 'Bypass' }).getAttribute('aria-pressed')).toBe('true');
    expect(button.style.backgroundColor).toBe('rgb(52, 211, 153)');
  });

});
