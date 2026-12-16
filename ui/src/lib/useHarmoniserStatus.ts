import { useEffect, useState } from 'react';
import { connectHoustonApi, type HarmoniserStatus } from './houstonApi';
import type { Pedal } from '../components/views/models/virtual-stack/types';

export function useHarmoniserStatus(pedal: Pedal, loopId: 'loop1' | 'loop2', loopEnabled: boolean) {
  const source = pedal.parameterDefs?.find((parameter) => /^(dual_harmoniser|harmoniser)\./.test(parameter.gtx_name ?? ''))?.gtx_name;
  const pluginId = source?.split('.')[0] as 'harmoniser' | 'dual_harmoniser' | undefined;
  const [status, setStatus] = useState<HarmoniserStatus | null>(null);
  const enabled = pedal.enabled !== false && loopEnabled;
  useEffect(() => {
    setStatus(null);
    if (!pluginId || !enabled) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let lastGeneration: number | undefined;
    let lastChanged = performance.now();
    const poll = async () => {
      try {
        if (document.hidden) {
          if (!cancelled) setStatus(null);
        } else {
          const api = await connectHoustonApi();
          if (cancelled) return;
          const response = await api?.getHarmoniserStatus?.(loopId, pluginId);
          if (cancelled) return;
          const next = response?.ok ? response.harmoniserStatus : undefined;
          if (next?.generation !== lastGeneration) {
            lastGeneration = next?.generation;
            lastChanged = performance.now();
          }
          // Stopped JACK callbacks must not leave a stale lock LED illuminated.
          setStatus(next?.available && next.active && performance.now() - lastChanged < 500 ? next : null);
        }
      } catch {
        if (!cancelled) setStatus(null);
      }
      // Schedule after completion: never overlap or accumulate meter requests.
      if (!cancelled) timer = setTimeout(poll, 100);
    };
    void poll();
    return () => { cancelled = true; clearTimeout(timer); };
  }, [pluginId, loopId, enabled, pedal.instanceId]);
  return pluginId ? (enabled ? status : null) : undefined;
}
