import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CpuTemperatureWatchdog, useCpuTemperature } from '../../src/components/views/models/CpuTemperatureWatchdog';

const api = vi.hoisted(() => ({ getPerformanceStatus: vi.fn() }));
vi.mock('../../src/lib/houstonApi', () => ({ connectHoustonApi: vi.fn(async () => api) }));
function Reading() { const value = useCpuTemperature(); return <span>{value === null ? 'Unavailable' : `${value}°C`}</span>; }
afterEach(() => { vi.useRealTimers(); vi.clearAllMocks(); });

describe('CPU temperature watchdog', () => {
  it('warns at each rising threshold and rearms after cooling', async () => {
    vi.useFakeTimers();
    let value: number | null = 59;
    api.getPerformanceStatus.mockImplementation(async () => ({ ok: true, performance: { system: { temperatureC: value } } }));
    const { unmount } = render(<CpuTemperatureWatchdog><Reading /></CpuTemperatureWatchdog>);
    const tick = async () => { await act(async () => { await vi.advanceTimersByTimeAsync(1000); }); };
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(screen.getByText('59°C')).toBeTruthy();
    value = 70; await tick();
    expect(screen.getByRole('dialog', { name: 'CPU Temperature Warning' }).textContent).toContain('70°C');
    const email = screen.getByRole('link', { name: 'Email Trinity Labs about the CPU temperature warning' }).getAttribute('href')!;
    expect(email).toContain('mailto:harry@trinity-labs.co.uk?');
    const params = new URLSearchParams(email.split('?')[1]);
    expect(params.get('subject')).toBe('Artemis CPU Temperature Warning');
    expect(params.get('body')).toContain('Hello Harry,');
    expect(params.get('body')).toContain('My Artemis showed a CPU temperature warning.');
    expect(screen.getByText('70.0°C')).toBeTruthy();
    value = 72; await tick();
    expect(screen.getByText('72.0°C')).toBeTruthy();
    value = null; await tick();
    expect(screen.getByText('Unavailable', { selector: 'span.text-3xl' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'OK' }));
    value = 72; await tick();
    expect(screen.queryByRole('dialog')).toBeNull();
    value = 80; await tick();
    expect(screen.getByRole('dialog').textContent).toContain('80°C');
    fireEvent.click(screen.getByRole('button', { name: 'OK' }));
    value = null; await tick();
    expect(screen.getByText('Unavailable')).toBeTruthy();
    value = 80; await tick();
    expect(screen.queryByRole('dialog')).toBeNull();
    value = 69; await tick();
    value = 70; await tick();
    expect(screen.getByRole('dialog').textContent).toContain('70°C');
    unmount();
  });
});
