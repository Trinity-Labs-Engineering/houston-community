import { useCallback, useEffect, useRef, useState } from 'react';
import { connectHoustonApi, type AmpAssetFile } from '../../../../lib/houstonApi';
import { serialiseVirtualStack } from '../../../../lib/presetEditorState';
import type { JamStageBypass } from '../../../../lib/jamMasterRouting';
import type { Pedal } from '../virtual-stack/types';
import { Tone3000Browser } from './Tone3000Browser';

interface Props {
  songAmpBypass?: JamStageBypass;
  loop: 'loop1' | 'loop2';
  destination: 'amp' | 'pedal';
  kind: 'nam' | 'ir';
  canAudition: boolean;
  initialMyCaptures?: boolean;
  makeStack: (file: AmpAssetFile) => Pedal[];
  onCommit: (stack: Pedal[]) => Promise<void>;
  onClose: () => void;
}

export function Tone3000LoopBrowser({ songAmpBypass = false, loop, destination, kind, canAudition, initialMyCaptures, makeStack, onCommit, onClose }: Props) {
  const [session] = useState(() => crypto.randomUUID?.() ?? `audition-${Date.now()}-${Math.random()}`);
  const latest = useRef({ makeStack, onCommit });
  latest.current = { makeStack, onCommit };
  const active = useRef(true);
  const playing = useRef(false);
  const [auditionEpoch, setAuditionEpoch] = useState(0);
  const requestNumber = useRef(0);
  const stackId = loop === 'loop1' ? 'primary' : 'secondary';
  const stop = useCallback(async () => {
    if (!playing.current) return;
    requestNumber.current++;
    const api = await connectHoustonApi();
    const result = await api?.auditionVirtualStack(stackId, session, 'stop');
    if (!result?.ok) throw new Error(result?.error || 'Unable to restore the loop.');
    playing.current = false;
  }, [stackId, session]);

  useEffect(() => {
    active.current = true;
    const heartbeat = window.setInterval(() => {
      if (!playing.current) return;
      const request = requestNumber.current;
      void connectHoustonApi().then(api => api?.auditionVirtualStack(stackId, session, 'keepalive'))
        .then(response => {
          if (active.current && request === requestNumber.current && response?.ok && response.playing === false) {
            playing.current = false;
            setAuditionEpoch(epoch => epoch + 1);
          }
        }).catch(() => undefined);
    }, 10000);
    return () => {
      active.current = false;
      window.clearInterval(heartbeat);
      void stop().catch(() => undefined);
    };
  }, [stackId, stop, session]);

  return <Tone3000Browser initialMyCaptures={initialMyCaptures} kind={kind} destination={destination} canAudition={canAudition} auditionEpoch={auditionEpoch}
    onClose={onClose} onStopAudition={stop}
    onAudition={async file => {
      const api = await connectHoustonApi();
      if (!active.current) return;
      if (!api || !canAudition) throw new Error('Enable the virtual loop to audition.');
      requestNumber.current++;
      playing.current = true;
      try {
        const result = await api.auditionVirtualStack(stackId, session, 'start', serialiseVirtualStack(latest.current.makeStack(file)), songAmpBypass);
        if (!result.ok) throw new Error(result.error || 'Guitarix could not load this model.');
        if (!active.current) await stop();
      } catch (error) {
        // A timed-out request may have reached the engine. Cancel this token
        // even if an acknowledgement never reached the browser.
        await stop().catch(() => undefined);
        playing.current = false;
        if (active.current) setAuditionEpoch(epoch => epoch + 1);
        throw error;
      }
    }}
    onApply={async file => {
      if (!active.current) return;
      // The acknowledged stack transaction adopts the audible preview directly.
      // A late cleanup only addresses this now-consumed audition session.
      await latest.current.onCommit(latest.current.makeStack(file));
      playing.current = false;
    }} />;
}
