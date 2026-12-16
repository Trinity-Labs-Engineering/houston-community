import { useCallback, useEffect, useRef, useState } from 'react';
import { connectHoustonApi, type RuntimeTempo } from './houstonApi';

export interface SongTempoSession {
  songId: string | null;
  bpm: number | null;
  source: RuntimeTempo['source'];
  resume: boolean;
}

/** Keep the song draft in sync with recorder discovery and MIDI-page edits. */
export function useSongTempo(session: SongTempoSession | null, onChange: (tempo: RuntimeTempo) => void) {
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const pendingWrite = useRef(false);
  const writeVersion = useRef(0);
  const initialisation = useRef<Promise<void>>(Promise.resolve());
  const ready = useRef(false);
  const [clickEnabled, setClickEnabled] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    sessionRef.current = session;
    ready.current = false;
    setError('');
    if (!session) return;
    let cancelled = false;
    let polling = false;
    const accept = (tempo: RuntimeTempo) => {
      if (!cancelled && tempo.songId === session.songId) {
        setClickEnabled(Boolean(tempo.clickEnabled));
        onChangeRef.current(tempo);
      }
    };
    const initialise = async () => {
      const api = await connectHoustonApi();
      if (cancelled) return;
      if (!api) throw new Error('Houston API is unavailable.');
      const current = await api.getRuntimeTempo();
      if (cancelled) return;
      if (!current.ok || !current.tempo) throw new Error(current.error || 'Could not read song tempo.');
      const response = session.resume && current.tempo.songId === session.songId
        ? current
        : await api.setRuntimeTempo(session.bpm, session.source, session.songId);
      if (!response.ok || !response.tempo) throw new Error(response.error || 'Could not set song tempo.');
      if (!cancelled) {
        ready.current = true;
        setError('');
        accept(response.tempo);
      }
    };
    initialisation.current = initialise().catch((reason) => { if (!cancelled) setError(String(reason.message || reason)); });
    const timer = window.setInterval(async () => {
      if (pendingWrite.current || polling) return;
      polling = true;
      const version = writeVersion.current;
      try {
        if (!ready.current) {
          await initialisation.current;
          if (cancelled || pendingWrite.current) return;
          if (!ready.current) {
            initialisation.current = initialise().catch((reason) => {
              if (!cancelled) setError(reason instanceof Error ? reason.message : String(reason));
            });
            await initialisation.current;
          }
          return;
        }
        const api = await connectHoustonApi();
        const response = await api?.getRuntimeTempo();
        if (!cancelled && !pendingWrite.current && version === writeVersion.current && response?.ok && response.tempo) {
          accept(response.tempo);
          setError('');
        }
      } catch (reason) {
        if (!cancelled) setError(reason instanceof Error ? reason.message : String(reason));
      } finally {
        polling = false;
      }
    }, 500);
    return () => {
      cancelled = true;
      if (sessionRef.current === session) sessionRef.current = null;
      window.clearInterval(timer);
    };
  }, [session]);

  const setTempo = useCallback(async (bpm: number | undefined, click?: boolean) => {
    const target = sessionRef.current;
    if (!target) return false;
    pendingWrite.current = true;
    writeVersion.current += 1;
    setError('');
    try {
      await initialisation.current;
      if (sessionRef.current !== target) return false;
      const api = await connectHoustonApi();
      if (!api) throw new Error('Houston API is unavailable.');
      if (sessionRef.current !== target) return false;
      if (bpm === undefined) {
        if (click === undefined) return true;
        const response = await api.runRecorder8Action('click.set', { enabled: click });
        if (!response.ok) throw new Error(response.error || 'Could not set Practice Click.');
        setClickEnabled(click);
        return sessionRef.current === target;
      }
      const response = click === undefined ? await api.setRuntimeTempo(bpm, 'manual', target.songId)
        : await api.setRuntimeTempo(bpm, 'manual', target.songId, click);
      if (!response.ok || !response.tempo) throw new Error(response.error || 'Could not set song tempo.');
      if (sessionRef.current !== target) return false;
      ready.current = true;
      setError('');
      setClickEnabled(Boolean(response.tempo.clickEnabled));
      onChangeRef.current(response.tempo);
      return true;
    } catch (reason) {
      if (sessionRef.current === target) setError(reason instanceof Error ? reason.message : String(reason));
      return false;
    } finally {
      pendingWrite.current = false;
    }
  }, []);
  return { setTempo, clickEnabled, error };
}
