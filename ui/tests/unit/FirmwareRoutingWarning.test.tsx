import { act, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { FirmwareRoutingWarning } from '../../src/components/views/models/FirmwareRoutingWarning';

const { getFirmwareRouteCapabilities } = vi.hoisted(() => ({ getFirmwareRouteCapabilities: vi.fn() }));
vi.mock('../../src/lib/houstonApi', () => ({
  connectHoustonApi: async () => ({ getFirmwareRouteCapabilities }),
}));

describe('firmware routing compatibility warning', () => {
  it('warns for paired firmware and clears after reconnecting with rev-e capabilities', async () => {
    const interval = vi.spyOn(window, 'setInterval');
    getFirmwareRouteCapabilities.mockResolvedValue({ ok: true, firmwareRouteCapabilities: {
      independentVirtualRouting: false, guardedRouteActivation: true, warning: 'Update Artemis to rev-e firmware.',
    } });
    render(<FirmwareRoutingWarning />);
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('Update Artemis to rev-e firmware.'));
    getFirmwareRouteCapabilities.mockResolvedValue({ ok: true, firmwareRouteCapabilities: {
      independentVirtualRouting: true, guardedRouteActivation: true, warning: null,
    } });
    await act(async () => { (interval.mock.calls[0][0] as () => void)(); });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows no warning for compatible firmware', async () => {
    getFirmwareRouteCapabilities.mockResolvedValue({ ok: true, firmwareRouteCapabilities: {
      independentVirtualRouting: true, guardedRouteActivation: true, warning: null,
    } });
    await act(async () => { render(<FirmwareRoutingWarning />); });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('does not mistake an unavailable capability query for compatible firmware', async () => {
    getFirmwareRouteCapabilities.mockResolvedValue({ ok: false, error: 'Disconnected' });
    render(<FirmwareRoutingWarning />);
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('could not be checked'));
  });
});
