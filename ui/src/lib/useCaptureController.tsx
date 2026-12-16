import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { connectHoustonApi } from './houstonApi';
import type { CaptureStart, CaptureState } from './capture';

async function client() {
  const api = await connectHoustonApi();
  if (!api?.capture) throw new Error('Capture service unavailable.');
  return api.capture;
}

function useController() {
  const [state, setState] = useState<CaptureState | null>(null);
  const [error, setError] = useState('');
  const [starting, setStarting] = useState(false);
  const request = useRef(0);
  const pendingStart = useRef(false);

  const refresh = useCallback(async () => {
    if (pendingStart.current) return;
    const serial = ++request.current;
    try {
      const next = await (await client()).status();
      if (serial === request.current) {
        setState(previous => JSON.stringify(previous) === JSON.stringify(next) ? previous : next);
        setError('');
        setStarting(false);
      }
    } catch (reason) {
      if (serial === request.current) setError(reason instanceof Error ? reason.message : 'Unable to check captures.');
    }
  }, []);

  const start = useCallback(async (name: string, loops: number[], pack?: CaptureStart) => {
    if (pendingStart.current) throw new Error('Capture is already starting.');
    pendingStart.current = true;
    ++request.current;
    setStarting(true);
    setError('');
    let sent = false;
    try {
      const api = await client();
      sent = true;
      setState(await api.start(name, loops, pack));
      setStarting(false);
    } catch (reason) {
      // A lost acknowledgement can occur after the backend acquired the route.
      // Keep navigation locked until status confirms who owns the hardware.
      pendingStart.current = false;
      if (sent) await refresh();
      else setStarting(false);
      throw reason;
    } finally {
      pendingStart.current = false;
    }
  }, [refresh]);

  const locked = starting || !!state?.locked;
  useEffect(() => {
    let stopped = false;
    let timer: number;
    const poll = async () => {
      await refresh();
      if (!stopped) timer = window.setTimeout(poll, locked ? 1000 : 10000);
    };
    void poll();
    return () => { stopped = true; window.clearTimeout(timer); };
  }, [locked, refresh]);

  return { state, error, locked, start, refresh };
}

const CaptureContext = createContext<ReturnType<typeof useController> | null>(null);
export function CaptureProvider({ children }: { children: ReactNode }) {
  return <CaptureContext.Provider value={useController()}>{children}</CaptureContext.Provider>;
}

export function useCaptureController() {
  return useContext(CaptureContext);
}
