import * as Dialog from '@radix-ui/react-dialog';
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { connectHoustonApi, type HoustonApiResponse } from '../../../lib/houstonApi';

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
          <Dialog.Content className="fixed left-1/2 top-1/2 z-[401] w-[min(520px,calc(100%-32px))] -translate-x-1/2 -translate-y-1/2 rounded-2xl border p-6 shadow-2xl" style={{ backgroundColor: 'var(--app-surface)', color: 'var(--app-text-primary)', borderColor: 'var(--app-border)' }}>
            <Dialog.Title className="text-2xl font-bold">CPU Temperature Warning</Dialog.Title>
            <Dialog.Description className="mt-4 text-base leading-relaxed" style={{ color: 'var(--app-text-secondary)' }}>
              The CPU temperature has reached {warning}°C. You may experience popping or UI sluggishness at these temperatures. Please contact Trinity Labs customer support. {warning === 70 ? 'This warning will be repeated if the temperature reaches 80°C.' : ''}
            </Dialog.Description>
            <Dialog.Close asChild><button type="button" className="mt-6 rounded-xl bg-[#F15025] px-6 py-3 font-bold text-white">OK</button></Dialog.Close>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </TemperatureContext.Provider>
  );
}
