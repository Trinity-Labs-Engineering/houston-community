import { useEffect, useRef, useState } from 'react';
import { deviceService } from '../../lib/deviceUpdates';
import tlLogo from '../../assets/TL_LOGO.png';

interface ArtemisSetupLandingPageProps {
  onFinish: (destination: 'system' | 'pedalboard') => Promise<void>;
  disabled: boolean;
}

export function ArtemisSetupLandingPage({ onFinish, disabled }: ArtemisSetupLandingPageProps) {
  const frame = useRef<HTMLIFrameElement>(null);
  const finishing = useRef(false);
  const [started, setStarted] = useState(false);
  const [ready, setReady] = useState(false);
  const [timedOut, setTimedOut] = useState(false);

  useEffect(() => {
    if (!started || ready) return;
    const timeout = window.setTimeout(() => setTimedOut(true), 10000);
    return () => window.clearTimeout(timeout);
  }, [started, ready]);

  useEffect(() => {
    const receive = async (event: MessageEvent) => {
      if (event.origin !== deviceService || event.source !== frame.current?.contentWindow) return;
      if (event.data?.type === 'artemis-setup-ready') { setReady(true); return; }
      if (event.data?.type !== 'artemis-setup-finish' || finishing.current || disabled) return;
      const destination = event.data.destination;
      if (destination !== 'system' && destination !== 'pedalboard') return;
      finishing.current = true;
      try { await onFinish(destination); }
      catch (reason) {
        finishing.current = false;
        frame.current?.contentWindow?.postMessage({ type: 'artemis-setup-error', message: String(reason) }, deviceService);
      }
    };
    window.addEventListener('message', receive);
    return () => window.removeEventListener('message', receive);
  }, [disabled, onFinish]);
  if (started) return <section className="fixed inset-0 z-[200] bg-[var(--app-surface)]" data-pedalboard-first-run="true">
    <iframe ref={frame} title="Device Setup" src={deviceService + '/?device=setup'} className="h-full w-full border-0" />
    {!ready && <div className="absolute inset-0 grid place-content-center gap-4 bg-[var(--app-surface)] text-center" role="status">
      {timedOut ? 'Unable to Open Device Setup' : 'Opening Device Setup…'}
      {timedOut && <button className="min-h-14 rounded-xl bg-[#F15025] px-6" onClick={() => { setStarted(false); setTimedOut(false); }}>Back</button>}
    </div>}
  </section>;
  return (
    <section
      className="fixed inset-0 z-[200] flex items-center justify-center overflow-auto bg-[var(--app-surface)] px-8 py-6 text-center"
      aria-labelledby="pedalboard-first-run-title"
      data-pedalboard-first-run="true"
    >
      <div className="flex w-full max-w-5xl flex-col items-center">
        <div className="flex h-16 w-20 shrink-0 items-center justify-center rounded-3xl border border-[#F15025]/45 bg-[#F15025]/15 shadow-[0_0_45px_rgba(241,80,37,0.22)]">
          <img src={tlLogo} alt="" className="h-11 w-11 object-contain" aria-hidden="true" />
        </div>
        <h1 id="pedalboard-first-run-title" className="mt-3 text-[clamp(2.5rem,7vw,4rem)] font-black leading-none tracking-tight text-white">Make Artemis Yours</h1>
        <p className="mx-auto mt-3 max-w-3xl text-[clamp(1.125rem,2.6vw,1.5rem)] leading-snug text-white/75">Choose your language and LED colours, connect to Wi-Fi and set up NAM before opening My Pedalboard.</p>
        <button type="button" onClick={() => setStarted(true)} disabled={disabled}
          className="mt-7 flex min-h-16 items-center justify-center rounded-2xl border border-white/25 bg-[#F15025] px-6 text-[clamp(1.125rem,2.5vw,1.5rem)] font-black text-white shadow-[0_0_0_2px_rgba(241,80,37,0.22),0_0_38px_rgba(241,80,37,0.55),0_16px_32px_rgba(0,0,0,0.35)] transition-[filter,transform] hover:brightness-110 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#ff9a76] disabled:opacity-50">
          Start Setup
        </button>
      </div>
    </section>
  );
}
