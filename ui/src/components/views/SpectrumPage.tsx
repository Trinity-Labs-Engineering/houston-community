import { NAVBAR_ACTION_COLORS, navbarActionColor } from './models/navigation/quickActionPresentation';
import { useEffect, useState, type ComponentType, type ReactNode } from 'react';
import { ArrowLeft, AudioLines, type LucideIcon } from 'lucide-react';
import { SpectrumAnalyzer } from '@artemis-os/waveforms';
import type { SpectrumChannelMode, SpectrumFrame } from '@artemis-os/waveforms';

import { connectHoustonApi } from '@project/lib/houstonApi';
import { NavbarStatusSurface } from './models/navigation/NavbarStatusSurface';
import { FocusChainTitle, type FocusChainNavigation } from './models/navigation/FocusChainNavigation';

export interface SpectrumNavbarAction {
  key: string;
  label: string;
  icon: LucideIcon | ComponentType<{ className?: string }>;
  onClick: () => void;
  active?: boolean;
  disabled?: boolean;
  accentColor?: string;
}

interface SpectrumPageProps {
  runtimeEnabled?: boolean;
  onBack: () => void;
  backLabel?: string;
  endpoint?: string;
  nativeGuitarix?: boolean;
  onFrame?: (frame: SpectrumFrame) => void;
  plotInsets?: { top: number; bottom: number };
  targetLoop?: 'loop1' | 'loop2';
  title?: string;
  subtitle?: string;
  children?: ReactNode;
  header?: ReactNode;
  footer?: ReactNode;
  navbarLeftActions?: SpectrumNavbarAction[];
  navbarActions?: SpectrumNavbarAction[];
  chainNavigation?: FocusChainNavigation;
}

let activeSpectrumPageCount = 0;
interface SpectrumStartRequest {
  targetLoop?: 'loop1' | 'loop2';
  promise: ReturnType<typeof startSpectrumService>;
}

let spectrumStartRequest: SpectrumStartRequest | null = null;
let spectrumStopPromise: Promise<unknown> = Promise.resolve();

async function startSpectrumService(targetLoop?: 'loop1' | 'loop2') {
  await spectrumStopPromise;
  const api = await connectHoustonApi();
  return api ? api.ensureSpectrumService(targetLoop) : null;
}

function sharedSpectrumStart(targetLoop?: 'loop1' | 'loop2') {
  if (spectrumStartRequest && spectrumStartRequest.targetLoop === targetLoop) {
    return spectrumStartRequest.promise;
  }
  const previous = spectrumStartRequest?.promise;
  const promise = previous
    ? previous.catch(() => undefined).then(() => startSpectrumService(targetLoop))
    : startSpectrumService(targetLoop);
  const request: SpectrumStartRequest = { targetLoop, promise };
  spectrumStartRequest = request;
  void promise.finally(() => {
    if (spectrumStartRequest === request) spectrumStartRequest = null;
  }).catch(() => undefined);
  return promise;
}

let spectrumStopTimer: ReturnType<typeof setTimeout> | null = null;

export function SpectrumPage({
  runtimeEnabled = true,
  onBack,
  backLabel,
  endpoint,
  targetLoop,
  title = 'Spectrum',
  subtitle = '20 Hz — 20 kHz',
  nativeGuitarix = false,
  onFrame,
  plotInsets,
  children,
  header,
  footer,
  navbarLeftActions = [],
  navbarActions = [],
  chainNavigation,
}: SpectrumPageProps) {
  const [serviceEndpoint, setServiceEndpoint] = useState<string | undefined>(endpoint);
  const [channelMode, setChannelMode] = useState<SpectrumChannelMode>(targetLoop ? 'left' : 'both');

  const [startupError, setStartupError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!runtimeEnabled) return;
    if (nativeGuitarix && targetLoop) {
      let disposed = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      setReady(false);
      const resolve = async () => {
        try {
          const api = await connectHoustonApi();
          const response = await api?.guitarixSpectrum(targetLoop);
          if (disposed) return;
          if (!response?.ok || !response.spectrum?.apiUrl) throw new Error(response?.error || 'Guitarix spectrum unavailable');
          setServiceEndpoint(`${response.spectrum.apiUrl}/spectrum`);
          setReady(true);
          setStartupError(null);
        } catch (error) {
          if (disposed) return;
          setStartupError(String(error));
          timer = window.setTimeout(resolve, 1000);
        }
      };
      void resolve();
      // Capture expires on its own. Closing an EQ never stops Guitarix or
      // changes JACK routing, including during a preset transition.
      return () => { disposed = true; window.clearTimeout(timer); };
    }
    let disposed = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    setReady(false);
    setStartupError(null);
    activeSpectrumPageCount += 1;
    if (spectrumStopTimer !== null) {
      window.clearTimeout(spectrumStopTimer);
      spectrumStopTimer = null;
    }
    const initialise = async () => {
      try {
        // Share startup across rapid remounts (including React StrictMode).
        const response = await sharedSpectrumStart(targetLoop);
        if (disposed) return;
        const apiUrl = response?.spectrum?.apiUrl;
        if (!response?.ok || typeof apiUrl !== 'string' || !apiUrl) {
          throw new Error(response?.error || 'Spectrum service is not ready.');
        }
        setServiceEndpoint(endpoint || `${apiUrl}/spectrum`);
        setReady(true);
        const routingError = response.spectrum?.routingError;
        if (typeof routingError === 'string' && routingError) throw new Error(routingError);
        setStartupError(null);
        return;
      } catch (error) {
        if (disposed) return;
        setStartupError(error instanceof Error ? error.message : String(error));
      }
      retryTimer = window.setTimeout(() => { void initialise(); }, 1000);
    };
    void initialise();

    return () => {
      disposed = true;
      if (retryTimer !== null) window.clearTimeout(retryTimer);
      activeSpectrumPageCount = Math.max(0, activeSpectrumPageCount - 1);
      void (spectrumStartRequest?.promise ?? Promise.resolve())
        .catch(() => undefined)
        .then(async () => {
          if (activeSpectrumPageCount > 0) return;
          spectrumStopTimer = window.setTimeout(() => {
            spectrumStopTimer = null;
            if (activeSpectrumPageCount > 0) return;
            spectrumStopPromise = connectHoustonApi()
              .then((api) => api?.stopSpectrumService())
              .catch(() => undefined);
          }, 250);
        })
        .catch(() => undefined);
    };
  }, [endpoint, targetLoop, runtimeEnabled, nativeGuitarix]);

  useEffect(() => {
    if (targetLoop) setChannelMode('left');
  }, [targetLoop]);

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-[var(--app-surface)] text-white">
      {header ?? <header data-houston-navbar
        className="relative z-10 h-20 shrink-0 border-b backdrop-blur-xl"
        style={{
          backgroundColor: 'var(--app-surface)',
          borderColor: 'var(--app-topbar-border)',
          color: 'var(--app-topbar-text)',
        }}
      >
        <nav className="flex h-full min-w-0 items-stretch pr-3">
          <button
            type="button"
            data-page-back onClick={onBack}
            aria-label={backLabel ?? (targetLoop ? 'Back to Virtual Loop Editor' : 'Back to Mixer')}
            title={backLabel ?? (targetLoop ? 'Back to Virtual Loop Editor' : 'Back to Mixer')}
            className="flex h-full w-20 min-w-0 items-center justify-center border-r transition-colors hover:bg-white/5"
            style={{ borderColor: 'var(--app-topbar-border)', color: '#FFFFFF' }}
          >
            <ArrowLeft className="h-8 w-8" />
          </button>

          {navbarLeftActions.map((action) => {
            const Icon = action.icon;
            const accent = action.accentColor || NAVBAR_ACTION_COLORS[0];
            return (
              <div key={action.key} className="flex h-full w-20 shrink-0 items-center justify-center border-r" style={{ borderColor: 'var(--app-topbar-border)' }}>
                <button
                  type="button"
                  onClick={action.onClick}
                  aria-label={action.label}
                  title={action.label}
                  aria-pressed={action.active}
                  disabled={action.disabled}
                  className="navbar-action flex h-14 w-14 items-center justify-center rounded-full transition-[filter,transform,box-shadow] hover:brightness-110 active:scale-95 disabled:cursor-not-allowed disabled:opacity-35"
                  style={{
                    border: `3px solid ${accent}`,
                    color: action.active ? 'var(--app-surface)' : accent,
                    backgroundColor: action.active ? accent : 'transparent',
                    boxShadow: action.active ? `0 0 20px ${accent}66` : '0 4px 12px rgba(0, 0, 0, 0.28)',
                  }}
                >
                  <Icon className="h-7 w-7" />
                </button>
              </div>
            );
          })}

          <NavbarStatusSurface className="flex h-full min-w-0 flex-1 items-center justify-center px-4">
            <FocusChainTitle navigation={chainNavigation}>
              <span className="max-w-full truncate text-[1.5rem] font-semibold leading-tight">{title}</span>
              <span className="max-w-full truncate text-[0.95rem] font-medium leading-tight text-white/55">{subtitle}</span>
            </FocusChainTitle>
          </NavbarStatusSurface>

          {!targetLoop ? (
            <div
              role="group"
              aria-label="Spectrum input channels"
              className="flex h-full shrink-0 items-stretch"
              style={{ borderColor: 'var(--app-topbar-border)' }}
            >
              {(['left', 'right', 'both'] as const).map((channel, index) => {
              const selected = channelMode === channel;
              const color = navbarActionColor(index, 3 + navbarActions.length);
              return (
                <button
                  key={channel}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setChannelMode(channel)}
                  className="h-full w-20 shrink-0 text-sm font-bold tracking-wide transition-colors"
                  style={{
                    color: selected ? 'var(--app-surface)' : color,
                    backgroundColor: selected ? color : 'transparent',
                  }}
                >
                  {channel === 'both' ? 'Both' : channel === 'left' ? 'Left' : 'Right'}
                </button>
              );
              })}
            </div>
          ) : (
            <div className="my-3 flex shrink-0 items-center rounded-xl border border-cyan-200/20 bg-cyan-300/10 px-4 text-sm font-bold text-cyan-100/80">
              {targetLoop === 'loop1' ? 'VL-1 only' : 'VL-2 only'}
            </div>
          )}

          {navbarActions.length > 0 ? navbarActions.map((action, index) => {
            const Icon = action.icon;
            const accent = navbarActionColor(index, navbarActions.length);
            return (
              <div key={action.key} className="flex h-full w-20 shrink-0 items-center justify-center border-l" style={{ borderColor: 'var(--app-topbar-border)' }}>
                <button
                  type="button"
                  onClick={action.onClick}
                  aria-label={action.label}
                  title={action.label}
                  aria-pressed={action.active}
                  disabled={action.disabled}
                  className="navbar-action flex h-14 w-14 items-center justify-center rounded-full transition-[filter,transform,box-shadow] hover:brightness-110 active:scale-95 disabled:cursor-not-allowed disabled:opacity-35"
                  style={{
                    border: `3px solid ${accent}`,
                    color: action.active ? 'var(--app-surface)' : accent,
                    backgroundColor: action.active ? accent : 'transparent',
                    boxShadow: action.active ? `0 0 20px ${accent}66` : '0 4px 12px rgba(0, 0, 0, 0.28)',
                  }}
                >
                  <Icon className="h-7 w-7" />
                </button>
              </div>
            );
          }) : (
            <div className="flex h-full w-20 min-w-0 items-center justify-center text-cyan-200/80" aria-hidden="true">
              <AudioLines className="h-8 w-8" />
            </div>
          )}
        </nav>
      </header>}

      <main className="relative min-h-0 flex-1">
        {runtimeEnabled && (ready ? <SpectrumAnalyzer endpoint={serviceEndpoint} channelMode={channelMode} onFrame={onFrame} plotInsets={plotInsets} showGrid={!nativeGuitarix} pollIntervalMs={nativeGuitarix ? 20 : 40} /> : (
          <div role="status" className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center text-white/70">
            <span>{startupError ? 'Retrying Spectrum startup…' : 'Starting Spectrum…'}</span>
            {startupError && <span className="text-sm text-white/50">{startupError}</span>}
          </div>
        ))}
        {children}
      </main>
      {footer}
    </div>
  );
}
