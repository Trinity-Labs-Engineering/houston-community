import { useCallback, useEffect, useRef, useState } from 'react';

import { hideAppProgress } from '@project/lib/appProgress';
import {
  acquireForegroundTunerBypass,
  ensureTunerServiceInfo,
  fetchTunerState,
  getPreferredForegroundTunerBypass,
  releaseForegroundTunerBypass,
  setPreferredForegroundTunerBypass,
  setTunerBypassEnabled,
  type TunerServiceInfo,
  type TunerState,
} from './api';

interface UseTunerRuntimeOptions {
  previewServiceInfo?: TunerServiceInfo;
  previewState?: TunerState;
  hideProgressOnReady?: boolean;
}

export function useTunerRuntime({
  previewServiceInfo,
  previewState,
  hideProgressOnReady = false,
}: UseTunerRuntimeOptions = {}) {
  const isPreview = previewServiceInfo !== undefined || previewState !== undefined;
  const [serviceInfo, setServiceInfo] = useState<TunerServiceInfo | null>(previewServiceInfo ?? null);
  const [tunerState, setTunerState] = useState<TunerState | null>(previewState ?? null);
  const [isBypassPending, setIsBypassPending] = useState(false);
  const runtimeActiveRef = useRef(false);

  const refreshState = useCallback(async () => {
    const nextState = await fetchTunerState();
    if (runtimeActiveRef.current) setTunerState(nextState);
    return nextState;
  }, []);

  const initialise = useCallback(async () => {
    try {
      const info = await ensureTunerServiceInfo();
      if (!runtimeActiveRef.current) return;
      setServiceInfo(info);
      await refreshState();
    } catch {
      if (runtimeActiveRef.current) setServiceInfo(null);
    } finally {
      if (hideProgressOnReady) {
        hideAppProgress();
      }
    }
  }, [hideProgressOnReady, refreshState]);

  useEffect(() => {
    if (isPreview) {
      if (hideProgressOnReady) {
        hideAppProgress();
      }
      return;
    }

    runtimeActiveRef.current = true;
    void initialise();
    return () => { runtimeActiveRef.current = false; };
  }, [hideProgressOnReady, initialise, isPreview]);

  useEffect(() => {
    if (isPreview) {
      return;
    }

    let cancelled = false;
    void acquireForegroundTunerBypass()
      .then((response) => {
        if (cancelled || !response?.state) {
          return;
        }
        setTunerState(response.state);
      })
      .catch((error) => {
        console.warn('Failed to enable tuner bypass for active tuner view', error);
      });

    return () => {
      cancelled = true;
      void releaseForegroundTunerBypass().catch((error) => {
        console.warn('Failed to disable tuner bypass after closing tuner view', error);
      });
    };
  }, [isPreview]);

  useEffect(() => {
    if (isPreview) return;

    const interval = window.setInterval(() => {
      if (!serviceInfo) {
        void initialise();
        return;
      }

      refreshState().catch(() => {
        setServiceInfo(null);
      });
    }, serviceInfo ? 120 : 1000);

    return () => window.clearInterval(interval);
  }, [initialise, isPreview, refreshState, serviceInfo]);

  const setBypassEnabled = useCallback(async (enabled: boolean) => {
    if (isPreview) {
      setTunerState((current) =>
        current
          ? {
              ...current,
              tuner: {
                ...current.tuner,
                bypass_output_enabled: enabled,
                output_mode: enabled ? 'hardware-unmuted' : 'hardware-muted',
                output_gain: enabled ? 1 : 0,
              },
            }
          : current,
      );
      setPreferredForegroundTunerBypass(enabled);
      return;
    }

    setIsBypassPending(true);
    try {
      setPreferredForegroundTunerBypass(enabled);
      const response = await setTunerBypassEnabled(enabled);
      if (!response.ok) {
        setPreferredForegroundTunerBypass(!enabled);
        throw new Error(response.error ?? `Failed to set tuner bypass to '${enabled}'.`);
      }

      if (response.state) {
        setTunerState(response.state);
      } else {
        await refreshState();
      }
    } catch (error) {
      setPreferredForegroundTunerBypass(!enabled);
      throw error;
    } finally {
      setIsBypassPending(false);
    }
  }, [isPreview, refreshState]);

  const isBypassEnabled = tunerState?.tuner.bypass_output_enabled ?? getPreferredForegroundTunerBypass();

  return {
    serviceInfo,
    tunerState,
    isBypassEnabled,
    isBypassPending,
    setBypassEnabled,
  };
}
