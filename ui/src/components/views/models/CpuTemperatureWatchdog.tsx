import * as Dialog from '@radix-ui/react-dialog';
import { Flame } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { connectHoustonApi, type HoustonApiResponse } from '../../../lib/houstonApi';

const supportEmail = 'contact@trinity-labs.co.uk';
const supportMailto = `mailto:${supportEmail}?subject=${encodeURIComponent('Artemis CPU Temperature Warning')}&body=${encodeURIComponent('Hello Trinity Labs,\n\nMy Artemis showed a CPU temperature warning.\n\nTemperature shown: \nWhat I was doing: \n\nThank you.')}`;

const TemperatureContext = createContext<number | null>(null);
export function useCpuTemperature() { return useContext(TemperatureContext); }

export function cpuTemperature(response: HoustonApiResponse | null | undefined): number | null {
  if (!response?.ok || !response.performance) return null;
  const outer = response.performance;
  const nested = outer.performance;
  const performance = nested && typeof nested === 'object' && !Array.isArray(nested)
    ? nested as Record<string, unknown> : outer;
  const system = performance.system;
  if (!system || typeof system !== 'object' || Array.isArray(system)) return null;
  const value = (system as Record<string, unknown>).temperatureC;
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export function CpuTemperatureWatchdog({ children }: { children: ReactNode }) {
  const [temperature, setTemperature] = useState<number | null>(null);
  const [warning, setWarning] = useState<70 | 80 | null>(null);
  const level = useRef<0 | 70 | 80>(0);
  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      let value: number | null = null;
      try {
        const api = await connectHoustonApi();
        value = cpuTemperature(await api?.getPerformanceStatus?.());
      } catch { /* A disconnected sensor must not produce a false warning. */ }
      if (cancelled) return;
      setTemperature(value);
      if (value !== null) {
        const next = value >= 80 ? 80 : value >= 70 ? 70 : 0;
        if (next > level.current) setWarning(next as 70 | 80);
        level.current = next;
      }
      timer = setTimeout(poll, 1000);
    };
    void poll();
    return () => { cancelled = true; clearTimeout(timer); };
  }, []);
  return (
    <TemperatureContext.Provider value={temperature}>
      {children}
      <Dialog.Root open={warning !== null} onOpenChange={(open) => { if (!open) setWarning(null); }}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-[400] bg-black/60" />
          <Dialog.Content className="fixed left-1/2 top-1/2 z-[401] w-[min(1000px,calc(100%-32px))] max-h-[calc(100dvh-32px)] overflow-y-auto -translate-x-1/2 -translate-y-1/2 rounded-3xl border p-9 shadow-2xl" style={{ backgroundColor: 'var(--app-surface)', color: 'var(--app-text-primary)', borderColor: 'var(--app-border)' }}>
            <Dialog.Title className="flex items-center gap-4 text-4xl font-bold">
              <Flame className="h-12 w-12 shrink-0 text-[#F15025]" aria-hidden="true" />
              CPU Temperature Warning
            </Dialog.Title>
            <div className="mt-6 flex flex-wrap items-start gap-8">
            <Dialog.Description asChild>
              <div className="min-w-0 flex-1 text-2xl leading-snug" style={{ color: 'var(--app-text-secondary)' }}>
                <p>CPU temperature reached <strong className="text-[#F15025]">{warning}°C</strong>.</p>
                <p className="mt-4">You may experience popping or UI sluggishness at these temperatures.</p>
                <p className="mt-4">Please contact <strong style={{ color: 'var(--app-text-primary)' }}>Trinity Labs customer support</strong>.</p>
                {warning === 70 && <p className="mt-4">This warning will be repeated at <strong className="text-[#F15025]">80°C</strong>.</p>}
              </div>
            </Dialog.Description>
            <div className="flex w-[240px] shrink-0 flex-col items-center gap-2 text-center">
              <a href={supportMailto} aria-label="Email Trinity Labs about the CPU temperature warning" className="rounded-lg bg-white p-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F15025]">
                <QRCodeSVG value={supportMailto} size={216} marginSize={4} title="Scan to email Trinity Labs support" />
              </a>
              <p className="text-lg leading-tight" style={{ color: 'var(--app-text-secondary)' }}>Scan To Email Support</p>
              <p className="text-sm break-all" style={{ color: 'var(--app-text-secondary)' }}>{supportEmail}</p>
            </div>
            </div>
            <div className="mt-6 flex flex-wrap items-center justify-between gap-4">
              <p className="text-2xl" style={{ color: 'var(--app-text-secondary)' }}>Current Temperature: <span className="text-3xl text-[#F15025]">{temperature === null ? 'Unavailable' : `${temperature.toFixed(1)}°C`}</span></p>
              <Dialog.Close asChild><button type="button" className="min-h-14 min-w-32 rounded-xl bg-[#F15025] px-6 py-3 text-xl font-bold text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white">OK</button></Dialog.Close>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </TemperatureContext.Provider>
  );
}
