import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { HOUSTON_RECORDER_TRACKS, runRecorderTrackCommand } from './trackControls';
import { hideAppProgress, showAppProgress } from '@project/lib/appProgress';
import {
  ensureRecorder8ServiceInfo,
  fetchRecorder8State,
  runRecorder8Action,
  type Recorder8State,
} from './api';

export function useRecorder8Runtime() {
  const [recorderState, setRecorderState] = useState<Recorder8State | null>(null);
  const [isInitialising, setIsInitialising] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isInitialising) {
      return undefined;
    }

    const token = showAppProgress({
      label: 'Recorder Syncing',
      detail: 'Starting the recorder and loading its tracks...',
      tone: 'loading',
      minVisibleMs: 450,
    });

    return () => hideAppProgress(token);
  }, [isInitialising]);

  const selectedTrack = useMemo(
    () => recorderState?.tracks.find((track) => track.index < HOUSTON_RECORDER_TRACKS && track.id === recorderState.transport.selected_track_id) ?? null,
    [recorderState],
  );

  const epoch = useRef(0);
  const routedPid = useRef<number | undefined>(undefined);
  const acceptState = useCallback((state: Recorder8State) => {
    setRecorderState(current => (current?.service?.snapshot_ms ?? 0) > (state.service?.snapshot_ms ?? 0) ? current : state);
    setError(null);
  }, []);

  useEffect(() => {
    let cancelled = false;
    let timer: number;
    const ensureRouting = async () => {
      const info = await ensureRecorder8ServiceInfo(true);
      routedPid.current = typeof info.health?.pid === 'number' ? info.health.pid : undefined;
    };
    const poll = async () => {
      const request = epoch.current;
      try {
        let state: Recorder8State;
        try {
          state = await fetchRecorder8State(false);
          if (routedPid.current && state.service?.pid && routedPid.current !== state.service.pid) {
            if (cancelled) return;
            await ensureRouting();
            state = await fetchRecorder8State(false);
          }
        } catch {
          if (cancelled) return;
          await ensureRouting();
          state = await fetchRecorder8State(false);
        }
        if (!cancelled && request === epoch.current) {
          if (state.transport.selected_track_index >= HOUSTON_RECORDER_TRACKS) {
            await runRecorderTrackCommand('ensure-visible');
          } else {
            acceptState(state);
          }
        }
      } catch (err) {
        if (!cancelled && request === epoch.current) setError(err instanceof Error ? err.message : 'Recorder refresh failed.');
      } finally {
        if (!cancelled) timer = window.setTimeout(poll, 160);
      }
    };
    const onActionState = (event: Event) => {
      ++epoch.current;
      acceptState((event as CustomEvent<Recorder8State>).detail);
    };
    window.addEventListener('houston:recorder8-state', onActionState);
    void (async () => {
      try {
        await ensureRouting();
        if (!cancelled) await poll();
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to initialise recorder8.');
      } finally {
        if (!cancelled) setIsInitialising(false);
      }
    })();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      window.removeEventListener('houston:recorder8-state', onActionState);
    };
  }, [acceptState]);

  const runActionAndSync = useCallback(async (action: string, params: Record<string, unknown> = {}) => {
    const request = ++epoch.current;
    setBusyAction(action);
    try {
      const response = await runRecorder8Action(action, params);
      if (!response.ok) {
        throw new Error(response.error ?? `recorder8 action '${action}' failed.`);
      }
      if (response.state) {
        acceptState(response.state);
      } else {
        const state = await fetchRecorder8State(false);
        if (request === epoch.current) acceptState(state);
      }
      setError(null);
      return response.state ?? null;
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : `recorder8 action '${action}' failed.`);
      throw actionError;
    } finally {
      setBusyAction(null);
    }
  }, [acceptState]);

  const toggleRecordSource = useCallback(async () => {
    if (!recorderState) {
      return;
    }
    await runActionAndSync('record_source.set', {
      source: recorderState.transport.record_source === 'pre' ? 'post' : 'pre',
    });
  }, [recorderState, runActionAndSync]);

  return {
    recorderState,
    selectedTrack,
    isInitialising,
    busyAction,
    error,
    runActionAndSync,
    toggleRecordSource,
  };
}
