import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import {
  TunerJamInlineSurface,
  TunerPopupSurface,
} from '../../src/plugins/tuner/frontend/TunerSurface';
import type { TunerState } from '../../src/plugins/tuner/frontend/api';

const detectedTunerState = {
  tuner: {
    detected: true,
    cents: -2,
    in_tune: false,
    note_label: 'A',
    frequency_hz: 439.5,
    target_frequency_hz: 440,
  },
} as unknown as TunerState;

const inTuneTunerState = {
  tuner: {
    ...detectedTunerState.tuner,
    cents: 0,
    in_tune: true,
    frequency_hz: 440,
  },
} as unknown as TunerState;

const baseProps = {
  serviceInfo: null,
  tunerState: null,
  isBypassEnabled: false,
  isBypassPending: false,
};

describe('TunerSurface presentation', () => {
  it('places the Jam deviation bar at the bottom and clear of the panel actions', () => {
    const onToggleBypass = vi.fn();
    const { container } = render(
      <TunerJamInlineSurface {...baseProps} onToggleBypass={onToggleBypass} />,
    );

    const deviationBar = container.querySelector('[data-tuner-deviation-bar="true"]');
    expect(deviationBar?.className).toContain('bottom-0');
    expect(deviationBar?.className).toContain('right-20');
    expect(deviationBar?.className).not.toContain('top-0');
    expect(screen.getByText('Tap to bypass')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Enable tuner bypass' }));
    expect(onToggleBypass).toHaveBeenCalledOnce();
  });

  it('uses the same bottom-mounted segmented display in the popup tuner', () => {
    const { container } = render(
      <TunerPopupSurface {...baseProps} onToggleBypass={vi.fn()} />,
    );

    const deviationBar = container.querySelector('[data-tuner-deviation-bar="true"]');
    expect(deviationBar?.className).toContain('bottom-0');
    expect(deviationBar?.className).toContain('right-8');
    expect(deviationBar?.querySelectorAll(':scope > div > div')).toHaveLength(23);
    expect(screen.getByText('Tap to bypass')).toBeTruthy();
  });

  it('bounds compact tuner models to 80% of the 1560x720 display', () => {
    const { container } = render(
      <TunerPopupSurface {...baseProps} onToggleBypass={vi.fn()} />,
    );

    const surface = container.querySelector('[data-tuner-popup-size="compact"]');
    expect(surface?.className).toContain('h-[min(80vh,576px)]');
    expect(surface?.className).toContain('w-[min(80vw,1248px)]');
  });

  it.each(['classic', 'contex', 'helike'] as const)('uses the same compact frame for the %s model', (model) => {
    const { container } = render(
      <TunerPopupSurface {...baseProps} model={model} onToggleBypass={vi.fn()} />,
    );

    const frame = container.querySelector('[data-tuner-popup-frame="true"]');
    expect(frame?.className).toContain('h-full');
    expect(frame?.className).toContain('w-full');
    expect(frame?.className).toContain('p-6');
    expect(frame?.className).not.toContain('max-w-3xl');
  });

  it('leaves fullscreen tuner models unconstrained', () => {
    const { container } = render(
      <TunerPopupSurface {...baseProps} fullScreen onToggleBypass={vi.fn()} />,
    );

    const surface = container.querySelector('[data-tuner-popup-size="fullscreen"]');
    expect(surface?.className).toContain('h-full');
    expect(surface?.className).toContain('w-full');
    expect(surface?.className).not.toContain('576px');
  });

  it.each(['classic', 'contex', 'helike'] as const)('shows the green in-tune frame for the %s popup model', (model) => {
    const { container } = render(
      <TunerPopupSurface
        {...baseProps}
        serviceInfo={{ apiUrl: 'http://tuner.local' }}
        tunerState={inTuneTunerState}
        model={model}
        onToggleBypass={vi.fn()}
      />,
    );

    const frame = container.querySelector('[data-tuner-popup-frame="true"]');
    expect(frame?.getAttribute('data-tuner-in-tune')).toBe('true');
    expect(frame?.getAttribute('style')).toContain('border-color: rgb(34, 197, 94)');
    expect(frame?.getAttribute('style')).toContain('rgba(34,197,94');
  });

  it.each(['classic', 'contex', 'helike'] as const)('shows the green in-tune border for the %s inline model', (model) => {
    const { container } = render(
      <TunerJamInlineSurface
        {...baseProps}
        serviceInfo={{ apiUrl: 'http://tuner.local' }}
        tunerState={inTuneTunerState}
        model={model}
        onToggleBypass={vi.fn()}
      />,
    );

    const border = container.querySelector('[data-tuner-in-tune="true"]');
    expect(border).toBeTruthy();
    expect(border?.getAttribute('style')).toContain('border-color: rgb(34, 197, 94)');
    expect(border?.getAttribute('style')).toContain('rgba(34,197,94');
  });

  it('renders the Contex model with a note circle and cent-positioned indicator', () => {
    const { container } = render(
      <TunerPopupSurface
        {...baseProps}
        serviceInfo={{ apiUrl: 'http://tuner.local' }}
        tunerState={detectedTunerState}
        model="contex"
        onToggleBypass={vi.fn()}
      />,
    );

    expect(container.querySelector('[data-tuner-model="contex"]')).toBeTruthy();
    const indicator = container.querySelector('[data-tuner-contex-indicator="true"]');
    expect(indicator?.getAttribute('style')).toContain('left: 48%');
    expect(indicator?.className).toContain('pointer-events-none');
    const noteCircle = container.querySelector('[data-tuner-contex-note-circle="true"]');
    expect(noteCircle).toBeTruthy();
    expect(noteCircle?.className).toContain('z-10');
    expect(container.querySelector('[data-tuner-contex-note-label="true"]')?.textContent).toBe('A');
  });

  it('renders the Helike model with both fine and full-range cent meters', () => {
    const { container } = render(
      <TunerJamInlineSurface
        {...baseProps}
        serviceInfo={{ apiUrl: 'http://tuner.local' }}
        tunerState={detectedTunerState}
        model="helike"
        onToggleBypass={vi.fn()}
      />,
    );

    expect(container.querySelector('[data-tuner-model="helike"]')).toBeTruthy();
    expect(container.querySelector('[data-tuner-helike-meter="fine"]')).toBeTruthy();
    expect(container.querySelector('[data-tuner-helike-meter="main"]')).toBeTruthy();
    expect(screen.queryByText('-3¢')).toBeNull();
    expect(screen.queryByText('+50¢')).toBeNull();
  });

  it.each(['contex', 'helike'] as const)('toggles bypass from the %s note display', (model) => {
    const onToggleBypass = vi.fn();
    const { rerender } = render(
      <TunerPopupSurface
        {...baseProps}
        serviceInfo={{ apiUrl: 'http://tuner.local' }}
        tunerState={detectedTunerState}
        model={model}
        onToggleBypass={onToggleBypass}
      />,
    );

    const liveNoteButton = screen.getByRole('button', { name: 'Enable tuner bypass' });
    expect(liveNoteButton.getAttribute('aria-pressed')).toBe('false');
    expect((liveNoteButton as HTMLElement).style.color).toBe('rgb(255, 255, 255)');
    fireEvent.click(liveNoteButton);
    expect(onToggleBypass).toHaveBeenCalledOnce();

    rerender(
      <TunerPopupSurface
        {...baseProps}
        serviceInfo={{ apiUrl: 'http://tuner.local' }}
        tunerState={detectedTunerState}
        isBypassEnabled
        model={model}
        onToggleBypass={onToggleBypass}
      />,
    );

    const bypassedNoteButton = screen.getByRole('button', { name: 'Disable tuner bypass' });
    expect(bypassedNoteButton.getAttribute('aria-pressed')).toBe('true');
    expect((bypassedNoteButton as HTMLElement).style.color).toBe('rgb(255, 149, 0)');
    fireEvent.click(bypassedNoteButton);
    expect(onToggleBypass).toHaveBeenCalledTimes(2);
  });

  it.each(['contex', 'helike'] as const)('disables the %s bypass toggle while its relay request is pending', (model) => {
    render(
      <TunerPopupSurface
        {...baseProps}
        isBypassPending
        model={model}
        onToggleBypass={vi.fn()}
      />,
    );

    expect((screen.getByRole('button', { name: 'Enable tuner bypass' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/busy/i)).toBeTruthy();
  });
});
