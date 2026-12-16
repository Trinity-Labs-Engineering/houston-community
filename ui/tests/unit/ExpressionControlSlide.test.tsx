import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ExpressionControlSlide } from '../../src/components/views/models/manager/ExpressionControlSlide';
import { defaultExpressionControlConfig, EXPRESSION_CONTROL_STORAGE_KEY } from '../../src/lib/expressionControlConfig';

const api = vi.hoisted(() => ({ listeners: new Set<(event: { pedal: number; value: number }) => void>() }));
vi.mock('../../src/lib/houstonApi', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../src/lib/houstonApi')>(),
  connectHoustonApi: vi.fn(async () => ({
    subscribeExpressionEvents: (listener: (event: { pedal: number; value: number }) => void) => {
      api.listeners.add(listener);
      return () => api.listeners.delete(listener);
    },
  })),
}));

// The real shared slider is exercised in the browser fixture; these tests isolate
// endpoint behavior without depending on Vite's versioned Radix import alias.
vi.mock('../../src/components/views/models/ui/slider', () => ({ Slider: () => null }));

const mount = () => render(<ExpressionControlSlide isActive primaryAccent="#f15025" secondaryAccent="#00c46e" />);
const stored = () => JSON.parse(localStorage.getItem(EXPRESSION_CONTROL_STORAGE_KEY)!);

beforeEach(() => {
  localStorage.removeItem(EXPRESSION_CONTROL_STORAGE_KEY);
  api.listeners.clear();
});

describe('Expression range controls', () => {
  it('clamps each keyboard-controlled endpoint without moving the opposite endpoint', () => {
    mount();
    const min = screen.getByRole('slider', { name: 'Expression minimum' });
    const max = screen.getByRole('slider', { name: 'Expression maximum' });
    fireEvent.keyDown(min, { key: 'End' });
    expect(min.getAttribute('aria-valuenow')).toBe('127');
    expect(max.getAttribute('aria-valuenow')).toBe('127');
    fireEvent.keyDown(max, { key: 'Home' });
    expect(max.getAttribute('aria-valuenow')).toBe('127');
    fireEvent.keyDown(min, { key: 'Home' });
    expect(min.getAttribute('aria-valuenow')).toBe('0');
    expect(max.getAttribute('aria-valuenow')).toBe('127');
    fireEvent.keyDown(max, { key: 'Home' });
    fireEvent.keyDown(min, { key: 'ArrowRight' });
    expect(stored().pedals[0]).toMatchObject({ min: 0, max: 0 });
    expect(screen.queryByRole('button', { name: 'Signal diagnostics' })).toBeNull();
  });

  it('persists changes only to the selected port and restores them when remounted', () => {
    const config = defaultExpressionControlConfig();
    config.pedals[0] = { ...config.pedals[0], min: 20, max: 100 };
    localStorage.setItem(EXPRESSION_CONTROL_STORAGE_KEY, JSON.stringify(config));
    const first = mount();
    fireEvent.keyDown(screen.getByRole('slider', { name: 'Expression minimum' }), { key: 'ArrowRight' });
    fireEvent.keyDown(screen.getByRole('slider', { name: 'Expression maximum' }), { key: 'ArrowLeft' });
    fireEvent.click(screen.getByRole('button', { name: 'Next curve' }));
    expect(stored().pedals[0]).toMatchObject({ min: 21, max: 99, curve: 'slow-start' });
    expect(stored().pedals[1]).toEqual(config.pedals[1]);
    fireEvent.click(screen.getByRole('button', { name: 'Edit expression source 2' }));
    expect(screen.getByRole('slider', { name: 'Expression minimum' }).getAttribute('aria-valuenow')).toBe('0');
    fireEvent.click(screen.getByRole('button', { name: 'Enable EXP 2' }));
    expect(stored().pedals[1].enabled).toBe(false);
    first.unmount();
    mount();
    expect(screen.getByRole('slider', { name: 'Expression minimum' }).getAttribute('aria-valuenow')).toBe('21');
    expect(screen.getByRole('slider', { name: 'Expression maximum' }).getAttribute('aria-valuenow')).toBe('99');
    expect(screen.getByText('Slow Start')).toBeTruthy();
  });

  it.each([
    ['linear', 0, 20],
    ['linear', 127, 100],
    ['linear', 64, 60],
    ['slow-start', 64, 40],
    ['fast-start', 64, 77],
    ['s-curve', 64, 60],
  ] as const)('bounds %s output for input %s to %s', async (curve, input, output) => {
    const config = defaultExpressionControlConfig();
    config.pedals[0] = { ...config.pedals[0], min: 20, max: 100, curve };
    localStorage.setItem(EXPRESSION_CONTROL_STORAGE_KEY, JSON.stringify(config));
    mount();
    await waitFor(() => expect(api.listeners.size).toBe(1));
    act(() => api.listeners.forEach(listener => listener({ pedal: 1, value: input })));
    expect(screen.getByLabelText('Expression input value').textContent).toBe(String(input));
    expect(screen.getByLabelText('Expression output value').textContent).toBe(String(output));
    const meter = screen.getByRole('meter', { name: 'Expression output' });
    expect(meter.getAttribute('aria-valuenow')).toBe(String(output));
    expect(meter.getAttribute('aria-valuemin')).toBe('20');
    expect(meter.getAttribute('aria-valuemax')).toBe('100');
  });

  it('recalculates a stationary signal when bounds change, including a fixed output and bypass', async () => {
    mount();
    await waitFor(() => expect(api.listeners.size).toBe(1));
    act(() => api.listeners.forEach(listener => listener({ pedal: 1, value: 127 })));
    const min = screen.getByRole('slider', { name: 'Expression minimum' });
    const max = screen.getByRole('slider', { name: 'Expression maximum' });
    fireEvent.keyDown(max, { key: 'PageDown' });
    expect(screen.getByLabelText('Expression output value').textContent).toBe('117');
    fireEvent.keyDown(min, { key: 'End' });
    expect(screen.getByLabelText('Expression output value').textContent).toBe('117');
    act(() => api.listeners.forEach(listener => listener({ pedal: 1, value: 0 })));
    expect(screen.getByLabelText('Expression output value').textContent).toBe('117');
    fireEvent.click(screen.getByRole('button', { name: 'Enable EXP 1' }));
    expect(screen.getByLabelText('Expression output value').textContent).toBe('--');
    expect(screen.getByRole('meter', { name: 'Expression output' }).getAttribute('aria-valuetext')).toBe('No signal');
  });

  it('reports the selected port from mocked expression events', async () => {
    mount();
    await waitFor(() => expect(api.listeners.size).toBe(1));
    act(() => {
      api.listeners.forEach(listener => listener({ pedal: 1, value: 63 }));
      api.listeners.forEach(listener => listener({ pedal: 2, value: 90 }));
    });
    expect(screen.getByRole('meter', { name: 'Expression output' }).getAttribute('aria-valuenow')).toBe('63');
    fireEvent.click(screen.getByRole('button', { name: 'Edit expression source 2' }));
    expect(screen.getByRole('meter', { name: 'Expression output' }).getAttribute('aria-valuenow')).toBe('90');
    expect(screen.getAllByRole('meter')).toHaveLength(1);
  });
});
