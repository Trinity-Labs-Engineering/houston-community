import { useEffect, useState, type ReactNode } from 'react';
import { VolumeX } from 'lucide-react';
import { FLAME_THEME_COLOR } from '../lib/themeColorChoices';
import { requestHoustonRecovery, startHoustonRuntimeHeartbeat } from '../lib/runtimeRecovery';

export function StartupLoading({ message = 'Starting Houston', detail = 'Preparing Audio and Routing…' }: {
  message?: string; detail?: string;
}) {
  return <div className="houston-startup" role="status" aria-live="polite">
    <h1>{message}</h1>
    <p>{detail}</p>
  </div>;
}

type StartupStatus = {
  message?: string; detail?: string; engineReady?: boolean | null;
  backendReady?: boolean; bootAudioMuted?: boolean;
};

// The launcher opts in; standalone Vite/prototype sessions do not own hardware startup.
export function StartupGate({ children }: { children: ReactNode }) {
  const managed = new URLSearchParams(window.location.search).get('startup') === '1';
  const [ready, setReady] = useState(!managed);
  const [status, setStatus] = useState<StartupStatus>({});
  const [connectionError, setConnectionError] = useState('');
  const [warningMinimized, setWarningMinimized] = useState(true);
  const showWarning = managed && (status.bootAudioMuted || status.engineReady === null);
  useEffect(() => {
    if (!showWarning) setWarningMinimized(true);
  }, [showWarning]);
  useEffect(() => {
    if (!ready && new URLSearchParams(window.location.search).get('mode') !== 'prototype') {
      return startHoustonRuntimeHeartbeat();
    }
  }, [ready]);
  useEffect(() => {
    if (!managed) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    let controller: AbortController | undefined;
    const started = performance.now();
    let reportedReady = false;
    const poll = async () => {
      controller = new AbortController();
      const timeout = setTimeout(() => controller?.abort(), 2000);
      try {
        const response = await fetch('./startup', { cache: 'no-store', signal: controller.signal });
        if (!response.ok) throw new Error(`Startup status unavailable (${response.status})`);
        const next: StartupStatus = await response.json();
        if (stopped) return;
        setStatus(next);
        setConnectionError('');
        if (next.backendReady && (next.engineReady === true || next.engineReady === null)) {
          setReady(true);
          if (!reportedReady) {
            reportedReady = true;
            console.info('[startup]', new Date().toISOString(), 'engine/backend ready', performance.now() - started);
          }
        }
      } catch {
        if (!stopped) setConnectionError('Waiting for Startup Status. Retrying the Connection…');
      } finally {
        clearTimeout(timeout);
        if (!stopped) timer = setTimeout(poll, reportedReady ? 2000 : 500);
      }
    };
    void poll();
    return () => { stopped = true; clearTimeout(timer); controller?.abort(); };
  }, [managed]);

  if (!ready) return <>
    <StartupLoading message={status.message} detail={connectionError || status.detail || 'Preparing Audio and Routing…'} />
    {status.backendReady && status.engineReady === false && <button type="button" onClick={requestHoustonRecovery}
      className="fixed bottom-8 left-1/2 -translate-x-1/2 border border-white/30 px-6 py-3 text-white">Return to Launchpad</button>}
  </>;
  const warning = status.engineReady === null
    ? 'Audio readiness is unverified — audio startup was skipped.'
    : 'Audio is muted. Select a preset to enable the audio path.';
  return <>{children}
    {showWarning &&
    <div role="status" className="fixed bottom-0 right-0 z-[300]" aria-live="polite">
      <button type="button" onClick={() => setWarningMinimized((value) => !value)}
        aria-label={`${warning} ${warningMinimized ? 'Expand' : 'Minimize'} warning`}
        aria-expanded={!warningMinimized}
        className={`flex items-center justify-center gap-2 rounded-xl rounded-br-[2.5rem] text-sm font-semibold text-white shadow-lg ${warningMinimized ? 'h-14 w-14' : 'min-h-16 max-w-[50vw] py-3 pl-3 pr-6'}`}
        style={{ backgroundColor: FLAME_THEME_COLOR }}>
        <VolumeX className="h-6 w-6 shrink-0" aria-hidden="true" />
        {!warningMinimized && <span className="truncate whitespace-nowrap">{status.engineReady === null ? 'Audio readiness unverified' : 'Audio muted — select a preset'}</span>}
      </button>
    </div>}</>;
}
