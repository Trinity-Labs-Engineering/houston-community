import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';

export const deviceService = 'http://127.0.0.1:8764';
type UpdateIndicator = 'checking' | 'available' | 'current' | 'ahead' | 'unknown';
const UpdateContext = createContext<UpdateIndicator>('unknown');
const SceneReadyContext = createContext<(ready: boolean) => void>(() => {});

export function UpdateStatusProvider({ children }: { children: ReactNode }) {
  const [indicator, setIndicator] = useState<UpdateIndicator>('unknown');
  const [sceneReady, setSceneReady] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    let startCheck = sceneReady;
    let timer: number;
    async function refresh() {
      try {
        const path = '/api/updates/online' + (startCheck ? '/boot-check' : '');
        const response = await fetch(deviceService + path, {
          method: startCheck ? 'POST' : 'GET',
          cache: 'no-store',
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]),
        });
        if (!response.ok) throw new Error('Update service unavailable');
        const { online } = await response.json();
        if (controller.signal.aborted) return;
        setIndicator(online?.indicator ?? 'unknown');
        // A restarted Launchpad service also needs the scene-ready signal.
        startCheck = sceneReady && online?.state === 'idle';
      } catch {
        if (controller.signal.aborted) return;
        setIndicator('unknown');
      }
      timer = window.setTimeout(refresh, 1000);
    }
    void refresh();
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [sceneReady]);

  return <SceneReadyContext.Provider value={setSceneReady}>
    <UpdateContext.Provider value={indicator}>{children}</UpdateContext.Provider>
  </SceneReadyContext.Provider>;
}

export function useUpdateIndicator() {
  return useContext(UpdateContext);
}

export function useSceneReadyForUpdates(ready: boolean) {
  const setSceneReady = useContext(SceneReadyContext);
  useEffect(() => { if (ready) setSceneReady(true); }, [ready, setSceneReady]);
}
