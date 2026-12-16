import { useEffect, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { connectHoustonApi } from '../../../lib/houstonApi';

const UPDATE_GUIDANCE = 'Update Artemis to rev-e firmware with Pre/Mid/Post virtual routing support before using virtual loops.';

/** GET_CAPS is cached per UART connection; poll again after firmware reconnects. */
export function FirmwareRoutingWarning() {
  const [warning, setWarning] = useState<string | null>(null);

  useEffect(() => {
    let disposed = false;
    let pending = false;
    const check = async () => {
      if (pending) return;
      pending = true;
      try {
        const api = await connectHoustonApi();
        const response = await api.getFirmwareRouteCapabilities();
        if (disposed) return;
        const capabilities = response.firmwareRouteCapabilities;
        setWarning(!response.ok || !capabilities
          ? 'Firmware compatibility could not be checked. Reconnect Artemis before using virtual routing.'
          : capabilities.independentVirtualRouting
            ? null
            : capabilities.warning || UPDATE_GUIDANCE);
      } catch {
        if (!disposed) setWarning('Firmware compatibility could not be checked. Reconnect Artemis before using virtual routing.');
      } finally {
        pending = false;
      }
    };
    void check();
    const interval = window.setInterval(() => { void check(); }, 15000);
    return () => { disposed = true; window.clearInterval(interval); };
  }, []);

  if (!warning) return null;
  return (
    <div role="alert" data-firmware-routing-warning="true" className="flex shrink-0 items-center gap-3 border-b border-amber-400/40 bg-amber-950 px-4 py-2 text-sm text-amber-100">
      <AlertTriangle aria-hidden="true" className="h-5 w-5 shrink-0" />
      <p><strong>Virtual routing unavailable.</strong> {warning}</p>
    </div>
  );
}
